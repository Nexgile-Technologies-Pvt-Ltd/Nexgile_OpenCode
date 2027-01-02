/**
 * What stands before the editor in the browser (SHW-6, docs/cloud/web-editor.md): one of these runs for each person who has it open, in that person's own
 * sandbox, together with the editor (code-server, which listens on a socket that only this sandbox has). The runner starts it as a command of the
 * workspace, with the editor's own Node.js, and brings it the requests of the preview door.
 *
 * - **Requests** need the key that the runner made for this start: the sandbox's ports can be reached by other things of the workspace.
 * - **The page** is the editor's own, with other settings inside: our defaults and the workspace's (a person's own settings win), no telemetry, no
 *   voice service, and the store's addresses below this one address (`/_store/`).
 * - **The store** is asked from here, through the sandbox's way out, so the workspace's network list counts for what the browser looks up too. The
 *   browser itself is told by the door to talk to nobody else.
 * - **What a person keeps** (`profile`): the settings files of the editor and the list of the extensions. The runner hands over what the platform keeps
 *   for the person, and hears of every change. It never opens one of these files itself: they are the person's to change, also into links.
 * - **Speech**: one JSON object per line, orders on standard input, news on standard output.
 *
 * No imports but Node.js's own: it runs outside of the runner's packages.
 */
import { execFile, fork } from 'node:child_process'
import { createHash, timingSafeEqual } from 'node:crypto'
import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

/** Which files of the editor's `User` folder are the person's: what they typed, not what the editor remembers. */
const KEPT_FILES = ['settings.json', 'keybindings.json', 'tasks.json']
const KEPT_FOLDER = 'snippets'
const SNIPPETS = /^snippets\/[^/\\\p{Cc}]{1,100}\.(?:json|code-snippets)$/u
const MOST_FILES = 60
const MOST_CHARS = 256 * 1024
const MOST_EXTENSIONS = 200

const LOOK_MS = 1_500
const USAGE_MS = 10_000
const ANSWERS_WITHIN_MS = 30_000
const STORE_MS = 30_000
const MOST_STORE_BYTES = 32 << 20
const ID = /^[a-z0-9][a-z0-9-]{0,99}\.[a-z0-9][a-z0-9_-]{0,99}$/
const VERSION = /^\d+\.\d+\.\d+[0-9A-Za-z.+-]{0,60}$/
/** What of an extension the browser shows by itself; the package goes from the store to the workspace. */
const SHOWN_ASSETS = /(?:Icons\.(?:Default|Small)|Content\.(?:Details|Changelog|License)|VisualStudio\.Code\.Manifest)$/

const tell = (news) => process.stdout.write(`${JSON.stringify(news)}\n`)

let o
let editor = null
let stopping = false
const windows = new Set()
/** The browser's part of what goes over the connections, without the signs of life that the editor sends by itself. */
let typedAt = 0

const paths = () => ({ user: join(o.data, 'User'), socket: join(o.temp, 'editor.sock'), session: join(o.temp, 'windows.sock'), synced: join(o.home, 'synced.json') })

// ── what a person keeps ──────────────────────────────────────────────────────

const readText = (file) => {
  try {
    const { size } = statSync(file)
    return size <= MOST_CHARS ? readFileSync(file, 'utf8') : null
  } catch {
    return undefined
  }
}

function writeWhole(file, text) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const half = `${file}.${process.pid}.half`
  writeFileSync(half, text, { mode: 0o600 })
  renameSync(half, file)
}

/** The person's files as they are now: a text, or null for one that is too large to keep. */
function filesNow() {
  const { user } = paths()
  const names = [...KEPT_FILES]
  try {
    for (const name of readdirSync(join(user, KEPT_FOLDER)).sort()) if (SNIPPETS.test(`${KEPT_FOLDER}/${name}`)) names.push(`${KEPT_FOLDER}/${name}`)
  } catch {
    // none
  }
  const files = {}
  for (const name of names.slice(0, MOST_FILES)) {
    const text = readText(join(user, name))
    if (text !== undefined) files[name] = text
  }
  return files
}

/** What is installed, by its id. */
function extensionsNow() {
  try {
    const list = JSON.parse(readFileSync(join(o.extensions, 'extensions.json'), 'utf8'))
    const all = {}
    for (const one of list.slice(0, MOST_EXTENSIONS)) {
      const id = String(one?.identifier?.id ?? '').toLowerCase()
      if (!ID.test(id) || !VERSION.test(String(one.version))) continue
      all[id] = { version: String(one.version), name: nameOf(one) }
    }
    return all
  } catch {
    return {}
  }
}

const shownNames = new Map()
function nameOf(one) {
  const folder = join(o.extensions, String(one.relativeLocation ?? '').replaceAll('/', ''))
  if (!shownNames.has(folder)) {
    let name = String(one.identifier.id)
    try {
      const manifest = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
      name = String(manifest.displayName ?? manifest.name ?? name)
      const key = /^%(.+)%$/.exec(name)?.[1]
      if (key) name = String(JSON.parse(readFileSync(join(folder, 'package.nls.json'), 'utf8'))[key] ?? one.identifier.id)
    } catch {
      // without a name of its own
    }
    shownNames.set(folder, name.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, 120) || String(one.identifier.id))
  }
  return shownNames.get(folder)
}

const sumOf = (text) => createHash('sha256').update(text).digest('hex')

/** What the platform had when the two were the same last: file → sum, extension → version. */
let synced = { files: {}, extensions: {} }
/** Extensions that the person has elsewhere and that this workspace could not get yet: id → version. */
let missing = {}
/** Extensions that the person took away in another workspace. */
let removedElsewhere = new Set()

function readSynced() {
  try {
    const { files, extensions } = JSON.parse(readFileSync(paths().synced, 'utf8'))
    synced = { files: files ?? {}, extensions: extensions ?? {} }
  } catch {
    synced = { files: {}, extensions: {} }
  }
}

const writeSynced = () => writeWhole(paths().synced, JSON.stringify(synced))

/**
 * What the platform keeps goes into this workspace, for each file that nobody changed here since the two were the same. One that was changed here and did
 * not get out (a runner that was ended) stays, and goes out with the next look. When it was changed in another workspace too, that text is put beside it.
 */
function takeProfile(kept) {
  const now = filesNow()
  const { user } = paths()
  for (const [name, text] of Object.entries(kept.files ?? {})) {
    if (!(KEPT_FILES.includes(name) || SNIPPETS.test(name)) || typeof text !== 'string') continue
    const [here, there, before] = [now[name], sumOf(text), synced.files[name]]
    if (here === null) continue
    if (here !== text) {
      if (here === undefined ? before === there : sumOf(here) !== before) {
        if (here !== undefined && before !== there) writeWhole(join(user, `${name}.other-workspace`), text)
        continue
      }
      writeWhole(join(user, name), text)
    }
    synced.files[name] = there
  }
  // Taken away in another workspace
  for (const name of Object.keys(synced.files)) {
    if (kept.files?.[name] !== undefined || now[name] === undefined || now[name] === null) continue
    if (sumOf(now[name]) === synced.files[name]) rmSync(join(user, name), { force: true })
    delete synced.files[name]
  }
  const have = extensionsNow()
  missing = {}
  for (const [id, one] of Object.entries(kept.extensions ?? {})) {
    if (!ID.test(id) || !VERSION.test(String(one?.version)) || have[id]) continue
    // It was here, and the person took it away
    if (synced.extensions[id]) continue
    missing[id] = String(one.version)
  }
  removedElsewhere = new Set(Object.keys(synced.extensions).filter((id) => have[id] && !kept.extensions?.[id]))
  writeSynced()
}

/** What changed here since the platform and this workspace had the same; null: nothing. */
function changes() {
  const files = {}
  const now = filesNow()
  for (const [name, text] of Object.entries(now)) if (text !== null && sumOf(text) !== synced.files[name]) files[name] = text
  for (const name of Object.keys(synced.files)) if (now[name] === undefined) files[name] = null
  const have = extensionsNow()
  const extensions = Object.fromEntries(Object.entries(have).filter(([id, { version }]) => synced.extensions[id] !== version && !removedElsewhere.has(id)))
  for (const id of Object.keys(synced.extensions)) if (!have[id] && missing[id] === undefined) extensions[id] = null
  return Object.keys(files).length > 0 || Object.keys(extensions).length > 0 ? { files, extensions } : null
}

let waitingFor = null
let toldExtensions = ''

/** Says what is installed and what changed. A change counts as kept once the runner says that the platform has it. */
function look() {
  const have = extensionsNow()
  const list = [...Object.entries(have).map(([id, { version, name }]) => ({ id, version, name })), ...Object.entries(missing).map(([id, version]) => ({ id, version, name: id, isMissing: true }))].sort((a, b) => a.name.localeCompare(b.name))
  const text = JSON.stringify(list)
  if (text !== toldExtensions) {
    toldExtensions = text
    tell({ event: 'extensions', extensions: list })
  }
  if (waitingFor) return
  const changed = changes()
  if (!changed) return
  waitingFor = changed
  tell({ event: 'changed', ...changed })
}

function kept(isKept) {
  if (!waitingFor) return
  if (isKept) {
    for (const [name, text] of Object.entries(waitingFor.files)) {
      if (text === null) delete synced.files[name]
      else synced.files[name] = sumOf(text)
    }
    for (const [id, one] of Object.entries(waitingFor.extensions)) {
      if (one === null) delete synced.extensions[id]
      else synced.extensions[id] = one.version
    }
    writeSynced()
  }
  waitingFor = null
}

const manage = (args) => new Promise((resolve) => {
  execFile(process.execPath, [o.program, '--config', '/dev/null', '--user-data-dir', o.data, '--extensions-dir', o.extensions, ...args], { env: editorEnv(), timeout: 5 * 60_000, maxBuffer: 4 << 20 }, (error, out, said) => {
    resolve({ isDone: !error, text: `${out}${said}`.trim() })
  })
})

/** The extensions that the person has elsewhere, one after another, beside the open editor. */
async function bringExtensions() {
  for (const id of removedElsewhere) {
    await manage(['--uninstall-extension', id])
    delete synced.extensions[id]
  }
  removedElsewhere = new Set()
  writeSynced()
  const wanted = Object.entries(missing)
  if (wanted.length === 0) return
  let why = null
  for (const [id, version] of wanted) {
    if (stopping) return
    // The same version, or the newest one that the store has
    let { isDone, text } = await manage(['--install-extension', `${id}@${version}`])
    if (!isDone && /not found|not compatible/i.test(text)) ({ isDone, text } = await manage(['--install-extension', id]))
    if (isDone) {
      delete missing[id]
      synced.extensions[id] = version
      writeSynced()
      look()
    } else why = text.split('\n').at(-1)?.slice(0, 300) ?? ''
  }
  tell({ event: 'brought', missing: Object.keys(missing), ...(why !== null && { why }) })
}

// ── the store ────────────────────────────────────────────────────────────────

/** `ok`: it answered. Told to the runner whenever it is another one. */
let storeState = ''
function storeIs(state) {
  if (state === storeState) return
  storeState = state
  tell({ event: 'store', state })
}

async function askStore(path, init) {
  try {
    const answer = await fetch(`${o.store}${path}`, { ...init, redirect: 'follow', signal: AbortSignal.timeout(STORE_MS) })
    storeIs(answer.status >= 500 ? 'away' : 'ok')
    return answer
  } catch (error) {
    // The workspace's proxy answers 403 for a host that is not on the list, which a tunnel only says as an error
    const said = [error, error?.cause, error?.cause?.cause].map((one) => `${one?.message ?? ''} ${one?.code ?? ''} ${one?.statusCode ?? ''}`).join(' ')
    storeIs(/\b403\b|not allowed|blocked|Proxy response/i.test(said) ? 'not_allowed' : 'away')
    return null
  }
}

const readBody = async (request, most) => {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > most) throw new Error('too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function store(request, response, path) {
  const isRead = request.method === 'GET'
  if (!isRead && request.method !== 'POST') return end(response, 405)
  if (!/^\/(?:vscode|api)\//.test(path)) return end(response, 404)
  const body = isRead ? undefined : await readBody(request, 1 << 20)
  const pass = {}
  for (const name of ['accept', 'content-type']) if (request.headers[name]) pass[name] = request.headers[name]
  const answer = await askStore(path, { method: request.method, headers: pass, body })
  if (!answer) return end(response, 502)
  const bytes = Buffer.from(await answer.arrayBuffer())
  if (bytes.length > MOST_STORE_BYTES) return end(response, 502)
  const type = answer.headers.get('content-type') ?? 'application/octet-stream'
  let out = bytes
  if (/json/.test(type) && path.startsWith('/vscode/gallery/')) out = Buffer.from(shownFromHere(bytes.toString('utf8'), request.headers[o.addressHeader]))
  // A file of the store is data here, never a page of this address
  const isShown = /^(?:image\/(?!svg)|application\/json|text\/plain|text\/markdown)/.test(type)
  response.writeHead(answer.status, {
    'content-type': isShown ? type : /svg/.test(type) ? 'image/svg+xml' : 'text/plain; charset=utf-8', 'content-length': out.length, 'x-content-type-options': 'nosniff',
    'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:", 'cache-control': answer.ok && isRead && path.startsWith('/vscode/asset/') ? 'private, max-age=86400' : 'no-store',
  })
  response.end(out)
}

/** Pictures and texts of the extensions come through this address too (`assetUri`). The packages keep theirs (`fallbackAssetUri`): the workspace fetches those. */
function shownFromHere(text, address) {
  let answer
  try {
    answer = JSON.parse(text)
  } catch {
    return text
  }
  const own = typeof address === 'string' && /^https?:\/\/[^\s/"']+$/.test(address) ? address : ''
  const here = (url) => (typeof url === 'string' && url.startsWith(`${o.store}/`) ? `${own}/_store${url.slice(o.store.length)}` : url)
  const versionsOf = (extension) => (Array.isArray(extension?.versions) ? extension.versions : [])
  const extensions = [...(Array.isArray(answer?.results) ? answer.results.flatMap((result) => result?.extensions ?? []) : []), answer]
  for (const version of extensions.flatMap(versionsOf)) {
    version.assetUri = here(version.assetUri)
    for (const file of Array.isArray(version.files) ? version.files : []) if (SHOWN_ASSETS.test(String(file.assetType))) file.source = here(file.source)
  }
  return JSON.stringify(answer)
}

// ── the page and everything else ─────────────────────────────────────────────

const unescaped = (text) => text.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
const escaped = (text) => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** The colours of the page before the editor has read its themes, which takes it a second or two. */
function colorsOf(theme) {
  if (theme !== 'light' && theme !== 'dark') return undefined
  try {
    return JSON.parse(readFileSync(join(o.program, 'lib', 'vscode', 'extensions', 'theme-defaults', 'themes', `${theme}_modern.json`), 'utf8')).colors
  } catch {
    return undefined
  }
}

/** What only the editor's page has, and nothing else that it answers with. */
const PAGE_MARK = 'id="vscode-workbench-web-configuration"'

/** The editor's page with our settings in it. */
export function pageFor(html, { defaults, store: storeAddress, address, theme, themeColors }) {
  const own = typeof address === 'string' && /^https?:\/\/[^\s/"']+$/.test(address) ? address : ''
  return html.replace(/(<meta id="vscode-workbench-web-configuration" data-settings=")([^"]*)(")/, (all, before, settings, after) => {
    let config
    try {
      config = JSON.parse(unescaped(settings))
    } catch {
      return all
    }
    const product = { ...config.productConfiguration, enableTelemetry: false }
    for (const name of ['telemetryEndpoint', 'voiceWsUrl', 'proxyEndpointTemplate', 'serviceWorker']) delete product[name]
    product.extensionsGallery = galleryAt(`${own}/_store/vscode`, storeAddress)
    // `editor.js` answers for the device with what the app around it shows, and says when that turns
    const colors = { 'window.autoDetectColorScheme': true, 'workbench.preferredDarkColorTheme': o.themes.dark, 'workbench.preferredLightColorTheme': o.themes.light }
    return `${before}${escaped(JSON.stringify({ ...config, productConfiguration: product, configurationDefaults: { ...defaults, ...colors }, ...(themeColors && { initialColorTheme: { themeType: theme, colors: themeColors } }) }))}${after}`
  }).replace('<head>', '<head><script src="/.nexgile/editor.js"></script>')
}

/** What the runner's own links say (`pageOf`), and what the editor says of itself when it opens another folder. */
const PLACES = ['folder', 'workspace', 'ew', 'nexgileTheme']
const TO_SHOW = ['openFile', 'gotoLineMode', 'diffFilePrimary', 'diffFileSecondary', 'mergeFile1', 'mergeFile2', 'mergeFileBase', 'mergeFileResult', 'waitMarkerFile']

/**
 * The query of the page without the rest of what the editor takes there: a link that somebody else wrote could load an extension from a folder of the
 * repository (`extensionDevelopmentPath`) into the editor of whoever follows it. A file of the workspace belongs to the folder that is open only under the
 * name that the page has for its server, its own host; the runner, which does not know it, writes `remote`. Null: it is fine as it is.
 */
export function cleanQuery(query, address) {
  const host = URL.canParse(address ?? '') ? new URL(address).host : null
  const said = new URLSearchParams(query)
  const kept = new URLSearchParams()
  for (const name of PLACES) if (said.has(name)) kept.set(name, said.get(name))
  let payload = []
  try {
    payload = JSON.parse(said.get('payload') ?? '[]')
  } catch {}
  const shown = Array.isArray(payload) ? payload.filter((one) => Array.isArray(one) && one.length === 2 && TO_SHOW.includes(one[0]) && typeof one[1] === 'string') : []
  let isNamed = true
  for (const one of host === null ? [] : shown) {
    if (!one[1].startsWith('vscode-remote://remote/')) continue
    one[1] = one[1].replace('//remote/', () => `//${host}/`)
    isNamed = false
  }
  if (shown.length > 0) kept.set('payload', JSON.stringify(shown))
  const isFine = isNamed && [...said.keys()].length === [...kept.keys()].length && [...kept].every(([name, value]) => name === 'payload' ? shown.length === payload.length : said.get(name) === value)
  return isFine ? null : String(kept)
}

const end = (response, status) => {
  if (!response.headersSent) response.writeHead(status, { 'content-length': 0, 'cache-control': 'no-store' })
  response.end()
}

const isOurs = (request) => {
  const key = Buffer.from(String(request.headers[o.keyHeader] ?? ''))
  const own = Buffer.from(o.key)
  return key.length === own.length && timingSafeEqual(key, own)
}

const headersFor = (request) => {
  const headers = { ...request.headers }
  for (const name of [o.keyHeader, o.addressHeader]) delete headers[name]
  return headers
}

function serve(request, response) {
  if (!isOurs(request)) return end(response, 403)
  const url = request.url ?? '/'
  if (url.startsWith('/_store/')) {
    store(request, response, url.slice('/_store'.length)).catch(() => end(response, 502))
    return
  }
  // The query begins at the first question mark, as the browser reads it, and every other one is a part of it
  const at = url.indexOf('?')
  const [path, query] = at < 0 ? [url, ''] : [url.slice(0, at), url.slice(at + 1)]
  const isPage = path === '/' && request.method === 'GET'
  const clean = isPage ? cleanQuery(query, request.headers[o.addressHeader]) : null
  const toPage = (wanted) => {
    response.writeHead(303, { location: wanted === '' ? '/' : `/?${wanted}`, 'content-length': 0, 'cache-control': 'no-store' })
    response.end()
  }
  if (clean !== null) return toPage(clean)
  const headers = headersFor(request)
  // Whoever takes a page gets to see one: it is read here
  const isForPage = isPage || /text\/html/i.test(String(headers.accept ?? ''))
  if (isForPage) delete headers['accept-encoding']
  const inner = http.request({ socketPath: paths().socket, method: request.method, path: url, headers }, (answer) => {
    if (!isForPage || answer.statusCode !== 200 || !/^text\/html/.test(String(answer.headers['content-type']))) {
      response.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(response)
      return
    }
    readBody(answer, 4 << 20).then((bytes) => {
      if (!isPage) {
        // The editor gives its page at other addresses too (`/vscode/`, `/stable-…/`), where a link would bring its whole query: there is one address for it
        if (bytes.includes(PAGE_MARK)) return toPage(cleanQuery(query, request.headers[o.addressHeader]) ?? query)
        response.writeHead(200, answer.headers)
        return response.end(bytes)
      }
      const theme = new URLSearchParams(query).get('nexgileTheme') ?? undefined
      const out = Buffer.from(pageFor(bytes.toString('utf8'), { defaults: o.defaults, store: o.store, address: request.headers[o.addressHeader], theme, themeColors: colorsOf(theme) }))
      const mine = { ...answer.headers, 'content-length': out.length, 'cache-control': 'no-store' }
      delete mine['transfer-encoding']
      response.writeHead(200, mine)
      response.end(out)
    }, () => end(response, 502))
  })
  inner.on('error', () => end(response, 502))
  response.on('close', () => inner.destroy())
  request.pipe(inner)
}

/** A window of the editor. What it sends in frames of more than a few bytes is a person at work; the rest are signs of life. */
function upgrade(request, socket, head) {
  socket.on('error', () => {})
  if (!isOurs(request)) {
    socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
    return
  }
  const inner = http.request({ socketPath: paths().socket, method: 'GET', path: request.url, headers: headersFor(request) })
  const over = () => {
    windows.delete(socket)
    socket.destroy()
    inner.destroy()
    usageSoon()
  }
  inner.on('error', over)
  inner.on('response', (answer) => {
    socket.end(`HTTP/1.1 ${answer.statusCode} Refused\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`)
    answer.resume()
  })
  inner.on('upgrade', (answer, stream, first) => {
    windows.add(socket)
    usageSoon()
    const lines = []
    for (let i = 0; i + 1 < answer.rawHeaders.length; i += 2) lines.push(`${answer.rawHeaders[i]}: ${answer.rawHeaders[i + 1]}`)
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join('\r\n')}\r\n\r\n`)
    if (first.length > 0) socket.write(first)
    if (head.length > 0) stream.write(head)
    stream.on('error', over)
    // Half of a WebSocket is none: whoever ends it first ends all of it
    for (const event of ['end', 'close']) {
      stream.on(event, over)
      socket.on(event, over)
    }
    socket.on('data', (chunk) => { if (chunk.length > o.signOfLife) typedAt = Date.now() })
    socket.pipe(stream)
    stream.pipe(socket)
  })
  inner.end()
}

// ── the editor ───────────────────────────────────────────────────────────────

/** Its terminals and extensions see what every command of the workspace sees, and nothing of this program. */
/** The server and its command line ask the store themselves: the page has the same one behind its own address (`pageFor`). */
const editorEnv = () => ({ ...process.env, VSCODE_SKIP_PRELAUNCH: '1', EXTENSIONS_GALLERY: JSON.stringify(galleryAt(`${o.store}/vscode`, o.store)) })

/** The store as the editor's program wants to have it said. */
const galleryAt = (at, storeAddress) => ({
  serviceUrl: `${at}/gallery`, itemUrl: `${storeAddress}/vscode/item`, extensionUrlTemplate: `${at}/gallery/{publisher}/{name}/latest`,
  resourceUrlTemplate: `${at}/asset/{publisher}/{name}/{version}/Microsoft.VisualStudio.Code.WebResources/{path}`, controlUrl: '', recommendationsUrl: '',
})

/**
 * The editor without the process that it usually has before itself (40 MB): this one says to it what that one would, its settings after its own greeting.
 */
async function start() {
  const { socket, session } = paths()
  for (const old of [socket, session]) rmSync(old, { force: true })
  const { parse, setDefaults } = createRequire(import.meta.url)(join(o.program, 'out', 'node', 'cli.js'))
  const args = await setDefaults(parse([
    '--auth', 'none', '--socket', socket, '--socket-mode', '600', '--session-socket', session, '--user-data-dir', o.data, '--extensions-dir', o.extensions,
    '--disable-telemetry', '--disable-update-check', '--disable-getting-started-override', '--disable-proxy', '--enable-remote-storage', '--ignore-last-opened',
    ...(o.isTrusted ? ['--disable-workspace-trust'] : []), '--app-name', o.appName, '--reconnection-grace-time', String(o.graceSeconds),
  ]))
  // Its own rooms for new objects are 16 MB each by default, times three, and stay full while nobody types: with 2 MB VS Code at rest needs 410 MB, not 510
  // The second one: a file is whole or as it was, also when this workspace is killed while VS Code saves it
  const execArgv = ['--max-semi-space-size=2', '--require', fileURLToPath(new URL('./whole-saves.cjs', import.meta.url))]
  editor = fork(join(o.program, 'out', 'node', 'entry.js'), [], { execArgv, env: { ...editorEnv(), NEXGILE_HALVES: join(o.data, 'Halves'), CODE_SERVER_PARENT_PID: String(process.pid), NODE_EXEC_PATH: process.execPath }, silent: true, cwd: o.folder })
  editor.on('message', (message) => { if (message?.type === 'handshake') editor.send({ type: 'handshake', args }) })
  let said = ''
  for (const stream of [editor.stdout, editor.stderr]) stream.on('data', (chunk) => { said = (said + chunk).slice(-4_000) })
  editor.once('error', (error) => failed(error.message))
  editor.once('exit', (code, signal) => {
    if (stopping) return
    failed(said.trim().split('\n').at(-1)?.slice(0, 300) || (signal ? `it was ended by ${signal}` : `exit ${code}`))
  })
}

function failed(why) {
  tell({ event: 'failed', why })
  process.exit(1)
}

const isUp = () => new Promise((resolve) => {
  const request = http.get({ socketPath: paths().socket, path: '/healthz', timeout: 2_000 }, (answer) => {
    answer.resume()
    resolve(answer.statusCode === 200)
  })
  request.on('error', () => resolve(false))
  request.on('timeout', () => request.destroy())
})

/** The first page makes the editor load its server, which is most of its start: it is asked for before a person does. */
const warmUp = () => new Promise((resolve) => {
  const request = http.get({ socketPath: paths().socket, path: `/?folder=${encodeURIComponent(o.folder)}`, headers: { host: 'localhost' } }, (answer) => {
    answer.resume()
    answer.on('end', () => resolve(answer.statusCode === 200))
  })
  request.on('error', () => resolve(false))
})

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** The memory of everything in this sandbox, as much as each program has for itself and its part of what they share. */
function memoryMb() {
  let kb = 0
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue
    try {
      kb += Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${name}/smaps_rollup`, 'utf8'))?.[1] ?? 0)
    } catch {
      // it ended, or it is not ours to see
    }
  }
  return Math.round(kb / 1024)
}

let usageTimer
function usage() {
  clearTimeout(usageTimer)
  tell({ event: 'usage', memoryMb: memoryMb(), windows: windows.size, typedAt })
  usageTimer = setTimeout(usage, USAGE_MS)
}
function usageSoon() {
  clearTimeout(usageTimer)
  usageTimer = setTimeout(usage, 200)
}

/** Opens a file in the window that a person has open. False: there is none. */
async function openFile({ path, line, column }) {
  const ask = (options, body) => new Promise((resolve) => {
    const request = http.request({ timeout: 5_000, ...options }, (answer) => {
      let text = ''
      answer.setEncoding('utf8').on('data', (chunk) => { text += chunk }).on('end', () => resolve({ status: answer.statusCode, text }))
    })
    request.on('error', () => resolve(null))
    request.on('timeout', () => request.destroy())
    request.end(body)
  })
  if (windows.size === 0) return false
  const found = await ask({ socketPath: paths().session, path: `/session?filePath=${encodeURIComponent(path)}` })
  let socketPath
  try {
    ({ socketPath } = JSON.parse(found?.text ?? 'null') ?? {})
  } catch {
    return false
  }
  if (typeof socketPath !== 'string') return false
  const at = line ? `${path}:${line}${column ? `:${column}` : ''}` : path
  const body = JSON.stringify({ type: 'open', folderURIs: [], fileURIs: [at], forceReuseWindow: true, gotoLineMode: true })
  const answer = await ask({ socketPath, method: 'POST', path: '/', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, body)
  return answer?.status === 200
}

async function stop() {
  if (stopping) return
  stopping = true
  clearTimeout(usageTimer)
  // What the person changed a moment ago still goes out
  waitingFor = null
  look()
  editor?.kill('SIGTERM')
  await Promise.race([new Promise((resolve) => editor?.once('exit', resolve)), wait(5_000)])
  tell({ event: 'stopped' })
  process.exit(0)
}

async function run(options) {
  o = options
  for (const folder of [o.home, o.data, o.extensions, o.temp, paths().user]) {
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    chmodSync(folder, 0o700)
  }
  readSynced()
  // Null: the platform did not say, so nothing is taken for removed
  if (o.profile) takeProfile(o.profile)
  const server = http.createServer(serve)
  server.on('upgrade', upgrade)
  server.requestTimeout = 0
  server.keepAliveTimeout = 30_000
  await new Promise((resolve, reject) => server.once('error', reject).listen(o.port, '127.0.0.1', resolve))
  const started = performance.now()
  await start()
  while (!(await isUp())) {
    if (performance.now() - started > ANSWERS_WITHIN_MS) return failed('it did not answer in time')
    await wait(50)
  }
  await warmUp()
  tell({ event: 'ready', ms: Math.round(performance.now() - started) })
  look()
  usage()
  setInterval(look, LOOK_MS)
  askStore('/api/version').catch(() => {})
  await bringExtensions()
}

if (process.argv[2] === 'run') {
  process.on('SIGTERM', () => void stop())
  const lines = createInterface({ input: process.stdin })
  lines.on('line', (line) => {
    const order = JSON.parse(line)
    if (order.start) run(order.start).catch((error) => failed(error?.message ?? String(error)))
    else if (order.kept !== undefined) kept(order.kept === true)
    else if (order.open) openFile(order.open).then((isOpen) => tell({ event: 'opened', id: order.open.id, isOpen }), () => tell({ event: 'opened', id: order.open.id, isOpen: false }))
    else if (order.bring) void bringExtensions()
    else if (order.stop) void stop()
  })
  // The runner is gone
  lines.on('close', () => void stop())
}
