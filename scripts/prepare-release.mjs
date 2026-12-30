import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const [tag] = process.argv.slice(2)
if (!/^v\d+\.\d+\.\d+$/.test(tag)) {
  throw new Error('Usage: node scripts/prepare-release.mjs vX.Y.Z')
}
const root = fileURLToPath(new URL('../',import.meta.url))
const out = join(root,'release.local',tag)
const archive = 'AvoidanceStudio-local-win-x64.zip'
const launcher = 'AvoidanceStudio_Launcher.bat'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const digest = hash(await readFile(join(root,archive)))
const template = await readFile(join(root,launcher),'utf8')
const content = template.replace('set "AS_PIN="','set "AS_PIN='+digest+'"')
  .replace('set "AS_TAG="','set "AS_TAG='+tag+'"').replace(/\r?\n/g,'\r\n')
if (!content.includes('AS_PIN='+digest) || !content.includes('AS_TAG='+tag)) throw Error('Invalid launcher template')
await mkdir(out,{recursive:true})
await copyFile(join(root,archive),join(out,archive))
await writeFile(join(out,launcher),content)
await writeFile(join(out,'SHA256SUMS.txt'),digest+'  '+archive+'\n'+hash(content)+'  '+launcher+'\n')
console.log(out,digest)
