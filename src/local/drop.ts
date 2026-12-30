import type { DroppedFile } from '../types/local'

export async function describeDrop(transfer: DataTransfer): Promise<DroppedFile> {
  const file = transfer.files[0] as File & { path?: string }
  if (transfer.files.length !== 1 || !file || !/^.+\.yyp$/i.test(file.name)) {
    throw new Error('GameMaker 프로젝트 파일(.yyp) 하나만 놓아 주세요.')
  }
  if (file.size === 0 || file.size > 16 * 1024 ** 2) throw new Error('빈 파일이나 16MB를 넘는 .yyp는 열 수 없습니다.')
  // DataTransfer is readable only during the drop event. Take all hints before awaiting.
  const uri = transfer.getData('text/uri-list').split(/\r?\n/).find(s => /^file:\/\/\//i.test(s))
  const path = file.path || uri
  const bytes = await crypto.subtle.digest('SHA-256',await file.arrayBuffer())
  const hash = Array.from(new Uint8Array(bytes),b => b.toString(16).padStart(2,'0')).join('')
  return { name:file.name, size:file.size, modified:file.lastModified, hash, path }
}
