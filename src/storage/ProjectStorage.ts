import { sanitizeLegacyProjectFields, validateProject, type TimelineProject } from '../types/timeline'

export interface StoredProject {
  id: string
  title: string
  updatedAt: string
  hasBgm: boolean
  bgmName: string
}

interface SaveProjectResponse {
  id: string
  updatedAt: string
}

interface SaveBgmResponse {
  bgmFile: string
  bgmName: string
  updatedAt: string
}

const USER_KEY = 'avoidance-studio.username'
const ACTIVE_PROJECT_KEY = 'avoidance-studio.activeProjectId'
const SCHEMA_VERSION_KEY = 'avoidance-studio.project-schema-version'
const PROJECT_SCHEMA_VERSION = '2'
const validSegment = /^[\p{L}\p{N}_-]{1,64}$/u

function resetOutdatedProjectCache() {
  try {
    if (localStorage.getItem(SCHEMA_VERSION_KEY) === PROJECT_SCHEMA_VERSION) return
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const key = localStorage.key(index)
      if (key && (/^avoidance-studio\.(?:project|draft)(?:\.|$)/i.test(key) || key === ACTIVE_PROJECT_KEY)) {
        localStorage.removeItem(key)
      }
    }
    localStorage.setItem(SCHEMA_VERSION_KEY, PROJECT_SCHEMA_VERSION)
  } catch (error) {
    console.warn('프로젝트 로컬 캐시 버전을 초기화하지 못했습니다.', error)
  }
}

resetOutdatedProjectCache()

function jsonSafe(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (Array.isArray(value)) {
    if (seen.has(value)) return undefined
    seen.add(value)
    const result = value.map(item => jsonSafe(item, seen) ?? null)
    seen.delete(value)
    return result
  }
  if (typeof value !== 'object') return undefined
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return undefined
  if (seen.has(value)) return undefined
  seen.add(value)
  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    const safe = jsonSafe(item, seen)
    if (safe !== undefined) result[key] = safe
  }
  seen.delete(value)
  return result
}

export function sanitizeProjectForSave(project: TimelineProject): TimelineProject {
  project = sanitizeLegacyProjectFields(project)
  const fields: Array<keyof TimelineProject> = [
    'version', 'title', 'bpm', 'fps', 'width', 'height', 'seed', 'markers', 'blueprints',
    'blockSegments', 'emitterDefs', 'concept', 'spriteMasks', 'bgmFile', 'bgmName', 'updatedAt',
  ]
  const source = project as unknown as Record<string, unknown>
  const clean: Record<string, unknown> = {}
  for (const field of fields) {
    const value = jsonSafe(source[field])
    if (value !== undefined) clean[field] = value
  }
  validateProject(clean)
  return clean as unknown as TimelineProject
}

function assertSegment(value: string, label: string) {
  if (!validSegment.test(value)) throw new Error(`${label}은 영문/한글/숫자/밑줄/하이픈만 사용할 수 있습니다.`)
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  let result: unknown
  try { result = await response.json() }
  catch { throw new Error(`저장 서버가 올바른 JSON 응답을 반환하지 않았습니다 (HTTP ${response.status}).`) }
  if (!response.ok) {
    const message = typeof result === 'object' && result !== null && 'error' in result && typeof result.error === 'string'
      ? result.error
      : `저장 요청에 실패했습니다 (${response.status}).`
    throw new Error(`HTTP ${response.status}: ${message}`)
  }
  return result as T
}

export const ProjectStorage = {
  getUsername() {
    try { return localStorage.getItem(USER_KEY) }
    catch { return null }
  },
  setUsername(username: string) {
    assertSegment(username, '사용자 이름')
    localStorage.setItem(USER_KEY, username)
  },
  getActiveProjectId() {
    try { return localStorage.getItem(ACTIVE_PROJECT_KEY) }
    catch { return null }
  },
  setActiveProjectId(projectId: string) {
    assertSegment(projectId, '프로젝트 ID')
    localStorage.setItem(ACTIVE_PROJECT_KEY, projectId)
  },
  clearActiveProjectId() {
    localStorage.removeItem(ACTIVE_PROJECT_KEY)
  },
  async listProjects(username: string) {
    assertSegment(username, '사용자 이름')
    const result = await requestJson<{ projects: StoredProject[] }>(`/api/storage/projects?user=${encodeURIComponent(username)}`)
    return result.projects
  },
  async loadProject(username: string, projectId: string) {
    assertSegment(username, '사용자 이름')
    assertSegment(projectId, '프로젝트 ID')
    const project = await requestJson<TimelineProject & { tempoMap?: unknown }>(`/api/storage/projects/${encodeURIComponent(projectId)}?user=${encodeURIComponent(username)}`)
    delete project.tempoMap
    return project
  },
  async saveProject(username: string, projectId: string, project: TimelineProject) {
    assertSegment(username, '사용자 이름')
    assertSegment(projectId, '프로젝트 ID')
    return requestJson<SaveProjectResponse>(`/api/storage/projects/${encodeURIComponent(projectId)}?user=${encodeURIComponent(username)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sanitizeProjectForSave(project)),
    })
  },
  async deleteProject(username: string, projectId: string) {
    assertSegment(username, '사용자 이름')
    assertSegment(projectId, '프로젝트 ID')
    return requestJson<{ deleted: string }>(`/api/storage/projects/${encodeURIComponent(projectId)}?user=${encodeURIComponent(username)}`, { method: 'DELETE' })
  },
  async saveBgm(username: string, projectId: string, audio: Blob, filename: string) {
    assertSegment(username, '사용자 이름')
    assertSegment(projectId, '프로젝트 ID')
    const query = new URLSearchParams({ user: username, filename })
    return requestJson<SaveBgmResponse>(`/api/storage/projects/${encodeURIComponent(projectId)}/bgm?${query}`, {
      method: 'POST',
      headers: { 'Content-Type': audio.type || 'application/octet-stream' },
      body: audio,
    })
  },
  async loadBgm(username: string, projectId: string, signal?: AbortSignal) {
    assertSegment(username, '사용자 이름')
    assertSegment(projectId, '프로젝트 ID')
    const response = await fetch(`/api/storage/projects/${encodeURIComponent(projectId)}/bgm?user=${encodeURIComponent(username)}`, { signal })
    if (!response.ok) {
      let message = `BGM을 불러오지 못했습니다 (${response.status}).`
      try {
        const result = await response.json() as { error?: string }
        if (result.error) message = result.error
      } catch {}
      throw new Error(message)
    }
    return response.blob()
  },
}
