import type { EntityBlueprint } from '../../types/blueprint'
import type { TimelineProject } from '../../types/timeline'
import type { SpriteManager } from '../../engine/SpriteManager'
import type { NumberOrRange } from '../../types/randomRange'
import { normalizeBlueprintVisual, objectCategory } from '../../types/blueprint'
import { getPreviewNumber } from '../../types/randomRange'
import { RgbaColorControl } from '../RgbaColorControl'
import { SpritePicker } from '../SpritePicker'
import { BlockLayoutThumbnail } from '../BlockLayoutThumbnail'
import { CommitInput, RandomizableNumberInput } from '../components/CommitInputs'

interface BlueprintVisualSectionProps {
  selected: EntityBlueprint
  project: TimelineProject
  spriteManager: SpriteManager | null
  update: (patch: Partial<EntityBlueprint>) => void
  updateVisual: (key: string, value: string | number | boolean | NumberOrRange | undefined) => void
}

export function BlueprintVisualSection({ selected, project, spriteManager, update, updateVisual }: BlueprintVisualSectionProps) {
  const selectedVisual = normalizeBlueprintVisual(selected.visual)
  return (
      <details className="blueprint-section-dropdown" open>
        <summary>① 기본 및 외형 · visual</summary>
        <div className="object-category-toggle" role="group" aria-label="오브젝트 종류">
          <button type="button" className={objectCategory(selected) === 'bullet' ? 'active' : ''}
            aria-pressed={objectCategory(selected) === 'bullet'}
            onClick={() => update({ kind: 'bullet', collidable: true, isPlatform: false })}>탄막</button>
          <button type="button" className={objectCategory(selected) === 'block' ? 'active' : ''}
            aria-pressed={objectCategory(selected) === 'block'}
            onClick={() => update({ kind: 'platform', collidable: false, isPlatform: true })}>블럭</button>
        </div>
        {objectCategory(selected) === 'block' && <div className="object-category-toggle" role="group" aria-label="블럭 소스">
          <button type="button" className={(selected.blockSource ?? 'single') === 'single' ? 'active' : ''}
            aria-pressed={(selected.blockSource ?? 'single') === 'single'}
            onClick={() => update({ blockSource: 'single' })}>단일 스프라이트</button>
          <button type="button" className={selected.blockSource === 'layout' ? 'active' : ''}
            aria-pressed={selected.blockSource === 'layout'}
            onClick={() => update({
              blockSource: 'layout',
              blockLayoutId: selected.blockLayoutId ?? project.blockLayouts?.[0]?.id,
            })}>저장된 블럭 배치</button>
        </div>}
        {objectCategory(selected) === 'block' && selected.blockSource === 'layout'
          ? <div className="blueprint-number-grid">
            <label>블럭 배치
              <select value={selected.blockLayoutId ?? ''}
                onChange={event => update({ blockLayoutId: event.target.value })}>
                <option value="">배치 선택</option>
                {(project.blockLayouts ?? []).map(layout =>
                  <option key={layout.id} value={layout.id}>{layout.name}</option>)}
              </select>
            </label>
            {(() => {
              const layout = (project.blockLayouts ?? []).find(item => item.id === selected.blockLayoutId)
              if (!layout) return null
              return <BlockLayoutThumbnail layout={layout} className="block-layout-mini-preview"
                ariaLabel={`${layout.name} 미리보기`} />
            })()}
            <label>렌더 우선순위 (zIndex)
              <CommitInput type="number" required min={-1000} max={1000} step={1}
                value={String(selected.zIndex ?? 0)}
                onCommit={value => update({ zIndex: Number(value) })} />
            </label>
          </div>
          : <div className="blueprint-single-source">
        <SpritePicker value={selectedVisual.sprite ?? 'cherry'} manager={spriteManager}
          fillColor={selectedVisual.fillColor ?? 'rgba(239, 68, 68, 1)'}
          outlineColor={selectedVisual.outlineColor ?? 'rgba(0, 0, 0, 1)'}
          rotationDeg={selectedVisual.followDirection ? selectedVisual.imageAngleOffset ?? 0 : getPreviewNumber(selectedVisual.imageAngle, 0)}
          onChange={sprite => updateVisual('sprite', sprite)} />
        <div className="rgba-color-controls">
          <RgbaColorControl label="채우기" value={selectedVisual.fillColor ?? 'rgba(239, 68, 68, 1)'}
            onChange={value => updateVisual('fillColor', value)} />
          <RgbaColorControl label="외곽선" value={selectedVisual.outlineColor ?? 'rgba(0, 0, 0, 1)'}
            onChange={value => updateVisual('outlineColor', value)} />
        </div>
        <details className="blueprint-property-dropdown" open>
          <summary>이미지 크기</summary>
        <div className="blueprint-number-grid">
          {([
            ...(objectCategory(selected) === 'block' ? [
              ['width', '기본 가로', 1, 800, 1] as const,
              ['height', '기본 세로', 1, 608, 1] as const,
            ] : [
              ['scale', '초기 크기', 0.1, 6, 0.1] as const,
              ['scaleSpeed', '크기 변화/틱', -1, 1, 0.01] as const,
              ['minScale', '최소 크기', 0.1, 8, 0.1] as const,
              ['maxScale', '최대 크기', 0.1, 8, 0.1] as const,
            ]),
          ] as const).map(([key, label, min, max, step]) => key === 'scale'
            ? <RandomizableNumberInput key={key} label={label}
              value={selected.visual?.scale} defaultValue={1} min={min} max={max} step={step}
              onCommit={value => updateVisual(key, value)} />
            : <label key={key}>{label}
              <CommitInput type="number" required min={min} max={max} step={step}
                value={String(key === 'width' ? selected.width ?? 32
                  : key === 'height' ? selected.height ?? 32
                    : selected.visual?.[key] ?? (key === 'minScale' ? 0.1 : key === 'maxScale' ? 8 : 0))}
                onCommit={value => key === 'width'
                  ? update({ width: Number(value) })
                  : key === 'height'
                    ? update({ height: Number(value) })
                    : updateVisual(key, Number(value))} />
            </label>)}
        </div>
        {objectCategory(selected) === 'block' && <div className="blueprint-number-grid">
          <label>렌더 우선순위 (zIndex)
            <CommitInput type="number" required min={-1000} max={1000} step={1}
              value={String(selected.zIndex ?? 0)}
              onCommit={value => update({ zIndex: Number(value) })} />
          </label>
          <label className="blueprint-checkbox"><span className="blueprint-checkbox-control">
            <input type="checkbox" checked={selected.tiledRender !== false}
              onChange={event => update({ tiledRender: event.target.checked })} />
            <span>타일 반복 채우기</span>
          </span></label>
        </div>}
        {objectCategory(selected) === 'bullet' && <>
          <label className="blueprint-checkbox"><span className="blueprint-checkbox-control"><input type="checkbox"
            checked={selected.visual?.wiggleEnabled ?? (selected.visual?.wiggleAmp ?? 0) > 0}
            onChange={event => updateVisual('wiggleEnabled', event.target.checked)} /> <span>Wiggle (크기 맥동)</span></span></label>
          <div className="blueprint-number-grid">
            <label>Wiggle 진폭<CommitInput type="number" required min="0" max="1" step="0.05" value={String(selected.visual?.wiggleAmp ?? 0)}
              onCommit={value => updateVisual('wiggleAmp', Number(value))} /></label>
            <label>Wiggle 속도 (Hz)<CommitInput type="number" required min="0" max="20" step="0.1" value={String(selected.visual?.wiggleFreq ?? 0)}
              onCommit={value => updateVisual('wiggleFreq', Number(value))} /></label>
          </div>
          <label className="blueprint-checkbox"><span className="blueprint-checkbox-control"><input type="checkbox" checked={selected.visual?.wiggleSquash ?? false}
            onChange={event => updateVisual('wiggleSquash', event.target.checked)} /> <span>젤리 탄성 (Squash &amp; Stretch)</span></span></label>
        </>}
        </details>
        </div>}
        {objectCategory(selected) === 'bullet' && <details className="blueprint-property-dropdown" open>
          <summary>이미지 각도 · image_angle</summary>
          <label className="blueprint-checkbox"><span className="blueprint-checkbox-control"><input type="checkbox"
            checked={selectedVisual.followDirection ?? false}
            onChange={event => updateVisual('followDirection', event.target.checked)} />
            <span>이동 방향 따라가기</span></span></label>
          {selectedVisual.followDirection
            ? <div className="blueprint-number-grid">
              <label>방향 각도 차이 (°)<CommitInput type="number" required value={String(selectedVisual.imageAngleOffset ?? 0)}
                onCommit={value => updateVisual('imageAngleOffset', Number(value))} /></label>
              <div className="image-angle-presets">{[-90, 0, 90, 180].map(angle =>
                <button type="button" key={angle} onClick={() => updateVisual('imageAngleOffset', angle)}>
                  {angle > 0 ? `+${angle}` : angle}°
                </button>)}</div>
            </div>
            : <div className="blueprint-number-grid">
              <RandomizableNumberInput label="초기 각도" unit="°" value={selectedVisual.imageAngle}
                defaultValue={0} step={1} onCommit={value => updateVisual('imageAngle', value)} />
              <RandomizableNumberInput label="자전 속도" unit="°/틱" value={selectedVisual.imageAngleSpeed}
                defaultValue={0} step={0.1} onCommit={value => updateVisual('imageAngleSpeed', value)} />
            </div>}
        </details>}
        {objectCategory(selected) === 'bullet' && <label className="blueprint-checkbox"><span className="blueprint-checkbox-control"><input type="checkbox" checked={selected.visual?.visible ?? true}
          onChange={event => updateVisual('visible', event.target.checked)} /> <span>표시</span></span></label>}
        {objectCategory(selected) === 'block' && <label>투명도 (alpha)
          <CommitInput type="number" required min={0} max={1} step={0.05}
            value={String(selected.alpha ?? 1)}
            onCommit={value => update({ alpha: Math.max(0, Math.min(1, Number(value))) })} />
        </label>}
      </details>
  )
}
