import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

let server, ProjectAutosave
before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  ;({ ProjectAutosave } = await server.ssrLoadModule('/src/storage/ProjectAutosave.ts'))
})
after(async () => { await server.close() })

test('switching during a pending save waits for all edits including changes during the write', async () => {
  const writes = [], statuses = []
  let release
  const wait = new Promise(resolve => { release = resolve })
  const session = new ProjectAutosave(async project => {
    writes.push(project.title)
    await wait
  }, status => statuses.push(status))
  session.schedule({title: 'draft'})
  session.schedule({title: 'A'})
  const switching = session.flush()
  assert.equal(session.flush(), switching)
  session.schedule({title: 'B'})
  session.schedule({title: 'C'})
  assert.equal(session.dirty, true)
  assert.deepEqual(writes, ['A'])
  release()
  await switching
  assert.deepEqual(writes, ['A', 'C'])
  assert.equal(session.dirty, false)
  assert.equal(statuses.at(-1), 'saved')
})

test('failed saves keep the pending revision and reject a transition until a successful retry', async () => {
  const statuses = [], writes = []
  const session = new ProjectAutosave(async project => {
    writes.push(project)
    if (writes.length === 1) throw new Error('offline')
  }, status => statuses.push(status))
  const project = {title: 'preserve'}
  session.schedule(project)
  await assert.rejects(session.flush(), /offline/)
  assert.equal(session.dirty, true)
  assert.equal(statuses.at(-1), 'error')
  await session.flush()
  assert.deepEqual(writes, [project, project])
  assert.equal(session.dirty, false)
})
