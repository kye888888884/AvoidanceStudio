import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { extname, join } from 'node:path'
import { chooseFile, createSample, recent, remember } from './desktop.ts'
import { dropCandidates } from './drop.ts'
import { Conflict, digest, safePath } from './disk.ts'
import { openProject } from './project.ts'
import type { Project, Workspace } from './project.ts'
import { saveProject } from './save.ts'

interface Options {
  dist: string
  profile: string
  template: string
  initial?: string
  browse?: () => Promise<string>
  lookupDrop?: (name:string) => Promise<string[]>
}
const mime: Record<string,string> = {
  '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.svg':'image/svg+xml',
  '.png':'image/png', '.woff2':'font/woff2', '.zip':'application/zip', '.wasm':'application/wasm',
}
function send(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}
async function body(req: IncomingMessage, limit: number) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) throw new Error('JSON 요청만 허용됩니다.')
  const buffers: Buffer[] = []
  let size = 0
  for await (const b of req) {
    if ((size += b.length) > limit) throw new Error('요청 크기 한도를 넘었습니다.')
    buffers.push(b)
  }
  return JSON.parse(Buffer.concat(buffers).toString('utf8')) as Record<string,unknown>
}

export function localServer(options: Options) {
  const token = randomBytes(32).toString('hex')
  const root = realpathSync.native(options.dist)
  const html = readFileSync(join(root,'index.html'),'utf8')
    .replace('<head>',`<head><meta name="avoidance-local" content="${token}">`)
  const sessions = new Map<string,Workspace>()
  let picking = false
  const server = createServer(async (req,res) => {
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('X-Frame-Options','DENY')
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'")
    try {
      const host = req.headers.host, port = req.socket.localPort
      if (!host || ![`127.0.0.1:${port}`,`localhost:${port}`].includes(host) ||
          (req.headers.origin && req.headers.origin !== 'http://' + host)) return send(res,403,{ error:'로컬 주소를 확인해 주세요.' })
      const url = new URL(req.url ?? '/', 'http://' + host)
      const path = url.pathname
      if (req.method === 'GET' && (path === '/' || path === '/index.html')) {
        res.writeHead(200,{ 'Content-Type':'text/html; charset=utf-8' }).end(html)
        return
      }
      if (req.method === 'GET' && /^\/assets\/[\w.-]+$/.test(path) && mime[extname(path)]) {
        const data = readFileSync(safePath(root,path.slice(1)))
        res.writeHead(200, { 'Content-Type': mime[extname(path)], 'Content-Length': data.length }).end(data)
        return
      }
      if (!path.startsWith('/local/')) return send(res,404,{ error:'잘못된 경로입니다.' })
      if (req.headers['x-avoidance-local'] !== token ||
          (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') ||
          (req.method === 'POST' && req.headers.origin !== 'http://' + host)) {
        return send(res,403,{ error:'런처 연결이 만료됐습니다. 브라우저를 새로고침해 주세요.' })
      }
      if (path === '/local/status' && req.method === 'GET') {
        return send(res,200,{ initial:options.initial, recent:recent(options.profile), projects:join(options.profile,'Projects') })
      }
      if (req.method !== 'GET' && req.method !== 'POST') return send(res,405,{error:'요청 방식을 확인해 주세요.'})
      const input = req.method === 'POST' ? await body(req,path === '/local/save' ? 24*1024**2 : 32768) : {}
      if (req.method === 'POST' && path === '/local/open') {
        let target = typeof input.path === 'string' ? input.path : ''
        if (input.drop !== undefined) {
          const matches = await dropCandidates(input.drop,options.profile,options.lookupDrop)
          if (matches.length !== 1) return send(res,200,{ choices:matches })
          target = matches[0]
        } else if (input.browse === true) {
          if (picking) throw new Error('파일 선택 창이 이미 열려 있습니다.')
          picking = true
          try { target = await (options.browse ?? chooseFile)() } finally { picking = false }
          if (!target) return send(res,200,{cancelled:true})
        } else if (input.create === 'example' || input.create === 'blank') {
          target = createSample(options.profile,options.template,input.create === 'blank')
        }
        const space = openProject(target,options.profile)
        if (input.drop && digest(space.disk.sources.get(space.disk.index)!) !== (input.drop as {hash:string}).hash) {
          throw new Conflict('프로젝트를 여는 동안 파일이 바뀌었습니다. 다시 놓아 주세요.')
        }
        try { remember(options.profile,space.file) } catch { space.warnings.push('최근 목록을 저장하지 못했습니다.') }
        let total = space.pack.length
        for (const s of sessions.values()) total += s.pack.length
        while (sessions.size && (sessions.size >= 12 || total > 384 * 1024 ** 2)) {
          const first = sessions.values().next().value!
          total -= first.pack.length
          sessions.delete(first.session)
        }
        sessions.set(space.session,space)
        const { file, session, project, revision, warnings } = space
        return send(res,200,{ file, session, project, revision, warnings })
      }
      const session = req.method === 'GET' ? url.searchParams.get('session') : input.session
      const space = typeof session === 'string' ? sessions.get(session) : undefined
      if (!space) return send(res,409,{ error:'프로젝트 연결이 만료됐습니다. 프로젝트를 다시 열어 주세요.' })
      if (path === '/local/pack' && req.method === 'GET') {
        res.writeHead(200,{ 'Content-Type':'application/octet-stream', 'Content-Length':space.pack.length }).end(space.pack)
        return
      }
      if (path === '/local/changes' && req.method === 'GET') {
        return send(res,200,{ path:space.disk.changed(), revision:space.revision })
      }
      if (path === '/local/save' && req.method === 'POST') {
        return send(res,200,saveProject(space,String(input.revision),input.project as Project))
      }
      if (path === '/local/close' && req.method === 'POST') {
        sessions.delete(space.session)
        return send(res,200,{ closed:true })
      }
      return send(res,404,{error:'잘못된 요청입니다.'})
    } catch (error) {
      const message = error instanceof Error ? error.message : '로컬 프로젝트에 접근하지 못했습니다.'
      const status = error instanceof Conflict ? 409 : (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? 404 : 400
      if (!res.headersSent) send(res,status,{ error:message })
    }
  })
  return server
}
