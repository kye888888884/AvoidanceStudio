import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

let server, getBlueprintReferences

before(async () => {
  server = await createServer({ logLevel: 'silent', configFile: false, server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true }, appType: 'custom' })
  ;({ getBlueprintReferences } = await server.ssrLoadModule('/src/utils/blueprintReferences.ts'))
})

after(async () => { await server.close() })

test('ignores disabled emitters and self-references but lists active marker and object references', () => {
  const project = {
    markers: [{
      name: 'Intro', timeSec: 8.5, events: [
        { type: 'spawn', offsetSec: 0, params: { spawn: { blueprintId: 'target' } } },
      ],
    }],
    blueprints: [
      { id: 'target', name: 'Target', modules: [], emitter: { spawnBlueprintId: 'target' } },
      { id: 'disabled', name: 'Disabled', modules: [], emitter: { enabled: false, spawnBlueprintId: 'target' } },
      { id: 'active', name: 'Active', modules: [], emitter: { spawnBlueprintId: 'target' } },
    ],
    blockSegments: [],
  }

  assert.deepEqual(getBlueprintReferences(project, 'target'), [
    { type: 'marker', label: '마커 1 (00:08.50)', detail: '오브젝트 생성' },
    { type: 'object', label: '오브젝트 [Active]', detail: '발사 대상' },
  ])
})

test('recognizes split-module references as active references', () => {
  const project = {
    markers: [],
    blueprints: [{
      id: 'splitter', name: 'Splitter', emitter: undefined,
      modules: [
        { type: 'Split', spawnBlueprintId: 'target' },
        { type: 'Split', enabled: false, spawnBlueprintId: 'target' },
      ],
    }],
    blockSegments: [],
  }
  assert.deepEqual(getBlueprintReferences(project, 'target'), [
    { type: 'object', label: '오브젝트 [Splitter]', detail: '분열 대상' },
  ])
})
