import { createDefaultArenaBlocks } from '../types/timeline'
import type { TimelineProject } from '../types/timeline'

export const demoTimeline: TimelineProject = {
  version: 1,
  title: 'First Light',
  bpm: 140,
  fps: 50,
  width: 800,
  height: 608,
  blockSegments: [{ id: 'room-default', name: '기본 룸', startSec: 0, endSec: 25, blocks: createDefaultArenaBlocks() }],
  emitterDefs: [
    { id: 'demo-ring', name: '인트로 원형', pattern: 'ring', intervalTicks: 58, count: 18, speed: 2, spinSpeed: 12 / 58 },
    { id: 'demo-spiral', name: '인트로 나선', pattern: 'spiral', intervalTicks: 3, count: 1, speed: 2.4, spinSpeed: 23 / 3 },
    { id: 'demo-polygon', name: '오망성 변주', pattern: 'polygon', intervalTicks: 75, count: 50, speed: 1.7, spinSpeed: 18 / 75 },
    { id: 'demo-aimed', name: '조준 삼연발', pattern: 'aimed', intervalTicks: 33, count: 3, speed: 3.2, spreadDeg: 14 },
    { id: 'demo-stream', name: '수직 집중 사격', pattern: 'stream', intervalTicks: 85, count: 1, speed: 3.8, angle: 90 },
  ],
  markers: [
    {
      id: 'm01', name: '인트로 원형 탄막', timeSec: 0,
      initState: { bgColor: '#000000', background: { type: 'color', color: '#000000' }, cameraZoom: 1, cameraAngle: 0, bossX: 400, bossY: 130 },
      events: [
        { offsetSec: 0.6, type: 'spawn_emitter', params: { emitterDefId: 'demo-ring', instanceId: 'intro-ring', x: 400, y: 130, durationTicks: 348 } },
        { offsetSec: 4, type: 'spawn_emitter', params: { emitterDefId: 'demo-spiral', instanceId: 'intro-spiral', x: 400, y: 130, durationTicks: 144 } },
      ],
    },
    {
      id: 'm02', name: '오망성 + 조준', timeSec: 8,
      initState: { bgColor: '#000000', background: { type: 'color', color: '#000000' }, cameraZoom: 1, cameraAngle: 0, bossX: 400, bossY: 135 },
      events: [
        { offsetSec: 0.4, type: 'spawn_emitter', params: { emitterDefId: 'demo-polygon', instanceId: 'mid-polygon', x: 400, y: 135, durationTicks: 300 } },
        { offsetSec: 1.3, type: 'spawn_emitter', params: { emitterDefId: 'demo-aimed', instanceId: 'mid-aimed', x: 400, y: 135, durationTicks: 264 } },
      ],
    },
    {
      id: 'm03', name: '카메라 회전 + 레이저 예고', timeSec: 16,
      initState: { bgColor: '#000000', background: { type: 'color', color: '#000000' }, cameraZoom: 1, cameraAngle: 0, bossX: 400, bossY: 120 },
      events: [
        { offsetSec: 0.2, type: 'camera_change', params: { zoom: 1.04, angle: 5, durationSec: 1.2, shake: 2 } },
        { offsetSec: 0.8, type: 'spawn_emitter', params: { emitterDefId: 'demo-stream', instanceId: 'final-stream', x: 400, y: 120, durationTicks: 340 } },
        { offsetSec: 1.2, type: 'spawn_emitter', params: { emitterDefId: 'demo-ring', instanceId: 'final-ring', x: 400, y: 120, durationTicks: 290 } },
        { offsetSec: 5, type: 'camera_change', params: { zoom: 1, angle: 0, durationSec: 1.5 } },
        { offsetSec: 7.5, type: 'flash', params: { color: '#b8f5ff', duration: 0.6, intensity: 0.4, glitch: 4 } },
      ],
    },
  ],
}
