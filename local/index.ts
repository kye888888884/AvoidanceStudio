import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { localServer } from './server.ts'
import { openBrowser } from './desktop.ts'

const args = process.argv.slice(2)
const root = dirname(resolve(process.argv[1]))
let port = 5177, browser = true, initial: string | undefined
let profile = join(process.env.LOCALAPPDATA || join(homedir(),'.local','share'),'AvoidanceStudio')
for (let i = 0; i < args.length; i++) {
  const arg = args[i]
  if (arg === '--port') port = Number(args[++i])
  else if (arg === '--no-browser') browser = false
  else if (arg === '--profile') profile = resolve(args[++i])
  else if (arg === '--project') initial = resolve(args[++i])
  else if (!arg.startsWith('-') && !initial) initial = resolve(arg)
  else throw new Error('Usage: AvoidanceStudio_Launcher.bat [project.yyp] [--port 5177] [--no-browser]')
}
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid port')
const dist = join(root,'dist')
const template = readdirSync(join(dist,'assets')).find(n => /^yoyoyo-[\w-]+\.zip$/i.test(n))
if (!template) throw new Error('Missing YoYoYo engine. Rebuild with npm run build:local.')
const server = localServer({ dist, profile, template:join(dist,'assets',template), initial })
function start(listenPort: number) {
  server.listen(listenPort, '127.0.0.1')
}
server.on('error',(error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE' && port !== 0 && !args.includes('--port')) {
    console.log(`Port ${port} is busy. Selecting another local port.`)
    port = 0
    start(0)
    return
  }
  console.error(error.message)
  process.exitCode = 1
})
server.once('listening',() => {
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Could not determine local address')
  const url = `http://127.0.0.1:${address.port}/`
  console.log('\n  Avoidance Studio   ' + url)
  console.log('  Keep this window open. Press Ctrl+C to stop.\n')
  if (browser) openBrowser(url)
})
process.once('SIGINT', () => server.close())
process.once('SIGTERM', () => server.close())
start(port)
