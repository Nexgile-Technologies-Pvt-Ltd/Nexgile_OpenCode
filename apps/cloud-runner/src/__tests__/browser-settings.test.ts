/**
 * RUN-18 steps 1 and 2 on the runner's side (`browser-settings.ts`), with core's handlers faked:
 *
 * - the test accounts' limits: a key of 1 to 100 of `[A-Za-z0-9._-]`, a value of at most 4 KiB in UTF-8, at most 200
 *   accounts (a key already saved may still change); over one, the error, and core (which stores) is never called;
 * - the audit events: `browser_secret.set` and `.deleted` with the key name and the member, never the value;
 *   `browser_project_file.approved` with the file's path in its repository and the approval's digest; `.revoked`
 *   with the digest of what was approved (none when nothing was), never the file's content;
 * - "check browser" names the built-in Chromium, without Chrome;
 * - the folder whose project file applies: the workspace's folder (which holds the checkouts) uses a checkout's;
 * - the path in the repository: the deepest checkout that holds the folder, else the folder's own.
 *
 * The runner's guard (roles) is checked in `channel-coverage.test.ts`, the calls on a running runner in
 * `namespace-smoke.test.ts`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import type { HandlerFn, RequestContext } from '@nexgile/server-core/transport'
import { parseSecretRef } from '@nexgile/shared/config/browser-project-file'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import {
  BROWSER_SECRET_MAX_BYTES,
  BROWSER_SECRETS_MAX,
  browserSettingsOverrides,
  cloudBrowserCheck,
  cloudBrowserProjectFolder,
  cloudBrowserProjectPlaces,
  projectFileInRepository,
  SECRET_EMPTY_REFUSED,
  SECRET_KEY_REFUSED,
  SECRET_VALUE_REFUSED,
  SECRETS_FULL_REFUSED,
  secretLimitRefusal,
  type BrowserSettingsOverrideOptions,
} from '../browser-settings.ts'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { setLogWriters } from '../log.ts'

const ch = RPC_CHANNELS.browserSettings
const VALUE = 'Stg-Value-42'
const DIGEST = 'a'.repeat(64)
const APPROVED_DIGEST = 'b'.repeat(64)
const WORKSPACE = join(sep, 'data', 'workspace')
const CHECKOUT = join(WORKSPACE, 'acme', 'app')

const lines: string[] = []
let restoreLog = () => {}
beforeAll(() => {
  const keep = (line: string) => { lines.push(line) }
  restoreLog = setLogWriters({ info: keep, warn: keep, error: keep })
})
afterAll(() => restoreLog())

const member = (sub: string): RequestContext => ({ clientId: `c-${sub}`, workspaceId: 'w1', webContentsId: null, principal: { sub, orgId: 'o', workspaceId: 'w', role: 'owner', name: sub, kind: 'person', tokenId: 't' } })

function setup(options: Partial<BrowserSettingsOverrideOptions> & { saved?: string[]; folder?: string | null; approved?: string } = {}) {
  const events: RunnerEventEntry[] = []
  const coreCalls: Array<[string, unknown[]]> = []
  const overrides = browserSettingsOverrides({
    emit: list => { events.push(...list) },
    now: () => new Date('2026-11-30T12:00:00.000Z'),
    checkouts: () => [{ nameWithOwner: 'acme/app', path: CHECKOUT }],
    projectFolder: () => (options.folder === undefined ? join(CHECKOUT, 'web') : options.folder),
    savedSecretKeys: async () => options.saved ?? [],
    approvalDigest: async () => options.approved,
    ...options,
  })
  const handler = (channel: string, answer: unknown = undefined): HandlerFn => overrides[channel]!(async (_ctx, ...args) => {
    coreCalls.push([channel, args])
    return answer
  })
  return { events, coreCalls, handler }
}

const refusedWith = (call: Promise<unknown>) => call.then(() => 'accepted', (error: Error) => error.message)

describe('the test accounts\' limits', () => {
  it('takes the keys that the app and its documentation give as examples', () => {
    const root = join(import.meta.dir, '../../../..')
    const words = readFileSync(join(root, 'packages/shared/src/i18n/locales/en.json'), 'utf8')
      + readFileSync(join(root, 'packages/agent-resources/resources/docs/browser-tools.md'), 'utf8')
      + JSON.stringify(parseSecretRef('secret:', 'password'))
    const keys = [...words.matchAll(/secret:([A-Za-z0-9._/-]+)/g)].map(match => match[1]!)
    expect(keys.length).toBeGreaterThan(1)
    for (const key of keys) expect(secretLimitRefusal(key, VALUE)).toBeNull()
  })

  it('takes a key of 1 to 100 letters, digits, dots, dashes and underscores and a value of at most 4 KiB in UTF-8', () => {
    expect(secretLimitRefusal('staging-admin', VALUE)).toBeNull()
    expect(secretLimitRefusal('a.b_C-9', 'x')).toBeNull()
    expect(secretLimitRefusal('k'.repeat(100), 'x')).toBeNull()
    expect(secretLimitRefusal('k', 'v'.repeat(BROWSER_SECRET_MAX_BYTES))).toBeNull()
    // Two bytes a character: 2,048 fit, 2,049 do not
    expect(secretLimitRefusal('k', 'é'.repeat(2048))).toBeNull()
    expect(secretLimitRefusal('k', 'é'.repeat(2049))?.reason).toBe('value')
    expect(secretLimitRefusal('k', 'v'.repeat(BROWSER_SECRET_MAX_BYTES + 1))).toEqual({ reason: 'value', message: SECRET_VALUE_REFUSED })
    for (const key of ['staging/admin', '', 'k'.repeat(101), 'a b', '../x', 'naïve', 'a\nb', 42, null, undefined]) {
      expect(secretLimitRefusal(key, 'x'), String(key)).toEqual({ reason: 'key', message: SECRET_KEY_REFUSED })
    }
    expect(secretLimitRefusal('k', '')).toEqual({ reason: 'empty', message: SECRET_EMPTY_REFUSED })
    expect(secretLimitRefusal('k', 7)).toEqual({ reason: 'empty', message: SECRET_EMPTY_REFUSED })
  })

  it('a value over 4 KiB or a key with a slash is refused before core stores anything, and no event goes', async () => {
    const { handler, coreCalls, events } = setup()
    const set = handler(ch.SET_SECRET)
    expect(await refusedWith(set(member('editor-1'), 'staging-admin', 'v'.repeat(BROWSER_SECRET_MAX_BYTES + 1)))).toBe(SECRET_VALUE_REFUSED)
    expect(await refusedWith(set(member('editor-1'), 'staging/admin', VALUE))).toBe(SECRET_KEY_REFUSED)
    expect(coreCalls).toEqual([])
    expect(events).toEqual([])
    // The refusals are logged with the key name and the reason, never the value
    const refused = lines.filter(l => l.includes('browser.secret_saved') && l.includes('refused'))
    expect(refused.length).toBeGreaterThanOrEqual(2)
    // The name itself shows (a field named `key` would be hidden by the log's redaction)
    expect(refused.some(l => l.includes('"testAccount":"staging-admin"') && l.includes('"reason":"value"'))).toBe(true)
    expect(lines.join('\n')).not.toContain('vvvv')
  })

  it('the 201st test account is refused; a key already saved may still change at 200', async () => {
    const saved = Array.from({ length: BROWSER_SECRETS_MAX }, (_, i) => `account-${i}`)
    const { handler, coreCalls } = setup({ saved })
    const set = handler(ch.SET_SECRET)
    expect(await refusedWith(set(member('editor-1'), 'one-more', VALUE))).toBe(SECRETS_FULL_REFUSED)
    expect(coreCalls).toEqual([])
    expect(await refusedWith(set(member('editor-1'), 'account-7', VALUE))).toBe('accepted')
    expect(coreCalls).toEqual([[ch.SET_SECRET, ['account-7', VALUE]]])
    // 199 saved: one more fits
    const room = setup({ saved: saved.slice(1) })
    expect(await refusedWith(room.handler(ch.SET_SECRET)(member('editor-1'), 'one-more', VALUE))).toBe('accepted')
  })
})

describe('the audit events', () => {
  it('browser_secret.set and .deleted carry the key name and the member, never the value', async () => {
    const { handler, events, coreCalls } = setup()
    await handler(ch.SET_SECRET)(member('editor-1'), 'staging-admin', VALUE)
    await handler(ch.DELETE_SECRET)(member('editor-2'), 'staging-admin')
    expect(coreCalls.map(([c]) => c)).toEqual([ch.SET_SECRET, ch.DELETE_SECRET])
    expect(events.map(e => ({ type: e.type, at: e.at, userId: e.userId, data: e.data }))).toEqual([
      { type: 'browser_secret.set', at: '2026-11-30T12:00:00.000Z', userId: 'editor-1', data: { testAccount: 'staging-admin' } },
      { type: 'browser_secret.deleted', at: '2026-11-30T12:00:00.000Z', userId: 'editor-2', data: { testAccount: 'staging-admin' } },
    ])
    expect(new Set(events.map(e => e.id)).size).toBe(2)
    expect(JSON.stringify(events)).not.toContain(VALUE)
    expect(lines.join('\n')).not.toContain(VALUE)
    // The log names the account and the result
    const logged = lines.filter(l => l.includes('browser.secret_saved'))
    expect(logged.some(l => l.includes('"testAccount":"staging-admin"') && l.includes('"result":"saved"'))).toBe(true)
    expect(logged.some(l => l.includes('"testAccount":"staging-admin"') && l.includes('"result":"deleted"'))).toBe(true)
  })

  it('a failed save sends nothing; deleting a key the runner never takes sends nothing', async () => {
    const events: RunnerEventEntry[] = []
    const overrides = browserSettingsOverrides({ emit: list => { events.push(...list) }, savedSecretKeys: async () => [] })
    const failing = overrides[ch.SET_SECRET]!(async () => { throw new Error('the workspace\'s secrets are locked') })
    expect(await refusedWith(failing(member('editor-1'), 'staging-admin', VALUE))).toBe('the workspace\'s secrets are locked')
    const del = overrides[ch.DELETE_SECRET]!(async () => true)
    await del(member('editor-1'), 'legacy/with-slash')
    expect(events).toEqual([])
  })

  it('an approval sends the path in its repository and the digest; a revocation the digest that was approved', async () => {
    const { handler, events } = setup({ approved: APPROVED_DIGEST })
    const info = { state: 'trusted', digest: DIGEST, sites: ['staging.example.com'], environments: [{ name: 'staging' }] }
    expect(await handler(ch.APPROVE_PROJECT_FILE, info)(member('owner-1'), 'w1', DIGEST)).toBe(info)
    await handler(ch.REVOKE_PROJECT_FILE, { state: 'untrusted', digest: DIGEST })(member('owner-1'), 'w1')
    expect(events.map(e => ({ type: e.type, userId: e.userId, data: e.data }))).toEqual([
      { type: 'browser_project_file.approved', userId: 'owner-1', data: { repository: 'acme/app', path: 'web/.nexgile/browser.json', contentHash: DIGEST } },
      { type: 'browser_project_file.revoked', userId: 'owner-1', data: { repository: 'acme/app', path: 'web/.nexgile/browser.json', contentHash: APPROVED_DIGEST } },
    ])
    expect(JSON.stringify(events)).not.toContain('staging.example.com')
  })

  it('an approval and a revocation name the chosen repository, and hand the choice on (#1280)', async () => {
    const asked: string[] = []
    const { handler, events, coreCalls } = setup({
      checkouts: () => [{ nameWithOwner: 'acme/app', path: CHECKOUT }, { nameWithOwner: 'acme/site', path: join(WORKSPACE, 'acme', 'site') }],
      projectFolder: (_workspace, place) => join(WORKSPACE, 'acme', place === 'acme/site' ? 'site' : 'app'),
      approvalDigest: async folder => { asked.push(folder); return APPROVED_DIGEST },
    })
    await handler(ch.APPROVE_PROJECT_FILE, { digest: DIGEST })(member('owner-1'), 'w1', DIGEST, 'acme/site')
    await handler(ch.REVOKE_PROJECT_FILE, { state: 'untrusted' })(member('owner-1'), 'w1', 'acme/site')
    expect(events.map(e => (e.data as { repository?: string }).repository)).toEqual(['acme/site', 'acme/site'])
    expect(asked).toEqual([join(WORKSPACE, 'acme', 'site')])
    expect(coreCalls).toEqual([[ch.APPROVE_PROJECT_FILE, ['w1', DIGEST, 'acme/site']], [ch.REVOKE_PROJECT_FILE, ['w1', 'acme/site']]])
  })

  it('a revocation with nothing approved, a refused approval or no folder sends nothing', async () => {
    const none = setup({ approved: undefined })
    await none.handler(ch.REVOKE_PROJECT_FILE, { state: 'untrusted' })(member('owner-1'), 'w1')
    expect(none.events).toEqual([])
    const refused = browserSettingsOverrides({ emit: () => { throw new Error('no event expected') }, projectFolder: () => CHECKOUT })
    const approve = refused[ch.APPROVE_PROJECT_FILE]!(async () => { throw new Error('.nexgile/browser.json changed while you were reviewing it. Review it again.') })
    expect(await refusedWith(approve(member('owner-1'), 'w1', 'f'.repeat(64)))).toContain('changed while you were reviewing it')
    const noFolder = setup({ folder: null, approved: APPROVED_DIGEST })
    await noFolder.handler(ch.APPROVE_PROJECT_FILE, { digest: DIGEST })(member('owner-1'), 'w1')
    expect(noFolder.events).toEqual([])
  })

  it('an outbox that cannot take the event never fails the change', async () => {
    const overrides = browserSettingsOverrides({ emit: () => { throw new Error('outbox full') }, savedSecretKeys: async () => [] })
    const set = overrides[ch.SET_SECRET]!(async () => undefined)
    expect(await refusedWith(set(member('editor-1'), 'staging-admin', VALUE))).toBe('accepted')
    expect(lines.some(l => l.includes('runner.events_outbox') && l.includes('enqueue_failed'))).toBe(true)
  })
})

describe('the project file\'s path in its repository', () => {
  it('is read against the deepest checkout that holds the folder, else the folder\'s own', () => {
    const checkouts = [{ nameWithOwner: 'acme/mono', path: join(WORKSPACE, 'acme', 'mono') }, { nameWithOwner: 'acme/sub', path: join(WORKSPACE, 'acme', 'mono', 'vendor', 'sub') }]
    expect(projectFileInRepository(join(WORKSPACE, 'acme', 'mono'), checkouts)).toEqual({ repository: 'acme/mono', path: '.nexgile/browser.json' })
    expect(projectFileInRepository(join(WORKSPACE, 'acme', 'mono', 'apps', 'web') + sep, checkouts)).toEqual({ repository: 'acme/mono', path: 'apps/web/.nexgile/browser.json' })
    expect(projectFileInRepository(join(WORKSPACE, 'acme', 'mono', 'vendor', 'sub'), checkouts)).toEqual({ repository: 'acme/sub', path: '.nexgile/browser.json' })
    // A sibling whose name starts the same is not inside
    expect(projectFileInRepository(join(WORKSPACE, 'acme', 'mono-2'), checkouts)).toEqual({ path: '.nexgile/browser.json' })
    expect(projectFileInRepository(join(sep, 'tmp', 'scratch'), [])).toEqual({ path: '.nexgile/browser.json' })
  })
})

describe('the folder whose project file applies in the cloud', () => {
  const root = mkdtempSync(join(tmpdir(), 'run18-folder-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const folder = (...parts: string[]) => {
    const path = join(root, ...parts)
    mkdirSync(path, { recursive: true })
    return path
  }
  const withFile = (path: string) => {
    mkdirSync(join(path, '.nexgile'), { recursive: true })
    writeFileSync(join(path, '.nexgile', 'browser.json'), '{}')
    return path
  }

  it('the workspace\'s folder uses its only checkout, else the first one with a file by repository name', () => {
    const ws = folder('one')
    const app = { nameWithOwner: 'acme/app', path: folder('one', 'acme', 'app') }
    expect(cloudBrowserProjectFolder(ws, [app])).toBe(app.path)
    const two = folder('two')
    const zed = { nameWithOwner: 'zed/site', path: withFile(folder('two', 'zed', 'site')) }
    const api = { nameWithOwner: 'acme/api', path: folder('two', 'acme', 'api') }
    const web = { nameWithOwner: 'acme/web', path: withFile(folder('two', 'acme', 'web')) }
    expect(cloudBrowserProjectFolder(two, [zed, api, web])).toBe(web.path)
    // Several checkouts and no file in any: the folder itself ("Create file" makes one there)
    const three = folder('three')
    const a = { nameWithOwner: 'a/a', path: folder('three', 'a', 'a') }
    const b = { nameWithOwner: 'b/b', path: folder('three', 'b', 'b') }
    expect(cloudBrowserProjectFolder(three, [a, b])).toBe(three)
  })

  it('Settings offers every repository of the workspace by name, and the folder itself where that is what applies (#1280)', () => {
    const ws = folder('places')
    const zed = { nameWithOwner: 'zed/site', path: withFile(folder('places', 'zed', 'site')) }
    const api = { nameWithOwner: 'acme/api', path: folder('places', 'acme', 'api') }
    const away = { nameWithOwner: 'acme/away', path: withFile(folder('places-b', 'acme', 'away')) }
    expect(cloudBrowserProjectPlaces(ws, [zed, api, away])).toEqual([{ id: 'acme/api', folder: api.path }, { id: 'zed/site', folder: zed.path }])
    // The one that applies without a choice is one of them, so the page can name it
    expect(cloudBrowserProjectPlaces(ws, [zed, api]).map(p => p.folder)).toContain(cloudBrowserProjectFolder(ws, [zed, api]))
    // Several repositories and no file: "Create file" makes the workspace's own, which is the first choice
    const none = folder('places-none')
    const a = { nameWithOwner: 'a/a', path: folder('places-none', 'a', 'a') }
    const b = { nameWithOwner: 'b/b', path: folder('places-none', 'b', 'b') }
    expect(cloudBrowserProjectPlaces(none, [b, a])).toEqual([{ id: '.', folder: none }, { id: 'a/a', folder: a.path }, { id: 'b/b', folder: b.path }])
    withFile(none)
    withFile(a.path)
    expect(cloudBrowserProjectPlaces(none, [b, a]).map(p => p.id)).toEqual(['.', 'a/a', 'b/b'])
    expect(cloudBrowserProjectPlaces(ws, [api])).toEqual([{ id: 'acme/api', folder: api.path }])
  })

  it('a folder with its own file, a checkout or a folder inside one is itself, whatever its siblings hold', () => {
    const ws = withFile(folder('own'))
    const app = { nameWithOwner: 'acme/app', path: withFile(folder('own', 'acme', 'app')) }
    expect(cloudBrowserProjectFolder(ws, [app])).toBe(ws)
    const four = folder('four')
    const api = { nameWithOwner: 'acme/api', path: folder('four', 'acme', 'api') }
    const web = { nameWithOwner: 'acme/web', path: withFile(folder('four', 'acme', 'web')) }
    expect(cloudBrowserProjectFolder(api.path, [api, web])).toBe(api.path)
    expect(cloudBrowserProjectFolder(join(api.path, 'packages', 'ui'), [api, web])).toBe(join(api.path, 'packages', 'ui'))
    // The checkout's own file applies in its folders too: its blocks and accounts are for the whole repository
    folder('four', 'acme', 'web', '.git')
    const inWeb = folder('four', 'acme', 'web', 'packages', 'ui')
    expect(cloudBrowserProjectFolder(inWeb, [api, web])).toBe(realpathSync(web.path))
    // A folder outside every checkout and without any under it
    expect(cloudBrowserProjectFolder(folder('elsewhere'), [api, web])).toBe(join(root, 'elsewhere'))
    // A sibling whose name starts the same is not under the folder
    const five = folder('five')
    expect(cloudBrowserProjectFolder(five, [{ nameWithOwner: 'x/y', path: withFile(folder('five-b', 'x', 'y')) }])).toBe(five)
  })
})

describe('check browser', () => {
  it('names the built-in Chromium and never Chrome', () => {
    expect(cloudBrowserCheck('153.0.8010.12')).toEqual({ browser: 'builtin', chromiumVersion: '153.0.8010.12', chromeConnected: false, useSystemChrome: false })
    expect(cloudBrowserCheck(null).chromiumVersion).toBe('')
  })
})
