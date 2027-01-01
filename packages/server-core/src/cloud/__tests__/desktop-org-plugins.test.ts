/**
 * CTL-14: the rules for plugins on somebody's own computer, against a stand-in of the platform that compares repositories as the real one does. They hold in
 * the workspaces that work with a repository of the organisation and in no other, also without a network and after a sign-out, and the platform hears of no
 * other repository.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { PluginRulesToHold } from '@nexgile/platform-client'
import { keysOfRepository } from '@nexgile/shared/chat-moves/addresses'
import type { CloudProfile } from '@nexgile/shared/cloud/types'
import { installListedPlugin, listPluginFolders, setPluginRuleSource } from '@nexgile/shared/plugins'
import { packPluginBundle } from '@nexgile/shared/plugins/bundle'
import { computePluginContentHash } from '@nexgile/shared/plugins/content'
import { removeCopies } from '@nexgile/shared/plugins/copies'
import { sha256Hex } from '@nexgile/shared/skills/library-bundle'
import { loadWorkspaceSources } from '@nexgile/shared/sources'
import { DesktopOrgPlugins } from '../desktop-org-plugins'

const ACME = '01936f3c-7a2b-7c4d-8e5f-60718293a4b1'
const GLOBEX = '01936f3c-7a2b-7c4d-8e5f-60718293a4b2'
type OnTheList = PluginRulesToHold['plugins'][number]
interface Org { repositories: string[]; rules: PluginRulesToHold | null; off?: boolean; gone?: boolean }

let orgs: Record<string, Org>
let bundles: Map<string, Uint8Array>
let asked: Array<{ org: string; repositories: string[]; known: string | null; authorization: string | null }>
let fetched: string[]
let isAway: boolean
/** Something happens while the platform is asked. */
let meanwhile: (() => void) | null
let base = ''
/** Where the person is signed in. */
let address = ''
let server: ReturnType<typeof Bun.serve>

const refuse = (status: number, code: string) => Response.json({ error: { code, message: 'No.', requestId: '01936f3c-7a2b-7c4d-8e5f-60718293a4ff' } }, { status })

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname } = new URL(request.url)
      if (isAway) return refuse(500, 'internal')
      const [, orgId, rest] = /^\/api\/v1\/orgs\/([^/]+)\/(.+)$/.exec(pathname) ?? []
      const org = orgs[orgId!]
      if (!org || org.gone) return refuse(404, 'not_found')
      if (org.off) return refuse(403, 'feature_disabled')
      if (rest === 'plugin-rules/mine') {
        const { repositories, known } = (await request.json()) as { repositories: string[]; known: string | null }
        meanwhile?.()
        asked.push({ org: orgId!, repositories, known, authorization: request.headers.get('authorization') })
        const own = new Set(org.repositories.flatMap(keysOfRepository).map((key) => createHash('sha256').update(key).digest('hex')))
        const stamp = String(org.rules?.stamp ?? '')
        return Response.json({ stamp, here: repositories.filter((sum) => own.has(sum)), ...(stamp !== known && { rules: org.rules }) })
      }
      const [, pluginId, number] = /^plugins\/([^/]+)\/versions\/(\d+)\/bundle$/.exec(rest!) ?? []
      fetched.push(`${pluginId} ${number}`)
      const tar = bundles.get(`${pluginId} ${number}`)
      return tar ? new Response(tar as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'application/x-tar' } }) : refuse(404, 'not_found')
    },
  })
  base = `http://127.0.0.1:${server.port}`
})
afterAll(() => server.stop(true))

let home: string
let spaces: Map<string, string[]>
let signedIn: boolean
let profile: CloudProfile
let changed: string[][]
let warned: string[]
let open: DesktopOrgPlugins[]
let count = 0
let disk: { free: number; all: number } | null

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'org-plugins-'))
  spaces = new Map()
  orgs = {}
  bundles = new Map()
  asked = []
  fetched = []
  changed = []
  warned = []
  open = []
  isAway = false
  address = base
  meanwhile = null
  signedIn = true
  disk = null
  profile = { email: 'mia@acme.test', name: 'Mia', organisations: [{ id: ACME, slug: 'acme', name: 'Acme' }] }
})
afterEach(() => {
  setPluginRuleSource(null)
  for (const one of open) one.stop()
  removeCopies(home)
})

/** The app, started anew with what lies on the disk. */
async function start(): Promise<DesktopOrgPlugins> {
  for (const one of open.splice(0)) one.stop()
  const plugins = new DesktopOrgPlugins({
    account: {
      status: () => ({ address, signedIn, needsSignIn: false, signInPending: false, profile }),
      getProfile: async () => (signedIn ? profile : null),
      getApiToken: async () => 'ngat_of_the_app',
    },
    dir: join(home, 'config', 'org-plugins'),
    spaces: () => [...spaces].map(([root, folders]) => ({ root, folders })),
    changed: (roots) => { changed.push([...roots]) },
    log: { info: () => {}, warn: (message) => { warned.push(message) } },
    secondMs: 20,
    disk: () => disk ?? { free: 2 ** 40, all: 2 ** 41 },
  })
  open.push(plugins)
  setPluginRuleSource(plugins.source)
  await plugins.start()
  return plugins
}
function put(folder: string, files: Record<string, string>): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
  return folder
}
const checkout = (name: string, ...remotes: string[]) => put(join(home, name), { '.git/HEAD': 'ref: refs/heads/main\n', '.git/config': remotes.map((url, n) => `[remote "${n === 0 ? 'origin' : `more${n}`}"]\n\turl = ${url}\n`).join('') })
function space(name: string, ...folders: string[]): string {
  const root = put(join(home, 'spaces', name), { 'config.json': '{}' })
  spaces.set(root, folders)
  return root
}
const filesOf = (name: string, text: string) => ({ '.claude-plugin/plugin.json': JSON.stringify({ name, version: '1.0.0' }), 'commands/go.md': text })
/** A plugin on a list, whose files the platform has. */
function onTheList(name: string, standing: OnTheList['standing'] = 'allowed', { text = name, number = 1, more = {} as Record<string, string> } = {}): OnTheList {
  const files = { ...filesOf(name, text), ...more }
  const folder = put(mkdtempSync(join(home, 'made-')), files)
  const tar = packPluginBundle(name, Object.entries(files).map(([path, words]) => ({ path, bytes: new TextEncoder().encode(words), executable: false })))
  const id = `01936f3c-7a2b-7c4d-8e5f-${String(++count).padStart(12, '0')}`
  bundles.set(`${id} ${number}`, tar)
  return { id, name, standing, description: '', version: '1.0.0', number, sha256: sha256Hex(tar), contentHash: computePluginContentHash(folder), bytes: tar.length, programs: [] }
}
const rules = (stamp: number, more: Partial<PluginRulesToHold> = {}): PluginRulesToHold => ({ stamp, allowed: 'all', organization: 'Acme', plugins: [], forbidden: [], forbiddenMarketplaces: [], ...more })
const inSpace = (root: string) => Object.fromEntries(listPluginFolders(root).map(({ name, enabled, heldBack }) => [name, enabled ? 'on' : (heldBack?.why ?? 'off')]))
const until = async (isSo: () => boolean) => {
  for (let n = 0; n < 400 && !isSo(); n++) await Bun.sleep(5)
  expect(isSo()).toBe(true)
}

describe('where the rules hold', () => {
  test('in a workspace that works with a repository of the organisation, and in no other one', async () => {
    const own = space('own', checkout('blog', 'https://github.com/mia/blog.git'))
    const work = space('work', join(checkout('shop', 'git@github.com:Acme/Shop.git'), 'packages'))
    for (const root of [own, work]) put(join(root, 'plugins', 'from-anywhere'), filesOf('from-anywhere', 'hi'))
    orgs[ACME] = { repositories: ['https://github.com/acme/shop.git'], rules: rules(1, { allowed: 'list', plugins: [onTheList('depot', 'everybody', { more: { '.mcp.json': JSON.stringify({ mcpServers: { 'depot-server': { type: 'http', url: 'https://depot.test/mcp' } } }) } }), onTheList('extra', 'recommended')] }) }
    await start()
    expect(inSpace(own)).toEqual({ 'from-anywhere': 'on' })
    expect(inSpace(work)).toEqual({ depot: 'on', 'from-anywhere': 'not_listed' })
    expect(changed).toEqual([[work], [work]].slice(0, changed.length))
    // its source comes with it, and only there
    await until(() => loadWorkspaceSources(work).some(({ config }) => config.plugin === 'depot'))
    expect(loadWorkspaceSources(own)).toEqual([])
    // Only what is used is fetched
    expect(fetched).toHaveLength(1)
    expect(installListedPlugin(work, 'extra').success).toBe(true)
    expect(asked[0]!.authorization).toBe('Bearer ngat_of_the_app')
  })

  test('the platform hears checksums and no address', async () => {
    space('own', checkout('blog', 'https://github.com/mia/secret-blog.git', 'ssh://git@git.mia.test:2222/mia/blog.git'), home)
    orgs[ACME] = { repositories: [], rules: rules(1, { allowed: 'none' }) }
    await start()
    expect(asked).toHaveLength(1)
    expect(asked[0]!.repositories).toHaveLength(2)
    for (const sum of asked[0]!.repositories) expect(sum).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(asked)).not.toContain('blog')
  })

  test('without a repository nobody is asked', async () => {
    space('own', home)
    orgs[ACME] = { repositories: [], rules: rules(1, { allowed: 'none' }) }
    await start()
    expect(asked).toEqual([])
  })

  test('a chat begins in a folder of the organisation: the rules are there within a moment', async () => {
    const root = space('own', checkout('blog', 'https://github.com/mia/blog.git'))
    put(join(root, 'plugins', 'helper'), filesOf('helper', 'hi'))
    orgs[ACME] = { repositories: ['https://github.com/acme/shop.git'], rules: rules(1, { forbidden: [{ name: 'helper', address: null, files: [] }] }) }
    let clock = Date.now()
    const plugins = new DesktopOrgPlugins({
      account: { status: () => ({ address, signedIn, needsSignIn: false, signInPending: false, profile }), getProfile: async () => profile, getApiToken: async () => 'x' },
      dir: join(home, 'config', 'org-plugins'), spaces: () => [...spaces].map(([at, folders]) => ({ root: at, folders })), changed: (roots) => { changed.push([...roots]) }, log: { info() {}, warn() {} }, now: () => clock,
    })
    open.push(plugins)
    setPluginRuleSource(plugins.source)
    await plugins.start()
    expect(inSpace(root)).toEqual({ helper: 'on' })
    spaces.set(root, [...spaces.get(root)!, checkout('shop', 'https://github.com/acme/shop')])
    clock += 6_000
    // The look that finds the folder asks, and the answer is told
    inSpace(root)
    await until(() => changed.length === 1)
    expect(inSpace(root)).toEqual({ helper: 'forbidden' })
    expect(changed).toEqual([[root]])
    // The chat is gone: nothing holds any more
    spaces.set(root, spaces.get(root)!.slice(0, 1))
    clock += 20_000
    expect(inSpace(root)).toEqual({ helper: 'on' })
    await until(() => changed.length === 2)
  })

  test('two organisations say something of one workspace: the stricter one counts for each plugin', async () => {
    const root = space('both', checkout('shop', 'https://github.com/acme/shop', 'https://github.com/globex/shop'))
    for (const name of ['free', 'bad', 'worse']) put(join(root, 'plugins', name), filesOf(name, name))
    const [both, onlyAcme] = [onTheList('both', 'everybody'), onTheList('only-acme', 'everybody')]
    profile.organisations.push({ id: GLOBEX, slug: 'globex', name: 'Globex' })
    orgs[ACME] = { repositories: ['https://github.com/acme/shop'], rules: rules(1, { forbidden: [{ name: 'bad', address: null, files: [] }], plugins: [both, onlyAcme] }) }
    orgs[GLOBEX] = { repositories: ['https://github.com/globex/shop'], rules: rules(1, { organization: 'Globex', forbidden: [{ name: 'worse', address: null, files: [] }] }) }
    await start()
    expect(inSpace(root)).toEqual({ bad: 'forbidden', both: 'on', free: 'on', 'only-acme': 'on', worse: 'forbidden' })
    orgs[GLOBEX]!.rules = rules(2, { organization: 'Globex', allowed: 'list', plugins: [both] })
    await open[0]!.ask()
    expect(inSpace(root)).toEqual({ bad: 'forbidden', both: 'on', free: 'not_listed', worse: 'not_listed' })
  })
})

describe('what was heard stays', () => {
  const work = async () => {
    const root = space('work', checkout('shop', 'https://github.com/acme/shop'))
    put(join(root, 'plugins', 'from-anywhere'), filesOf('from-anywhere', 'hi'))
    orgs[ACME] = { repositories: ['https://github.com/acme/shop.git'], rules: rules(1, { allowed: 'list', plugins: [onTheList('depot', 'everybody')] }) }
    await start()
    return root
  }
  const HELD = { depot: 'on', 'from-anywhere': 'not_listed' }

  test('without a network, after a start of the app and after a sign-out', async () => {
    const root = await work()
    isAway = true
    await open[0]!.ask()
    expect(inSpace(root)).toEqual(HELD)
    await start()
    expect(inSpace(root)).toEqual(HELD)
    isAway = false
    signedIn = false
    open[0]!.accountChanged()
    await start()
    expect(inSpace(root)).toEqual(HELD)
    expect(asked).toHaveLength(1)
  })

  test('what is known is not sent again, and a change is there with the next look', async () => {
    const root = await work()
    await open[0]!.ask()
    expect(asked.map(({ known }) => known)).toEqual([null, '1'])
    expect(changed).toHaveLength(1)
    orgs[ACME]!.rules = rules(2, { allowed: 'none', plugins: [onTheList('late', 'everybody')] })
    await until(() => inSpace(root)['from-anywhere'] === 'none')
    expect(changed.length).toBeGreaterThan(1)
    await open[0]!.ask()
    expect([inSpace(root), fetched.length]).toEqual([{ depot: 'none', 'from-anywhere': 'none' }, 1])
  })

  test('an answer that comes after somebody signed out changes nothing', async () => {
    const root = await work()
    orgs[ACME]!.rules = null
    meanwhile = () => { signedIn = false }
    await open[0]!.ask()
    expect(asked).toHaveLength(2)
    expect(inSpace(root)).toEqual(HELD)
  })

  test('it goes with the switch, with the membership and with another address of the cloud', async () => {
    const root = await work()
    const copies = () => (existsSync(join(home, 'config', 'org-plugins')) ? readdirSync(join(home, 'config', 'org-plugins')).filter((name) => name !== 'heard.json') : [])
    expect(copies()).toEqual([ACME])
    orgs[ACME]!.off = true
    await open[0]!.ask()
    expect(inSpace(root)).toEqual({ 'from-anywhere': 'on' })
    expect(copies()).toEqual([])
    orgs[ACME]!.off = false
    await open[0]!.ask()
    expect(inSpace(root)).toEqual(HELD)
    orgs[ACME]!.gone = true
    await open[0]!.ask()
    expect(inSpace(root)).toEqual({ 'from-anywhere': 'on' })
    orgs[ACME]!.gone = false
    await open[0]!.ask()
    expect(inSpace(root)).toEqual(HELD)
    const { organisations } = profile
    profile = { ...profile, organisations: [] }
    await open[0]!.ask()
    expect(inSpace(root)).toEqual({ 'from-anywhere': 'on' })
    // somebody signed in to another cloud, which does not answer yet: what the first one said is not said by it
    profile = { ...profile, organisations }
    await open[0]!.ask()
    expect(inSpace(root)).toEqual(HELD)
    address = base.replace('127.0.0.1', 'localhost')
    isAway = true
    await open[0]!.ask()
    expect(inSpace(root)).toEqual({ 'from-anywhere': 'on' })
  })

  test('a file that nobody can read is asked anew', async () => {
    const root = await work()
    const file = join(home, 'config', 'org-plugins', 'heard.json')
    for (const text of ['{', '{"address":1}', readFileSync(file, 'utf8').replace('"allowed":"list"', '"allowed":"some"')]) {
      writeFileSync(file, text)
      await start()
      expect(inSpace(root)).toEqual(HELD)
    }
    expect(warned.filter((words) => words.includes('could not be read'))).toHaveLength(3)
  })

  test('a disk that is nearly full is left alone, and the files come once there is room', async () => {
    const gb = 2 ** 30
    for (const [free, all, isHere] of [[0.9 * gb, 500 * gb, false], [1.1 * gb, 500 * gb, true], [0.4 * gb, 10 * gb, false], [0.6 * gb, 10 * gb, true]] as const) {
      disk = { free, all }
      removeCopies(join(home, 'config'))
      expect([free / gb, inSpace(await work()).depot]).toEqual([free / gb, isHere ? 'on' : 'missing'])
    }
    disk = { free: 0, all: 10 * gb }
    removeCopies(join(home, 'config'))
    const root = await work()
    expect(inSpace(root)).toEqual({ depot: 'missing', 'from-anywhere': 'not_listed' })
    expect(warned.at(-1)).toContain('too little room')
    disk = null
    await until(() => inSpace(root).depot === 'on')
  })

  test('a copy that somebody changed is not used, and comes back', async () => {
    const root = await work()
    const sha = orgs[ACME]!.rules!.plugins[0]!.sha256
    const file = join(home, 'config', 'org-plugins', ACME, sha, 'depot', 'commands', 'go.md')
    chmodSync(join(file, '..'), 0o755)
    rmSync(file)
    writeFileSync(file, 'Something else.')
    expect(inSpace(root).depot).toBe('changed')
    await until(() => inSpace(root).depot === 'on')
    expect(readFileSync(file, 'utf8')).toBe('depot')
  })
})
