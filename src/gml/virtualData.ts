import { md5 } from '@noble/hashes/legacy.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { array, checkedText, int, lengthOfArray, MAX_TEXT, num, str, Struct, vars } from './values.ts'
import type { Value } from './values'
import type { Registry } from './builtins'
import type { GmlVM } from './vm'

// Each playback owns an isolated, bounded save directory. Never interpret its names
// as host paths. The preview's map serialization is internal, not a GM save format.
export class VirtualData {
  private serial = 1
  private data = new Map<number, Struct | Value[]>()
  private files = new Map<string, string>()
  private open = new Map<number, string>()
  private settings = new Map<string, Value>()
  private ini = ''

  private add(value: Struct | Value[]) {
    if (this.data.size >= 2048) throw new Error('데이터 구조가 너무 많습니다. 사용하지 않는 목록·맵을 해제하세요.')
    this.data.set(++this.serial, value)
    return this.serial
  }
  private map(id: Value) {
    const obj = this.data.get(int(id))
    if (!(obj instanceof Struct)) throw new Error('유효한 DS 맵이 필요합니다.')
    return obj
  }
  access(id: Value, kind: 'map' | 'list' | 'grid'): Value {
    return kind === 'map' ? this.map(id) : array(this.data.get(int(id)))
  }
  private file(id: Value) {
    const path = this.open.get(int(id))
    if (!path) throw new Error('열려 있는 미리보기 파일이 아닙니다.')
    return path
  }
  private handle(path: string, write: boolean) {
    if (this.open.size >= 64 || this.files.size >= 128 && !this.files.has(path)) throw new Error('가상 세이브 파일 한도를 넘었습니다.')
    if (write) this.files.set(path, '')
    if (!this.files.has(path)) return -1
    this.open.set(++this.serial, path)
    return this.serial
  }
  builtins(vm: GmlVM): Registry {
    const key = (a: Value[]) => checkedText(this.ini + '\0' + str(a[0]) + '\0' + str(a[1]))
    const destroy = (a: Value[]) => { this.data.delete(int(a[0])); return undefined }
    const list = (a: Value[]) => array(this.data.get(int(a[0])))
    const encode = (value: string) => {
      vm.spend(value.length)
      const bytes = new TextEncoder().encode(value)
      if (bytes.length > MAX_TEXT) throw new Error('가상 세이브 데이터 크기를 초과했습니다.')
      let s = ''
      for (let i = 0; i < bytes.length; i += 4096) s += String.fromCharCode(...bytes.subarray(i, i + 4096))
      return checkedText(btoa(s))
    }
    return {
      ds_map_create: () => this.add(new Struct()),
      ds_map_destroy: destroy,
      ds_map_add: a => {
        const map = this.map(a[0]).fields, k = str(a[1])
        if (Object.hasOwn(map, k)) return 0
        map[k] = a[2]
        return 1
      },
      ds_map_set: a => { this.map(a[0]).fields[str(a[1])] = a[2]; return undefined },
      ds_map_find_value: a => this.map(a[0]).fields[str(a[1])],
      ds_map_exists: a => Number(Object.hasOwn(this.map(a[0]).fields, str(a[1]))),
      ds_map_delete: a => { delete this.map(a[0]).fields[str(a[1])]; return undefined },
      ds_map_size: a => Object.keys(this.map(a[0]).fields).length,
      ds_map_write: a => {
        let left = MAX_TEXT
        const output = JSON.stringify(this.map(a[0]).fields, (k, v) => {
          left -= k.length + 1 + (typeof v === 'string' ? v.length : 0)
          if (left < 0) throw new Error('가상 세이브 크기를 넘었습니다.')
          return v
        })
        vm.reserve(output.length)
        return checkedText(output)
      },
      ds_map_read: a => {
        const input = str(a[1])
        vm.reserve(input.length)
        const parsed = JSON.parse(input, (_key, v) => {
          if (v === null) return undefined
          if (typeof v !== 'object' || Array.isArray(v)) return typeof v === 'boolean' ? Number(v) : v
          const s = new Struct()
          Object.assign(s.fields, v)
          return s
        })
        if (!(parsed instanceof Struct)) throw new Error('가상 세이브 형식이 올바르지 않습니다.')
        this.map(a[0]).fields = parsed.fields
        return undefined
      },
      ds_map_clear: a => { this.map(a[0]).fields = vars(); return undefined },
      ds_list_create: () => this.add([]), ds_list_destroy: destroy,
      ds_list_size: a => list(a).length,
      ds_list_add: a => { const arr = list(a); lengthOfArray(arr.length + a.length - 1); arr.push(...a.slice(1)); return undefined },
      ds_list_delete: a => { const arr = list(a); vm.spend(arr.length); arr.splice(int(a[1]), 1); return undefined },
      ds_list_find_value: a => list(a)[int(a[1])],
      ds_list_clear: a => { list(a).length = 0; return undefined },
      ds_grid_create: a => {
        const w = lengthOfArray(a[0]), h = lengthOfArray(a[1])
        vm.reserve(w * h + w)
        return this.add(Array.from({ length: w }, () => Array<Value>(h).fill(0)))
      },
      ds_grid_destroy: destroy,
      ini_open: a => { this.ini = str(a[0]); return undefined },
      ini_close: () => { this.ini = ''; return '' },
      ini_read_real: a => num(this.settings.get(key(a)) ?? a[2]),
      ini_read_string: a => str(this.settings.get(key(a)) ?? a[2]),
      ini_write_real: a => { this.settings.set(key(a), num(a[2])); return undefined },
      ini_write_string: a => { this.settings.set(key(a), str(a[2])); return undefined },
      file_exists: a => Number(this.files.has(str(a[0]))),
      file_delete: a => Number(this.files.delete(str(a[0]))),
      file_text_open_write: a => this.handle(str(a[0]), true),
      file_text_open_read: a => this.handle(str(a[0]), false),
      file_text_read_string: a => this.files.get(this.file(a[0])),
      file_text_write_string: a => {
        const path = this.file(a[0])
        this.files.set(path, checkedText((this.files.get(path) ?? '') + str(a[1])))
        return undefined
      },
      file_text_close: a => { this.open.delete(int(a[0])); return undefined },
      base64_encode: a => encode(str(a[0])),
      base64_decode: a => {
        const text = str(a[0])
        vm.spend(text.length)
        return new TextDecoder().decode(Uint8Array.from(atob(text), c => c.charCodeAt(0)))
      },
      md5_string_unicode: a => {
        const text = str(a[0])
        vm.spend(text.length)
        return bytesToHex(md5(new TextEncoder().encode(text)))
      },
    }
  }
}
