const radians = (degrees: number) => degrees * Math.PI / 180

export interface MotionState {
  vx: number
  vy: number
  accel: number
  curve: number
  gravity: number
  gravityDirection: number
  friction: number
}

export function updateMotion(state: MotionState) {
  let speed = Math.hypot(state.vx, state.vy)
  let angle = Math.atan2(state.vy, state.vx)
  if (state.accel || state.curve) {
    speed = Math.max(0, speed + state.accel)
    angle += radians(state.curve)
    state.vx = Math.cos(angle) * speed
    state.vy = Math.sin(angle) * speed
  }

  const gravityAngle = radians(state.gravityDirection)
  state.vx += Math.cos(gravityAngle) * state.gravity
  state.vy -= Math.sin(gravityAngle) * state.gravity

  speed = Math.hypot(state.vx, state.vy)
  if (state.friction > 0 && speed > 0) {
    const frictionSpeed = Math.max(0, speed - state.friction)
    const scale = frictionSpeed / speed
    state.vx *= scale
    state.vy *= scale
  }
}

export function velocityFromDirection(speed: number, direction: number) {
  const angle = radians(direction)
  return {
    vx: Math.cos(angle) * speed,
    vy: -Math.sin(angle) * speed,
  }
}
