import type { TimelineProject } from '../types/timeline'
import { getBlueprintEmitters } from '../types/blueprint'
import { formatTime } from './time'

export interface BlueprintReference {
  type: 'marker' | 'object' | 'block'
  label: string
  detail: string
}

export function getBlueprintReferences(project: TimelineProject, blueprintId: string): BlueprintReference[] {
  const references: BlueprintReference[] = []
  const generatedEmitterId = blueprintId.startsWith('legacy-emitter:')
    ? blueprintId.slice('legacy-emitter:'.length)
    : null

  project.markers.forEach((marker, markerIndex) => {
    marker.events.forEach(event => {
      const spawn = event.spawn ?? event.params.spawn
      if (event.type === 'spawn' && spawn?.blueprintId === blueprintId) {
        references.push({
          type: 'marker',
          label: `마커 ${markerIndex + 1} (${formatTime(marker.timeSec, 2)})`,
          detail: '오브젝트 생성',
        })
      } else if (event.type === 'control' &&
          (event.control ?? event.params.control)?.targetBlueprintId === blueprintId) {
        references.push({
          type: 'marker',
          label: `마커 ${markerIndex + 1} (${formatTime(marker.timeSec, 2)})`,
          detail: '오브젝트 제어 대상',
        })
      } else if (event.type === 'set_emitter' && event.params.targetBlueprintId === blueprintId) {
        references.push({
          type: 'marker',
          label: `마커 ${markerIndex + 1} (${formatTime(marker.timeSec, 2)})`,
          detail: '발사기 제어 대상',
        })
      } else if (generatedEmitterId && event.type === 'spawn_emitter' &&
          event.params.emitterDefId === generatedEmitterId) {
        references.push({
          type: 'marker',
          label: `마커 ${markerIndex + 1} (${formatTime(marker.timeSec, 2)})`,
          detail: '레거시 발사기 생성',
        })
      }
    })
  })

  for (const owner of project.blueprints ?? []) {
    if (owner.id === blueprintId) continue
    if (getBlueprintEmitters(owner).some(emitter => emitter.enabled !== false && emitter.spawnBlueprintId === blueprintId)) {
      references.push({ type: 'object', label: `오브젝트 [${owner.name}]`, detail: '발사 대상' })
    }
    for (const module of owner.modules) {
      if (module.enabled !== false && module.type === 'Split' && module.spawnBlueprintId === blueprintId) {
        references.push({ type: 'object', label: `오브젝트 [${owner.name}]`, detail: '분열 대상' })
      }
    }
    for (const attachment of owner.attachments ?? []) {
      if (attachment.blueprintId === blueprintId) {
        references.push({ type: 'object', label: `오브젝트 [${owner.name}]`, detail: '부착 오브젝트' })
      }
    }
  }

  for (const segment of project.blockSegments ?? []) {
    if (segment.blocks.some(block => (block as typeof block & { blueprintId?: string }).blueprintId === blueprintId)) {
      references.push({ type: 'block', label: `블럭 구간 [${segment.name}]`, detail: '블럭 배치' })
    }
  }

  return references
}
