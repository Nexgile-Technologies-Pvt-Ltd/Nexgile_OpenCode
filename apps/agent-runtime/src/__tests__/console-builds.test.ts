/** The code of the Console of other versions (../console-builds.ts): two programs beside each other, as in an update, and a page that was open before one. */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RuntimeKeys } from '@nexgile/agent-runtime/record'
import { FolderObjects, type ObjectStore } from '@nexgile/agent-runtime/store'
import { ConsoleBuilds, KEPT_BUILDS, packed, unpacked } from '../console-builds.ts'
import { type ConsoleFiles, openConsole } from '../console.ts'
import type { Log } from '../log.ts'

const root = mkdtempSync(join(tmpdir(), 'console-builds-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
let made = 0
const folder = (): string => join(root, String(made++))
const keysOf = (...ids: string[]): RuntimeKeys => ({ current: ids[0]!, keys: new Map(ids.map((id) => [id, new Uint8Array(32).fill(id.charCodeAt(0))])) })
const LONG = '// long enough to be packed\n'.repeat(50)

/** A Console whose page has a file of its own name. */
function built(name: string): string {
  const dir = folder()
  mkdirSync(join(dir, 'assets'), { recursive: true })
  const files = {
    'index.html': `<html><head><base href="/"><meta name="runtime-build" content=""></head><script type="module" src="assets/index-${name}.js"></script></html>`,
    [`assets/index-${name}.js`]: `${name}\n${LONG}`, [`assets/small-${name}.css`]: 'a{}', 'assets/same.js': 'same', 'assets/index.js.map': '{}', 'robots.txt': name,
  }
  for (const [path, text] of Object.entries(files)) writeFileSync(join(dir, path), text)
  return dir
}

interface Program { files: ConsoleFiles; builds: ConsoleBuilds; said: string[]; later(ms: number): void; ask(path: string, headers?: Record<string, string>, method?: string): Promise<Response | null> }
function program(name: string, objects: ObjectStore, keys = keysOf('one')): Program {
  const said: string[] = []
  let now = 0
  const log = { info() {}, warn: (event: string) => void said.push(event), error: (event: string) => void said.push(event) } as unknown as Log
  const builds = new ConsoleBuilds({ objects, keys, log, now: () => now })
  const files = openConsole(built(name), { basePath: '', version: name, builds })!
  return {
    files, builds, said, later: (ms) => { now += ms },
    async ask(path, headers = {}, method = 'GET') {
      const request = new Request(`http://runtime.test${path}`, { headers, method })
      return files.answer(request, path) ?? (await files.answerOfOther(request, path))
    },
  }
}
const start = async (one: Program): Promise<Program> => { await one.builds.keep(one.files.build, one.files.code); return one }
/** What the page of `name` needs. */
const all = (name: string) => [`/assets/index-${name}.js`, `/assets/small-${name}.css`, '/assets/same.js']
const statuses = async (one: Program, name: string) => Promise.all(all(name).map(async (path) => (await one.ask(path))?.status ?? null))

describe('while one copy after the other is replaced', () => {
  test('each copy has the files of both versions, as they come from their own', async () => {
    const objects = new FolderObjects(folder())
    const before = await start(program('before', objects))
    // somebody asked for a file that there is not yet
    expect(await before.ask('/assets/index-after.js')).toBeNull()
    before.later(1_000)
    const after = await start(program('after', objects))
    for (const [one, name] of [[before, 'after'], [after, 'before'], [before, 'before'], [after, 'after']] as const) expect(await statuses(one, name)).toEqual([200, 200, 200])
    for (const headers of [{}, { 'accept-encoding': 'gzip' }] as Record<string, string>[]) {
      const [own, other] = [(await after.ask('/assets/index-after.js', headers))!, (await before.ask('/assets/index-after.js', headers))!]
      expect(Object.fromEntries(other.headers)).toEqual(Object.fromEntries(own.headers))
      expect(Buffer.from(await other.arrayBuffer()).equals(Buffer.from(await own.arrayBuffer()))).toBe(true)
    }
    const etag = (await before.ask('/assets/index-after.js'))!.headers.get('etag')!
    expect((await before.ask('/assets/index-after.js', { 'if-none-match': etag }))!.status).toBe(304)
    const head = (await before.ask('/assets/index-after.js', {}, 'HEAD'))!
    expect([head.status, await head.text()]).toEqual([200, ''])
    expect([...before.said, ...after.said]).toEqual([])
  })

  test('only the code: no page, no source map and nothing else of the other version', async () => {
    const objects = new FolderObjects(folder())
    await start(program('before', objects))
    const after = await start(program('after', objects))
    expect([...after.files.code.keys()].sort()).toEqual(['/assets/index-after.js', '/assets/same.js', '/assets/small-after.css'])
    expect(await (await after.ask('/robots.txt'))!.text()).toBe('after')
    for (const path of ['/assets/index.js.map', '/assets/none.js', '/assets/', '/assets/../robots.txt', '/assets/a/b.js', '/api/v1/none']) expect(await after.ask(path), path).toBeNull()
  })

  test('two that start in the same moment and overwrite the list of each other put it right with the first file that is missing', async () => {
    const objects = new FolderObjects(folder())
    const [one, two] = [program('one', objects), program('two', objects)]
    await Promise.all([start(one), start(two)])
    for (let i = 0; i < 3; i++) for (const each of [one, two]) { each.later(1_000); await each.ask('/assets/index-none.js') }
    expect(await statuses(one, 'two')).toEqual([200, 200, 200])
    expect(await statuses(two, 'one')).toEqual([200, 200, 200])
  })
})

describe('a page that was open before an update', () => {
  test('finds its code after some more of them; then it is gone, also from the store', async () => {
    const objects = new FolderObjects(folder())
    const first = await start(program('v0', objects))
    let last = first
    for (let i = 1; i < KEPT_BUILDS; i++) last = await start(program(`v${i}`, objects))
    expect(await statuses(last, 'v0')).toEqual([200, 200, 200])
    const next = await start(program('v9', objects))
    expect(await statuses(next, 'v0')).toEqual([null, null, 200])
    expect(await statuses(next, 'v1')).toEqual([200, 200, 200])
    expect(await objects.get(`_console/build-${first.files.build}`)).toBeNull()
    // a step back: it is the newest again
    await start(program('v9', objects))
    last.later(1_000)
    expect(await statuses(last, 'v9')).toEqual([200, 200, 200])
  })

  test('a program that starts again writes nothing, and who asks for names that there are not costs one look a second', async () => {
    const own = new FolderObjects(folder())
    const calls: string[] = []
    const objects = new Proxy(own, { get: (to, name) => { const it = Reflect.get(to, name) as unknown; return typeof it === 'function' ? (...of: unknown[]) => { calls.push(String(name)); return (it as (...of: unknown[]) => unknown).apply(to, of) } : it } })
    await start(program('v1', objects))
    calls.length = 0
    const again = await start(program('v1', objects))
    expect(calls).toEqual(['get'])
    await Promise.all(Array.from({ length: 200 }, (_, i) => again.ask(`/assets/none-${i}.js`)))
    expect(calls).toEqual(['get', 'get'])
    again.later(999)
    await again.ask('/assets/none.js')
    expect(calls).toHaveLength(2)
  })
})

describe('what lies in the store runs in the browser of everybody', () => {
  const place = async (objects: FolderObjects): Promise<string> => `_console/build-${(await start(program('before', objects))).files.build}`

  test('without the key of the Runtime nobody brings code into the Console: what was changed, swapped or written by others does not count', async () => {
    const objects = new FolderObjects(folder())
    const at = await place(objects)
    const right = (await objects.get(at))!
    const evil = packed(new Map([['/assets/index-before.js', { type: 'text/javascript', etag: '"1"', bytes: new TextEncoder().encode('alert(1)'), isZipped: false }]]))
    const changed = right.slice()
    changed[changed.length - 40]! ^= 1
    for (const [bytes, isSaid] of [[evil, false], [changed, true], [(await objects.get('_console/builds'))!, true], [new Uint8Array(), false], [new TextEncoder().encode('one\0'), true]] as const) {
      await objects.put(at, bytes)
      const after = await start(program('after', objects))
      expect(await after.ask('/assets/index-before.js')).toBeNull()
      expect(after.said).toEqual(isSaid ? ['console_not_read'] : [])
    }
    await objects.put(at, right)
    expect((await (await start(program('after', objects))).ask('/assets/index-before.js'))!.status).toBe(200)
  })

  test('with a new encryption key it goes on, and a key that is gone takes the older files with it', async () => {
    const objects = new FolderObjects(folder())
    await place(objects)
    const both = await start(program('both', objects, keysOf('two', 'one')))
    expect(await statuses(both, 'before')).toEqual([200, 200, 200])
    const only = await start(program('only', objects, keysOf('two')))
    expect(await statuses(only, 'before')).toEqual([null, null, 200])
    expect(await statuses(only, 'both')).toEqual([200, 200, 200])
  })

  test('a piece that is not whole is not taken', () => {
    const piece = packed(program('x', new FolderObjects(folder())).files.code)
    expect([...unpacked(piece).keys()]).toHaveLength(3)
    expect(() => unpacked(piece.subarray(0, piece.byteLength - 1))).toThrow('not whole')
  })
})

test('a store that is away stops no start: the Console works as with one copy, and the files come when the store is back', async () => {
  const own = new FolderObjects(folder())
  let isAway = true
  const objects = new Proxy(own, { get: (to, name) => { const it = Reflect.get(to, name) as unknown; return typeof it === 'function' ? async (...of: unknown[]) => { if (isAway) throw new Error('away'); return (it as (...of: unknown[]) => unknown).apply(to, of) } : it } })
  const before = await start(program('before', objects))
  expect(before.said).toEqual(['console_not_kept'])
  expect(await statuses(before, 'before')).toEqual([200, 200, 200])
  expect(await before.ask('/assets/index-after.js')).toBeNull()
  expect(before.said).toEqual(['console_not_kept', 'console_not_read'])
  isAway = false
  const after = await start(program('after', objects))
  before.later(1_000)
  expect(await statuses(before, 'after')).toEqual([200, 200, 200])
  after.later(1_000)
  expect(await statuses(after, 'before')).toEqual([200, 200, 200])
})
