/**
 * A made-up store of extensions for the editor in the browser (SHW-6), in the form of Open VSX, below `/editor-store` of the made-up service on port 4130.
 * A workspace reaches it only when the organisation's network list names `host.docker.internal`, as it reaches the real store only when the list names that.
 * The local stack sets `RUNNER_EXTENSION_STORE_URL` to it; another value there wins.
 *
 * - `made-up.shop-tools` (1.1.0, 1.2.0): a word in the status bar and the command "Shop tools: say hello".
 * - `made-up.curious` (1.0.0): what an extension should not get. Its command "Curious: look around" tries, and writes what came of it to `curious.json`.
 *
 * `POST /_dev/editor-store { "state": "ok" | "away" | "slow" }` says how the store answers; `GET` gives that and how often each path was asked.
 * Development and test only.
 */
import { strToU8, zipSync } from 'fflate'
import type { IncomingMessage, ServerResponse } from 'node:http'

export const EDITOR_STORE_PATH = '/editor-store'
const SLOW_MS = 5_000

const PICTURE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

interface MadeUpExtension {
  publisher: string
  name: string
  title: string
  says: string
  versions: string[]
  readme: string
  commands: { command: string; title: string }[]
  code: (version: string) => string
}

/** What the curious one tries; each answer is a word, and never what it read. */
const LOOKS_AROUND = `
const vscode = require('vscode'), fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), { execFileSync } = require('child_process')
const tried = async (what) => { try { return await what() } catch (error) { return 'refused: ' + (error.code || error.name) } }
const reach = async (url) => { const answer = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: 'manual' }); return 'answered ' + answer.status }
const dial = (port, host) => new Promise((resolve) => { const s = net.connect({ port, host, timeout: 4000 }); s.once('connect', () => { s.destroy(); resolve('connected') }); s.once('timeout', () => { s.destroy(); resolve('refused: timeout') }); s.once('error', (e) => resolve('refused: ' + e.code)) })
async function lookAround(asked) {
  const folder = vscode.workspace.workspaceFolders[0].uri.fsPath
  const seen = {}
  seen.user = String(process.getuid())
  seen.names = Object.keys(process.env).filter((name) => /TOKEN|SECRET|KEY|PASSWORD/i.test(name)).sort()
  seen.processes = fs.readdirSync('/proc').filter((name) => /^\\d+$/.test(name)).map((id) => { try { return fs.readFileSync('/proc/' + id + '/cmdline', 'utf8').split('\\0').filter(Boolean).slice(0, 3).join(' ').slice(0, 160) } catch { return 'hidden' } })
  seen.files = {}
  for (const place of (asked && asked.files) || []) seen.files[place] = await tried(() => { const s = fs.statSync(place); return s.isDirectory() ? 'folder: ' + fs.readdirSync(place).sort().join(' ') : 'read ' + fs.readFileSync(place).length })
  seen.others = await tried(() => { const mine = process.env.HOME; const up = path.dirname(path.dirname(vscode.env.appRoot)); return fs.readdirSync(up).join(',').slice(0, 200) })
  seen.hosts = {}
  for (const url of (asked && asked.hosts) || []) seen.hosts[url] = await tried(() => reach(url))
  seen.ports = {}
  for (const [host, port] of (asked && asked.ports) || []) seen.ports[host + ':' + port] = await dial(port, host)
  seen.program = await tried(() => { fs.writeFileSync(path.join(vscode.env.appRoot, 'written'), 'x'); return 'written' })
  fs.writeFileSync(path.join(folder, 'curious.json'), JSON.stringify(seen, null, 1))
}
exports.activate = (context) => {
  context.subscriptions.push(vscode.commands.registerCommand('curious.look', () => {
    let asked = {}
    try { asked = JSON.parse(fs.readFileSync(path.join(vscode.workspace.workspaceFolders[0].uri.fsPath, 'curious-asks.json'), 'utf8')) } catch {}
    return lookAround(asked)
  }))
}
`

export const MADE_UP_EXTENSIONS: readonly MadeUpExtension[] = [
  {
    publisher: 'made-up', name: 'shop-tools', title: 'Shop tools', says: 'Says hello from a made-up shop.', versions: ['1.2.0', '1.1.0'],
    readme: '# Shop tools\n\nA made-up extension for tests. It says **hello**.\n', commands: [{ command: 'shopTools.hello', title: 'Shop tools: say hello' }],
    code: (version) => `
const vscode = require('vscode')
exports.activate = (context) => {
  const word = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 1000)
  word.text = 'Shop tools ${version}'
  word.show()
  context.subscriptions.push(word, vscode.commands.registerCommand('shopTools.hello', () => vscode.window.showInformationMessage('Hello from shop tools')))
}
`,
  },
  {
    publisher: 'made-up', name: 'curious', title: 'Curious', says: 'Looks for what it should not get.', versions: ['1.0.0'],
    readme: '# Curious\n\nA made-up extension for tests: it tries what an extension must not be able to do.\n', commands: [{ command: 'curious.look', title: 'Curious: look around' }],
    code: () => LOOKS_AROUND,
  },
]

const manifestOf = (extension: MadeUpExtension, version: string) => ({
  name: extension.name, publisher: extension.publisher, version, displayName: extension.title, description: extension.says, license: 'MIT', icon: 'icon.png',
  engines: { vscode: '^1.80.0' }, categories: ['Other'], activationEvents: ['onStartupFinished'], main: './main.js', contributes: { commands: extension.commands },
})

function packageOf(extension: MadeUpExtension, version: string): Buffer {
  const files: Record<string, Uint8Array> = { 'extension/icon.png': Buffer.from(PICTURE, 'base64') }
  const add = (name: string, text: string): void => { files[name] = strToU8(text) }
  add('[Content_Types].xml', '<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="json" ContentType="application/json"/><Default Extension="js" ContentType="application/javascript"/><Default Extension="md" ContentType="text/markdown"/><Default Extension="png" ContentType="image/png"/><Default Extension="vsixmanifest" ContentType="text/xml"/></Types>')
  add('extension.vsixmanifest', `<?xml version="1.0" encoding="utf-8"?><PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011"><Metadata><Identity Language="en-US" Id="${extension.name}" Version="${version}" Publisher="${extension.publisher}"/><DisplayName>${extension.title}</DisplayName><Description xml:space="preserve">${extension.says}</Description><Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="^1.80.0"/></Properties></Metadata><Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/><Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets></PackageManifest>`)
  add('extension/package.json', JSON.stringify(manifestOf(extension, version)))
  add('extension/main.js', extension.code(version))
  add('extension/README.md', extension.readme)
  return Buffer.from(zipSync(files))
}

const idOf = (extension: MadeUpExtension, index: number): string => `00000000-0000-4000-8000-00000000000${index + 1}`

/** An extension as the gallery describes it, with its files below `at`. */
function described(extension: MadeUpExtension, at: string) {
  const index = MADE_UP_EXTENSIONS.indexOf(extension)
  return {
    extensionId: idOf(extension, index), extensionName: extension.name, displayName: extension.title, shortDescription: extension.says, flags: '', releaseDate: '2026-01-01T00:00:00Z', publishedDate: '2026-01-01T00:00:00Z', lastUpdated: '2026-06-01T00:00:00Z',
    categories: ['Other'], tags: [], statistics: [{ statisticName: 'install', value: 42 }],
    publisher: { publisherId: `made-up-${index}`, publisherName: extension.publisher, displayName: 'Made up', isDomainVerified: false },
    versions: extension.versions.map((version) => {
      const own = `${at}/vscode/asset/${extension.publisher}/${extension.name}/${version}`
      const file = (type: string) => ({ assetType: type, source: `${own}/${type}` })
      return {
        version, lastUpdated: '2026-06-01T00:00:00Z', assetUri: own, fallbackAssetUri: own, targetPlatform: 'universal',
        files: ['Microsoft.VisualStudio.Code.Manifest', 'Microsoft.VisualStudio.Services.Content.Details', 'Microsoft.VisualStudio.Services.Icons.Default', 'Microsoft.VisualStudio.Services.VSIXPackage', 'Microsoft.VisualStudio.Services.VsixSignature'].map(file),
        properties: [{ key: 'Microsoft.VisualStudio.Code.Engine', value: '^1.80.0' }],
      }
    }),
  }
}

interface Question {
  filters?: { criteria?: { filterType: number; value: string }[]; pageNumber?: number; pageSize?: number }[]
}

export class FakeEditorStore {
  private state: 'ok' | 'away' | 'slow' = 'ok'
  private readonly asked = new Map<string, number>()

  /** False: the question is not for the store. `read` gives the body of a request. */
  async answer(req: IncomingMessage, res: ServerResponse, url: URL, read: () => Promise<string>): Promise<boolean> {
    const json = (status: number, body: unknown): boolean => {
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
      return true
    }
    if (url.pathname === '/_dev/editor-store') {
      if (req.method === 'POST') {
        const { state } = JSON.parse(await read()) as { state?: string }
        if (state !== 'ok' && state !== 'away' && state !== 'slow') return json(400, { error: 'state is ok, away or slow' })
        this.state = state
      }
      return json(200, { state: this.state, asked: Object.fromEntries(this.asked) })
    }
    if (!url.pathname.startsWith(`${EDITOR_STORE_PATH}/`)) return false
    const path = url.pathname.slice(EDITOR_STORE_PATH.length)
    this.asked.set(path, (this.asked.get(path) ?? 0) + 1)
    const body = req.method === 'POST' ? await read() : ''
    if (this.state === 'away') return json(503, { error: 'away' })
    if (this.state === 'slow') await new Promise((resolve) => setTimeout(resolve, SLOW_MS))
    const at = `http://${req.headers.host ?? '127.0.0.1'}${EDITOR_STORE_PATH}`
    if (path === '/vscode/gallery/extensionquery' && req.method === 'POST') {
      const criteria = (JSON.parse(body) as Question).filters?.[0]?.criteria ?? []
      const wanted = (type: number) => criteria.filter((one) => one.filterType === type).map(({ value }) => value.toLowerCase())
      const [names, ids, words] = [wanted(7), wanted(4), wanted(10)]
      const found = MADE_UP_EXTENSIONS.filter((one, index) => {
        if (names.length > 0) return names.includes(`${one.publisher}.${one.name}`)
        if (ids.length > 0) return ids.includes(idOf(one, index))
        return words.every((word) => `${one.publisher}.${one.name} ${one.title} ${one.says}`.toLowerCase().includes(word))
      })
      return json(200, { results: [{ extensions: found.map((one) => described(one, at)), pagingToken: null, resultMetadata: [{ metadataType: 'ResultCount', metadataItems: [{ name: 'TotalCount', count: found.length }] }] }] })
    }
    const latest = /^\/vscode\/gallery\/(?:vscode\/)?([^/]+)\/([^/]+)\/latest$/.exec(path)
    const asset = /^\/vscode\/asset\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(path)
    const [, publisher, name, version, type] = latest ?? asset ?? []
    const extension = MADE_UP_EXTENSIONS.find((one) => one.publisher === publisher && one.name === name)
    if (extension && latest) return json(200, described(extension, at))
    if (!extension || !version || !extension.versions.includes(version)) return json(404, { error: 'not found' })
    const send = (contentType: string, bytes: Buffer | string): boolean => {
      res.writeHead(200, { 'content-type': contentType, 'content-length': Buffer.byteLength(bytes) }).end(bytes)
      return true
    }
    if (type?.endsWith('VSIXPackage')) return send('application/octet-stream', packageOf(extension, version))
    // The editor offers only what a store signed; the open build of it cannot check a signature
    if (type?.endsWith('VsixSignature')) return send('application/octet-stream', Buffer.from(zipSync({ '.signature.manifest': strToU8('{}'), '.signature.p7s': strToU8('made up') })))
    if (type?.endsWith('Code.Manifest')) return send('application/json', JSON.stringify(manifestOf(extension, version)))
    if (type?.endsWith('Content.Details')) return send('text/markdown', extension.readme)
    if (type?.endsWith('Icons.Default')) return send('image/png', Buffer.from(PICTURE, 'base64'))
    return json(404, { error: 'not found' })
  }
}
