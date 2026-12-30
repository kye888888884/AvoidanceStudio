// Rebuild the read-only editor template from a local YoYoYo project.
// The user's working tree, external extensions and music never enter the web bundle.
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises'
import { resolve, relative, dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { zipSync, strToU8 } from 'fflate'

const root = resolve(process.argv[2] ?? '.')
const target = fileURLToPath(new URL('../src/gml/assets/yoyoyo.zip', import.meta.url))
const readJson = async path => JSON.parse((await readFile(join(root, path), 'utf8')).replace(/,(\s*[}\]])/g, '$1'))
const yyp = 'YoYoYo_test.yyp'
const project = await readJson(yyp)
if (!project.resources.some(r => r.id.name === 'scrAvoidance') || !project.resources.some(r => r.id.name === 'objPlayer')) {
  throw Error('Expected a YoYoYo engine project with scrAvoidance and objPlayer.')
}
const files = Object.create(null)
for (const f of await readdir(root, { withFileTypes: true, recursive: true })) {
  if (!f.isFile()) continue
  const path = join(f.parentPath, f.name)
  const key = relative(root, path).split(sep).join('/')
  if (!/^(?:objects|rooms|sprites|sounds|tilesets|scripts|fonts|options|particles|sequences|paths|timelines|notes)\//.test(key)) continue
  if (!/\.(?:gml|yy|png|md)$/.test(key) && !/^sounds\/(snd\w+)\/\1$/.test(key)) continue
  files[key] = new Uint8Array(await readFile(path))
}
project.resources = project.resources.filter(r => !r.id.path.startsWith('extensions/'))
files[yyp] = strToU8(JSON.stringify(project))
const order = await readJson('YoYoYo_test.resource_order')
order.ResourceOrderSettings = order.ResourceOrderSettings.filter(r => !r.path.startsWith('extensions/'))
files['YoYoYo_test.resource_order'] = strToU8(JSON.stringify(order))
// Alpha masks are decoded once so node tests and the worker share exact bytes.
for (const { id } of project.resources) {
  if (!id.path.startsWith('sprites/')) continue
  const sprite = await readJson(id.path)
  if (![0, 4].includes(sprite.collisionKind)) continue
  const pixels = sprite.width * sprite.height
  const mask = new Uint8Array(pixels * (sprite.collisionKind === 0 ? 1 : sprite.frames.length))
  for (const [i, frame] of sprite.frames.entries()) {
    const png = PNG.sync.read(Buffer.from(files['sprites/' + id.name + '/' + frame.name + '.png']))
    const offset = sprite.collisionKind === 0 ? 0 : pixels * i
    for (let p = 0; p < pixels; p++) {
      if (png.data[p * 4 + 3] > sprite.collisionTolerance) mask[offset + p] = 1
    }
  }
  files['_preview/' + id.name] = mask
}
const sorted = Object.fromEntries(Object.keys(files).sort().map(key => [key, files[key]]))
const archive = zipSync(sorted, { level: 6, mtime: new Date(2000, 0, 1) })
await mkdir(dirname(target), { recursive: true })
await writeFile(target, archive)
console.log('YoYoYo resources', Object.keys(files).length, archive.length, 'bytes')
