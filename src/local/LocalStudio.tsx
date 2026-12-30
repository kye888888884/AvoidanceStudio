import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Check, ChevronRight, CircleAlert, Copy, FileCode2, FolderOpen, History,
  LoaderCircle, Monitor, Plus, RefreshCw, Save, Sparkles, X } from 'lucide-react'
import App from '../App'
import type { TimelineProject } from '../types/timeline'
import { selectLocalProject } from '../gml/load'
import { localToken, request } from './contract'
import type { LocalStatus, Opened, OpenRequest, Saved } from './contract'
import { describeDrop } from './drop'
import './LocalStudio.css'

const filename = (file: string) => file.split(/[\\/]/).pop()!
const sessionKey = 'avoidance-local-' + localToken
const message = (e: unknown) => e instanceof TypeError && e.message.includes('fetch')
  ? '런처 연결이 끊겼습니다. 실행 창을 확인해 주세요.' : e instanceof Error ? e.message : String(e)
const keyOf = (p: TimelineProject) => JSON.stringify([p.gml,p.bpm,p.beatOffsetSec,p.seed,p.markers])
const close = (s: Opened) => { void request('close',{ session:s.session },true).catch(() => {}) }
function storedPath() {
  try { return sessionStorage.getItem(sessionKey) } catch { return null }
}
function setPath(file: string) {
  try { sessionStorage.setItem(sessionKey,file) } catch { /* optional on reload */ }
}

interface HomeProps {
  status?: LocalStatus
  busy: boolean
  error: string
  open: (input: OpenRequest | DataTransfer) => void
  choices?: string[]
}
function Home({ status, busy, error, open, choices }: HomeProps) {
  const [path,setInput] = useState('')
  const [dragging,setDragging] = useState(false)
  const depth = useRef(0)
  return <main className="local-home"
    onDragEnter={e => {
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      depth.current++
      if (!busy) setDragging(true)
    }}
    onDragOver={e => {
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      if (!busy) setDragging(true)
      e.dataTransfer.dropEffect = busy ? 'none' : 'copy'
    }}
    onDragLeave={() => {
      depth.current = Math.max(0,depth.current - 1)
      if (!depth.current) setDragging(false)
    }}
    onDrop={e => {
      depth.current = 0
      setDragging(false)
      if (!e.dataTransfer.types.includes('Files') && !e.dataTransfer.files.length) return
      e.preventDefault()
      if (!busy) open(e.dataTransfer)
    }}>
    {dragging && <div className="local-drop"><FolderOpen size={42}/><strong>.yyp 파일을 놓아 열기</strong></div>}
    <header className="local-bar">
      <div className="brand"><div className="brand-icon">✳</div><strong>AVOIDANCE<span>STUDIO</span></strong></div>
      <span><Monitor size={14}/>{location.host}</span>
    </header>
    <div className="local-layout">
      <div className="local-welcome">
        <div className="local-kicker">GAMEMAKER &nbsp; / &nbsp; LOCAL</div>
        <h1>프로젝트 열기</h1>
        <p>.yyp 파일을 이 화면에 끌어다 놓거나 선택하세요.<br/>코드를 고치면 바로 미리 보고, <kbd>Ctrl</kbd> + <kbd>S</kbd>로 원본에 저장합니다.</p>
        <button className="local-open" disabled={busy || !status} onClick={() => open({browse:true})}>
          {busy ? <LoaderCircle className="local-spin" size={20}/> : <FolderOpen size={20}/>}
          {busy ? '프로젝트 여는 중…' : '.yyp 파일 선택'}<ArrowRight size={18}/>
        </button>
        <form onSubmit={e => { e.preventDefault(); if (path.trim()) open({path}) }}>
          <input aria-label="프로젝트 경로" placeholder="또는 .yyp 파일이나 폴더 경로 붙여넣기" value={path}
            onChange={e => setInput(e.target.value)} spellCheck={false} disabled={busy}/>
          <button aria-label="경로로 열기" disabled={!path.trim() || busy || !status}><ArrowRight size={16}/></button>
        </form>
        {choices && <div className="local-choices" role="status">
          {choices.length ? <>같은 파일이 여러 곳에 있습니다. 작업할 경로를 선택하세요.
            {choices.map(file => <button key={file} disabled={busy} onClick={() => open({path:file})}>{file}</button>)}
          </> : <>파일 위치를 확인할 수 없습니다. 위의 ‘.yyp 파일 선택’으로 직접 열거나 전체 경로를 입력하세요.</>}
        </div>}
        {error && <div role="alert" className="local-warning"><CircleAlert size={16}/>{error}
          {!status && <button onClick={() => location.reload()}>다시 연결</button>}</div>}
      </div>
      <section className="local-recent">
        <h2><History size={16}/> 최근 프로젝트</h2>
        {status?.recent.length ? <div className="local-list">
          {status.recent.map(file => <button key={file} disabled={busy} title={file} onClick={() => open({path:file})}>
            <FileCode2 size={18}/><span>{filename(file)}<small dir="rtl">{file}</small></span><ChevronRight size={16}/>
          </button>)}
        </div> : <div className="local-empty">아직 연 프로젝트가 없습니다.<br/>아래에서 YoYoYo 기반 프로젝트를 만들어 보세요.</div>}
        <h2>새 프로젝트</h2>
        <div className="local-new">
          <button disabled={busy || !status} onClick={() => open({ create:'blank' })}><Plus size={17}/>빈 프로젝트</button>
          <button disabled={busy || !status} onClick={() => open({ create:'example' })}><Sparkles size={16}/>탄막 예제</button>
        </div>
        <small className="local-destination" title={status?.projects}>새 폴더에 생성 · {status?.projects}</small>
      </section>
    </div>
    <footer>런처 창을 열어 두세요. 프로젝트 파일과 백업은 이 PC에 보관됩니다.</footer>
  </main>
}

interface EditorProps {
  opened: Opened
  busy: boolean
  error: string
  open: (input?: OpenRequest) => void
  dismiss: () => void
}
function Editor({ opened, busy, error, open, dismiss }: EditorProps) {
  const [saved,setSaved] = useState(() => keyOf(opened.project))
  const [result,setResult] = useState<Saved>()
  const [failure,setFailure] = useState('')
  const [changed,setChanged] = useState('')
  const [offline,setOffline] = useState('')
  const [saving,setSaving] = useState(false)
  const [details,setDetails] = useState(opened.warnings.length > 0)
  const lock = useRef(false)
  const revision = useRef(opened.revision)
  const save = useCallback(async (project: TimelineProject) => {
    if (lock.current || busy) return
    lock.current = true
    setSaving(true)
    setFailure('')
    try {
      const data = await request<Saved>('save', { session:opened.session, revision:revision.current, project })
      revision.current = data.revision
      setSaved(keyOf(project))
      setResult(data)
      setChanged('')
      setOffline('')
    } catch (e) {
      setFailure(message(e))
    } finally { setSaving(false); lock.current = false }
  },[opened,busy])
  useEffect(() => {
    const title = document.title
    document.title = filename(opened.file) + ' · Avoidance Studio'
    let active = true, pending = false
    const check = async () => {
      if (document.hidden || lock.current || pending) return
      pending = true
      const before = revision.current
      try {
        const data = await request<{path?:string; revision:string}>('changes?session=' + opened.session)
        if (!active || lock.current || revision.current !== before) return
        setChanged(data.path ?? (data.revision !== before ? '다른 창에서 저장됨' : ''))
        setOffline('')
      } catch (e) { if (active) setOffline(message(e)) }
      finally { pending = false }
    }
    const timer = window.setInterval(check,4000)
    const pagehide = (event: PageTransitionEvent) => { if (!event.persisted) close(opened) }
    window.addEventListener('focus',check)
    window.addEventListener('pagehide',pagehide)
    return () => {
      active = false
      document.title = title
      clearInterval(timer)
      window.removeEventListener('focus',check)
      window.removeEventListener('pagehide',pagehide)
    }
  },[opened])

  const problem = error || failure || offline || (changed ? '외부 변경을 감지했습니다. ' + changed : '')
  return <>
    <App local={{ initial:opened.project, save, toolbar:project => <LocalToolbar file={opened.file} project={project}
      saved={saved} save={save} saving={saving} busy={busy} open={open} result={result}
      problem={problem} onDetails={() => setDetails(!details)}/> }}/>
    {problem && <div className="local-banner" role="alert">
      <CircleAlert size={16}/><span>{problem}</span>
      <button disabled={busy || saving} onClick={() => setDetails(true)}>세부 정보</button>
      {(error || failure) && <button aria-label="알림 닫기" onClick={() => { setFailure(''); dismiss() }}><X size={15}/></button>}
    </div>}
    {details && <aside className="local-details" aria-label="로컬 파일 정보">
      <header>로컬 파일 정보<button aria-label="닫기" onClick={() => setDetails(false)}><X size={16}/></button></header>
      <p>{opened.file}</p>
      <button onClick={() => void navigator.clipboard.writeText(opened.file)}><Copy size={13}/> 경로 복사</button>
      {!!opened.warnings.length && <p>{opened.warnings.join('\n')}</p>}
      {result && <><h3>최근 저장 · {result.paths.length}개 파일</h3>
        <pre>{result.paths.join('\n') || '미리보기 설정만 저장했습니다.'}</pre>
        {result.backup && <><h3>수정 전 백업</h3><p>{result.backup}</p>
          <button onClick={() => void navigator.clipboard.writeText(result.backup!)}><Copy size={13}/> 백업 경로 복사</button></>}
      </>}
      <p>다른 편집기에서 파일을 변경했다면 필요한 코드를 복사한 뒤 ‘다시 읽기’를 누르세요.</p>
    </aside>}
  </>
}

function LocalToolbar({file, project, saved, save, saving, busy, open, result, problem, onDetails}: {
  file:string; project:TimelineProject; saved:string; save:(p:TimelineProject) => Promise<void>
  saving:boolean; busy:boolean; open:EditorProps['open']; result?:Saved; problem:string; onDetails:() => void
}) {
  const dirty = useMemo(() => keyOf(project) !== saved,[project,saved])
  const locked = saving || busy
  useEffect(() => {
    const warn = (e:BeforeUnloadEvent) => {
      if (!dirty && !saving) return
      e.preventDefault()
      e.returnValue = true
    }
    const hotkey = (e:KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.code !== 'KeyS' || e.defaultPrevented) return
      e.preventDefault()
      if (!e.repeat) void save(project)
    }
    window.addEventListener('beforeunload',warn)
    window.addEventListener('keydown',hotkey)
    return () => {
      window.removeEventListener('beforeunload',warn)
      window.removeEventListener('keydown',hotkey)
    }
  },[dirty,project,save,saving])
  const switchTo = (target?: OpenRequest) => {
    if (locked || dirty && !confirm('저장하지 않은 편집 내용이 사라집니다. 계속할까요?')) return
    open(target)
  }
  return <div className="project-access local-toolbar">
    <button className="top-action" title="프로젝트 선택 화면" disabled={locked} onClick={() => switchTo()}><FolderOpen size={15}/> 열기</button>
    <button className="top-action project-select" title={file} onClick={onDetails}><b>{filename(file)}</b></button>
    <button className="top-action" title="디스크에서 프로젝트 다시 읽기" disabled={locked} onClick={() => switchTo({path:file})}>
      <RefreshCw size={14} className={busy ? 'local-spin' : ''}/> 다시 읽기
    </button>
    <button className="top-action export save-project" title="변경된 원본 파일 저장 (Ctrl+S)" disabled={locked}
      onClick={() => void save(project)}><Save size={14}/> 저장</button>
    <button className={'local-state ' + (problem ? 'problem' : dirty ? 'dirty' : '')} aria-live="polite" onClick={onDetails}>
      {saving ? '저장 중…' : problem ? '확인 필요' : dirty ? '● 변경 있음' : result ?
        <><Check size={13}/>{result.paths.length ? result.paths.length+'개 파일 저장됨' : '저장됨'}</> : '로컬 파일'}
    </button>
  </div>
}

export default function LocalStudio() {
  const [status,setStatus] = useState<LocalStatus>()
  const [opened,setOpened] = useState<Opened>()
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [choices,setChoices] = useState<string[]>()
  const opening = useRef(false)
  const current = useRef<Opened | undefined>(undefined)
  const open = useCallback(async (input?: OpenRequest | DataTransfer) => {
    if (opening.current) return
    opening.current = true
    setBusy(true)
    setError('')
    try {
      setChoices(undefined)
      const payload = input && 'files' in input ? { drop:await describeDrop(input) } : input
      const data = payload ? await request<Opened | {cancelled:true} | {choices:string[]}>('open',payload) : undefined
      if (data && 'choices' in data) { setChoices(data.choices); return }
      if (data && 'cancelled' in data) return
      const old = current.current
      selectLocalProject(data?.session, localToken)
      current.current = data
      setOpened(data)
      setPath(data?.file ?? '')
      if (old) close(old)
      if (!data) void request<LocalStatus>('status').then(setStatus).catch(e => {
        if (!current.current) setError(message(e))
      })
    } catch (e) { setError(message(e)) }
    finally { opening.current = false; setBusy(false) }
  },[])
  useEffect(() => {
    let active = true
    void request<LocalStatus>('status').then(data => {
      if (!active) return
      setStatus(data)
      const path = storedPath() ?? data.initial
      if (path) void open({path})
    }).catch(e => { if (active) setError(message(e)) })
    return () => { active = false }
  },[open])
  if (opened) return <Editor key={opened.session} opened={opened} busy={busy} error={error} open={open} dismiss={() => setError('')}/>
  return <Home choices={choices} status={status} busy={busy} error={error} open={open}/>
}
