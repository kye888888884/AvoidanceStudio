import { execFile, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createGmlProject } from '../src/gml/defaults.ts'
import { gameMakerFiles } from '../src/gml/export.ts'
import { TEMPLATE, unpackBase } from '../src/gml/resources.ts'
import { atomicWrite, safePath } from './disk.ts'

export function recent(profile: string): string[] {
  try {
    const paths: unknown = JSON.parse(readFileSync(join(profile,'recent.json'),'utf8'))
    if (Array.isArray(paths)) return paths.filter(p => typeof p === 'string').slice(0,10)
  } catch { /* New profile or invalid history */ }
  return []
}
export function remember(profile: string, file: string) {
  const files = [file, ...recent(profile).filter(f => f !== file)].slice(0,10)
  atomicWrite(join(profile,'recent.json'),JSON.stringify(files,null,2))
}

export function chooseFile() {
  if (process.platform !== 'win32') throw new Error('아래에 .yyp 전체 경로를 입력해 주세요.')
  // The dialog returns only a base64 path. User input never becomes shell code.
  const script = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.Application]::EnableVisualStyles()
    $owner = New-Object System.Windows.Forms.Form
    $owner.TopMost = $true
    $owner.ShowInTaskbar = $false
    $owner.Opacity = 0
    $dialog = New-Object System.Windows.Forms.OpenFileDialog
    $dialog.Title = 'Avoidance Studio - GameMaker 프로젝트 열기'
    $dialog.Filter = 'GameMaker Project (*.yyp)|*.yyp'
    $dialog.CheckFileExists = $true
    try {
      $owner.Show()
      if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
        [Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($dialog.FileName)))
      }
    } finally { $dialog.Dispose(); $owner.Dispose() }
  `
  return new Promise<string>((resolve,reject) => {
    const exe = join(process.env.SystemRoot ?? 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
    execFile(exe, ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(script,'utf16le').toString('base64')],
      { windowsHide:true, timeout:300000 }, (error,result) => {
        if (error) reject(new Error('파일 선택 창을 열 수 없습니다. .yyp 경로를 입력해 주세요.'))
        else resolve(Buffer.from(result.trim(),'base64').toString('utf8'))
      })
  })
}

export function openBrowser(url: string) {
  const child = process.platform === 'win32'
    ? spawn(join(process.env.SystemRoot ?? 'C:\\Windows','explorer.exe'),[url],{ windowsHide:true, stdio:'ignore' })
    : spawn(process.platform === 'darwin' ? 'open' : 'xdg-open',[url],{ stdio:'ignore' })
  child.once('error', () => console.log('브라우저에서 위 주소를 열어 주세요.'))
  child.unref()
}

export function createSample(profile: string, templatePath: string, blank = false) {
  const base = unpackBase(new Uint8Array(readFileSync(templatePath)))
  const title = blank ? 'New Avoidance' : 'First Light'
  const files = gameMakerFiles(base, createGmlProject(title, blank ? 'blank' : 'example'))
  const parent = join(profile,'Projects')
  mkdirSync(parent,{recursive:true})
  const root = realpathSync.native(mkdtempSync(join(parent,title + '-')))
  const directories = new Set<string>()
  for (const [key, bytes] of Object.entries(files)) {
    if (key.startsWith('_preview/') || key === 'avoidance-studio.json') continue
    const file = safePath(root,key,directories)
    mkdirSync(dirname(file),{recursive:true})
    writeFileSync(file,bytes,{flag:'wx'})
  }
  return join(root,TEMPLATE+'.yyp')
}
