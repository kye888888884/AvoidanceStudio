import type { BulletBehaviorStep } from '../types/timeline'
import { updateMotion } from './Physics'
import type { MotionState } from './Physics'

interface Motion2DState extends MotionState {
  x: number
  y: number
  baseX: number
  baseY: number
  anchorX: number
  anchorY: number
  radialSpeed: number
  angularSpeed: number
  polarRadius: number
  polarAngle: number
  polarOriginX: number
  polarOriginY: number
  behaviorSteps: BulletBehaviorStep[]
  behaviorStepIndex: number
}

type MovementMode = 'bullet' | 'emitter' | 'linear' | 'none'

export function stepMotion50fps(
  state: Motion2DState,
  age: number,
  applyStep: (step: BulletBehaviorStep) => void,
  movement: () => MovementMode,
) {
  while (state.behaviorStepIndex < state.behaviorSteps.length &&
      state.behaviorSteps[state.behaviorStepIndex].atTick <= age) {
    const step = state.behaviorSteps[state.behaviorStepIndex++]
    if (step.accel !== undefined) state.accel = step.accel
    if (step.curve !== undefined) state.curve = step.curve
    if (step.gravity !== undefined) state.gravity = step.gravity
    if (step.gravityDirection !== undefined) state.gravityDirection = step.gravityDirection
    if (step.friction !== undefined) state.friction = Math.max(0, step.friction)
    if (step.radialSpeed !== undefined) state.radialSpeed = step.radialSpeed
    if (step.angularSpeed !== undefined) state.angularSpeed = step.angularSpeed
    applyStep(step)
  }
  updateMotion(state)
  const mode = movement()
  if (mode === 'none') return
  if (mode === 'linear') {
    state.x += state.vx
    state.y += state.vy
  } else if (mode === 'bullet' && state.radialSpeed === 0 && state.angularSpeed === 0) {
    state.x += state.vx
    state.y += state.vy
    state.baseX = state.x
    state.baseY = state.y
    const x = state.x - state.anchorX
    const y = state.y - state.anchorY
    state.polarRadius = Math.hypot(x, y)
    state.polarAngle = Math.atan2(y, x)
    state.polarOriginX = x
    state.polarOriginY = y
  } else {
    state.baseX += state.vx
    state.baseY += state.vy
    state.polarRadius = Math.max(0, state.polarRadius + state.radialSpeed)
    state.polarAngle += state.angularSpeed * Math.PI / 180
    state.x = state.baseX + state.polarRadius * Math.cos(state.polarAngle) - state.polarOriginX
    state.y = state.baseY + state.polarRadius * Math.sin(state.polarAngle) - state.polarOriginY
  }
}
