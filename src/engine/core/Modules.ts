import type { BehaviorModule, PathModule, SplitModule, TimelineModule } from '../../types/blueprint'
import type { Actor } from './Actor'
import type { ActorWorld } from './ActorWorld'

export interface BehaviorModuleInstance {
  definition: BehaviorModule
  step(actor: Actor, world: ActorWorld): void
}

abstract class ModuleInstance<T extends BehaviorModule> implements BehaviorModuleInstance {
  definition: T
  protected elapsed = 0

  constructor(definition: T) {
    this.definition = { ...definition } as T
  }

  abstract step(actor: Actor, world: ActorWorld): void
}

class LinearInstance extends ModuleInstance<Extract<BehaviorModule, { type: 'Linear' }>> {
  private initialized = false

  step(actor: Actor, world: ActorWorld) {
    const module = this.definition
    if (!this.initialized) {
      actor.speed = typeof module.speed === 'number' ? module.speed : (module.speed.min + module.speed.max) / 2
      if (module.angle !== undefined) {
        actor.angle = typeof module.angle === 'number' ? module.angle : (module.angle.min + module.angle.max) / 2
      }
      this.initialized = true
    }
    actor.speed = Math.max(0, actor.speed + (module.accel ?? 0))
    actor.angle += module.curve ?? 0
    const angle = actor.angle * Math.PI / 180
    actor.hspeed = Math.cos(angle) * actor.speed
    actor.vspeed = -Math.sin(angle) * actor.speed
    if (module.friction) {
      actor.speed = Math.max(0, actor.speed - module.friction)
      const ratio = actor.speed / (Math.hypot(actor.hspeed, actor.vspeed) || 1)
      actor.hspeed *= ratio
      actor.vspeed *= ratio
    }
    // Gravity integrates the combined velocity after all Linear updates.
    if (!actor.modules.some(item => item.definition.enabled !== false && item.definition.type === 'Gravity')) {
      actor.moveBy(actor.hspeed, actor.vspeed, world)
    }
    if (module.spinSpeed) actor.angle += module.spinSpeed
  }
}

class GravityInstance extends ModuleInstance<Extract<BehaviorModule, { type: 'Gravity' }>> {
  private initialized = false

  step(actor: Actor, world: ActorWorld) {
    const module = this.definition
    if (!this.initialized) {
      if (module.hspeed !== undefined) actor.hspeed = module.hspeed
      if (module.vspeed !== undefined) actor.vspeed = module.vspeed
      this.initialized = true
    }
    const direction = (module.gravityDirection ?? 270) * Math.PI / 180
    actor.hspeed += Math.cos(direction) * module.gravity
    actor.vspeed -= Math.sin(direction) * module.gravity
    if (actor.modules.some(item => item.definition.enabled !== false && item.definition.type === 'Linear')) {
      actor.speed = Math.hypot(actor.hspeed, actor.vspeed)
      actor.angle = Math.atan2(-actor.vspeed, actor.hspeed) * 180 / Math.PI
    }
    actor.moveBy(actor.hspeed, actor.vspeed, world)
  }
}

class OrbitInstance extends ModuleInstance<Extract<BehaviorModule, { type: 'Orbit' }>> {
  private angle: number
  private radius: number
  private configuredRadius: number
  private initialized = false

  constructor(definition: Extract<BehaviorModule, { type: 'Orbit' }>) {
    super(definition)
    this.angle = (definition.startAngleDeg ?? 0) * Math.PI / 180
    this.radius = Math.max(0, definition.radius)
    this.configuredRadius = this.radius
  }

  step(actor: Actor, world: ActorWorld) {
    if (this.definition.radius !== this.configuredRadius) {
      this.radius = Math.max(0, this.definition.radius)
      this.configuredRadius = this.radius
    }
    if (!this.initialized) {
      if (actor.parent && this.definition.startAngleDeg === undefined) {
        this.angle = Math.atan2(-actor.localY, actor.localX)
        this.radius = Math.hypot(actor.localX, actor.localY) || this.radius
      } else if (!actor.parent && this.definition.startAngleDeg === undefined) {
        const anchorX = this.definition.anchorX ?? world.width / 2
        const anchorY = this.definition.anchorY ?? world.height / 2
        this.angle = Math.atan2(-(actor.y - anchorY), actor.x - anchorX)
        this.radius = Math.hypot(actor.x - anchorX, actor.y - anchorY) || this.radius
      }
      this.initialized = true
    }
    this.angle += this.definition.angularSpeed * Math.PI / 180
    this.radius = Math.max(0, this.radius + (this.definition.radialSpeed ?? 0))
    if (actor.parent) {
      actor.localX = Math.cos(this.angle) * this.radius
      actor.localY = -Math.sin(this.angle) * this.radius
    } else {
      const anchorX = this.definition.anchorX ?? world.width / 2
      const anchorY = this.definition.anchorY ?? world.height / 2
      actor.setPosition(anchorX + Math.cos(this.angle) * this.radius, anchorY - Math.sin(this.angle) * this.radius)
    }
  }
}

class WaveInstance extends ModuleInstance<Extract<BehaviorModule, { type: 'Wave' }>> {
  private previous = 0

  step(actor: Actor, world: ActorWorld) {
    const direction = Math.atan2(-actor.vspeed, actor.hspeed)
    this.elapsed++
    const offset = Math.sin(this.elapsed * this.definition.frequency) * this.definition.amplitude
    const delta = offset - this.previous
    this.previous = offset
    actor.moveBy(-Math.sin(direction) * delta, Math.cos(direction) * delta, world)
  }
}

class BounceInstance extends ModuleInstance<Extract<BehaviorModule, { type: 'Bounce' }>> {
  private bounces = 0

  step(actor: Actor, world: ActorWorld) {
    if (this.bounces >= this.definition.maxBounces) return
    const edges = this.definition.edges ?? ['left', 'right', 'top', 'bottom']
    let bounced = false
    if (edges.includes('left') && actor.x < 0) { actor.setPosition(0, actor.y); actor.hspeed = Math.abs(actor.hspeed); bounced = true }
    if (edges.includes('right') && actor.x > world.width) { actor.setPosition(world.width, actor.y); actor.hspeed = -Math.abs(actor.hspeed); bounced = true }
    if (edges.includes('top') && actor.y < 0) { actor.setPosition(actor.x, 0); actor.vspeed = Math.abs(actor.vspeed); bounced = true }
    if (edges.includes('bottom') && actor.y > world.height) { actor.setPosition(actor.x, world.height); actor.vspeed = -Math.abs(actor.vspeed); bounced = true }
    if (bounced) {
      this.bounces++
      actor.speed = Math.hypot(actor.hspeed, actor.vspeed)
      actor.angle = (360 - Math.atan2(actor.vspeed, actor.hspeed) * 180 / Math.PI) % 360
    }
  }
}

class PathInstance extends ModuleInstance<PathModule> {
  private startX: number | null = null
  private startY: number | null = null

  step(actor: Actor) {
    const points = this.definition.points
    if (!points.length) return
    if (this.startX === null || this.startY === null) {
      this.startX = actor.parent ? actor.localX : actor.x
      this.startY = actor.parent ? actor.localY : actor.y
    }
    this.elapsed++
    let remaining = this.elapsed
    let fromX = this.startX
    let fromY = this.startY
    for (const point of points) {
      const duration = Math.max(1, Math.floor(point.durationTicks))
      if (remaining <= duration) {
        const ratio = remaining / duration
        const x = fromX + (point.x - fromX) * ratio
        const y = fromY + (point.y - fromY) * ratio
        if (actor.parent) {
          actor.localX = x
          actor.localY = y
        } else {
          actor.setPosition(x, y)
        }
        return
      }
      remaining -= duration
      fromX = point.x
      fromY = point.y
    }
    const last = points[points.length - 1]
    if (this.definition.loop) {
      this.elapsed = 0
      this.startX = last.x
      this.startY = last.y
    } else if (actor.parent) {
      actor.localX = last.x
      actor.localY = last.y
    } else {
      actor.setPosition(last.x, last.y)
    }
  }
}

class SplitInstance extends ModuleInstance<SplitModule> {
  private fired = false
  private previousBeat = 0
  private initialized = false

  step(actor: Actor, world: ActorWorld) {
    if (this.fired) return
    const trigger = this.definition.trigger
    if (!this.initialized) {
      this.previousBeat = world.beatCounter
      this.initialized = true
    }
    const due = trigger === 'tick'
      ? actor.ageTicks >= (this.definition.atTick ?? 0)
      : trigger === 'beat' && world.beatCounter > this.previousBeat
    this.previousBeat = world.beatCounter
    if (due) {
      this.fired = true
      world.splitActor(actor, this.definition)
    }
  }
}

class ScaleInstance extends ModuleInstance<Extract<BehaviorModule, { type: 'Scale' }>> {
  step(actor: Actor) {
    actor.applyScaleModule(this.definition)
  }
}

class TimelineInstance extends ModuleInstance<TimelineModule> {
  private applied = new Set<number>()

  step(actor: Actor, world: ActorWorld) {
    for (const [index, item] of this.definition.steps.entries()) {
      if (item.atTick !== actor.ageTicks || this.applied.has(index)) continue
      this.applied.add(index)
      world.applyPatch(actor, item.patch)
    }
  }
}

export function createBehaviorModule(definition: BehaviorModule): BehaviorModuleInstance {
  switch (definition.type) {
    case 'Linear': return new LinearInstance(definition)
    case 'Gravity': return new GravityInstance(definition)
    case 'Orbit': return new OrbitInstance(definition)
    case 'Wave': return new WaveInstance(definition)
    case 'Bounce': return new BounceInstance(definition)
    case 'Path': return new PathInstance(definition)
    case 'Split': return new SplitInstance(definition)
    case 'Scale': return new ScaleInstance(definition)
    case 'Timeline': return new TimelineInstance(definition)
  }
}

export function isSplitModule(module: BehaviorModuleInstance): module is BehaviorModuleInstance & { definition: SplitModule } {
  return module.definition.type === 'Split'
}
