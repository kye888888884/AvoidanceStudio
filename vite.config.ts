import { GoogleGenAI } from '@google/genai'
import type { GenerateContentParameters } from '@google/genai'
import react from '@vitejs/plugin-react'
import type { Connect, Plugin } from 'vite'
import { defineConfig, loadEnv } from 'vite'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createReadStream } from 'node:fs'
import { execFile as execFileCallback } from 'node:child_process'
import { promisify } from 'node:util'
import { open, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { StorageQueue } from './src/storage/StorageQueue.ts'
import { validateProject } from './src/types/timeline.ts'

const MAX_BODY_BYTES = 2 * 1024 * 1024
const MAX_GEMINI_BODY_BYTES = 22 * 1024 * 1024
const MAX_PROJECT_BYTES = 20 * 1024 * 1024
const MAX_BGM_BYTES = 250 * 1024 * 1024
const MAX_BACKGROUND_BYTES = 15 * 1024 * 1024
const CHAT_REQUESTS_PER_MINUTE = 60
const DEFAULT_MODEL = 'gemini-3.1-flash-lite-preview'
const execFile = promisify(execFileCallback)
const requestWindows = new Map<string, { startedAt: number; count: number }>()
const STORAGE_ROOT = resolve(process.cwd(), 'data', 'users')
const storageRequests = new StorageQueue()
const AUDIO_EXTENSIONS = new Set(['.mp3', '.ogg', '.wav', '.m4a', '.webm', '.opus'])
const AUDIO_CONTENT_TYPES: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm',
  '.opus': 'audio/ogg',
}
const BACKGROUND_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const BACKGROUND_CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

interface StoredBackgroundAsset {
  id: string
  gmName: string
  filename: string
  width: number
  height: number
  createdAt: string
}

type GeminiRequest = {
  contents: unknown
  systemInstruction?: unknown
  tools?: unknown
  mode: 'simple' | 'compact'
  clientApiKey?: string
}

function sendJson(response: ServerResponse, status: number, body: unknown) {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.end(JSON.stringify(body))
}

async function readJson(request: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<unknown> {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of request) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    bytes += data.length
    if (bytes > maxBytes) throw Object.assign(new Error('요청 본문 크기 제한을 초과했습니다.'), { status: 413 })
    chunks.push(data)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw Object.assign(new Error('JSON 요청 본문이 올바르지 않습니다.'), { status: 400 })
  }
}

function httpError(message: string, status: number) {
  return Object.assign(new Error(message), { status })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validSegment(value: string) {
  return /^[\p{L}\p{N}_-]{1,64}$/u.test(value)
}

function projectDirectory(user: string, projectId: string) {
  const projectsRoot = resolve(STORAGE_ROOT, user, 'projects')
  const directory = resolve(projectsRoot, projectId)
  if (!directory.startsWith(`${projectsRoot}${sep}`)) throw httpError('프로젝트 경로가 올바르지 않습니다.', 400)
  return { projectsRoot, directory }
}

function backgroundDirectory(user: string) {
  return resolve(STORAGE_ROOT, user, 'assets', 'backgrounds')
}

function isBackgroundId(value: string) {
  return /^bg_[a-z0-9_]{1,60}$/.test(value)
}

async function readBackgroundCatalog(directory: string): Promise<StoredBackgroundAsset[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(join(directory, 'catalog.json'), 'utf8'))
    if (!Array.isArray(parsed)) throw httpError('배경 에셋 목록 형식이 올바르지 않습니다.', 500)
    return parsed.filter((asset): asset is StoredBackgroundAsset =>
      isRecord(asset) && typeof asset.id === 'string' && isBackgroundId(asset.id) &&
      typeof asset.gmName === 'string' && typeof asset.filename === 'string' &&
      typeof asset.width === 'number' && typeof asset.height === 'number' &&
      typeof asset.createdAt === 'string')
  } catch (error) {
    if (isRecord(error) && error.code === 'ENOENT') return []
    throw error
  }
}

async function writeBackgroundCatalog(directory: string, assets: StoredBackgroundAsset[]) {
  await mkdir(directory, { recursive: true })
  const temporary = join(directory, `.catalog-${randomUUID()}.tmp`)
  try {
    await writeFile(temporary, JSON.stringify(assets), { encoding: 'utf8', flag: 'wx', flush: true })
    await rename(temporary, join(directory, 'catalog.json'))
  } finally {
    await rm(temporary, { force: true })
  }
}

async function writeBackgroundBody(request: IncomingMessage, temporary: string) {
  const handle = await open(temporary, 'wx', 0o600)
  let bytes = 0
  try {
    for await (const chunk of request) {
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      bytes += data.length
      if (bytes > MAX_BACKGROUND_BYTES) throw httpError('배경 이미지는 15MB를 초과할 수 없습니다.', 413)
      await handle.writeFile(data)
    }
  } finally {
    await handle.close()
  }
  if (!bytes) throw httpError('빈 이미지 파일은 저장할 수 없습니다.', 400)
}

function imageDimensions(data: Buffer, extension: string) {
  if (extension === '.png') {
    if (data.length >= 24 && data.toString('hex', 0, 8) === '89504e470d0a1a0a') {
      return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) }
    }
  } else if (extension === '.jpg' || extension === '.jpeg') {
    if (data[0] === 0xff && data[1] === 0xd8) {
      let offset = 2
      while (offset + 9 < data.length) {
        if (data[offset] !== 0xff) { offset++; continue }
        while (data[offset] === 0xff) offset++
        const marker = data[offset++]
        if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
        if (offset + 1 >= data.length) break
        const length = data.readUInt16BE(offset)
        if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
          if (offset + 7 >= data.length) break
          return { width: data.readUInt16BE(offset + 5), height: data.readUInt16BE(offset + 3) }
        }
        if (length < 2) break
        offset += length
      }
    }
  } else if (extension === '.webp' && data.length >= 30 &&
      data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = data.toString('ascii', 12, 16)
    if (chunk === 'VP8X') {
      return {
        width: 1 + data.readUIntLE(24, 3),
        height: 1 + data.readUIntLE(27, 3),
      }
    }
    if (chunk === 'VP8L' && data[20] === 0x2f && data.length >= 25) {
      return {
        width: 1 + data[21] + ((data[22] & 0x3f) << 8),
        height: 1 + ((data[22] >> 6) & 0x03) + (data[23] << 2) + ((data[24] & 0x0f) << 10),
      }
    }
    if (chunk === 'VP8 ' && data.length >= 30 && data[23] === 0x9d && data[24] === 0x01 && data[25] === 0x2a) {
      return { width: data.readUInt16LE(26) & 0x3fff, height: data.readUInt16LE(28) & 0x3fff }
    }
  }
  throw httpError('지원되는 이미지 파일이 아니거나 해상도를 읽을 수 없습니다.', 415)
}

async function handleBackgroundStorageApi(request: IncomingMessage, response: ServerResponse, next: Connect.NextFunction) {
  let url: URL
  try { url = new URL(request.url ?? '/', 'http://localhost') }
  catch { sendJson(response, 400, { error: '요청 URL이 올바르지 않습니다.' }); return }
  if (url.pathname !== '/api/storage/backgrounds' && !url.pathname.startsWith('/api/storage/backgrounds/')) {
    next()
    return
  }
  const user = url.searchParams.get('user') ?? ''
  if (!validSegment(user)) {
    sendJson(response, 400, { error: '사용자 이름은 영문/한글/숫자/밑줄/하이픈으로 입력해 주세요.' })
    return
  }
  const directory = backgroundDirectory(user)

  try {
    await storageRequests.run(directory, async () => {
      if (url.pathname === '/api/storage/backgrounds' && request.method === 'GET') {
        sendJson(response, 200, { assets: await readBackgroundCatalog(directory) })
        return
      }
      if (url.pathname === '/api/storage/backgrounds' && request.method === 'POST') {
        const originalName = url.searchParams.get('name') ?? ''
        const extension = extname(basename(originalName)).toLowerCase()
        if (!BACKGROUND_EXTENSIONS.has(extension)) throw httpError('배경 이미지 형식은 PNG, JPG, JPEG, WEBP만 지원합니다.', 415)
        const stem = basename(originalName, extension).normalize('NFKD').toLowerCase()
        const slug = stem.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'background'
        const assets = await readBackgroundCatalog(directory)
        let id = `bg_${slug}`
        let suffix = 2
        while (assets.some(asset => asset.id === id)) id = `bg_${slug}_${suffix++}`
        const filename = `${id}${extension}`
        const temporary = join(directory, `.image-${randomUUID()}.tmp`)
        await mkdir(directory, { recursive: true })
        try {
          await writeBackgroundBody(request, temporary)
          const dimensions = imageDimensions(await readFile(temporary), extension)
          if (dimensions.width <= 0 || dimensions.height <= 0 || dimensions.width > 32768 || dimensions.height > 32768) {
            throw httpError('배경 이미지 해상도가 올바르지 않습니다.', 400)
          }
          await rename(temporary, join(directory, filename))
          const asset: StoredBackgroundAsset = {
            id,
            gmName: id,
            filename,
            ...dimensions,
            createdAt: new Date().toISOString(),
          }
          await writeBackgroundCatalog(directory, [...assets, asset])
          sendJson(response, 201, { asset })
        } catch (error) {
          await rm(temporary, { force: true })
          throw error
        }
        return
      }

      const fileMatch = url.pathname.match(/^\/api\/storage\/backgrounds\/([^/]+)\/file$/)
      const assetMatch = url.pathname.match(/^\/api\/storage\/backgrounds\/([^/]+)$/)
      if (fileMatch && request.method === 'GET') {
        const id = decodeURIComponent(fileMatch[1])
        if (!isBackgroundId(id)) throw httpError('배경 ID 형식이 올바르지 않습니다.', 400)
        const asset = (await readBackgroundCatalog(directory)).find(item => item.id === id)
        if (!asset) throw httpError('배경 에셋을 찾을 수 없습니다.', 404)
        const extension = extname(asset.filename).toLowerCase()
        if (!BACKGROUND_EXTENSIONS.has(extension) || basename(asset.filename) !== asset.filename) {
          throw httpError('배경 파일 정보가 올바르지 않습니다.', 500)
        }
        const stream = createReadStream(join(directory, asset.filename))
        stream.on('error', error => {
          if (!response.headersSent) sendJson(response, isRecord(error) && error.code === 'ENOENT' ? 404 : 500, { error: '배경 이미지를 읽을 수 없습니다.' })
          else response.destroy(error)
        })
        response.statusCode = 200
        response.setHeader('Content-Type', BACKGROUND_CONTENT_TYPES[extension])
        stream.pipe(response)
        return
      }
      if (assetMatch && request.method === 'DELETE') {
        const id = decodeURIComponent(assetMatch[1])
        if (!isBackgroundId(id)) throw httpError('배경 ID 형식이 올바르지 않습니다.', 400)
        const assets = await readBackgroundCatalog(directory)
        const asset = assets.find(item => item.id === id)
        if (!asset) throw httpError('배경 에셋을 찾을 수 없습니다.', 404)
        if (basename(asset.filename) !== asset.filename || !BACKGROUND_EXTENSIONS.has(extname(asset.filename).toLowerCase())) {
          throw httpError('배경 파일 정보가 올바르지 않습니다.', 500)
        }
        await writeBackgroundCatalog(directory, assets.filter(item => item.id !== id))
        await rm(join(directory, asset.filename), { force: true })
        sendJson(response, 200, { deleted: id })
        return
      }
      sendJson(response, 405, { error: '배경 에셋에는 GET, POST 또는 DELETE 요청만 허용됩니다.' })
    })
  } catch (error) {
    const status = isRecord(error) && typeof error.status === 'number' ? error.status : 500
    if (status >= 500) console.error('[background-storage-api]', error)
    sendJson(response, status, { error: error instanceof Error ? error.message : '배경 에셋 요청에 실패했습니다.' })
  }
}

function isAudioFilename(value: unknown): value is string {
  return typeof value === 'string' && /^bgm(?:-[a-f0-9]{32})?\.(mp3|ogg|wav|m4a|webm|opus)$/.test(value)
}

async function readProjectFile(directory: string): Promise<Record<string, unknown>> {
  try {
    const project = JSON.parse(await readFile(join(directory, 'project.json'), 'utf8')) as unknown
    if (!isRecord(project)) throw httpError('저장된 프로젝트 파일 형식이 올바르지 않습니다.', 500)
    return project
  } catch (error) {
    if (isRecord(error) && error.code === 'ENOENT') throw httpError('프로젝트를 찾을 수 없습니다.', 404)
    throw error
  }
}

// Checked inside the per-project queue, immediately before changing the file.
// Old clients without a revision can still import/create version 1 projects.
function requireCurrentRevision(request: IncomingMessage, project: Record<string, unknown>) {
  const expected = request.headers['x-project-revision']
  if (expected === undefined) return
  if (project.version !== 1 || expected !== (project.updatedAt || 'legacy')) {
    request.resume()
    throw httpError('저장본이 다른 곳에서 변경되었거나 삭제됐습니다. 현재 편집본을 JSON으로 내보낸 뒤 새로고침해 주세요.', 409)
  }
}

function nextRevision(project: Record<string, unknown>) {
  const previous = typeof project.updatedAt === 'string' ? Date.parse(project.updatedAt) : NaN
  return new Date(Number.isFinite(previous) ? Math.max(Date.now(), previous + 1) : Date.now()).toISOString()
}

async function writeProjectFile(directory: string, project: Record<string, unknown>) {
  await mkdir(directory, { recursive: true })
  const temporary = join(directory, `.project-${randomUUID()}.tmp`)
  try {
    await writeFile(temporary, JSON.stringify(project), { encoding: 'utf8', flag: 'wx', flush: true })
    await rename(temporary, join(directory, 'project.json'))
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

async function writeAudioBody(request: IncomingMessage, temporary: string) {
  const handle = await open(temporary, 'wx', 0o600)
  let bytes = 0
  try {
    for await (const chunk of request) {
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      bytes += data.length
      if (bytes > MAX_BGM_BYTES) throw httpError('BGM 파일은 250MB를 초과할 수 없습니다.', 413)
      await handle.writeFile(data)
    }
    await handle.sync()
  } finally {
    await handle.close()
  }
  if (bytes === 0) throw httpError('빈 오디오 파일은 저장할 수 없습니다.', 400)
}

async function handleStorageApi(request: IncomingMessage, response: ServerResponse, next: Connect.NextFunction) {
  let url: URL
  try {
    url = new URL(request.url ?? '/', 'http://localhost')
  } catch {
    sendJson(response, 400, { error: '요청 URL이 올바르지 않습니다.' })
    return
  }

  if (url.pathname !== '/api/storage/projects' && !url.pathname.startsWith('/api/storage/projects/')) {
    next()
    return
  }
  const user = url.searchParams.get('user') ?? ''
  if (!validSegment(user)) {
    sendJson(response, 400, { error: '사용자 이름은 영문/한글/숫자/밑줄/하이픈으로 입력해 주세요.' })
    return
  }

  try {
    if (url.pathname === '/api/storage/projects') {
      if (request.method !== 'GET') {
        sendJson(response, 405, { error: 'GET 요청만 허용됩니다.' })
        return
      }
      const projectsRoot = resolve(STORAGE_ROOT, user, 'projects')
      let entries
      try { entries = await readdir(projectsRoot, { withFileTypes: true }) }
      catch (error) {
        if (isRecord(error) && error.code === 'ENOENT') { sendJson(response, 200, { projects: [] }); return }
        throw error
      }
      const projects: Array<{ id: string; title: string; updatedAt: string; hasBgm: boolean; bgmName: string }> = []
      for (const entry of entries) {
        if (!entry.isDirectory() || !validSegment(entry.name)) continue
        const directory = projectDirectory(user, entry.name).directory
        try {
          const project = await readProjectFile(directory)
          const projectStat = await stat(join(directory, 'project.json'))
          const bgmFile = isAudioFilename(project.bgmFile) ? project.bgmFile : ''
          let hasBgm = false
          if (bgmFile) {
            try { await stat(join(directory, bgmFile)); hasBgm = true }
            catch (error) { if (!isRecord(error) || error.code !== 'ENOENT') throw error }
          }
          projects.push({
            id: entry.name,
            title: typeof project.title === 'string' ? project.title : 'Untitled',
            updatedAt: projectStat.mtime.toISOString(),
            hasBgm,
            bgmName: hasBgm && typeof project.bgmName === 'string' ? project.bgmName : '',
          })
        } catch (error) {
          if (!isRecord(error) || error.status !== 404) throw error
        }
      }
      projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      sendJson(response, 200, { projects })
      return
    }

    const match = url.pathname.match(/^\/api\/storage\/projects\/([^/]+)(\/bgm)?$/)
    if (!match) {
      sendJson(response, 404, { error: '저장 API 경로를 찾을 수 없습니다.' })
      return
    }
    let projectId: string
    try { projectId = decodeURIComponent(match[1]) }
    catch { sendJson(response, 400, { error: '프로젝트 ID가 올바르지 않습니다.' }); return }
    if (!validSegment(projectId)) {
      sendJson(response, 400, { error: '프로젝트 ID 형식이 올바르지 않습니다.' })
      return
    }
    const { directory } = projectDirectory(user, projectId)
    const isBgmRoute = match[2] === '/bgm'

    await storageRequests.run(directory, async () => {
      if (isBgmRoute && request.method === 'POST') {
        const project = await readProjectFile(directory)
        requireCurrentRevision(request, project)
        const originalName = url.searchParams.get('filename') ?? ''
        const extension = extname(basename(originalName)).toLowerCase()
        if (!AUDIO_EXTENSIONS.has(extension)) throw httpError('지원하는 오디오 형식은 MP3, OGG, WAV, M4A, WEBM, OPUS입니다.', 415)
        const safeName = basename(originalName).split('')
          .filter(character => {
            const code = character.charCodeAt(0)
            return code >= 32 && code !== 127
          }).join('').slice(0, 180) || `bgm${extension}`
        // The JSON rename is the commit point. Never overwrite a live track
        // before the project points to a complete replacement.
        const bgmFile = `bgm-${randomUUID().replaceAll('-', '')}${extension}`
        const audioPath = join(directory, bgmFile)
        let updatedAt: string
        try {
          await writeAudioBody(request, audioPath)
          updatedAt = nextRevision(project)
          await writeProjectFile(directory, { ...project, bgmFile, bgmName: safeName, updatedAt })
        } catch (error) {
          if (!isRecord(error) || error.code !== 'EEXIST') await rm(audioPath, { force: true })
          throw error
        }
        if (isAudioFilename(project.bgmFile)) {
          await rm(join(directory, project.bgmFile), { force: true })
            .catch(error => console.warn('[storage-api] 이전 BGM 정리 실패', error))
        }
        sendJson(response, 200, { bgmFile, bgmName: safeName, updatedAt })
        return
      }

      if (isBgmRoute && request.method === 'GET') {
        const project = await readProjectFile(directory)
        if (!isAudioFilename(project.bgmFile)) throw httpError('저장된 BGM이 없습니다.', 404)
        const file = join(directory, project.bgmFile)
        const handle = await open(file, 'r').catch(error => {
          if (isRecord(error) && error.code === 'ENOENT') throw httpError('저장된 BGM이 없습니다.', 404)
          throw error
        })
        const stream = handle.createReadStream()
        stream.on('error', error => {
          if (!response.headersSent) sendJson(response, isRecord(error) && error.code === 'ENOENT' ? 404 : 500, { error: 'BGM 파일을 읽을 수 없습니다.' })
          else response.destroy(error)
        })
        response.statusCode = 200
        response.setHeader('Content-Type', AUDIO_CONTENT_TYPES[extname(file)])
        response.setHeader('Cache-Control', 'no-store')
        response.once('close', () => stream.destroy())
        stream.pipe(response)
        return
      }

      if (isBgmRoute) {
        sendJson(response, 405, { error: 'BGM에는 GET 또는 POST 요청만 허용됩니다.' })
        return
      }
      if (request.method === 'GET') {
        response.setHeader('Cache-Control', 'no-store')
        sendJson(response, 200, await readProjectFile(directory))
        return
      }
      if (request.method === 'PUT') {
        const value = await readJson(request, MAX_PROJECT_BYTES)
        if (!isRecord(value) || value.version !== 1 || typeof value.title !== 'string' ||
            typeof value.bpm !== 'number' || !Number.isFinite(value.bpm) || value.bpm <= 0 ||
            !Array.isArray(value.markers) || value.markers.length === 0 || value.fps !== 50 ||
            value.width !== 800 || value.height !== 608) {
          throw httpError('TimelineProject 형식이 올바르지 않습니다.', 400)
        }
        if ((value.blueprints !== undefined && !Array.isArray(value.blueprints)) ||
            (value.emitterDefs !== undefined && !Array.isArray(value.emitterDefs)) ||
            (value.concept !== undefined && !isRecord(value.concept)) ||
            (value.spriteMasks !== undefined && !isRecord(value.spriteMasks))) {
          throw httpError('통합 프로젝트의 오브젝트, 컨셉 또는 스프라이트 데이터 형식이 올바르지 않습니다.', 400)
        }
        try { validateProject(value) }
        catch (error) {
          throw httpError(error instanceof Error ? error.message : 'TimelineProject 형식이 올바르지 않습니다.', 400)
        }
        let previous: Record<string, unknown> = {}
        try { previous = await readProjectFile(directory) }
        catch (error) { if (!isRecord(error) || error.status !== 404) throw error }
        requireCurrentRevision(request, previous)
        const project = { ...value }
        // Audio belongs to the dedicated upload route. A stale autosave or
        // imported timeline must not restore an old or nonexistent filename.
        delete project.bgmFile
        delete project.bgmName
        if (isAudioFilename(previous.bgmFile)) {
          project.bgmFile = previous.bgmFile
          if (typeof previous.bgmName === 'string') project.bgmName = previous.bgmName
        }
        project.updatedAt = nextRevision(previous)
        await writeProjectFile(directory, project)
        sendJson(response, 200, { id: projectId, updatedAt: project.updatedAt })
        return
      }
      if (request.method === 'DELETE') {
        requireCurrentRevision(request, await readProjectFile(directory))
        await rm(directory, { recursive: true, force: false })
        sendJson(response, 200, { deleted: projectId })
        return
      }
      sendJson(response, 405, { error: '프로젝트에는 GET, PUT 또는 DELETE 요청만 허용됩니다.' })
    })
  } catch (error) {
    const status = isRecord(error) && typeof error.status === 'number' ? error.status : 500
    if (status >= 500) console.error('[storage-api]', error)
    sendJson(response, status, { error: error instanceof Error ? error.message : '저장 요청에 실패했습니다.' })
  }
}

function geminiApiMiddleware(env: Record<string, string>): Connect.NextHandleFunction {
  return async (request, response, next) => {
    const path = request.url?.split('?')[0]
    if (path === '/api/storage/backgrounds' || path?.startsWith('/api/storage/backgrounds/')) {
      await handleBackgroundStorageApi(request, response, next)
      return
    }
    if (path?.startsWith('/api/storage/')) {
      await handleStorageApi(request, response, next)
      return
    }
    if (path !== '/api/gemini/status' && path !== '/api/gemini/chat' && path !== '/api/gemini/listen-concept') {
      next()
      return
    }

    if (path === '/api/gemini/status') {
      if (request.method !== 'GET') {
        sendJson(response, 405, { error: 'GET 요청만 허용됩니다.' })
        return
      }
      sendJson(response, 200, {
        hasServerKey: Boolean(env.GEMINI_API_KEY),
        simpleModel: env.GEMINI_SIMPLE_MODEL || DEFAULT_MODEL,
        compactModel: env.GEMINI_COMPACT_MODEL || DEFAULT_MODEL,
      })
      return
    }

    if (request.method !== 'POST') {
      sendJson(response, 405, { error: 'POST 요청만 허용됩니다.' })
      return
    }

    try {
      const now = Date.now()
      const address = request.socket.remoteAddress ?? 'unknown'
      let window = requestWindows.get(address)
      if (!window && requestWindows.size >= 1_000) {
        for (const [client, entry] of requestWindows) {
          if (now - entry.startedAt >= 60_000) requestWindows.delete(client)
        }
        if (requestWindows.size >= 1_000) {
          sendJson(response, 429, { error: '서버 요청 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.' })
          return
        }
      }
      if (!window || now - window.startedAt >= 60_000) {
        window = { startedAt: now, count: 0 }
        requestWindows.set(address, window)
      }
      if (window.count >= CHAT_REQUESTS_PER_MINUTE) {
        sendJson(response, 429, { error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' })
        return
      }
      window.count++

      const body = await readJson(request, MAX_GEMINI_BODY_BYTES) as Partial<GeminiRequest> & Record<string, unknown>

      if (path === '/api/gemini/listen-concept') {
        if (!isRecord(body) || typeof body.musicSummary !== 'object' ||
            (body.user !== undefined && typeof body.user !== 'string') ||
            (body.projectId !== undefined && typeof body.projectId !== 'string') ||
            (body.audioBase64 !== undefined && typeof body.audioBase64 !== 'string') ||
            (body.audioMimeType !== undefined && typeof body.audioMimeType !== 'string') ||
            (body.userHint !== undefined && typeof body.userHint !== 'string')) {
          sendJson(response, 400, { error: '음원 감상 요청 형식이 올바르지 않습니다.' })
          return
        }
        const apiKey = env.GEMINI_API_KEY
        if (!apiKey?.trim()) {
          sendJson(response, 401, { error: '서버 키가 필요합니다. .env에 GEMINI_API_KEY를 설정해 주세요.' })
          return
        }
        const user = body.user
        const projectId = body.projectId
        let audioData: Buffer | null = null
        let audioMimeType = typeof body.audioMimeType === 'string' ? body.audioMimeType : 'audio/mpeg'
        let audioExtension = ''
        if (typeof user === 'string' && validSegment(user) && typeof projectId === 'string' &&
            validSegment(projectId)) {
          try {
            const directory = projectDirectory(user, projectId).directory
            const storedAudio = await storageRequests.run(directory, async () => {
              const storedProject = await readProjectFile(directory)
              if (!isAudioFilename(storedProject.bgmFile)) return null
              const storedPath = join(directory, storedProject.bgmFile)
              return { data: await readFile(storedPath), extension: extname(storedPath).toLowerCase() }
            })
            if (storedAudio) {
              audioData = storedAudio.data
              audioExtension = storedAudio.extension
              audioMimeType = AUDIO_CONTENT_TYPES[audioExtension] ?? audioMimeType
            }
          } catch (error) {
            if (!isRecord(error) || (Number(error.status) !== 404 && error.code !== 'ENOENT')) throw error
          }
        }
        if (!audioData && typeof body.audioBase64 === 'string') {
          const encoded = body.audioBase64.replace(/^data:[^;]+;base64,/, '')
          if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 === 1) {
            throw httpError('전달된 음원 데이터가 올바른 base64가 아닙니다.', 400)
          }
          audioData = Buffer.from(encoded, 'base64')
          audioExtension = extname(typeof body.audioFileName === 'string' ? body.audioFileName : '').toLowerCase()
        }
        if (!audioData?.length) throw httpError('현재 프로젝트에 저장된 음원이나 전달된 오디오가 없습니다.', 400)
        const maxInlineBytes = 15 * 1024 * 1024
        let temporaryDirectory: string | undefined
        try {
          const shouldConvert = audioData.length > 4 * 1024 * 1024 ||
            audioExtension === '.wav' || audioMimeType.toLowerCase().includes('wav') ||
            audioMimeType.toLowerCase().includes('pcm')
          if (shouldConvert) {
            temporaryDirectory = await mkdtemp(join(tmpdir(), 'avoidance-concept-'))
            const inputPath = join(temporaryDirectory, `source${audioExtension || '.audio'}`)
            const outputPath = join(temporaryDirectory, 'listening.mp3')
            await writeFile(inputPath, audioData, { flag: 'wx' })
            try {
              await execFile(process.env.FFMPEG_PATH || 'ffmpeg', [
                '-y', '-i', inputPath, '-vn', '-ac', '1', '-b:a', '64k', outputPath,
              ], { timeout: 120000, windowsHide: true })
              audioData = await readFile(outputPath)
              audioMimeType = 'audio/mpeg'
            } catch (error) {
              const missingFfmpeg = isRecord(error) && error.code === 'ENOENT'
              if (!missingFfmpeg) throw new Error(`ffmpeg 오디오 경량 변환에 실패했습니다: ${error instanceof Error ? error.message : String(error)}`)
              if (audioData.length > maxInlineBytes) throw new Error('ffmpeg를 찾을 수 없고 원본 음원이 15MB를 초과해 전송할 수 없습니다.')
            }
          }
          if (audioData.length > maxInlineBytes) {
            throw httpError('Gemini 인라인 오디오는 15MB 이하만 전송할 수 있습니다.', 413)
          }
          const prompt = [
            '첨부된 실제 음원을 직접 듣고 한국어로 답하세요. musicSummary는 보조 정보이며, 음원에서 직접 들은 사실과 추측을 구분하세요.',
            '먼저 악기 구성, 리듬/질감, 감정선의 전개, 클라이맥스 지점을 짚는 짧은 실제 청취 감상평을 작성하세요.',
            '이어서 서로 결이 다른 A/B/C 세 가지 탄막 게임 컨셉 시안을 제안하세요. 각 안에 테마 제목, 구체적인 Hex 색상 팔레트, 주력 탄종(cherry/bullet/orb/needle/star/block), 금지 규칙, 하이라이트 한 컷의 대략적 시각화, 에너지/무음 구간을 반영한 장면 흐름을 포함하세요.',
            '장면 흐름에는 각 장면의 대략적 시작·끝 시간, 플레이어 회피 동선, 반복/변주할 탄막 모티프를 함께 적으세요. 세 시안의 테마와 색감은 서로 명확히 다르게 하고, 듣지 못한 악기나 구조를 단정하지 마세요.',
            `musicSummary: ${JSON.stringify(body.musicSummary)}`,
            ...(typeof body.userHint === 'string' ? [`사용자 요청: ${body.userHint}`] : []),
          ].join('\n')
          const ai = new GoogleGenAI({ apiKey })
          const result = await ai.models.generateContent({
            model: env.GEMINI_SIMPLE_MODEL || DEFAULT_MODEL,
            contents: [{
              role: 'user',
              parts: [
                { text: prompt },
                { inlineData: { mimeType: audioMimeType, data: audioData.toString('base64') } },
              ],
            }],
          })
          const text = result.candidates?.[0]?.content?.parts?.map(part => part.text ?? '').filter(Boolean).join('\n').trim()
          if (!text) throw new Error('Gemini가 음원 감상 제안을 반환하지 않았습니다.')
          sendJson(response, 200, { text, usageMetadata: result.usageMetadata ?? null })
        } finally {
          if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true })
        }
        return
      }

      if (!body || (typeof body.contents !== 'string' && !Array.isArray(body.contents)) ||
          (body.mode !== 'simple' && body.mode !== 'compact') ||
          (body.systemInstruction !== undefined && typeof body.systemInstruction !== 'string') ||
          (body.tools !== undefined && !Array.isArray(body.tools)) ||
          (body.clientApiKey !== undefined && typeof body.clientApiKey !== 'string')) {
        sendJson(response, 400, { error: 'Gemini 요청 형식이 올바르지 않습니다.' })
        return
      }

      const apiKey = env.GEMINI_API_KEY || body.clientApiKey
      if (!apiKey?.trim()) {
        sendJson(response, 401, { error: '서버 키 또는 개인 Gemini API 키가 필요합니다.' })
        return
      }
      const model = body.mode === 'simple'
        ? env.GEMINI_SIMPLE_MODEL || DEFAULT_MODEL
        : env.GEMINI_COMPACT_MODEL || DEFAULT_MODEL
      const ai = new GoogleGenAI({ apiKey })
      const result = await ai.models.generateContent({
        model,
        contents: body.contents as GenerateContentParameters['contents'],
        config: {
          ...(typeof body.systemInstruction === 'string' ? { systemInstruction: body.systemInstruction } : {}),
          ...(Array.isArray(body.tools) ? { tools: body.tools as NonNullable<GenerateContentParameters['config']>['tools'] } : {}),
        },
      })
      sendJson(response, 200, { candidates: result.candidates ?? [], usageMetadata: result.usageMetadata ?? null })
    } catch (error) {
      const status = typeof error === 'object' && error !== null && 'status' in error && typeof error.status === 'number' ? error.status : 502
      const message = error instanceof Error ? error.message : 'Gemini 요청에 실패했습니다.'
      sendJson(response, status, { error: message })
    }
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const api = geminiApiMiddleware(env)
  const geminiPlugin: Plugin = {
    name: 'avoidance-gemini-api',
    configureServer(server) {
      server.middlewares.use(api)
    },
    configurePreviewServer(server) {
      server.middlewares.use(api)
    },
  }

  return {
    plugins: [react(), geminiPlugin],
    preview: {
      host: '127.0.0.1',
      port: 4173,
      allowedHosts: ['avoidance.dengol.win'],
    },
  }
})
