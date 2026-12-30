import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { zipSync } from 'fflate'

const root = fileURLToPath(new URL('../', import.meta.url))
const out = join(root, 'local-build')
const portable = process.argv.includes('--portable')
await mkdir(out, { recursive: true })
await build({
  entryPoints: [join(root, 'local/index.ts')], outfile: join(out,'localServer.cjs'), bundle: true,
  platform: 'node', mainFields: ['module','main'], target: 'node22', format: 'cjs', legalComments: 'eof',
})
await copyFile(join(root,'AvoidanceStudio_Launcher.bat'),join(out,'AvoidanceStudio_Launcher.bat'))
await copyFile(join(root,'docs/LOCAL_STUDIO.md'), join(out,'README.md'))
console.log('Local app ready at',out)
if (portable) {
  const runtime = process.env.AVOIDANCE_NODE_RUNTIME || join(process.env.LOCALAPPDATA ?? '',
    'GMAssistant','runtime','node-v22.20.0-win-x64')
  const exe = await readFile(join(runtime,'node.exe'))
  // The OpenJS-signed Windows x64 distribution used by the reference launcher.
  const hash = createHash('sha256').update(exe).digest('hex')
  if (hash !== 'fdddbf4581e046b8102815d56208d6a248950bb554570b81519a8a5dacfee95d') {
    throw new Error('Set AVOIDANCE_NODE_RUNTIME to the official node-v22.20.0-win-x64 directory.')
  }
  await mkdir(join(out,'runtime'),{recursive:true})
  const bundled = join(out,'runtime','node.exe')
  // The running local server may already be using this executable on Windows.
  if (!(await readFile(bundled).catch(() => undefined))?.equals(exe)) await writeFile(bundled,exe)
  await copyFile(join(runtime,'LICENSE'),join(out,'runtime','LICENSE'))
  const entries = Object.create(null)
  for (const entry of await readdir(out,{ recursive:true, withFileTypes:true })) {
    if (!entry.isFile()) continue
    const file = resolve(entry.parentPath,entry.name)
    const path = relative(out,file).split(sep).join('/')
    if (!/^(?:dist\/(?:assets\/[\w.-]+|index\.html|icons\.svg|favicon\.svg)|runtime\/(?:LICENSE|node\.exe)|localServer\.cjs|README\.md|AvoidanceStudio_Launcher\.bat)$/.test(path)) continue
    entries['AvoidanceStudio/' + path] = new Uint8Array(await readFile(file))
  }
  const output = join(root,'AvoidanceStudio-local-win-x64.zip')
  const bytes = zipSync(entries, { level: 5, mtime: new Date(2000,0,1) })
  await writeFile(output, bytes)
  console.log(output, Object.keys(entries).length, 'files', bytes.length, 'bytes')
}
