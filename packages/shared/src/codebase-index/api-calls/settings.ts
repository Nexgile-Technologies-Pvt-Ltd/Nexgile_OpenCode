/**
 * The addresses that a repository's settings hold, with their keys (IMP-4). Read are properties, `.env`, YAML, JSON, TOML,
 * INI and XML files, and the environment that Docker and Kubernetes files give a program. Only what looks like an address
 * is kept, and it stays on the machine: an answer names a key and its line, never a value.
 */
import { fileTypeOf } from '../file-types.ts'
import { fileExtension } from '../symbols.ts'

export interface Setting {
  /** As the file writes it, the keys above it in front: `services.orders.url`. */
  key: string
  value: string
  file: string
  line: number
}

/** Settings are read up to this many lines of a file: longer ones hold data. */
const MAX_LINES = 5_000
/** A list of services has one key for each of them; more of one key are records. */
const MAX_OF_ONE_KEY = 50
const KEY_CHARS = 200
const VALUE_CHARS = 500
/** One setting can hold the addresses of several services: `urls={"PT":"http://tax/…","WS":"http://water/…"}`. */
const MAP_CHARS = 5_000
const MAP_ENTRY = /(["']?)([\w.-]+)\1\s*[:=]\s*(["'])(.*?)\3/g

const FORMATS: Readonly<Record<string, 'lines' | 'yaml' | 'json' | 'xml' | 'sections'>> = {
  'Java properties': 'lines',
  YAML: 'yaml',
  JSON: 'json',
  XML: 'xml',
  '.NET settings': 'xml',
  TOML: 'sections',
  'Settings file': 'sections',
  Dockerfile: 'lines',
}

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).toLowerCase()

export function settingsFormat(path: string): (typeof FORMATS)[string] | null {
  const name = nameOf(path)
  if (/^\.env(?:\.|$)|\.env$/.test(name)) return 'lines'
  // a package's own description, a lock file and an API description are no settings
  if (/^(?:package(?:-lock)?|composer|tsconfig.*|angular)\.json$|openapi|swagger|asyncapi|postman/.test(name)) return null
  return FORMATS[fileTypeOf(name, fileExtension(name))?.language ?? ''] ?? null
}

/** `ORDERS_SERVICE_URL`, `orders.service.url`, `orders-service-url`, `Orders:ServiceUrl` and `Orders__ServiceUrl` are one key. */
export const plainKey = (key: string): string => key.toLowerCase().replace(/[^a-z0-9]/g, '')

/** `./user` and `../bin/user` are files of the program itself, also where a route is called `/user`. */
const isAddress = (value: string): boolean => !/^\.{1,2}\//.test(value) && (/^(?:[a-z][a-z0-9+.-]*:\/\/|\/[\w{$:]|\$\{)/i.test(value) || /^[\w.-]+(?::\d+)?\/\S/.test(value) || /^[a-z][\w-]*(?:\.[\w-]+)*:\d{2,5}\/?$/i.test(value))

function unquoted(value: string): string {
  const v = value.trim()
  const m = /^(["'])(.*?)\1/.exec(v)
  return m ? m[2]! : v.replace(/\s+#.*$/, '').trim()
}

export function settingsOf(file: string, text: string): Setting[] {
  const format = settingsFormat(file)
  if (!format) return []
  const lines = text.split('\n', MAX_LINES)
  const out: Setting[] = []
  const add = (key: string, raw: string, line: number) => {
    const map = /^(["']?)\{(.*)\}\1$/.exec(raw.trim())?.[2]
    if (map && map.length <= MAP_CHARS) {
      for (const entry of map.matchAll(MAP_ENTRY)) add(`${key}.${entry[2]}`, entry[4]!, line)
      return
    }
    const value = unquoted(raw)
    if (key !== '' && key.length <= KEY_CHARS && value.length <= VALUE_CHARS && !/\s/.test(value) && isAddress(value)) out.push({ key, value, file, line })
  }
  if (format === 'xml') {
    // <add key="OrdersUrl" value="…"/>, <property name="orders.url">…</property>, <OrdersUrl>…</OrdersUrl>
    for (const [i, l] of lines.entries()) {
      const pair = /\b(?:key|name)\s*=\s*"([^"]+)"[^>]*?\bvalue\s*=\s*"([^"]*)"/i.exec(l)
      const named = /<[\w.:-]+[^>]*\b(?:key|name)\s*=\s*"([^"]+)"[^>]*>([^<]+)</i.exec(l)
      const element = /<([\w.-]+)>([^<]+)<\/\1>/.exec(l)
      const [key, value] = pair ? [pair[1]!, pair[2]!] : named ? [named[1]!, named[2]!] : element ? [element[1]!, element[2]!] : ['', '']
      if (key) add(key, value, i + 1)
    }
    return out
  }
  if (format === 'json') {
    // a list of records is what a program wrote down (requests, traces), and no settings
    if (/^\s*\[/.test(text)) return []
    // one key on a line, as people keep settings; `"a": { "b": "…" }` nests by its brackets
    const above: string[] = []
    let open = ''
    for (const [i, l] of lines.entries()) {
      for (const m of l.matchAll(/"((?:[^"\\]|\\.)*)"\s*:\s*(?:"((?:[^"\\]|\\.)*)")?|[{}[\]]/g)) {
        if (m[1] !== undefined) {
          open = m[1]
          if (m[2] !== undefined) add([...above, m[1]].filter(Boolean).join('.'), m[2].replace(/\\\//g, '/'), i + 1)
        } else if (m[0] === '{' || m[0] === '[') {
          above.push(open)
          open = ''
        } else {
          above.pop()
          open = ''
        }
      }
    }
    // the same key again and again: records under a name of their own, `{ "traces": [ … ] }`
    const times = new Map<string, number>()
    for (const { key } of out) times.set(key, (times.get(key) ?? 0) + 1)
    return out.filter(s => times.get(s.key)! <= MAX_OF_ONE_KEY)
  }
  if (format === 'yaml') {
    if (/^(?:openapi|swagger|asyncapi)\s*:/m.test(text)) return []
    const above: Array<{ indent: number; key: string }> = []
    let named: { indent: number; key: string } | null = null
    for (const [i, l] of lines.entries()) {
      const item = /^(\s*(?:-\s+)?)([\w.$/-]+|"[^"]+"|'[^']+')\s*:(?:\s+(.*))?$/.exec(l)
      if (!item) {
        // environment: [- ORDERS_URL=http://orders:8080]
        const pair = /^\s*-\s+["']?([A-Za-z_]\w*)=(.*?)["']?\s*$/.exec(l)
        if (pair) add(pair[1]!, pair[2]!, i + 1)
        continue
      }
      const indent = item[1]!.length
      const key = unquoted(item[2]!)
      const value = item[3] ?? ''
      while (above.length > 0 && above.at(-1)!.indent >= indent) above.pop()
      // env: [- name: ORDERS_URL, value: http://orders:8080]
      if (key === 'name') named = { indent, key: unquoted(value) }
      else if (key === 'value' && named?.indent === indent) add(named.key, value, i + 1)
      else if (value !== '') add([...above.map(a => a.key), key].join('.'), value, i + 1)
      if (value === '') above.push({ indent, key })
    }
    return out
  }
  let section = ''
  for (const [i, l] of lines.entries()) {
    const head = format === 'sections' ? /^\s*\[+([^\]]+)\]+\s*$/.exec(l) : null
    if (head) {
      section = head[1]!.trim()
      continue
    }
    if (/^\s*[#;!]/.test(l)) continue
    const pair = /^\s*(?:export\s+|ENV\s+|ARG\s+)?([\w.$/:-]+?)\s*(?:=|:(?!\/\/)|\s(?=https?:))\s*(.+)$/.exec(l)
    if (pair) add(section ? `${section}.${pair[1]}` : pair[1]!, pair[2]!, i + 1)
  }
  return out
}

/** Settings by their keys: found by the whole key, or by what it ends with where one address answers to that. */
export class Settings {
  private readonly byKey = new Map<string, Setting[]>()
  private readonly found = new Map<string, Setting | null>()

  add(settings: readonly Setting[]): void {
    this.found.clear()
    for (const s of settings) {
      const key = plainKey(s.key)
      const known = this.byKey.get(key)
      if (known) known.push(s)
      else this.byKey.set(key, [s])
    }
  }

  all(): Setting[] {
    return [...this.byKey.values()].flat()
  }

  has(key: string): boolean {
    return this.byKey.has(plainKey(key))
  }

  /**
   * The setting that the code of `file` means with `key`. In a repository of many services each has its own, so the nearest
   * one counts; of those as near, such as one for each place a program runs in, the first by file name.
   */
  find(key: string, file: string): Setting | null {
    const plain = plainKey(key)
    const folder = file.slice(0, file.lastIndexOf('/') + 1)
    const asked = `${plain} ${folder}`
    let found = this.found.get(asked)
    if (found === undefined) {
      const exact = this.byKey.get(plain)
      const ending = exact || plain.length < 6 ? [] : [...this.byKey].filter(([k]) => k.endsWith(plain))
      const of = exact ?? (ending.length === 1 ? ending[0]![1] : [])
      const near = Math.max(...of.map(s => sharedFolders(s.file, folder)))
      found = of.length > 0 ? first(of.filter(s => sharedFolders(s.file, folder) === near)) : null
      this.found.set(asked, found)
    }
    return found
  }
}

/** How many folders two paths have in common, from the top. */
export function sharedFolders(a: string, b: string): number {
  const [x, y] = [a.split('/'), b.split('/')]
  let n = 0
  while (n < x.length - 1 && n < y.length - 1 && x[n] === y[n]) n++
  return n
}

const rank = (s: Setting): number => (/example|sample|template|dist$/.test(s.file) ? 2 : /test/i.test(s.file) ? 1 : 0)
const first = (settings: readonly Setting[]): Setting => [...settings].sort((a, b) => rank(a) - rank(b) || (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line))[0]!
