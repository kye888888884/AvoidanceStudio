import { execFile } from 'node:child_process'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, parse } from 'node:path'
import { fileURLToPath } from 'node:url'
import { digest, findProject } from './disk.ts'
import { recent } from './desktop.ts'
import type { DroppedFile } from '../src/types/local.ts'

// Browsers expose File metadata but normally omit the absolute path. Ask
// Explorer for just this name, including selections in virtual/search folders.
// Keep the script constant; filenames are data, never PowerShell expressions.
export async function explorerFiles(name: string): Promise<string[]> {
  if (process.platform !== 'win32') return []
  const script = `
    $name = $env:AVOIDANCE_DROP_NAME
    $paths = @()
    $shell = New-Object -ComObject Shell.Application
    foreach ($window in $shell.Windows()) {
      try {
        $doc = $window.Document
        foreach ($item in $doc.SelectedItems()) {
          if ([IO.Path]::GetFileName($item.Path) -eq $name) { $paths += $item.Path }
        }
        $dir = $doc.Folder.Self.Path
        if ($dir -match '^[a-z]:\\\\') { $paths += [IO.Path]::Combine($dir, $name) }
      } catch {}
    }
    $paths += [IO.Path]::Combine([Environment]::GetFolderPath('DesktopDirectory'), $name)
    foreach ($path in ($paths | Select-Object -Unique)) {
      [Console]::WriteLine([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($path)))
    }
  `
  const exe = join(process.env.SystemRoot ?? 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
  return new Promise(resolve => {
    execFile(exe,['-NoProfile','-NonInteractive','-STA','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
      { windowsHide:true, timeout:4500, env:{...process.env, AVOIDANCE_DROP_NAME:name} }, (error,text) => {
        resolve(error ? [] : text.trim().split(/\s+/).filter(Boolean).map(s => Buffer.from(s,'base64').toString('utf8')))
      })
  })
}

function valid(value: unknown): value is DroppedFile {
  const d = value as DroppedFile
  return !!d && typeof d.name === 'string' && /^[^<>:"/\\|?*\p{Cc}]{1,251}\.yyp$/iu.test(d.name) &&
    Number.isSafeInteger(d.size) && d.size > 0 && d.size <= 16 * 1024 ** 2 &&
    Number.isSafeInteger(d.modified) && d.modified >= 0 && typeof d.hash === 'string' &&
    /^[a-f0-9]{64}$/.test(d.hash) && (d.path === undefined || typeof d.path === 'string')
}

export async function dropCandidates(input: unknown, profile: string, lookup = explorerFiles) {
  if (!valid(input)) throw new Error('유효한 .yyp 파일 하나를 놓아 주세요.')
  const { name, size, hash, modified, path } = input
  const candidates = new Set<string>()
  const add = (value: string) => {
    try {
      if (basename(value).toLowerCase() !== name.toLowerCase() || /^[\\/]{2}/.test(value)) return
      const file = findProject(value)
      const stat = lstatSync(file)
      if (!stat.isFile() || stat.nlink !== 1 || stat.size !== size ||
          Math.abs(stat.mtimeMs - modified) > 2 || candidates.has(file)) return
      if (digest(readFileSync(file)) === hash) candidates.add(file)
    } catch { /* A stale recent entry or an inaccessible folder is not a match. */ }
  }
  if (path) {
    add(/^file:/i.test(path) ? fileURLToPath(path) : path)
    if (!candidates.size) throw new Error('파일 경로와 내용이 일치하지 않습니다. 다시 놓아 주세요.')
    return [...candidates]
  }
  const paths = await lookup(name)
  for (const item of [...paths,...recent(profile)]) add(item)
  // Limit discovery to known locations. Never walk the user's drives.
  const projects = join(profile,'Projects')
  try {
    for (const entry of readdirSync(projects,{withFileTypes:true}).slice(0,256)) {
      if (entry.isDirectory()) add(join(projects,entry.name,name))
    }
  } catch { /* No Studio projects yet. */ }
  const stem = parse(name).name
  if (stem !== '.' && stem !== '..') {
    for (const dir of ['Downloads','Desktop','Documents/GameMakerStudio2']) {
      add(join(homedir(),dir,name))
      add(join(homedir(),dir,stem,name))
    }
  }
  return [...candidates]
}
