import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

let server, composeSprites, spriteDimensions, spriteSheetFilename, lastCanvas
const sprite = (id, width, height) => ({ id, name: `${id}.png`, url: '', image: { id }, width, height })

before(async () => {
  globalThis.document = {
    createElement() {
      const calls = []
      lastCanvas = {
        width: 0, height: 0, calls,
        getContext: () => ({ drawImage: (...args) => calls.push(args) }),
        toBlob: callback => callback(new Blob(['png'], { type: 'image/png' })),
      }
      return lastCanvas
    },
  }
  server = await createServer({ logLevel: 'silent', configFile: false, server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true }, appType: 'custom' })
  ;({ composeSprites, spriteDimensions, spriteSheetFilename } = await server.ssrLoadModule('/src/sprite/composeSprites.ts'))
})
after(async () => { await server.close() })

test('images are composed at native size, in order, and top-aligned', async () => {
  const images = [sprite(1, 3, 1), sprite(2, 2, 2)]
  assert.deepEqual(spriteDimensions(images), { width: 5, height: 2 })
  const blob = await composeSprites(images)
  assert.equal(blob.type, 'image/png')
  assert.equal(lastCanvas.width, 5)
  assert.equal(lastCanvas.height, 2)
  assert.deepEqual(lastCanvas.calls, [[images[0].image, 0, 0], [images[1].image, 3, 0]])
})

test('empty or oversized sheets are rejected', async () => {
  await assert.rejects(composeSprites([]), /이미지를 추가/)
  await assert.rejects(composeSprites([sprite(1, 16384, 1), sprite(2, 1, 1)]), /너무 큽니다/)
})

test('sprite sheet filenames include the image count and sanitize invalid characters', () => {
  assert.equal(spriteSheetFilename('  player sprite  ', 3), 'player sprite_strip3.png')
  assert.equal(spriteSheetFilename('hero/sheet', 12), 'hero_sheet_strip12.png')
  assert.throws(() => spriteSheetFilename('   ', 2), /파일 이름을 입력/)
})
