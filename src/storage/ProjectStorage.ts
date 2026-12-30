import { migrateLegacyProject, validateProject, type TimelineProject } from '../types/timeline'
import { readPreference, writePreference } from './preferences'
import { StorageQueue } from './StorageQueue'

const projectRequests = new StorageQueue()
const revisions = new Map<string, string>()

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
    if (!globalThis.localStorage) return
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

const emitterFields = [
  'id', 'name', 'enabled', 'spawnBlueprintId', 'bulletBlueprintId', 'startDelayTicks',
  'mode', 'intervalTicks', 'count', 'speed', 'angleDeg', 'angleStepDeg', 'spreadDeg',
  'speedPerBullet', 'bulletTag',
  'coordinateLayoutId', 'layoutSpeedMode', 'arrivalTicks', 'isCircular',
  'attachRotateSpeedDeg', 'spawnAtPlayer', 'aimAtPlayer', 'spawnRadius', 'spawnDirectionDeg', 'attachToParent',
  'emitCount', 'emitOnDespawn',
  'spawnZoneMode', 'spawnZones',
  'spawnZonesEnabled',
] as const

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
  const result: Record<string, unknown> = Object.create(null)
  for (const [key, item] of Object.entries(value)) {
    const safe = jsonSafe(item, seen)
    if (safe !== undefined) result[key] = safe
  }
  seen.delete(value)
  return result
}

export function sanitizeProjectForSave(project: TimelineProject): TimelineProject {
  // Strip runtime objects *before* the migration's JSON copy. Preserve legacy
  // segments until migration has converted them to layouts and spawn events.
  const fields: Array<keyof TimelineProject | 'blockSegments'> = [
    'version', 'mode', 'gml', 'title', 'bpm', 'beatOffsetSec', 'fps', 'width', 'height', 'seed', 'markers', 'blueprints',
    'blockSegments',
    'blockLayouts', 'coordinateLayouts', 'emitterDefs', 'concept', 'spriteMasks', 'bgmFile', 'bgmName', 'updatedAt',
  ]
  const source = project as unknown as Record<string, unknown>
  const safe: Record<string, unknown> = {}
  const seen = new WeakSet<object>([project])
  for (const field of fields) {
    const value = jsonSafe(source[field], seen)
    if (value !== undefined) safe[field] = value
  }
  const clean = migrateLegacyProject(safe)
  for (const marker of clean.markers) {
    const markerRecord = marker as typeof marker & { offsetSec?: unknown; delaySec?: unknown }
    delete markerRecord.offsetSec
    delete markerRecord.delaySec
  }
  for (const blueprint of clean.blueprints ?? []) {
    for (const emitter of blueprint.emitters ?? []) {
      const raw = emitter as unknown as Record<string, unknown>
      for (const key of Object.keys(raw)) {
        if (raw[key] === undefined || !emitterFields.includes(key as typeof emitterFields[number])) delete raw[key]
      }
    }
  }
  if (clean.blueprints === undefined) delete clean.blueprints
  validateProject(clean)
  return clean
}

function assertSegment(value: string, label: string) {
  if (!validSegment.test(value)) throw new Error(`${label}은 영문/한글/숫자/밑줄/하이픈만 사용할 수 있습니다.`)
}

function projectUrl(username: string, projectId: string, suffix = '') {
  assertSegment(username, '사용자 이름')
  assertSegment(projectId, '프로젝트 ID')
  return `/api/storage/projects/${encodeURIComponent(projectId)}${suffix}?user=${encodeURIComponent(username)}`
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

// Read the revision when the queued operation starts, so a pending write uses
// the previous write's committed revision. Each tab tracks its own last read.
async function writeRevision<T extends { updatedAt: string }>(key: string, url: string, init: RequestInit) {
  const headers = new Headers(init.headers)
  const revision = revisions.get(key)
  if (revision) headers.set('X-Project-Revision', revision)
  const result = await requestJson<T>(url, { ...init, headers })
  revisions.set(key, result.updatedAt)
  return result
}

export const ProjectStorage = {
  getUsername() {
    return readPreference(USER_KEY)
  },
  setUsername(username: string) {
    assertSegment(username, '사용자 이름')
    writePreference(USER_KEY, username)
  },
  getActiveProjectId() {
    return readPreference(ACTIVE_PROJECT_KEY)
  },
  setActiveProjectId(projectId: string) {
    assertSegment(projectId, '프로젝트 ID')
    writePreference(ACTIVE_PROJECT_KEY, projectId)
  },
  clearActiveProjectId() {
    writePreference(ACTIVE_PROJECT_KEY, null)
  },
  async listProjects(username: string) {
    assertSegment(username, '사용자 이름')
    const result = await requestJson<{ projects: StoredProject[] }>(`/api/storage/projects?user=${encodeURIComponent(username)}`)
    return result.projects
  },
  async loadProject(username: string, projectId: string) {
    const url = projectUrl(username, projectId)
    return projectRequests.run(url, async () => {
      const project = await requestJson<TimelineProject & { tempoMap?: unknown }>(url)
      delete project.tempoMap
      const loaded = migrateLegacyProject(project)
      validateProject(loaded)
      revisions.set(url, loaded.updatedAt || 'legacy')
      return loaded
    })
  },
  async saveProject(username: string, projectId: string, project: TimelineProject) {
    const url = projectUrl(username, projectId)
    const body = JSON.stringify(sanitizeProjectForSave(project))
    return projectRequests.run(url, () => writeRevision<SaveProjectResponse>(url, url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body,
    }), body)
  },
  async deleteProject(username: string, projectId: string) {
    const url = projectUrl(username, projectId)
    return projectRequests.run(url, async () => {
      const revision = revisions.get(url)
      const deleted = await requestJson<{ deleted: string }>(url, {
        method: 'DELETE',
        headers: revision ? { 'X-Project-Revision': revision } : {},
      })
      revisions.delete(url)
      return deleted
    })
  },
  async saveBgm(username: string, projectId: string, audio: Blob, filename: string) {
    const url = projectUrl(username, projectId, '/bgm')
    const key = projectUrl(username, projectId)
    return projectRequests.run(key, () => writeRevision<SaveBgmResponse>(key, `${url}&filename=${encodeURIComponent(filename)}`, {
      method: 'POST',
      headers: { 'Content-Type': audio.type || 'application/octet-stream' },
      body: audio,
    }))
  },
  async loadBgm(username: string, projectId: string, signal?: AbortSignal) {
    const url = projectUrl(username, projectId, '/bgm')
    const response = await projectRequests.run(projectUrl(username, projectId), () => fetch(url, { signal }))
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
