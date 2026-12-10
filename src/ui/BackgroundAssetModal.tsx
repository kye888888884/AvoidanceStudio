import { useEffect, useRef, useState } from 'react'
import type { BackgroundManager, BackgroundAsset } from '../engine/BackgroundManager'
import './BackgroundAssetModal.css'

interface BackgroundAssetModalProps {
  manager: BackgroundManager
  onClose: () => void
}

export function BackgroundAssetModal({ manager, onClose }: BackgroundAssetModalProps) {
  const [assets, setAssets] = useState<BackgroundAsset[]>(manager.getAssets())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => manager.subscribeAssets(setAssets), [manager])

  const upload = async (file?: File) => {
    if (!file) return
    setBusy(true)
    setError('')
    try { await manager.uploadAsset(file) }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setBusy(false); if (input.current) input.current.value = '' }
  }
  const remove = async (asset: BackgroundAsset) => {
    if (busy) return
    setBusy(true)
    setError('')
    try { await manager.deleteAsset(asset.id) }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setBusy(false) }
  }

  return <div className="background-modal-overlay" role="presentation" onMouseDown={event => {
    if (event.target === event.currentTarget) onClose()
  }}>
    <section className="background-modal" role="dialog" aria-modal="true" aria-labelledby="background-modal-title">
      <header><div><h2 id="background-modal-title">🖼️ 배경 에셋</h2><p>업로드한 이미지는 GameMaker 호환 <code>bg_*</code> 리소스로 등록됩니다.</p></div>
        <button type="button" className="background-modal-close" onClick={onClose} aria-label="닫기">×</button></header>
      <div className="background-modal-body">
        <button type="button" className="background-dropzone" disabled={busy} onClick={() => input.current?.click()}
          onDragOver={event => event.preventDefault()} onDrop={event => {
            event.preventDefault()
            void upload(event.dataTransfer.files[0])
          }}>
          <strong>{busy ? '처리 중...' : '이미지를 끌어놓거나 클릭하여 선택'}</strong>
          <span>PNG / JPG / WEBP · 최대 15MB</span>
        </button>
        <input ref={input} hidden type="file" accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
          onChange={event => { void upload(event.target.files?.[0]) }} />
        {error && <div className="background-modal-error" role="alert">{error}</div>}
        {!assets.length
          ? <div className="background-assets-empty">등록된 배경 에셋이 없습니다.</div>
          : <div className="background-assets-list">{assets.map(asset => <article className="background-asset-card" key={asset.id}>
            <img src={manager.getAssetUrl(asset.id)} alt={asset.gmName} />
            <div className="background-asset-info"><strong>{asset.gmName}</strong><span>{asset.filename}</span>
              <small>{asset.width} × {asset.height}</small></div>
            <button type="button" disabled={busy} onClick={() => void remove(asset)}>삭제</button>
          </article>)}</div>}
      </div>
    </section>
  </div>
}
