import type { EntityBlueprint } from '../../types/blueprint'
import { objectCategory } from '../../types/blueprint'
import { CommitNumberInput, CommitInput, RandomizableNumberInput } from '../components/CommitInputs'

interface BlueprintPhysicsSectionProps {
  selected: EntityBlueprint
  update: (patch: Partial<EntityBlueprint>) => void
  updatePropertyModule: (type: 'Linear' | 'Gravity', patch: Record<string, unknown>) => void
}

export function BlueprintPhysicsSection({ selected, update, updatePropertyModule }: BlueprintPhysicsSectionProps) {
  return (
      <details className="blueprint-section-dropdown" open>
        <summary>② 속성 · 이동 / 물리 / 수명</summary>
        {(() => {
          const linear = selected.modules.find(module => module.type === 'Linear')
          const gravity = selected.modules.find(module => module.type === 'Gravity')
          const linearValues = linear?.type === 'Linear' ? linear : undefined
          const gravityValues = gravity?.type === 'Gravity' ? gravity : undefined
          return <>
            {objectCategory(selected) === 'bullet' && <details className="blueprint-property-dropdown" open>
              <summary>기본 이동 및 회전</summary>
              <div className="blueprint-number-grid">
                <RandomizableNumberInput label="초기 속도" value={linearValues?.speed} defaultValue={2}
                  min={0} max={100} step={0.1}
                  onCommit={value => updatePropertyModule('Linear', { speed: value })} />
                <RandomizableNumberInput label="초기 이동 각도" unit="°" value={linearValues?.angle}
                  defaultValue={0} min={-10000} max={10000}
                  onCommit={value => updatePropertyModule('Linear', { angle: value })} />
                <label>가속도
                  <CommitInput type="number" step="0.01" value={String(linearValues?.accel ?? 0)}
                    onCommit={value => updatePropertyModule('Linear', { accel: Number(value) })} />
                </label>
                <label>마찰 / 감속
                  <CommitInput type="number" min={0} step="0.01" value={String(linearValues?.friction ?? 0)}
                    onCommit={value => updatePropertyModule('Linear', { friction: Math.max(0, Number(value)) })} />
                </label>
                <RandomizableNumberInput label="자체 회전 속도" unit="°/틱"
                  value={selected.spinSpeed} defaultValue={0} min={-180} max={180} step={0.1}
                  onCommit={value => update({ spinSpeed: value })} />
                <div className="random-sign-toggle">
                  <span>± 회전 방향</span>
                  <button type="button"
                    className={`random-toggle ${(selected.spinRandomSign ?? false) ? 'active' : ''}`}
                    aria-pressed={selected.spinRandomSign ?? false}
                    onClick={() => update({ spinRandomSign: !(selected.spinRandomSign ?? false) })}>랜덤</button>
                </div>
              </div>
            </details>}

            {objectCategory(selected) === 'bullet' && <details className="blueprint-property-dropdown" open>
              <summary>중력 · Gravity</summary>
              <div className="blueprint-number-grid">
                <label>중력 크기
                  <CommitInput type="number" min={-10} max={10} step="0.01"
                    value={String(gravityValues?.gravity ?? 0)}
                    onCommit={value => updatePropertyModule('Gravity', { gravity: Number(value) })} />
                </label>
                <label>중력 방향 (°)
                  <CommitInput type="number" min={-10000} max={10000} step="1"
                    value={String(gravityValues?.gravityDirection ?? 270)}
                    onCommit={value => updatePropertyModule('Gravity', { gravityDirection: Number(value) })} />
                </label>
              </div>
            </details>}

            {objectCategory(selected) === 'bullet' && <details className="blueprint-property-dropdown speed-pulse-controls" open>
              <summary>주기적 속도 펄스 · Periodic Velocity Pulse</summary>
              <label className="blueprint-checkbox"><span className="blueprint-checkbox-control"><input type="checkbox"
                checked={selected.speedPulse?.enabled ?? false}
                onChange={event => update({ speedPulse: {
                  enabled: event.target.checked,
                  intervalTicks: selected.speedPulse?.intervalTicks ?? 25,
                  mode: selected.speedPulse?.mode ?? 'set',
                  speed: selected.speedPulse?.speed ?? 8,
                } })} /> <span>주기적 속도 펄스 활성화</span></span></label>
              {selected.speedPulse?.enabled && <>
                <label>펄스 주기 (틱)
                  <CommitNumberInput min={1} max={30000} step={1} required
                    value={selected.speedPulse.intervalTicks}
                    onCommit={value => update({ speedPulse: { ...selected.speedPulse!, intervalTicks: Math.max(1, Math.round(value)) } })} />
                </label>
                <div className="speed-pulse-mode" role="group" aria-label="속도 펄스 방식">
                  <button type="button" className={selected.speedPulse.mode === 'set' ? 'active' : ''}
                    onClick={() => update({ speedPulse: { ...selected.speedPulse!, mode: 'set' } })}>설정 (Set)</button>
                  <button type="button" className={selected.speedPulse.mode === 'add' ? 'active' : ''}
                    onClick={() => update({ speedPulse: { ...selected.speedPulse!, mode: 'add' } })}>가산 (Add)</button>
                </div>
                <RandomizableNumberInput label="펄스 속도" value={selected.speedPulse.speed} defaultValue={8}
                  min={0} max={100} step={0.1}
                  onCommit={speed => update({ speedPulse: { ...selected.speedPulse!, speed } })} />
              </>}
            </details>}

            <details className="blueprint-property-dropdown bounce-controls" open>
              <summary>블럭 충돌 · Block Collision</summary>
              {objectCategory(selected) === 'block'
                ? <div className="blueprint-number-grid">
                    <label className="blueprint-checkbox"><span className="blueprint-checkbox-control">
                      <input type="checkbox" checked={selected.collidable !== false}
                        onChange={event => update({ collidable: event.target.checked })} />
                      <span>충돌 판정</span>
                    </span></label>
                    <label className="blueprint-checkbox"><span className="blueprint-checkbox-control">
                      <input type="checkbox" checked={selected.carryPlayer === true}
                        onChange={event => update({ carryPlayer: event.target.checked })} />
                      <span>탑승 시 플레이어 함께 이동 (Carry)</span>
                    </span></label>
                  </div>
                : <>
                  <label className="blueprint-checkbox"><span className="blueprint-checkbox-control"><input type="checkbox"
                    checked={selected.bounce?.enabled ?? false}
                    onChange={event => update({ bounce: {
                      enabled: event.target.checked,
                      maxBounces: selected.bounce?.maxBounces ?? 0,
                      onExhaust: selected.bounce?.onExhaust ?? 'destroy',
                    } })} /> <span>블럭에 튕김 / 반사</span></span></label>
                  {selected.bounce?.enabled && <>
                    <RandomizableNumberInput label="최대 튕김 횟수" unit="0 = 무제한"
                      value={selected.bounce.maxBounces} defaultValue={0} min={0} max={100000} integer
                      onCommit={value => update({ bounce: { ...selected.bounce!, maxBounces: value } })} />
                    <RandomizableNumberInput label="틱 후부터 튕김" unit="틱"
                      value={selected.bounceDelayTicks} defaultValue={0} min={0} max={300000} integer
                      onCommit={value => update({ bounceDelayTicks: value })} />
                    <label className="text-xs text-zinc-300">반사 소진 후
                      <select className="bg-zinc-950 border border-zinc-700 text-zinc-100 rounded px-2 py-1 text-xs focus:outline-none focus:border-sky-500" value={selected.bounce.onExhaust ?? 'destroy'} onChange={event =>
                        update({ bounce: { ...selected.bounce!, onExhaust: event.target.value as 'pass_through' | 'destroy' } })}>
                        <option value="destroy">소멸</option>
                        <option value="pass_through">통과</option>
                      </select>
                    </label>
                  </>}
                </>}
            </details>

            {objectCategory(selected) === 'bullet' && <details className="blueprint-property-dropdown" open>
              <summary>수명 및 화면 밖 처리</summary>
              <RandomizableNumberInput label="수명" unit="틱 (0=무제한)" value={selected.maxTicks}
                defaultValue={0} min={0} max={300000} integer
                onCommit={value => update({ maxTicks: value })} />
              <label className="blueprint-checkbox" title="카메라 줌아웃 등 화면 밖에서 대기하는 패턴용">
                <span className="blueprint-checkbox-control"><input type="checkbox"
                  checked={selected.keepAliveOffscreen ?? false}
                  onChange={event => update({ keepAliveOffscreen: event.target.checked })} />
                  <span>화면 밖 유지 (자동 제거 안 함)</span>
                </span>
              </label>
            </details>}
          </>
        })()}
      </details>
  )
}
