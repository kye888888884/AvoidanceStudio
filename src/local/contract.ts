import type { ReactNode } from 'react'
import type { TimelineProject } from '../types/timeline'

export interface LocalEditor {
  initial: TimelineProject
  save: (project: TimelineProject) => Promise<void>
  toolbar: (project: TimelineProject) => ReactNode
}
export interface Opened {
  file: string
  revision: string
  session: string
  project: TimelineProject
  warnings: string[]
}
export interface LocalStatus { initial?: string; recent: string[]; projects: string }
export interface Saved { revision: string; paths: string[]; backup?: string }
export type OpenRequest = { drop:import('../types/local').DroppedFile } | { path: string } | { browse: true } | { create: 'example' | 'blank' }
export const localToken = document.querySelector<HTMLMetaElement>('meta[name="avoidance-local"]')?.content

export async function request<T>(path: string, data?: object, keepalive = false): Promise<T> {
  if (!localToken || !['localhost','127.0.0.1'].includes(location.hostname)) throw new Error('로컬 런처에서 실행해 주세요.')
  const response = await fetch('/local/' + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { 'x-avoidance-local':localToken, 'Content-Type':'application/json' },
    cache:'no-store', keepalive,
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || '로컬 서버 요청에 실패했습니다.')
  return result
}
