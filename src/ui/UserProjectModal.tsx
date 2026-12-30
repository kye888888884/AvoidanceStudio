import { useState } from 'react'
import type { FormEvent } from 'react'
import type { GmlTemplate } from '../gml/defaults'
import type { StoredProject } from '../storage/ProjectStorage'
import './UserProjectModal.css'

interface UserProjectModalProps {
  mode: 'user' | 'projects'
  username: string | null
  activeProjectId: string | null
  projects: StoredProject[]
  required?: boolean
  onClose: () => void
  onStart: (username: string) => Promise<void>
  onCreate: (title: string, template: GmlTemplate) => Promise<void>
  onSelect: (projectId: string) => Promise<void>
  onDelete: (projectId: string) => Promise<void>
}

export function UserProjectModal({
  mode, username, activeProjectId, projects, required = false, onClose, onStart, onCreate, onSelect, onDelete,
}: UserProjectModalProps) {
  const [name, setName] = useState(username ?? '')
  const [title, setTitle] = useState('')
  const [template,setTemplate] = useState<GmlTemplate>('blank')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submitUser = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true); setError('')
    try { await onStart(name.trim()) }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setBusy(false) }
  }
  const createProject = async (event: FormEvent) => {
    event.preventDefault()
    if (!title.trim()) { setError('프로젝트 이름을 입력해 주세요.'); return }
    setBusy(true); setError('')
    try { await onCreate(title.trim(),template); setTitle('') }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setBusy(false) }
  }
  const selectProject = async (projectId: string) => {
    setBusy(true); setError('')
    try { await onSelect(projectId) }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setBusy(false) }
  }
  const deleteProject = async (projectId: string) => {
    if (!window.confirm('이 프로젝트와 저장된 BGM을 삭제할까요?')) return
    setBusy(true); setError('')
    try { await onDelete(projectId) }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setBusy(false) }
  }

  return <div className="user-project-overlay" role="presentation" onMouseDown={event => {
    if (event.target === event.currentTarget && !required && !busy) onClose()
  }}>
    <section className="user-project-modal" role="dialog" aria-modal="true" aria-labelledby="user-project-title">
      {!required && <button className="user-project-close" disabled={busy} aria-label="닫기" onClick={onClose}>×</button>}
      {mode === 'user' ? <>
        <div className="user-project-icon">👤</div>
        <span className="user-project-eyebrow">AVOIDANCE STUDIO</span>
        <h2 id="user-project-title">작업자 이름을 입력하세요</h2>
        <p>이름별로 프로젝트와 BGM이 브라우저에서 실행 중인 서버에 저장됩니다.</p>
        <form onSubmit={event => void submitUser(event)}>
          <label>작업자 이름<input autoFocus autoComplete="off" maxLength={64} value={name} onChange={event => setName(event.target.value)} placeholder="예: kid" /></label>
          {error && <div className="user-project-error" role="alert">{error}</div>}
          <button type="submit" className="user-project-primary" disabled={busy || !name.trim()}>{busy ? '불러오는 중…' : '시작하기'}</button>
        </form>
      </> : <>
        <span className="user-project-eyebrow">PROJECT LIBRARY · {username}</span>
        <h2 id="user-project-title">프로젝트 선택</h2>
        <form className="new-project-form" onSubmit={event => void createProject(event)}>
          <input aria-label="새 프로젝트 이름" maxLength={80} value={title} onChange={event => setTitle(event.target.value)} placeholder="새 프로젝트 이름" />
          <select aria-label="시작 템플릿" disabled={busy} value={template}
            onChange={event => setTemplate(event.target.value === 'example' ? 'example' : 'blank')}>
            <option value="blank">빈 GML 패턴</option>
            <option value="example">원형 탄막 예제</option>
          </select>
          <button className="user-project-primary" type="submit" disabled={busy || !title.trim()}>＋ 새 프로젝트</button>
        </form>
        <div className="stored-project-list">
          {!projects.length && <div className="stored-project-empty">저장된 프로젝트가 없습니다. 새 프로젝트를 만들어 시작하세요.</div>}
          {projects.map(project => <article className={`stored-project ${project.id === activeProjectId ? 'active' : ''}`} key={project.id}>
            <button className="stored-project-main" onClick={() => void selectProject(project.id)} disabled={busy}>
              <strong>{project.title}</strong>
              <span>{new Date(project.updatedAt).toLocaleString()} {project.hasBgm ? `· ♪ ${project.bgmName}` : '· BGM 없음'}</span>
            </button>
            <button className="stored-project-delete" onClick={() => void deleteProject(project.id)} disabled={busy} aria-label={`${project.title} 삭제`}>삭제</button>
          </article>)}
        </div>
        {error && <div className="user-project-error" role="alert">{error}</div>}
        <button className="user-project-secondary" onClick={onClose} disabled={busy}>닫기</button>
      </>}
    </section>
  </div>
}
