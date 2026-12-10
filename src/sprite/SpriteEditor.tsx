import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, DragEvent } from 'react'
import { composeSprites, spriteDimensions, spriteSheetFilename } from './composeSprites'
import type { SpriteImage } from './composeSprites'
import './SpriteEditor.css'

function loadImage(file: File, id: number, urls: Set<string>): Promise<SpriteImage> {
  if (file.type && !file.type.startsWith('image/')) return Promise.reject(new Error('이미지 파일이 아닙니다.'))
  const url = URL.createObjectURL(file)
  urls.add(url)
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      if (!image.naturalWidth || !image.naturalHeight) {
        urls.delete(url); URL.revokeObjectURL(url)
        reject(new Error('이미지 크기를 읽을 수 없습니다.'))
      } else {
        resolve({ id, name: file.name, url, image, width: image.naturalWidth, height: image.naturalHeight })
      }
    }
    image.onerror = () => {
      urls.delete(url); URL.revokeObjectURL(url)
      reject(new Error('이미지를 읽을 수 없습니다.'))
    }
    image.src = url
  })
}

function SpriteEditor() {
  const [images, setImages] = useState<SpriteImage[]>([])
  const [fileName, setFileName] = useState('sprite')
  const [frameIndex, setFrameIndex] = useState(0)
  const [animationPlaying, setAnimationPlaying] = useState(false)
  const [animationSpeed, setAnimationSpeed] = useState(1)
  const [previewZoom, setPreviewZoom] = useState(100)
  const [invertedBackground, setInvertedBackground] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const urls = useRef(new Set<string>())
  const nextId = useRef(0)
  const busy = useRef(false)
  const mounted = useRef(false)
  const dragDepth = useRef(0)
  const { width, height } = spriteDimensions(images)
  const activeFrameIndex = Math.min(frameIndex, Math.max(0, images.length - 1))
  const currentFrame = images[activeFrameIndex]

  useEffect(() => {
    if (!animationPlaying || images.length < 2) return
    const timer = window.setInterval(() => {
      setFrameIndex(index => (Math.min(index, images.length - 1) + 1) % images.length)
    }, 1000 / (12 * animationSpeed))
    return () => window.clearInterval(timer)
  }, [animationPlaying, animationSpeed, images.length])

  useEffect(() => {
    mounted.current = true
    const allocated = urls.current
    return () => {
      mounted.current = false
      allocated.forEach(url => URL.revokeObjectURL(url))
      allocated.clear()
    }
  }, [])

  const addFiles = async (files: File[]) => {
    if (!files.length) { setError('파일을 선택하거나 이미지 파일을 놓아 주세요.'); return }
    if (busy.current) { setError('이미지를 불러오는 중입니다. 완료 후 다시 시도해 주세요.'); return }
    busy.current = true
    setLoading(true)
    setError('')
    const results = await Promise.allSettled(files.map(file => loadImage(file, nextId.current++, urls.current)))
    if (!mounted.current) return
    const loaded: SpriteImage[] = []
    const failures: string[] = []
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') loaded.push(result.value)
      else failures.push(`${files[index].name}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`)
    })
    setImages(current => [...current, ...loaded])
    if (failures.length) setError(failures.join(' · '))
    busy.current = false
    setLoading(false)
  }

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (files.length) void addFiles(files)
  }

  const drop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    dragDepth.current = 0
    setDragging(false)
    void addFiles(Array.from(event.dataTransfer.files))
  }

  const remove = (id: number) => {
    const sprite = images.find(image => image.id === id)
    if (sprite) { urls.current.delete(sprite.url); URL.revokeObjectURL(sprite.url) }
    if (images.length < 3) setAnimationPlaying(false)
    setImages(current => current.filter(image => image.id !== id))
  }
  const move = (index: number, direction: -1 | 1) => {
    setImages(current => {
      const target = index + direction
      if (target < 0 || target >= current.length) return current
      const next = [...current]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }
  const save = async () => {
    setSaving(true); setError('')
    try {
      const blob = await composeSprites(images)
      if (!mounted.current) return
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url; link.download = spriteSheetFilename(fileName, images.length); link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      if (mounted.current) setSaving(false)
    }
  }

  return <div className="sprite-editor">
    <header className="sprite-header">
      <a className="sprite-brand" href="/" aria-label="Avoidance Studio로 돌아가기"><span>✳</span><strong>AVOIDANCE<span>STUDIO</span></strong></a>
      <div className="sprite-header-divider" />
      <span className="sprite-header-title">스프라이트 에디터</span>
      <a className="sprite-back" href="/">← 스튜디오로 돌아가기</a>
    </header>
    <main className="sprite-main">
      <div className="sprite-intro">
        <div><p className="sprite-eyebrow">SPRITE TOOLS <span>/</span> IMAGE COMBINER</p><h1>스프라이트 이어 붙이기</h1>
          <p>이미지를 원하는 순서로 연결해 하나의 스프라이트 시트를 만드세요.</p></div>
        <div className="sprite-save-controls">
          <label className="sprite-filename-field"><span>파일 이름 <small>(확장자 제외)</small></span>
            <input type="text" aria-label="저장 파일 이름" value={fileName} maxLength={80} placeholder="예: player"
              onChange={event => setFileName(event.target.value)} />
          </label>
          <button className="sprite-save" disabled={!images.length || !fileName.trim() || loading || saving} onClick={() => void save()}>{saving ? '생성 중...' : '↓  PNG 저장'}</button>
          <small className="sprite-save-preview">{fileName.trim() ? spriteSheetFilename(fileName, images.length) : '파일 이름을 입력해 주세요'}</small>
        </div>
      </div>

      <div className={`sprite-drop ${dragging ? 'is-dragging' : ''}`}
        onDragEnter={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); dragDepth.current++; setDragging(true) } }}
        onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' }}
        onDragLeave={event => { event.preventDefault(); dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false) }}
        onDrop={drop} data-testid="sprite-drop">
        <div className="sprite-upload-icon">＋</div>
        <strong>{loading ? '이미지를 불러오는 중...' : '이미지를 여기에 드래그 앤 드롭'}</strong>
        <p>여러 이미지를 한 번에 추가할 수 있습니다</p>
        <button disabled={loading} onClick={() => fileInput.current?.click()}>파일 선택</button>
        <small>PNG, JPG, WEBP 등 브라우저에서 지원하는 이미지</small>
        <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={onFileChange} />
      </div>
      {error && <div className="sprite-error" role="alert">{error}</div>}

      <section className="sprite-section" aria-labelledby="sprite-list-heading">
        <div className="sprite-section-head"><div><span className="sprite-step">01</span><h2 id="sprite-list-heading">이미지 순서</h2><span className="sprite-count">{images.length}</span></div>
          <small>왼쪽에서 오른쪽 순서로 연결됩니다</small></div>
        {images.length ? <div className="sprite-list">{images.map((sprite, index) => <div className="sprite-item" key={sprite.id}>
          <span className="sprite-index">{String(index + 1).padStart(2, '0')}</span>
          <div className="sprite-thumb"><img src={sprite.url} alt="" /></div>
          <div className="sprite-file"><strong title={sprite.name}>{sprite.name}</strong><small>{sprite.width} × {sprite.height} px</small></div>
          <div className="sprite-item-actions">
            <button disabled={index === 0} onClick={() => move(index, -1)} aria-label={`${sprite.name} 앞으로 이동`}>←</button>
            <button disabled={index === images.length - 1} onClick={() => move(index, 1)} aria-label={`${sprite.name} 뒤로 이동`}>→</button>
            <button onClick={() => remove(sprite.id)} aria-label={`${sprite.name} 삭제`}>×</button>
          </div>
        </div>)}</div> : <div className="sprite-empty">추가된 이미지가 없습니다.</div>}
      </section>

      <section className="sprite-section" aria-labelledby="sprite-animation-heading">
        <div className="sprite-section-head"><div><span className="sprite-step">02</span><h2 id="sprite-animation-heading">애니메이션 미리보기</h2></div>
          <small>{images.length} FRAMES · 12 FPS BASE</small></div>
        <div className="sprite-animation-controls">
          <button className="sprite-animation-play" disabled={images.length < 2}
            onClick={() => setAnimationPlaying(value => !value)} aria-label={animationPlaying ? '애니메이션 일시정지' : '애니메이션 재생'}>
            {animationPlaying ? 'Ⅱ' : '▶'} {animationPlaying ? '일시정지' : '재생'}
          </button>
          <label className="sprite-frame-control">
            <span>프레임 <b>{images.length ? String(activeFrameIndex + 1).padStart(2, '0') : '00'} / {String(images.length).padStart(2, '0')}</b></span>
            <input type="range" min="0" max={Math.max(0, images.length - 1)} step="1" value={activeFrameIndex}
              disabled={!images.length} aria-label="애니메이션 프레임"
              onChange={event => { setAnimationPlaying(false); setFrameIndex(Number(event.target.value)) }} />
          </label>
          <label className="sprite-select-control">속도
            <select aria-label="애니메이션 재생 속도" value={animationSpeed} onChange={event => setAnimationSpeed(Number(event.target.value))}>
              <option value={0.25}>0.25x</option><option value={0.5}>0.5x</option><option value={1}>1.0x</option><option value={2}>2.0x</option>
            </select>
          </label>
          <label className="sprite-zoom-control"><span>확대/축소 <b>{previewZoom}%</b></span>
            <input type="range" min="25" max="400" step="25" value={previewZoom} aria-label="미리보기 확대/축소"
              onChange={event => setPreviewZoom(Number(event.target.value))} />
          </label>
          <button className={`sprite-background-toggle ${invertedBackground ? 'active' : ''}`}
            onClick={() => setInvertedBackground(value => !value)} aria-pressed={invertedBackground}>
            ◐ 배경 반전
          </button>
        </div>
        <div className={`sprite-animation-stage ${invertedBackground ? 'is-inverted' : ''}`} aria-label="애니메이션 프레임 미리보기">
          {currentFrame ? <img key={currentFrame.id} src={currentFrame.url} alt={`${currentFrame.name} 프레임 ${activeFrameIndex + 1}`}
            width={Math.round(currentFrame.width * previewZoom / 100)} height={Math.round(currentFrame.height * previewZoom / 100)}
            style={{ width: `${currentFrame.width * previewZoom / 100}px`, height: `${currentFrame.height * previewZoom / 100}px` }} />
            : <span>이미지를 추가하면 애니메이션을 미리볼 수 있습니다</span>}
        </div>
        <p className="sprite-note">이미지 순서대로 12 FPS를 기준으로 반복 재생합니다. 프레임 슬라이더로 원하는 이미지를 바로 확인할 수 있습니다.</p>
      </section>

      <section className="sprite-section" aria-labelledby="sprite-preview-heading">
        <div className="sprite-section-head"><div><span className="sprite-step">03</span><h2 id="sprite-preview-heading">결과 미리보기</h2></div>
          <small className="sprite-dimensions">{width} × {height} px</small></div>
        <div className="sprite-preview" aria-label="연결된 이미지 미리보기">
          {images.length ? <div className="sprite-strip">{images.map(sprite => <img key={sprite.id} src={sprite.url} alt={sprite.name} width={sprite.width} height={sprite.height} />)}</div>
            : <span>이미지를 추가하면 여기에 결과가 표시됩니다</span>}
        </div>
        <p className="sprite-note">원본 크기를 유지하며 위쪽에 맞춰 연결합니다. 높이가 다른 이미지의 빈 공간은 투명하게 저장됩니다.</p>
      </section>
    </main>
    <footer className="sprite-footer"><span>● 모든 이미지는 브라우저에서만 처리됩니다</span><span>AVOIDANCE STUDIO / SPRITE EDITOR</span></footer>
  </div>
}

export default SpriteEditor
