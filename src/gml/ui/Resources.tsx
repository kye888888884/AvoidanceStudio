import { useState, type ReactNode } from 'react'
import { Box, Braces, ChevronRight, CodeXml, FileCode2, Layers, Plus, Search, Sparkles, X } from 'lucide-react'
import { newShader } from '../defaults'
import { validAssetName } from '../../types/gml'
import type { GmlObject, GmlProject } from '../../types/gml'
import type { GmlAssets } from '../resources'
import { addEffects, defaultLayer, objectDoc, uniqueName } from './editorModel'
import type { DocumentId, OpenDocument } from './editorModel'

export interface ResourceProps {
  assets: GmlAssets
  project: GmlProject
  doc: OpenDocument
  choose: (id: DocumentId) => void
  commit: (p: GmlProject, id?: DocumentId, editing?: boolean) => boolean
  notice: (message: string) => void
}

function Group({ title, total, add, children, expanded = true, search }: {
  title: string; total: number; add?: () => void; children: ReactNode; expanded?: boolean; search: boolean
}) {
  const [open, setOpen] = useState(expanded)
  if (search && total === 0) return null
  return <div className="gm-group">
    <div className="gm-group-caption">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open || search}>
        <ChevronRight size={14} className={open || search ? 'is-open' : ''} />{title} <span>{total}</span>
      </button>
      {add && <button type="button" className="gm-icon" title={title + ' 추가'} aria-label={title + ' 추가'} onClick={add}><Plus size={15}/></button>}
    </div>
    {(open || search) && children}
  </div>
}

type NewResource = 'object' | 'script' | 'shader'
const nouns = { object: '오브젝트', script: '스크립트', shader: '셰이더' }
const prefixes = { object: 'objBulletPattern', script: 'scrPattern', shader: 'shdEffect' }

export function Resources({ assets: a, project: p, doc, choose, commit, notice }: ResourceProps) {
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<NewResource>()
  const [name, setName] = useState('')
  const [place, setPlace] = useState(true)
  const [message, setMessage] = useState('')
  function start(type: NewResource) {
    setKind(type)
    setMessage('')
    setName(uniqueName(p,a,prefixes[type]))
  }
  function create() {
    if (!kind) return
    const n = name.trim()
    if (!validAssetName(n)) { setMessage('영문자 또는 _로 시작하는 영문, 숫자, _ 이름을 사용하세요.'); return }
    if (uniqueName(p,a,n) !== n) { setMessage('이미 사용 중인 리소스 이름입니다.'); return }
    let ok: boolean
    if (kind === 'object') {
      const item = { name: n, events: { Create_0: 't = 0;', Step_0: 't += 1;\n' } }
      const instances = place ? [...p.instances, { room: p.room, object: n, layer: defaultLayer(p,a), x: 400, y: 304 }] : p.instances
      ok = commit({ ...p, objects: [...p.objects, item], instances }, objectDoc(item))
    } else if (kind === 'script') {
      const script = { name: n, code: 'function ' + n + '(_angle, _radius) {\n    return lengthdir_x(_radius, _angle);\n}\n' }
      ok = commit({ ...p, scripts: [...p.scripts, script] }, { kind, name: n })
    } else ok = commit({ ...p, shaders: [...p.shaders, newShader(n)] }, { kind, name: n, stage: 'fragment' })
    if (ok) { setKind(undefined); setSearch('') }
  }
  const filter = search.trim().toLowerCase()
  const matches = (o: { name: string }) => !filter || o.name.toLowerCase().includes(filter)
  const used = new Set(p.objects.map(o => o.name))
  const custom = p.objects.filter(matches)
  const base = a.objects.filter(o => !used.has(o.name) && matches(o))
  const scripts = doc.scripts.filter(matches)
  const shaders = p.shaders.filter(matches)
  const selectClass = (kind: string, n: string) => 'gm-resource ' +
    (doc.id.kind === kind && doc.title === n ? 'selected' : '')
  const row = (obj: GmlObject, builtin: boolean) =>
    <button type="button" key={obj.name} className={selectClass('object', obj.name)} title={obj.name}
      onClick={() => choose(objectDoc(obj))}>
      <Box size={15} className={builtin ? 'gm-subtle' : 'gm-teal'} /><span>{obj.name}</span>
      {p.instances.some(i => i.object === obj.name && i.room === p.room) && <Layers size={12} className="gm-placed" aria-label="룸에 배치됨"/>}
    </button>
  return <>
    <div className="gm-search"><Search size={14}/><input aria-label="리소스 검색" placeholder="리소스 검색" value={search}
      onChange={e => setSearch(e.target.value)} />{search && <button className="gm-icon" onClick={() => setSearch('')}><X size={13}/></button>}</div>
    {kind && <form className="gm-create" onSubmit={e => { e.preventDefault(); create() }}>
      <div className="gm-line"><strong>새 {nouns[kind]}</strong>
        <button type="button" className="gm-icon" aria-label="취소" onClick={() => setKind(undefined)}><X size={14}/></button></div>
      <input className="gm-control" aria-label="리소스 이름" autoFocus onFocus={e => e.target.select()} maxLength={96}
        value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setKind(undefined) }} />
      {kind === 'object' && <label><input type="checkbox" checked={place} onChange={e => setPlace(e.target.checked)}/> 현재 룸에 배치</label>}
      {message && <div role="alert" className="gm-warn">{message}</div>}
      <button className="gm-button primary" type="submit">만들기</button>
    </form>}
    <div className="gm-resource-list">
      <Group title="오브젝트" total={custom.length} add={() => start('object')} search={!!filter}>
        {custom.map(o => row(o,false))}
        {!custom.length && <button className="gm-inline" onClick={() => start('object')}>+ 새 오브젝트</button>}
      </Group>
      <Group title="스크립트" total={scripts.length} add={() => start('script')} search={!!filter}>
        {scripts.map(o => <button key={o.name} className={selectClass('script',o.name)}
          onClick={() => choose({ kind: 'script', name: o.name })}>
          <FileCode2 size={15} className="gm-blue"/><span>{o.name}</span>
          {!a.native && p.scripts.some(s => s.name === o.name) && <span className="gm-edited">●</span>}
        </button>)}
      </Group>
      <Group title="셰이더" total={shaders.length} add={() => start('shader')} search={!!filter}>
        {shaders.map(o => <button key={o.name} className={selectClass('shader',o.name)}
          onClick={() => choose({ kind: 'shader', name: o.name, stage: 'fragment' })}>
          <Braces size={15} className="gm-purple"/><span>{o.name}</span>
        </button>)}
        {!shaders.length && <button className="gm-inline" onClick={() => start('shader')}><CodeXml size={13}/> 새 GLSL 셰이더</button>}
      </Group>
      {!a.native && <Group title="기본 오브젝트" total={base.length} expanded={false} search={!!filter}>
        {base.map(o => row(o,true))}
      </Group>}
      {filter && !(custom.length+base.length+scripts.length+shaders.length) && <div className="gm-empty">일치하는 리소스가 없습니다.</div>}
    </div>
    <button className="gm-example" title="현재 룸에 파티클과 셰이더 예제 추가" onClick={() => {
      const effect = addEffects(p,a)
      if (commit(effect.project, effect.id)) {
        setSearch('')
        notice('파티클과 서피스, 셰이더 예제를 현재 룸에 추가했습니다.')
      }
    }}><Sparkles size={17}/><span>그래픽 예제 추가<small>파티클 · 셰이더 · 서피스</small></span><Plus size={14}/></button>
  </>
}
