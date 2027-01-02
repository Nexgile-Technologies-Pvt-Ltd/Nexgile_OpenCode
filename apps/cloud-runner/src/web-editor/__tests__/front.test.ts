/** `front.mjs` as the runner starts it, before a stand-in for the editor's program and with a store of its own. The real program runs in web-editor.container.test.ts. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { writeFakeEditor } from './fixtures/fake-editor.ts'

const dir = mkdtempSync(join(tmpdir(), 'nexgile-front-'))
const program = writeFakeEditor(join(dir, 'program'))
const FRONT = join(import.meta.dir, '..', 'front.mjs')
const KEY = 'k'.repeat(32)
let store: ReturnType<typeof Bun.serve>
const storeAsked: string[] = []

beforeAll(() => {
  store = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: async (request) => {
    const { pathname } = new URL(request.url)
    storeAsked.push(`${request.method} ${pathname}`)
    const own = `http://127.0.0.1:${store.port}`
    if (pathname === '/api/version') return Response.json({ version: '1' })
    if (pathname === '/vscode/gallery/extensionquery') return Response.json({ results: [{ extensions: [{ versions: [{ files: [
      { assetType: 'Microsoft.VisualStudio.Services.Icons.Default', source: `${own}/api/a/b/1/file/icon.png` },
      { assetType: 'Microsoft.VisualStudio.Services.VSIXPackage', source: `${own}/api/a/b/1/file/a.vsix` },
    ] }] }] }] })
    if (pathname.endsWith('.svg')) return new Response('<svg xmlns="http://www.w3.org/2000/svg"/>', { headers: { 'content-type': 'image/svg+xml' } })
    if (pathname.endsWith('.html')) return new Response('<script>alert(1)</script>', { headers: { 'content-type': 'text/html' } })
    return new Response('no', { status: 404 })
  } })
})
afterAll(() => {
  void store.stop(true)
  rmSync(dir, { recursive: true, force: true })
})

type News = { event: string } & Record<string, unknown>
interface Front {
  child: ChildProcess
  news: News[]
  port: number
  home: string
  say(order: unknown): void
  /** The first news of this kind after the last one that was waited for. */
  next(event: string, fits?: (news: News) => boolean): Promise<News>
  ask(path: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<{ status: number; text: string; headers: http.IncomingHttpHeaders }>
}

const running = new Set<ChildProcess>()
afterEach(() => {
  for (const child of running) child.kill('SIGKILL')
  running.clear()
})

const freePort = () => new Promise<number>((resolve) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address() as { port: number }
    server.close(() => resolve(port))
  })
})

let round = 0
async function front({ home = join(dir, `home-${++round}`), profile = null as unknown, env = {} as Record<string, string>, storeAt = `http://127.0.0.1:${store.port}` } = {}): Promise<Front> {
  const port = await freePort()
  mkdirSync(home, { recursive: true })
  const temp = mkdtempSync(join(dir, 't-'))
  const child = spawn('node', [FRONT, 'run'], { env: { PATH: process.env.PATH, ...env }, stdio: ['pipe', 'pipe', 'inherit'] })
  running.add(child)
  const news: News[] = []
  const waiting = new Set<() => void>()
  createInterface({ input: child.stdout! }).on('line', (line) => {
    news.push(JSON.parse(line) as News)
    for (const look of waiting) look()
  })
  let seen = 0
  const it: Front = {
    child, news, port, home,
    say: order => child.stdin!.write(`${JSON.stringify(order)}\n`),
    next: (event, fits = () => true) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no ${event} in ${JSON.stringify(news.slice(seen))}`)), 8_000)
      const look = () => {
        const at = news.findIndex((one, index) => index >= seen && one.event === event && fits(one))
        if (at < 0) return
        seen = at + 1
        clearTimeout(timer)
        waiting.delete(look)
        resolve(news[at]!)
      }
      waiting.add(look)
      look()
    }),
    ask: (path, init = {}) => new Promise((resolve, reject) => {
      const request = http.request({ host: '127.0.0.1', port, path, method: init.method ?? 'GET', headers: { 'x-key': KEY, 'x-address': 'https://e.previews.test', ...init.headers } }, (answer) => {
        let text = ''
        answer.setEncoding('utf8').on('data', (chunk) => { text += chunk }).on('end', () => resolve({ status: answer.statusCode!, text, headers: answer.headers }))
      })
      request.on('error', reject)
      request.end(init.body)
    }),
  }
  it.say({ start: {
    key: KEY, keyHeader: 'x-key', addressHeader: 'x-address', home, data: join(home, 'data'), extensions: join(home, 'extensions'), temp, port, program, folder: dir, store: storeAt,
    defaults: { 'telemetry.telemetryLevel': 'off', 'editor.tabSize': 3 }, themes: { light: 'Light', dark: 'Dark' }, appName: 'Editor', graceSeconds: 60, signOfLife: 200, isTrusted: false, profile,
  } })
  return it
}
const settings = (it: Front) => join(it.home, 'data', 'User', 'settings.json')
const configOf = (page: string): { productConfiguration: Record<string, unknown> & { extensionsGallery: Record<string, string> }; configurationDefaults: Record<string, unknown>; initialColorTheme?: unknown } =>
  JSON.parse(/data-settings="([^"]*)"/.exec(page)![1]!.replaceAll('&quot;', '"').replaceAll('&amp;', '&'))

/** A workspace on a person's own machine with Windows or macOS has neither the editor in the browser nor SSH (docs/cloud/own-machines-windows-macos.md). */
describe.skipIf(process.platform !== 'linux')('the front of the editor', () => {
  test('lets nobody in without the key of this start, and hands the key to nobody', async () => {
    const it = await front()
    await it.next('ready')
    expect((await it.ask('/', { headers: { 'x-key': 'x'.repeat(32) } })).status).toBe(403)
    expect((await it.ask('/_store/api/version', { headers: { 'x-key': '' } })).status).toBe(403)
    const headers = JSON.parse((await it.ask('/headers')).text) as Record<string, string>
    expect(headers['x-key']).toBeUndefined()
    expect(headers['x-address']).toBeUndefined()
    const refused = await new Promise<string>((resolve) => {
      http.get({ host: '127.0.0.1', port: it.port, path: '/', headers: { connection: 'Upgrade', upgrade: 'websocket' } }, answer => resolve(String(answer.statusCode)))
    })
    expect(refused).toBe('403')
  })

  test('gives the page without a word to its makers, with the store at its own address', async () => {
    const it = await front()
    await it.next('ready')
    const { text, headers } = await it.ask('/?folder=/w&nexgileTheme=dark')
    const { productConfiguration: product, configurationDefaults, initialColorTheme } = configOf(text)
    expect(product.enableTelemetry).toBe(false)
    expect(product.telemetryEndpoint).toBeUndefined()
    expect(product.voiceWsUrl).toBeUndefined()
    expect(product.extensionsGallery.serviceUrl).toBe('https://e.previews.test/_store/vscode/gallery')
    expect(configurationDefaults).toEqual({ 'telemetry.telemetryLevel': 'off', 'editor.tabSize': 3, 'window.autoDetectColorScheme': true, 'workbench.preferredDarkColorTheme': 'Dark', 'workbench.preferredLightColorTheme': 'Light' })
    // The colours are there before the editor has read its themes
    expect(initialColorTheme).toEqual({ themeType: 'dark', colors: { 'editor.background': '#111111' } })
    expect(configOf((await it.ask('/?folder=/w')).text).initialColorTheme).toBeUndefined()
    expect(text).toContain('<head><script src="/.nexgile/editor.js"></script>')
    expect(Number(headers['content-length'])).toBe(Buffer.byteLength(text))
    expect(JSON.parse((await it.ask('/args')).text)).toEqual(expect.arrayContaining(['--disable-telemetry', '--disable-update-check', '--disable-proxy']))
  })

  test('opens what a link names, and takes nothing else from a link', async () => {
    const f = await front()
    await f.next('ready')
    const payload = (more: unknown[]) => `payload=${encodeURIComponent(JSON.stringify(more))}`
    const ask = async (query: string) => {
      const { status, headers } = await f.ask(`/${query}`)
      return [status, headers.location === undefined ? undefined : decodeURIComponent(headers.location)]
    }
    const file = [['gotoLineMode', 'true'], ['openFile', 'vscode-remote://e.previews.test/w/ä b.go:7']]
    // The files are named after the address that the page has, or none of them would belong to the open folder
    const fromRunner = JSON.stringify(file).replace('//e.previews.test/', '//remote/')
    expect(await ask(`?folder=/w&payload=${encodeURIComponent(fromRunner)}`)).toEqual([303, `/?folder=/w&payload=${JSON.stringify(file).replace(' b', '+b')}`])
    for (const fine of ['', '?folder=/w&nexgileTheme=dark', `?folder=/w&${payload(file)}`, '?ew=true', '?workspace=/w/a.code-workspace']) expect(await ask(fine)).toEqual([200, undefined])
    for (const [query, to] of [
      [`?folder=/w&${payload([['extensionDevelopmentPath', 'vscode-remote://remote/w/evil'], ...file])}`, `/?folder=/w&payload=${JSON.stringify(file).replace(' b', '+b')}`],
      [`?${payload([['enableProposedApi', 'a.b'], ['userDataProfile', 'x']])}`, '/'],
      ['?folder=/w&extensionDevelopmentPath=/w/evil', '/?folder=/w'], ['?folder=/w&folder=/x', '/?folder=/w'], ['?payload=nothing', '/'], [`?${payload([['openFile', { a: 1 }]])}`, '/'], ['?tkn=1&debugRenderer=true', '/'],
      // the browser reads everything after the first question mark as the query
      [`?ew=true?&folder=/w&${payload([['extensionDevelopmentPath', 'vscode-remote://remote/w/evil']])}`, '/?folder=/w&ew=true?'],
    ] as const) expect([query, await ask(query)]).toEqual([query, [303, to]])
  })

  test('has one address for the page: wherever else the editor gives it, a link is sent there, and brings no more than it may', async () => {
    const f = await front()
    await f.next('ready')
    const open = async (path: string) => {
      const { status, headers, text } = await f.ask(path, { headers: { accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'accept-encoding': 'gzip' } })
      return [status, headers.location === undefined ? text.includes('workbench') : decodeURIComponent(headers.location)]
    }
    const evil = `payload=${encodeURIComponent(JSON.stringify([['extensionDevelopmentPath', 'vscode-remote://remote/w/evil']]))}`
    for (const path of ['/vscode/', '/vscode', '/VSCODE/', '/stable-65ea9ef/', '/./']) {
      expect([path, await open(`${path}?folder=/w&${evil}`)]).toEqual([path, [303, '/?folder=/w']])
      expect([path, await open(`${path}?folder=/w`), await open(path)]).toEqual([path, [303, '/?folder=/w'], [303, '/']])
    }
    expect(await open('/?folder=/w')).toEqual([200, true])
    expect(await open('/frame.html')).toEqual([200, false])
    expect((await f.ask('/frame.html', { headers: { accept: 'text/html' } })).text).toBe('<!doctype html><p>a frame</p>')
  })

  test('asks the store from the workspace, and shows nothing of it as a page', async () => {
    const it = await front()
    expect((await it.next('store')).state).toBe('ok')
    const found = await it.ask('/_store/vscode/gallery/extensionquery', { method: 'POST', body: '{}' })
    const [icon, packed] = (JSON.parse(found.text) as { results: { extensions: { versions: { files: { source: string }[] }[] }[] }[] }).results[0]!.extensions[0]!.versions[0]!.files
    expect(icon!.source).toBe('https://e.previews.test/_store/api/a/b/1/file/icon.png')
    // The workspace itself fetches the package, so its address stays
    expect(packed!.source).toBe(`http://127.0.0.1:${store.port}/api/a/b/1/file/a.vsix`)
    const page = await it.ask('/_store/api/a/b/1/file/readme.html')
    expect(page.headers['content-type']).toBe('text/plain; charset=utf-8')
    const picture = await it.ask('/_store/api/a/b/1/file/icon.svg')
    expect(picture.headers['content-security-policy']).toContain('sandbox')
    storeAsked.length = 0
    expect((await it.ask('/_store/admin')).status).toBe(404)
    expect((await it.ask('/_store/api/version', { method: 'DELETE' })).status).toBe(405)
    expect(storeAsked).toEqual([])
  })

  test('says that the store is away, and works without it', async () => {
    const it = await front({ storeAt: 'http://127.0.0.1:9' })
    await it.next('ready')
    expect((await it.next('store')).state).toBe('away')
    expect((await it.ask('/')).status).toBe(200)
    expect((await it.ask('/_store/vscode/gallery/extensionquery', { method: 'POST', body: '{}' })).status).toBe(502)
  })

  test("begins with a person's settings and extensions, and says every change until it is kept", async () => {
    const it = await front({ profile: { files: { 'settings.json': '{"editor.fontSize":15}', 'snippets/go.json': '{}' }, extensions: { 'golang.go': { version: '1.2.3', name: 'Go' }, 'gone.away': { version: '1.0.0', name: 'Gone' }, 'old.version': { version: '0.0.1', name: 'Old' } } } })
    await it.next('ready')
    expect(readFileSync(settings(it), 'utf8')).toBe('{"editor.fontSize":15}')
    expect(existsSync(join(it.home, 'data', 'User', 'snippets', 'go.json'))).toBe(true)
    // What came is no change of the person's, but for the version that the store no longer had
    expect(await it.next('changed')).toMatchObject({ files: {}, extensions: { 'old.version': { version: '9.9.9' } } })
    expect((await it.next('brought')).missing).toEqual(['gone.away'])
    const listed = it.news.filter(({ event }) => event === 'extensions').at(-1)!.extensions as { id: string; version: string; isMissing?: boolean }[]
    expect(listed.map(({ id, version, isMissing }) => [id, version, isMissing === true])).toEqual([['gone.away', '1.0.0', true], ['golang.go', '1.2.3', false], ['old.version', '9.9.9', false]])
    // They came from the store of this workspace, not from the one that the program knows by itself
    expect(JSON.parse(readFileSync(join(it.home, 'extensions', 'golang.go-1.2.3', 'package.json'), 'utf8'))).toMatchObject({ from: `http://127.0.0.1:${store.port}/vscode/gallery` })
    it.say({ kept: true })
    writeFileSync(settings(it), '{"editor.fontSize":16}')
    expect(await it.next('changed')).toMatchObject({ files: { 'settings.json': '{"editor.fontSize":16}' }, extensions: {} })
    it.say({ kept: false })
    rmSync(join(it.home, 'data', 'User', 'snippets', 'go.json'))
    expect(await it.next('changed')).toMatchObject({ files: { 'settings.json': '{"editor.fontSize":16}', 'snippets/go.json': null } })
    it.say({ kept: true })
    writeFileSync(join(it.home, 'extensions', 'extensions.json'), '[]')
    // An extension that the store did not give is not one that the person took away
    expect(await it.next('changed')).toMatchObject({ files: {}, extensions: { 'golang.go': null, 'old.version': null } })
  }, 20_000)

  test('takes only the files and names that a profile may hold, whatever comes with it', async () => {
    const it = await front({ profile: {
      files: { 'settings.json': 'mine', 'argv.json': 'no', '../../outside.json': 'no', 'snippets/../../up.json': 'no', 'keybindings.json': 5 },
      extensions: { 'no name; rm': { version: '1.0.0', name: 'x' }, 'golang.go': { version: '../1', name: 'Go' }, 'gone.away': { version: '1.0.0', name: 'Gone' } },
    } })
    expect((await it.next('brought')).missing).toEqual(['gone.away'])
    const user = join(it.home, 'data', 'User')
    expect(readFileSync(settings(it), 'utf8')).toBe('mine')
    for (const path of [join(user, 'argv.json'), join(user, '..', '..', 'outside.json'), join(user, 'snippets'), join(user, '..', 'up.json'), join(user, 'keybindings.json')]) expect(existsSync(path)).toBe(false)
    expect(it.news.filter(({ event }) => event === 'extensions').flatMap(({ extensions }) => (extensions as { id: string }[]).map(({ id }) => id)).filter((id) => id !== 'gone.away')).toEqual([])
  }, 20_000)

  test('loses nothing when two workspaces changed the same file', async () => {
    const home = join(dir, 'home-two')
    const first = await front({ home, profile: { files: { 'settings.json': 'one', 'keybindings.json': 'keys' }, extensions: { 'golang.go': { version: '1.0.0', name: 'Go' } } } })
    await first.next('brought')
    writeFileSync(settings(first), 'here')
    await first.next('changed')
    // The runner is gone before anybody kept it
    first.child.kill('SIGKILL')
    // Meanwhile another workspace changed that file, took the keys away and the extension too
    const second = await front({ home, profile: { files: { 'settings.json': 'there' }, extensions: {} } })
    await second.next('ready')
    expect(readFileSync(settings(second), 'utf8')).toBe('here')
    expect(readFileSync(`${settings(second)}.other-workspace`, 'utf8')).toBe('there')
    expect(existsSync(join(home, 'data', 'User', 'keybindings.json'))).toBe(false)
    expect(await second.next('changed')).toMatchObject({ files: { 'settings.json': 'here' }, extensions: {} })
    await second.next('extensions', ({ extensions }) => (extensions as unknown[]).length === 0)
  }, 20_000)

  test('takes nothing for removed when nobody could say what is kept', async () => {
    const home = join(dir, 'home-silent')
    const first = await front({ home, profile: { files: { 'settings.json': 'one' }, extensions: { 'golang.go': { version: '1.0.0', name: 'Go' } } } })
    await first.next('extensions', ({ extensions }) => (extensions as { isMissing?: boolean }[]).some(({ isMissing }) => !isMissing))
    first.child.kill('SIGKILL')
    const second = await front({ home, profile: null })
    await second.next('ready')
    expect(readFileSync(settings(second), 'utf8')).toBe('one')
    expect((await second.next('extensions')).extensions).toHaveLength(1)
    await second.next('usage')
    expect(second.news.some(({ event }) => event === 'changed')).toBe(false)
  }, 20_000)

  test('opens a file in the window that is open, and tells a person at work from signs of life', async () => {
    const it = await front()
    await it.next('ready')
    it.say({ open: { id: 1, path: '/w/a.go', line: 4 } })
    expect(await it.next('opened')).toMatchObject({ id: 1, isOpen: false })
    const socket = await new Promise<import('node:stream').Duplex>((resolve, reject) => {
      const request = http.get({ host: '127.0.0.1', port: it.port, path: '/socket', headers: { 'x-key': KEY, connection: 'Upgrade', upgrade: 'websocket' } })
      request.on('upgrade', (_answer, stream) => resolve(stream)).on('error', reject)
    })
    expect(await it.next('usage', ({ windows }) => windows === 1)).toMatchObject({ typedAt: 0 })
    it.say({ open: { id: 2, path: '/w/a.go', line: 4, column: 2 } })
    expect(await it.next('opened')).toMatchObject({ id: 2, isOpen: true })
    expect(JSON.parse(readFileSync(join(it.home, 'data', 'opened.json'), 'utf8'))).toMatchObject({ fileURIs: ['/w/a.go:4:2'], gotoLineMode: true })
    socket.write('x'.repeat(20))
    await new Promise(resolve => socket.once('data', resolve))
    socket.write('x'.repeat(400))
    await new Promise(resolve => socket.once('data', resolve))
    socket.destroy()
    const last = await it.next('usage', ({ windows }) => windows === 0)
    expect(Number(last.typedAt)).toBeGreaterThan(Date.now() - 10_000)
  }, 20_000)

  test('says why it is over, and is over when the runner is', async () => {
    const failing = await front({ env: { FAKE_EDITOR_FAILS: '1' } })
    expect((await failing.next('failed')).why).toBe('no such library')
    const crashing = await front()
    await crashing.next('ready')
    void crashing.ask('/crash').catch(() => undefined)
    expect((await crashing.next('failed')).why).toBe('it fell over')
    const left = await front()
    await left.next('ready')
    writeFileSync(settings(left), 'last')
    const over = new Promise(resolve => left.child.once('exit', resolve))
    left.child.stdin!.end()
    expect(await over).toBe(0)
    expect(left.news.filter(({ event }) => event === 'changed').at(-1)).toMatchObject({ files: { 'settings.json': 'last' } })
  }, 20_000)
})
