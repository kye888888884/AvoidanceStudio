import {
  closeSync, constants, copyFileSync, existsSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync,
  openSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

export class Conflict extends Error {}
export const digest = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')
export const decoder = new TextDecoder('utf-8', { fatal: true })
const leaf = (name: string) => !!name && !/[<>:"/\\|?*\p{Cc}]/u.test(name) && !/[. ]$/.test(name) &&
  !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name)
export const clash = (path: string) => new Conflict(`다른 프로그램이 파일을 변경했습니다. 다시 읽은 다음 저장해 주세요. ${path}`)

export function findProject(input: string) {
  const path = input.trim().replace(/^"(.+)"$/, '$1')
  if (!isAbsolute(path) || /^[\\/]{2}/.test(path) || path.includes('\0')) {
    throw new Error('이 PC에 있는 .yyp 파일 또는 폴더의 전체 경로를 입력해 주세요.')
  }
  let file = resolve(path)
  if (!existsSync(file)) throw new Error('프로젝트를 찾을 수 없습니다. 경로를 확인해 주세요.')
  const stat = lstatSync(file)
  if (stat.isDirectory()) {
    const choices = readdirSync(file, { withFileTypes: true }).filter(e => e.isFile() && /\.yyp$/i.test(e.name))
    if (choices.length !== 1) throw new Error('폴더에 .yyp가 없거나 여러 개입니다. 열 파일을 직접 선택해 주세요.')
    file = join(file, choices[0].name)
  }
  if (!leaf(basename(file)) || !/^.+\.yyp$/i.test(basename(file)) || !lstatSync(file).isFile()) {
    throw new Error('실제 GameMaker .yyp 프로젝트 파일을 선택해 주세요.')
  }
  const real = realpathSync.native(file)
  if (/^[\\/]{2}/.test(real)) throw new Error('네트워크 경로는 지원하지 않습니다.')
  return real
}

// Only server-derived, relative resource names reach this boundary. Check every
// directory including the root again when saving in case a junction was added.
export function safePath(root: string, path: string, checked?: Set<string>) {
  const parts = path.split('/')
  if (!parts.every(leaf)) throw new Error('허용되지 않는 파일 이름입니다. ' + path)
  if (!checked?.has(root)) {
    const base = lstatSync(root)
    if (!base.isDirectory() || realpathSync.native(root) !== root) throw new Error('프로젝트 폴더 위치가 변경됐습니다.')
    checked?.add(root)
  }
  let file = root
  for (const [i, part] of parts.entries()) {
    file = join(file, part)
    if (i < parts.length - 1 && checked?.has(file)) continue
    const st = lstatSync(file, { throwIfNoEntry: false })
    if (st && (st.isSymbolicLink() || (i < parts.length - 1 ? !st.isDirectory() : !st.isFile() || st.nlink > 1))) {
      throw new Error('리소스의 링크 또는 파일 형식을 확인해 주세요. ' + path)
    }
    if (st?.isDirectory()) checked?.add(file)
  }
  return file
}

function statKey(file: string) {
  const st = lstatSync(file, { throwIfNoEntry: false })
  return st ? [st.size, st.mtimeMs, st.ctimeMs, st.ino].join('/') : ''
}
export type Changes = Map<string, Buffer | null>
export class ProjectDisk {
  readonly root: string
  readonly index: string
  readonly order: string
  readonly stamps = new Map<string, { key: string; hash?: string }>()
  readonly sources = new Map<string, Buffer>()
  // Cached only for a single synchronous project scan. Writes always recheck all ancestors.
  private readonly directories = new Set<string>()
  private total = 0

  constructor(file: string) {
    this.root = dirname(file)
    this.index = basename(file)
    this.order = this.index.slice(0,-4) + '.resource_order'
  }
  read(path: string, optional = false, binary = false) {
    const file = safePath(this.root, path, this.directories)
    const key = statKey(file)
    if (!key) {
      if (!optional) throw new Error('등록된 파일을 찾을 수 없습니다. ' + path)
      this.stamps.set(path, { key })
      return
    }
    const size = lstatSync(file).size
    if (size > (binary ? 32 : 16) * 1024 ** 2 || (this.total += size) > 256 * 1024 ** 2) {
      throw new Error('로컬 프로젝트 읽기 한도를 초과했습니다. ' + path)
    }
    const data = readFileSync(file)
    if (statKey(file) !== key) throw clash(path)
    this.stamps.set(path, { key, hash: binary ? undefined : digest(data) })
    if (!binary) this.sources.set(path, data)
    return data
  }
  text(path: string, optional = false) {
    const data = this.read(path, optional)
    if (!data) return undefined
    const source = decoder.decode(data)
    return /\.(gml|vsh|fsh)$/i.test(path) ? source.replace(/\r\n?/g,'\n') : source
  }
  encode(path: string, value: string) {
    const old = this.sources.get(path)
    const bom = old?.subarray(0,3).equals(Buffer.from([239,187,191])) ? '\uFEFF' : ''
    const eol = old?.includes('\r\n') ? '\r\n' : '\n'
    return Buffer.from(bom + value.replace(/\r\n|\n/g, eol))
  }
  finishScan() {
    for (const path of this.directories) {
      if (!lstatSync(path).isDirectory()) throw clash(path)
    }
    this.directories.clear()
    const external = this.changed()
    if (external) throw clash(external)
  }
  changed() {
    for (const [path, stamp] of this.stamps) {
      if (statKey(join(this.root, path)) !== stamp.key) return path
    }
  }
  checkWrite(path: string) {
    const file = safePath(this.root, path)
    const expected = this.stamps.get(path)
    if (!expected?.hash) {
      if (existsSync(file)) throw new Conflict('등록되지 않은 기존 파일을 덮어쓸 수 없습니다. ' + path)
    } else if (statKey(file) !== expected.key || digest(readFileSync(file)) !== expected.hash) throw clash(path)
    return file
  }
  accept(changes: Changes) {
    for (const [path, data] of changes) {
      this.stamps.set(path, { key: statKey(join(this.root,path)), hash: data ? digest(data) : undefined })
      if (data) this.sources.set(path, data)
      else this.sources.delete(path)
    }
  }
}

export function atomicWrite(file: string, data: string | Buffer) {
  mkdirSync(dirname(file), { recursive: true })
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temp, data, { flag: 'wx', flush: true })
    renameSync(temp, file)
  } finally { if (existsSync(temp)) unlinkSync(temp) }
}

export function commit(disk: ProjectDisk, changes: Changes, backups: string, finish?: () => void) {
  // Stat the entire manifest. checkWrite also compares the exact content of every
  // destination twice, including immediately before replacement.
  const external = disk.changed()
  if (external) throw clash(external)
  if (!changes.size) { finish?.(); return }
  const items = [...changes].map(([path, data]) => ({
    path, data, file: disk.checkWrite(path), original: disk.sources.get(path), temp: '',
  }))
  mkdirSync(backups, { recursive: true })
  const backup = mkdtempSync(join(backups, new Date().toISOString().replaceAll(':','-') + '-'))
  const done: typeof items = []
  try {
    // Back up and flush every staged file before replacing any source.
    for (const item of items) {
      if (item.original) {
        const copy = join(backup, item.path)
        mkdirSync(dirname(copy), { recursive: true })
        writeFileSync(copy, item.original, { flag: 'wx', flush: true })
      }
      if (!item.data) continue
      mkdirSync(dirname(item.file), { recursive: true })
      disk.checkWrite(item.path)
      item.temp = join(dirname(item.file), '.avoidance-' + randomUUID() + '.tmp')
      const fd = openSync(item.temp, 'wx')
      try { writeFileSync(fd, item.data); fsyncSync(fd) } finally { closeSync(fd) }
    }
    writeFileSync(join(backup,'manifest.json'), JSON.stringify({
      project: join(disk.root, disk.index),
      changes: items.map(i => ({ path: i.path, action: !i.original ? 'add' : i.data ? 'edit' : 'delete' })),
    }, null, 2), { flag: 'wx', flush: true })
    for (const item of items) {
      disk.checkWrite(item.path)
      if (!item.data) unlinkSync(item.file)
      else if (item.original) renameSync(item.temp, item.file)
      else copyFileSync(item.temp, item.file, constants.COPYFILE_EXCL)
      done.push(item)
    }
    finish?.()
    disk.accept(changes)
    return backup
  } catch (error) {
    let failed = false
    for (const item of done.reverse()) {
      try {
        safePath(disk.root, item.path)
        if (item.data ? !readFileSync(item.file).equals(item.data) : existsSync(item.file)) { failed = true; continue }
        if (item.original) atomicWrite(item.file, item.original)
        else unlinkSync(item.file)
      } catch { failed = true }
    }
    if (failed) throw new Conflict('저장 중 일부 파일을 복원하지 못했습니다. 백업을 확인해 주세요. ' + backup)
    throw error
  } finally {
    for (const { temp } of items) {
      try { if (temp && existsSync(temp)) unlinkSync(temp) } catch { /* Original files remain intact. */ }
    }
  }
}
