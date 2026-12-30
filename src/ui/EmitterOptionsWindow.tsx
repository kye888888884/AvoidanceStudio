import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { CoordinateLayoutAsset, EmitterConfig, EntityBlueprint } from '../types/blueprint'
import type { NumberOrRange } from '../types/randomRange'
import { resolveNumberOrRange } from '../types/randomRange'
import { SeededRng } from '../engine/SeededRng'
import type { SpriteManager } from '../engine/SpriteManager'
import { CommitNumberInput, RandomizableNumberInput } from './components/CommitInputs'
import { FloatingWindow } from './FloatingWindow'
import './EmitterOptionsWindow.css'

interface Props {
  emitter: EmitterConfig
  blueprints: EntityBlueprint[]
  layouts: CoordinateLayoutAsset[]
  spriteManager: SpriteManager | null
  isOpen: boolean
  zIndex: number
  onFocus: () => void
  onClose: () => void
  onUpdateEmitter: (emitter: EmitterConfig) => void
  onCreateLayout: () => void
  onOpenLayout: (layoutId: string) => void
}

interface SubBullet {
  x: number
  y: number
  hspeed: number
  vspeed: number
  ageTicks: number
  lifeTicks: number
  angle: number
  speed: number
  spin: number
  gravityH: number
  gravityV: number
  accel: number
  friction: number
  scale: number
  expired: boolean
  attached?: boolean
  attachOffsetX?: number
  attachOffsetY?: number
  attachOrbitSpeedDeg?: number
}

export function EmitterOptionsWindow({
  emitter, blueprints, layouts, spriteManager, isOpen, zIndex, onFocus, onClose,
  onUpdateEmitter, onCreateLayout, onOpenLayout,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const bulletsRef = useRef<SubBullet[]>([])
  const rngRef = useRef(new SeededRng(0x6d2b79f5))
  const accumRef = useRef(0)
  const tickRef = useRef(0)
  const rafRef = useRef<number | null>(null)
  const lastRef = useRef(0)
  const accumulatorRef = useRef(0)
  const [running, setRunning] = useState(true)
  const [gridVisible, setGridVisible] = useState(true)
  const [gridX, setGridX] = useState(32)
  const [gridY, setGridY] = useState(32)
  const [playerGhostVisible, setPlayerGhostVisible] = useState(false)
  const playerDraggingRef = useRef(false)
  const simPlayerRef = useRef({ x: 400, y: 480 })
  const hoverPosRef = useRef({ x: 400, y: 480 })
  const firedCountRef = useRef(0)
  const timingRef = useRef({ startDelay: 0, interval: 1 })

  const update = (patch: Partial<EmitterConfig>) => onUpdateEmitter({ ...emitter, ...patch })

  const resolveRange = (value: NumberOrRange | undefined, fallback: number) =>
    resolveNumberOrRange(value, fallback, rngRef.current)

  const resetPreview = () => {
    rngRef.current.restore(0x6d2b79f5)
    timingRef.current = {
      interval: Math.max(1, Math.floor(resolveRange(emitter.intervalTicks, 10))),
      startDelay: Math.max(0, Math.round(resolveRange(emitter.startDelayTicks, 0))),
    }
    tickRef.current = 0
    accumRef.current = 0
    bulletsRef.current = []
    lastRef.current = 0
    accumulatorRef.current = 0
    firedCountRef.current = 0
  }

  const getBulletBlueprint = () =>
    blueprints.find(blueprint => blueprint.id === (emitter.spawnBlueprintId ?? emitter.bulletBlueprintId))

  const step = () => {
    const target = getBulletBlueprint()
    const modules = target?.modules ?? []
    for (const bullet of bulletsRef.current) {
      bullet.ageTicks++
      if (bullet.lifeTicks > 0 && bullet.ageTicks >= bullet.lifeTicks) {
        bullet.expired = true
        continue
      }
      if (bullet.attached) {
        if (bullet.attachOrbitSpeedDeg) {
          const rad = bullet.attachOrbitSpeedDeg * Math.PI / 180
          const cos = Math.cos(rad)
          const sin = Math.sin(rad)
          const ox = bullet.attachOffsetX ?? 0
          const oy = bullet.attachOffsetY ?? 0
          bullet.attachOffsetX = ox * cos + oy * sin
          bullet.attachOffsetY = oy * cos - ox * sin
        }
        const playerX = simPlayerRef.current.x
        const playerY = simPlayerRef.current.y
        const spawnRadius = resolveRange(emitter.spawnRadius, 0)
        const spawnDirection = resolveRange(emitter.spawnDirectionDeg, 0) * Math.PI / 180
        const originX = emitter.spawnAtPlayer
          ? playerX + Math.cos(spawnDirection) * spawnRadius
          : 400
        const originY = emitter.spawnAtPlayer
          ? playerY - Math.sin(spawnDirection) * spawnRadius
          : 304
        bullet.x = originX + (bullet.attachOffsetX ?? 0)
        bullet.y = originY + (bullet.attachOffsetY ?? 0)
        bullet.hspeed = 0
        bullet.vspeed = 0
        continue
      }
      const linear = modules.find(module => module.type === 'Linear')
      if (linear?.type === 'Linear') {
        bullet.accel = linear.accel ?? bullet.accel
        bullet.friction = linear.friction ?? bullet.friction
        bullet.angle += linear.curve ?? 0
        bullet.speed += bullet.accel
        bullet.speed = Math.max(0, bullet.speed - bullet.friction)
        bullet.hspeed = Math.cos(bullet.angle * Math.PI / 180) * bullet.speed
        bullet.vspeed = -Math.sin(bullet.angle * Math.PI / 180) * bullet.speed
        bullet.spin += linear.spinSpeed ?? 0
      }
      const gravity = modules.find(module => module.type === 'Gravity')
      if (gravity?.type === 'Gravity') {
        const direction = (gravity.gravityDirection ?? 270) * Math.PI / 180
        bullet.gravityH += Math.cos(direction) * gravity.gravity
        bullet.gravityV -= Math.sin(direction) * gravity.gravity
      }
      bullet.x += bullet.hspeed + bullet.gravityH
      bullet.y += bullet.vspeed + bullet.gravityV
    }
    bulletsRef.current = bulletsRef.current.filter(bullet =>
      !bullet.expired &&
      bullet.x >= -400 && bullet.x <= 1200 &&
      bullet.y >= -400 && bullet.y <= 1008)
    // Newly emitted actors begin moving on the next engine tick.
    const { startDelay, interval } = timingRef.current
    const maxCount = Math.max(0, Math.round(emitter.emitCount ?? 0))
    const elapsed = tickRef.current++ - startDelay
    if (elapsed >= 0 && elapsed % interval === 0 &&
        (maxCount === 0 || firedCountRef.current < maxCount)) {
      firedCountRef.current++
      fire()
    }
  }

  const fire = () => {
    const target = getBulletBlueprint()
    if (!target) return
    const spawnRadius = resolveRange(emitter.spawnRadius, 0)
    const spawnDirection = resolveRange(emitter.spawnDirectionDeg, 0) * Math.PI / 180
    const baseOriginX = emitter.spawnAtPlayer
      ? simPlayerRef.current.x + Math.cos(spawnDirection) * spawnRadius
      : 400
    const baseOriginY = emitter.spawnAtPlayer
      ? simPlayerRef.current.y - Math.sin(spawnDirection) * spawnRadius
      : 304
    const baseAngle = resolveRange(emitter.angleDeg, 0)
    const targetLife = typeof target.maxTicks === 'number'
      ? target.maxTicks
      : target.maxTicks && typeof target.maxTicks === 'object'
        ? resolveRange(target.maxTicks, 300)
        : 300
    const visualScale = typeof target.visual?.scale === 'number'
      ? target.visual.scale
      : target.visual?.scale ? resolveRange(target.visual.scale, 1) : 1

    const addBullet = (x: number, y: number, angle: number, speed: number, attached?: {
      offsetX: number
      offsetY: number
      orbitSpd: number
    }) => {
      const radians = angle * Math.PI / 180
      bulletsRef.current.push({
        x, y,
        hspeed: Math.cos(radians) * speed,
        vspeed: -Math.sin(radians) * speed,
        ageTicks: 0,
        lifeTicks: Math.max(0, Math.round(targetLife)),
        angle,
        speed,
        spin: 0,
        gravityH: 0,
        gravityV: 0,
        accel: 0,
        friction: 0,
        scale: visualScale,
        expired: false,
        attached: Boolean(attached),
        attachOffsetX: attached?.offsetX,
        attachOffsetY: attached?.offsetY,
        attachOrbitSpeedDeg: attached?.orbitSpd,
      })
    }
    const originPoints: Array<{ x: number; y: number; angleOffset: number }> = []
    const zones = emitter.spawnZonesEnabled === true ? emitter.spawnZones ?? [] : []
    if (zones.length) {
      if (emitter.spawnZoneMode === 'all') {
        for (const zone of zones) {
          if (zone.shape === 'circle') {
            const radius = Math.max(0, zone.radius) * Math.sqrt(rngRef.current.next())
            const theta = rngRef.current.next() * Math.PI * 2
            originPoints.push({ x: baseOriginX + zone.cx + Math.cos(theta) * radius, y: baseOriginY + zone.cy - Math.sin(theta) * radius, angleOffset: zone.angleOffsetDeg ?? 0 })
          } else {
            const minX = Math.min(zone.xMin, zone.xMax)
            const maxX = Math.max(zone.xMin, zone.xMax)
            const minY = Math.min(zone.yMin, zone.yMax)
            const maxY = Math.max(zone.yMin, zone.yMax)
            originPoints.push({
              x: baseOriginX + minX + rngRef.current.next() * (maxX - minX),
              y: baseOriginY + minY + rngRef.current.next() * (maxY - minY),
              angleOffset: zone.angleOffsetDeg ?? 0,
            })
          }
        }
      } else {
        const totalWeight = zones.reduce((sum, zone) => sum + Math.max(0, zone.weight), 0)
        if (totalWeight > 0) {
          let roll = rngRef.current.next() * totalWeight
          let selectedZone = zones[zones.length - 1]
          for (const zone of zones) {
            roll -= Math.max(0, zone.weight)
            if (roll < 0) { selectedZone = zone; break }
          }
          if (selectedZone.shape === 'circle') {
            const radius = Math.max(0, selectedZone.radius) * Math.sqrt(rngRef.current.next())
            const theta = rngRef.current.next() * Math.PI * 2
            originPoints.push({ x: baseOriginX + selectedZone.cx + Math.cos(theta) * radius, y: baseOriginY + selectedZone.cy - Math.sin(theta) * radius, angleOffset: selectedZone.angleOffsetDeg ?? 0 })
          } else {
            const minX = Math.min(selectedZone.xMin, selectedZone.xMax)
            const maxX = Math.max(selectedZone.xMin, selectedZone.xMax)
            const minY = Math.min(selectedZone.yMin, selectedZone.yMax)
            const maxY = Math.max(selectedZone.yMin, selectedZone.yMax)
            originPoints.push({
              x: baseOriginX + minX + rngRef.current.next() * (maxX - minX),
              y: baseOriginY + minY + rngRef.current.next() * (maxY - minY),
              angleOffset: selectedZone.angleOffsetDeg ?? 0,
            })
          }
        }
      }
    } else originPoints.push({ x: baseOriginX, y: baseOriginY, angleOffset: 0 })

    const attachedLayout = (emitter.mode ?? 'normal') === 'layout' && emitter.attachToParent === true
    for (const origin of originPoints) {
      const zoneAngle = origin.angleOffset
      const aimAngle = emitter.aimAtPlayer
        ? Math.atan2(-(simPlayerRef.current.y - origin.y), simPlayerRef.current.x - origin.x) * 180 / Math.PI
        : 0
      const currentFireAngle = attachedLayout ? 0 : aimAngle + baseAngle + accumRef.current + zoneAngle

      if ((emitter.mode ?? 'normal') === 'layout') {
      const layout = layouts.find(item => item.id === emitter.coordinateLayoutId)
      if (!layout?.points.length) return
      if (emitter.attachToParent === true) {
        const orbitSpd = resolveRange(emitter.attachRotateSpeedDeg, 0)
        for (const point of layout.points) {
          addBullet(origin.x + point.dx, origin.y + point.dy, 0, 0, {
            offsetX: point.dx,
            offsetY: point.dy,
            orbitSpd,
          })
        }
      } else {
        const rad = currentFireAngle * Math.PI / 180
        const cos = Math.cos(rad)
        const sin = Math.sin(rad)
        for (const point of layout.points) {
          const rx = point.dx * cos + point.dy * sin
          const ry = point.dy * cos - point.dx * sin
          if (emitter.layoutSpeedMode === 'arrival_ticks') {
            const ticks = Math.max(1, Math.round(resolveRange(emitter.arrivalTicks, 50)))
            const dist = Math.hypot(rx, ry)
            const speed = dist / ticks
            const angle = dist > 0.0001 ? Math.atan2(-ry, rx) * 180 / Math.PI : currentFireAngle
            addBullet(origin.x, origin.y, angle, speed)
          } else {
            const speed = resolveRange(emitter.speed, 4)
            addBullet(origin.x + rx, origin.y + ry, currentFireAngle, speed)
          }
        }
      }
    } else {
      const count = Math.max(1, Math.round(resolveRange(emitter.count, 1)))
      const spread = resolveRange(emitter.spreadDeg, 0)
      const sharedSpeed = emitter.speedPerBullet === true ? 0 : resolveRange(emitter.speed, 4)
      for (let i = 0; i < count; i++) {
        const speed = emitter.speedPerBullet === true ? resolveRange(emitter.speed, 4) : sharedSpeed
        let angle: number
        if (emitter.isCircular === true) {
          angle = currentFireAngle + (360 / count) * i
          if (spread !== 0) angle += (rngRef.current.next() - 0.5) * spread
        } else {
          angle = count === 1
            ? currentFireAngle
            : spread >= 360
              ? currentFireAngle + (360 / count) * i
              : currentFireAngle - spread * 0.5 + (spread / (count - 1)) * i
        }
        addBullet(origin.x, origin.y, angle, speed)
      }
    }
    }
    const stepAngle = attachedLayout ? 0 : resolveRange(emitter.angleStepDeg, 0)
    accumRef.current = attachedLayout ? 0 : (accumRef.current + stepAngle) % 360
  }

  const draw = () => {
    // Rendering can run at any refresh rate. Keep it off the simulation RNG.
    const previewRng = new SeededRng(0x6d2b79f5)
    const resolveRange = (value: NumberOrRange | undefined, fallback: number) =>
      resolveNumberOrRange(value, fallback, previewRng)
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    ctx.clearRect(0, 0, 800, 608)
    ctx.fillStyle = '#0d1420'
    ctx.fillRect(0, 0, 800, 608)
    if (gridVisible) {
      ctx.strokeStyle = 'rgba(130,155,180,.16)'
      ctx.beginPath()
      for (let x = 400; x <= 800; x += gridX) { ctx.moveTo(x + .5, 0); ctx.lineTo(x + .5, 608) }
      for (let x = 400 - gridX; x >= 0; x -= gridX) { ctx.moveTo(x + .5, 0); ctx.lineTo(x + .5, 608) }
      for (let y = 304; y <= 608; y += gridY) { ctx.moveTo(0, y + .5); ctx.lineTo(800, y + .5) }
      for (let y = 304 - gridY; y >= 0; y -= gridY) { ctx.moveTo(0, y + .5); ctx.lineTo(800, y + .5) }
      ctx.stroke()
      ctx.strokeStyle = 'rgba(136,230,204,.55)'
      ctx.beginPath()
      ctx.moveTo(400.5, 0); ctx.lineTo(400.5, 608)
      ctx.moveTo(0, 304.5); ctx.lineTo(800, 304.5)
      ctx.stroke()
    }

    if ((emitter.mode ?? 'normal') === 'layout') {
      const layout = layouts.find(item => item.id === emitter.coordinateLayoutId)
      const spawnRadius = resolveRange(emitter.spawnRadius, 0)
      const spawnDirection = resolveRange(emitter.spawnDirectionDeg, 0) * Math.PI / 180
      const originX = emitter.spawnAtPlayer
        ? simPlayerRef.current.x + Math.cos(spawnDirection) * spawnRadius
        : 400
      const originY = emitter.spawnAtPlayer
        ? simPlayerRef.current.y - Math.sin(spawnDirection) * spawnRadius
        : 304
      const aimAngle = emitter.aimAtPlayer
        ? Math.atan2(-(simPlayerRef.current.y - originY), simPlayerRef.current.x - originX) * 180 / Math.PI
        : 0
      const rad = emitter.attachToParent ? 0 : (aimAngle + accumRef.current + resolveRange(emitter.angleDeg, 0)) * Math.PI / 180
      const cos = Math.cos(rad)
      const sin = Math.sin(rad)
      ctx.fillStyle = 'rgba(116,215,193,.28)'
      ctx.strokeStyle = 'rgba(208,255,244,.45)'
      for (const point of layout?.points ?? []) {
        const x = originX + point.dx * cos + point.dy * sin
        const y = originY + point.dy * cos - point.dx * sin
        ctx.beginPath()
        ctx.arc(x, y, 5, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
    }

    ctx.fillStyle = '#95ead7'
    ctx.strokeStyle = '#d0fff4'
    ctx.beginPath()
    const originX = emitter.spawnAtPlayer ? simPlayerRef.current.x : 400
    const originY = emitter.spawnAtPlayer ? simPlayerRef.current.y : 304
    ctx.arc(originX, originY, 8, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    if (playerGhostVisible) {
      ctx.save()
      ctx.globalAlpha = 0.45
      const ghostDrawn = spriteManager?.drawSprite
        ?         spriteManager.drawSprite(ctx, 'player_idle', hoverPosRef.current.x, hoverPosRef.current.y + 21, 0, { scaleX: 1, alpha: 0.45 })
        : false
      if (!ghostDrawn) {
        ctx.fillStyle = '#f1f5ff'
        ctx.fillRect(hoverPosRef.current.x - 5, hoverPosRef.current.y - 15, 10, 13)
        ctx.fillRect(hoverPosRef.current.x - 4, hoverPosRef.current.y - 21, 8, 8)
      }
      ctx.restore()
    }

    const playerDrawn = spriteManager?.drawSprite
      ? spriteManager.drawSprite(ctx, 'player_idle', simPlayerRef.current.x, simPlayerRef.current.y + 21, 0, { scaleX: 1, alpha: 1 })
      : false
    if (!playerDrawn) {
      ctx.fillStyle = '#f1f5ff'
      ctx.fillRect(simPlayerRef.current.x - 5, simPlayerRef.current.y - 15, 10, 13)
      ctx.fillRect(simPlayerRef.current.x - 4, simPlayerRef.current.y - 21, 8, 8)
      ctx.fillStyle = '#111321'
      ctx.fillRect(simPlayerRef.current.x + 1, simPlayerRef.current.y - 19, 2, 2)
      ctx.fillStyle = '#ff7291'
      ctx.fillRect(simPlayerRef.current.x - 5, simPlayerRef.current.y - 3, 4, 3)
      ctx.fillRect(simPlayerRef.current.x + 1, simPlayerRef.current.y - 3, 4, 3)
    }

    const target = getBulletBlueprint()
    for (const bullet of bulletsRef.current) {
      const sprite = target?.visual?.sprite
      if (sprite && sprite !== 'none' && spriteManager?.drawSprite) {
        const fixedAngle = resolveRange(target.visual?.imageAngle, 0)
        const angleSpeed = resolveRange(target.visual?.imageAngleSpeed, 0)
        const spinSpeed = typeof target.spinSpeed === 'number' ? target.spinSpeed : 0
        const rotationDeg = target.visual?.followDirection === true
          ? -bullet.angle + (target.visual.imageAngleOffset ?? 0)
          : fixedAngle + bullet.ageTicks * angleSpeed + bullet.spin + bullet.ageTicks * spinSpeed
        spriteManager.drawSprite(ctx, sprite as never, bullet.x, bullet.y, Math.floor(bullet.ageTicks / 4), {
          scaleX: bullet.scale,
          scaleY: bullet.scale,
          rotation: rotationDeg * Math.PI / 180,
          fillColor: target?.visual?.fillColor,
          outlineColor: target?.visual?.outlineColor,
          tint: target?.visual?.tint,
        })
      } else {
        ctx.fillStyle = target?.visual?.fillColor ?? '#ff5a68'
        ctx.beginPath()
        ctx.arc(bullet.x, bullet.y, 5 * bullet.scale, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }

  const restart = useEffectEvent(resetPreview)
  useEffect(() => {
    if (isOpen) restart()
  }, [isOpen, emitter, layouts])

  const renderFrame = useEffectEvent((now: number) => {
    if (lastRef.current === 0) lastRef.current = now
    if (running) {
      accumulatorRef.current += Math.min(100, now - lastRef.current)
      while (accumulatorRef.current >= 20) {
        step()
        accumulatorRef.current -= 20
      }
    }
    lastRef.current = now
    draw()
  })
  useEffect(() => {
    if (!isOpen) return
    const loop = (now: number) => {
      renderFrame(now)
      rafRef.current = requestAnimationFrame(loop)
    }
    rafRef.current = requestAnimationFrame(loop)
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
  }, [isOpen])

  const targetLayoutName = layouts.find(layout => layout.id === emitter.coordinateLayoutId)?.name

  return <FloatingWindow title={`발사기 옵션 · ${emitter.name ?? emitter.id}`} isOpen={isOpen}
    initialPosition={{ x: 110, y: 48 }} zIndex={zIndex} onFocus={onFocus} width={1180} onClose={onClose}>
    <div className="emitter-options-window">
      <div className="emitter-options-toolbar">
        <button type="button" onClick={() => setRunning(value => !value)}>
          {running ? '정지' : '발사'}
        </button>
        <button type="button" onClick={() => { resetPreview(); draw() }}>클리어</button>
        <label><input type="checkbox" checked={gridVisible} onChange={event => setGridVisible(event.target.checked)} /> 격자 표시</label>
        <label>격자 X<CommitNumberInput min={4} max={200} value={gridX}
          onCommit={value => setGridX(Math.max(4, value))} /></label>
        <label>격자 Y<CommitNumberInput min={4} max={200} value={gridY}
          onCommit={value => setGridY(Math.max(4, value))} /></label>
      </div>
      <div className="emitter-options-content">
        <aside className="emitter-options-settings">
          <label className="emitter-options-layout-select">대상 탄막
            <select value={emitter.spawnBlueprintId ?? emitter.bulletBlueprintId ?? ''} onChange={event =>
              update({
                spawnBlueprintId: event.target.value || undefined,
                bulletBlueprintId: undefined,
                enabled: event.target.value ? (emitter.spawnBlueprintId ? emitter.enabled : true) : false,
              })}>
              <option value="">없음</option>
              {blueprints.map(blueprint => <option key={blueprint.id} value={blueprint.id}>{blueprint.name}</option>)}
            </select>
          </label>
          <div className="emitter-options-common">
            <label className="blueprint-checkbox"><span className="blueprint-checkbox-control">
              <input type="checkbox" checked={emitter.spawnAtPlayer === true}
                onChange={event => update({ spawnAtPlayer: event.target.checked })} />
              <span>플레이어 위치에서 생성</span>
            </span></label>
            <label className="blueprint-checkbox"><span className="blueprint-checkbox-control">
              <input type="checkbox" checked={emitter.aimAtPlayer === true}
                onChange={event => update({ aimAtPlayer: event.target.checked })} />
              <span>플레이어 방향으로</span>
            </span></label>
            {emitter.spawnAtPlayer === true && <>
              <RandomizableNumberInput label="반경" unit="px" value={emitter.spawnRadius}
                defaultValue={0} min={0} max={1000} step={1}
                onCommit={value => update({ spawnRadius: value })} />
              <RandomizableNumberInput label="방향" unit="°" value={emitter.spawnDirectionDeg}
                defaultValue={0} min={-360} max={360} step={1}
                onCommit={value => update({ spawnDirectionDeg: value })} />
            </>}
          </div>
          <div className={`emitter-options-timing ${Math.round(emitter.emitCount ?? 0) === 1 ? 'opacity-40 pointer-events-none' : ''}`}>
            <label>발사 주기 (틱)
              <CommitNumberInput min={1} max={30000} step={1} required
                disabled={Math.round(emitter.emitCount ?? 0) === 1}
                value={typeof emitter.intervalTicks === 'number'
                  ? emitter.intervalTicks
                  : (emitter.intervalTicks?.min + emitter.intervalTicks?.max) / 2}
                onCommit={value => update({ intervalTicks: Math.max(1, Math.round(value)) })} />
            </label>
            <label>시작 지연 (틱)
              <CommitNumberInput min={0} max={300000} step={1} required
                value={typeof emitter.startDelayTicks === 'number'
                  ? emitter.startDelayTicks
                  : emitter.startDelayTicks
                    ? (emitter.startDelayTicks.min + emitter.startDelayTicks.max) / 2
                    : 0}
                onCommit={value => update({ startDelayTicks: Math.max(0, Math.round(value)) })} />
            </label>
          </div>
          <div className="emitter-mode-tabs">
            <button type="button" className={(emitter.mode ?? 'normal') === 'normal' ? 'active' : ''}
              onClick={() => update({ mode: 'normal' })}>일반 발사</button>
            <button type="button" className={(emitter.mode ?? 'normal') === 'layout' ? 'active' : ''}
              onClick={() => update({ mode: 'layout' })}>좌표 배치</button>
          </div>
          {(emitter.mode ?? 'normal') === 'normal' ? <>
            <label className="blueprint-checkbox"><span className="blueprint-checkbox-control">
              <input type="checkbox" checked={emitter.isCircular === true}
                onChange={event => update({ isCircular: event.target.checked })} />
              <span>원형 발사</span>
            </span></label>
            <RandomizableNumberInput label="발사 수" value={emitter.count} defaultValue={1} min={1} max={1000} integer
              onCommit={value => update({ count: value })} />
            <RandomizableNumberInput label="초기 발사 각도" unit="°" value={emitter.angleDeg}
              defaultValue={0} onCommit={value => update({ angleDeg: value })} />
            <RandomizableNumberInput label="퍼짐각" unit="°" value={emitter.spreadDeg} defaultValue={0}
              min={0} max={360} onCommit={value => update({ spreadDeg: value })} />
            <RandomizableNumberInput label="각도 더하기" unit="°" value={emitter.angleStepDeg} defaultValue={0}
              onCommit={value => update({ angleStepDeg: value })} />
            <RandomizableNumberInput label="초기 속도" unit="px/tick" value={emitter.speed} defaultValue={4}
              min={0} max={100} step={0.1} onCommit={value => update({ speed: value })} />
            <div className="random-sign-toggle">
              <span>속도 적용</span>
              <button type="button"
                className={`random-toggle ${emitter.speedPerBullet === true ? 'active' : ''}`}
                aria-pressed={emitter.speedPerBullet === true}
                onClick={() => update({ speedPerBullet: emitter.speedPerBullet !== true })}>개별 적용</button>
            </div>
          </> : <>
            <label className="emitter-options-layout-select">좌표 배치
              <div>
                <select value={emitter.coordinateLayoutId ?? ''} onChange={event =>
                  update({ coordinateLayoutId: event.target.value || undefined })}>
                  <option value="">배치 선택</option>
                  {layouts.map(layout => <option key={layout.id} value={layout.id}>{layout.name}</option>)}
                </select>
                <button type="button" onClick={onCreateLayout}>+ 생성</button>
              </div>
            </label>
            {emitter.coordinateLayoutId && <button type="button" className="emitter-layout-edit"
              onClick={() => onOpenLayout(emitter.coordinateLayoutId!)}>편집 · {targetLayoutName ?? '좌표 배치'}</button>}
            <label className="blueprint-checkbox"><span className="blueprint-checkbox-control">
              <input type="checkbox" checked={emitter.attachToParent === true}
                onChange={event => update({ attachToParent: event.target.checked })} />
              <span>부모에 부착</span>
            </span></label>
            {emitter.attachToParent === true
              ? <RandomizableNumberInput label="회전 속도" unit="°/틱"
                  value={emitter.attachRotateSpeedDeg} defaultValue={0}
                  step={0.1} onCommit={value => update({ attachRotateSpeedDeg: value })} />
              : <>
            <div className="emitter-speed-mode">
              <button type="button" className={(emitter.layoutSpeedMode ?? 'fixed') === 'fixed' ? 'active' : ''}
                onClick={() => update({ layoutSpeedMode: 'fixed' })}>초기 속도</button>
              <button type="button" className={emitter.layoutSpeedMode === 'arrival_ticks' ? 'active' : ''}
                onClick={() => update({ layoutSpeedMode: 'arrival_ticks' })}>거리 비례 속도</button>
            </div>
            {(emitter.layoutSpeedMode ?? 'fixed') === 'fixed'
              ? <RandomizableNumberInput label="초기 속도" unit="px/tick" value={emitter.speed} defaultValue={4}
                  min={0} max={100} step={0.1} onCommit={value => update({ speed: value })} />
              : <RandomizableNumberInput label="도착 틱" value={emitter.arrivalTicks} defaultValue={50}
                  min={1} max={300000} integer onCommit={value => update({ arrivalTicks: value })} />}
            <RandomizableNumberInput label="발사 각도" unit="°" value={emitter.angleDeg}
              defaultValue={0} onCommit={value => update({ angleDeg: value })} />
            <RandomizableNumberInput label="각도 더하기" unit="°" value={emitter.angleStepDeg} defaultValue={0}
              onCommit={value => update({ angleStepDeg: value })} />
              </>}
          </>}
        </aside>
        <canvas ref={canvasRef} width={800} height={608} className="emitter-options-canvas touch-none select-none cursor-crosshair"
          onPointerMove={event => {
            const rect = event.currentTarget.getBoundingClientRect()
            const x = Math.max(0, Math.min(800, ((event.clientX - rect.left) / rect.width) * 800))
            const y = Math.max(0, Math.min(608, ((event.clientY - rect.top) / rect.height) * 608))
            const next = { x, y }
            hoverPosRef.current = next
            setPlayerGhostVisible(true)
            if (playerDraggingRef.current) simPlayerRef.current = next
          }}
          onPointerEnter={event => {
            setPlayerGhostVisible(true)
            const rect = event.currentTarget.getBoundingClientRect()
            hoverPosRef.current = {
              x: Math.max(0, Math.min(800, ((event.clientX - rect.left) / rect.width) * 800)),
              y: Math.max(0, Math.min(608, ((event.clientY - rect.top) / rect.height) * 608)),
            }
          }}
          onPointerLeave={() => {
            setPlayerGhostVisible(false)
          }}
          onPointerDown={event => {
            if (event.button !== 0) return
            event.currentTarget.setPointerCapture(event.pointerId)
            playerDraggingRef.current = true
            const rect = event.currentTarget.getBoundingClientRect()
            const next = {
              x: Math.max(0, Math.min(800, ((event.clientX - rect.left) / rect.width) * 800)),
              y: Math.max(0, Math.min(608, ((event.clientY - rect.top) / rect.height) * 608)),
            }
            simPlayerRef.current = next
            hoverPosRef.current = next
          }}
          onPointerUp={event => {
            playerDraggingRef.current = false
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId)
            }
          }}
          onPointerCancel={event => {
            playerDraggingRef.current = false
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId)
            }
          }}
          aria-label="발사기 서브 시뮬레이션" />
      </div>
    </div>
  </FloatingWindow>
}
