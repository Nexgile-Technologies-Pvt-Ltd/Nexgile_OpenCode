/**
 * RUN-18 step 1: Settings > Browser's handlers in server-core, with the host's calls injected.
 *
 * - `openProjectFile` given (desktop): it gets the file's path and the channel answers the path; an
 *   error it answers is thrown. Without it (the runner): `{ path }`, and nothing is opened.
 * - `checkBrowser`, `afterSet` (after `SET`, before `CHANGED` goes to every client) and
 *   `afterProjectFileChange` (after an approval or revocation) are the host's.
 * - The channels the desktop had keep their answers: settings, the project file and its approval,
 *   test-account secrets (key names only) and saved sign-ins.
 *
 * Storage resolves CONFIG_DIR at import, so each case runs in a subprocess with its own config dir
 * (as `packages/shared/src/config/__tests__/browser-settings.test.ts` does).
 */

import { describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { BROWSER_PROJECT_FILE_TEMPLATE, HANDLED_CHANNELS, PLACE_GONE } from '../browser-settings'

const HANDLERS = pathToFileURL(join(import.meta.dir, '..', 'browser-settings.ts')).href
const TRUSTED = pathToFileURL(join(import.meta.dir, '..', '..', '..', '..', '..', 'shared', 'src', 'config', 'trusted-folders.ts')).href

interface Setup {
  configDir: string
  workspaceRoot: string
  project: string
}

function setup(withProjectFile: unknown | null = null): Setup {
  const configDir = mkdtempSync(join(tmpdir(), 'nexgile-browser-settings-rpc-'))
  const workspaceRoot = join(configDir, 'workspaces', 'w1')
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-browser-settings-project-')))
  mkdirSync(workspaceRoot, { recursive: true })
  writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify({ id: 'w1', name: 'W', slug: 'w', defaults: { workingDirectory: project }, createdAt: 1, updatedAt: 1 }))
  writeFileSync(join(configDir, 'config.json'), JSON.stringify({
    workspaces: [{ id: 'w1', name: 'W', rootPath: workspaceRoot, createdAt: 1 }],
    activeWorkspaceId: 'w1',
    activeSessionId: null,
  }))
  if (withProjectFile !== null) {
    mkdirSync(join(project, '.nexgile'))
    writeFileSync(join(project, '.nexgile', 'browser.json'), JSON.stringify(withProjectFile))
  }
  return { configDir, workspaceRoot, project }
}

/** Runs `body` with `call(channel, ...args)`, `pushed` and `hostCalls` in scope; prints its lines. */
function run(s: Setup, host: string, body: string): string[] {
  const script = `
    import { registerBrowserSettingsHandlers } from '${HANDLERS}'
    import { addTrustedFolder } from '${TRUSTED}'
    addTrustedFolder(${JSON.stringify(s.project)})
    const handlers = new Map()
    const pushed = []
    const hostCalls = []
    const server = {
      handle: (channel, fn) => { handlers.set(channel, fn) },
      push: (channel, target, ...args) => { pushed.push({ channel, target, args }) },
      invokeClient: async () => undefined,
      hasClientCapability: () => false,
      findClientsWithCapability: () => [],
    }
    const ctx = { clientId: 'c1', workspaceId: 'w1', webContentsId: null }
    const call = async (channel, ...args) => handlers.get(channel)(ctx, ...args)
    const out = (value) => console.log(JSON.stringify(value === undefined ? null : value))
    const fail = async (fn) => { try { await fn(); return 'accepted' } catch (error) { return 'error: ' + error.message } }
    registerBrowserSettingsHandlers(server, ${host})
    ${body}
  `
  const result = Bun.spawnSync([process.execPath, '--eval', script], {
    env: { ...process.env, NEXGILE_CONFIG_DIR: s.configDir, HOME: s.configDir, USERPROFILE: s.configDir },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (result.exitCode !== 0) throw new Error(`subprocess failed (exit ${result.exitCode})\n${result.stderr.toString()}`)
  return result.stdout.toString().trim().split('\n')
}

const CLOUD_HOST = `{ checkBrowser: () => ({ browser: 'builtin', chromiumVersion: '149.0', chromeConnected: false, useSystemChrome: false }) }`
const DESKTOP_HOST = `{
  openProjectFile: async (path) => { hostCalls.push(['open', path]); return path.includes('fail') ? 'No application' : '' },
  checkBrowser: async () => { hostCalls.push(['check']); return { browser: 'chrome', chromiumVersion: '1', chromeConnected: true, useSystemChrome: true } },
  afterSet: async () => { hostCalls.push(['afterSet', pushed.length]) },
  afterProjectFileChange: () => { hostCalls.push(['afterProjectFileChange']) },
  afterSignInsForgotten: (which) => { hostCalls.push(['afterSignInsForgotten', which]) },
}`

const STAGING_FILE = { sites: ['docs.example.com'], environments: { staging: { kind: 'staging', url: 'https://staging.example.com', accounts: { admin: { email: 'admin@example.com', password: 'secret:staging-admin' } } } } }

describe('browser settings handlers (server-core)', () => {
  it('registers the 14 request channels the desktop handled', () => {
    expect(HANDLED_CHANNELS.length).toBe(14)
    expect(new Set(HANDLED_CHANNELS).size).toBe(14)
  })

  it('opens the project file through the host and answers its path; the host\'s error is thrown', () => {
    const s = setup(STAGING_FILE)
    const lines = run(s, DESKTOP_HOST, `
      out(await call('browser-settings:open-project-file', 'w1'))
      out(hostCalls)
      out(await fail(() => call('browser-settings:open-project-file', 'nope')))
    `)
    const file = join(s.project, '.nexgile', 'browser.json')
    expect(JSON.parse(lines[0]!)).toBe(file)
    expect(JSON.parse(lines[1]!)).toEqual([['open', file]])
    expect(JSON.parse(lines[2]!)).toBe('error: Open a folder to see its .nexgile/browser.json.')
  })

  it('without openProjectFile (the runner) answers { path } and opens nothing; a missing file answers the desktop\'s error', () => {
    const s = setup(STAGING_FILE)
    const lines = run(s, CLOUD_HOST, `
      out(await call('browser-settings:open-project-file', 'w1'))
    `)
    expect(JSON.parse(lines[0]!)).toEqual({ path: join(s.project, '.nexgile', 'browser.json') })
    const empty = setup(null)
    const missing = run(empty, CLOUD_HOST, `out(await fail(() => call('browser-settings:open-project-file', 'w1')))`)
    expect(JSON.parse(missing[0]!)).toBe('error: There is no .nexgile/browser.json in this folder yet.')
  })

  it('check-browser is the host\'s answer', () => {
    const s = setup()
    expect(JSON.parse(run(s, CLOUD_HOST, `out(await call('browser-settings:check-browser'))`)[0]!))
      .toEqual({ browser: 'builtin', chromiumVersion: '149.0', chromeConnected: false, useSystemChrome: false })
    const desktop = run(s, DESKTOP_HOST, `out(await call('browser-settings:check-browser')); out(hostCalls)`)
    expect(JSON.parse(desktop[0]!)).toEqual({ browser: 'chrome', chromiumVersion: '1', chromeConnected: true, useSystemChrome: true })
    expect(JSON.parse(desktop[1]!)).toEqual([['check']])
  })

  it('set saves, calls afterSet before CHANGED, and pushes the new state to every client', () => {
    const s = setup()
    const lines = run(s, DESKTOP_HOST, `
      out(await call('browser-settings:set', { enabled: false, settings: { showActions: false } }))
      out(hostCalls)
      out(pushed)
      out(await fail(() => call('browser-settings:set', { enabled: 'no' })))
      out(await fail(() => call('browser-settings:set', null)))
      out(await call('browser-settings:get'))
    `)
    const state = JSON.parse(lines[0]!)
    expect(state.enabled).toBe(false)
    expect(state.settings.showActions).toBe(false)
    expect(JSON.parse(lines[1]!)).toEqual([['afterSet', 0]])
    const pushed = JSON.parse(lines[2]!)
    expect(pushed).toHaveLength(1)
    expect(pushed[0].channel).toBe('browser-settings:changed')
    expect(pushed[0].target).toEqual({ to: 'all' })
    expect(pushed[0].args[0]).toEqual(state)
    expect(JSON.parse(lines[3]!)).toBe('error: Invalid browser settings')
    expect(JSON.parse(lines[4]!)).toBe('error: Invalid browser settings')
    expect(JSON.parse(lines[5]!)).toEqual(state)
  })

  it('without afterSet (the runner) set still saves and pushes', () => {
    const s = setup()
    const lines = run(s, CLOUD_HOST, `
      await call('browser-settings:set', { settings: { checkUiChanges: false } })
      out(pushed.map(p => [p.channel, p.target]))
    `)
    expect(JSON.parse(lines[0]!)).toEqual([['browser-settings:changed', { to: 'all' }]])
  })

  it('approve and revoke change the approval and call afterProjectFileChange; a stale digest is refused', () => {
    const s = setup(STAGING_FILE)
    const lines = run(s, DESKTOP_HOST, `
      const before = await call('browser-settings:get-project-file', 'w1')
      out(before.state)
      out(await fail(() => call('browser-settings:approve-project-file', 'w1', 'f'.repeat(64))))
      out(hostCalls)
      out((await call('browser-settings:approve-project-file', 'w1', before.digest)).state)
      out((await call('browser-settings:revoke-project-file', 'w1')).state)
      out(hostCalls)
    `)
    expect(JSON.parse(lines[0]!)).toBe('untrusted')
    expect(JSON.parse(lines[1]!)).toMatch(/^error: /)
    expect(JSON.parse(lines[2]!)).toEqual([])
    expect(JSON.parse(lines[3]!)).toBe('trusted')
    expect(JSON.parse(lines[4]!)).toBe('untrusted')
    expect(JSON.parse(lines[5]!)).toEqual([['afterProjectFileChange'], ['afterProjectFileChange']])
  })

  it('create writes the template once and never over an existing file', () => {
    const s = setup()
    const file = join(s.project, '.nexgile', 'browser.json')
    run(s, CLOUD_HOST, `await call('browser-settings:create-project-file', 'w1')`)
    expect(readFileSync(file, 'utf8')).toBe(BROWSER_PROJECT_FILE_TEMPLATE)
    writeFileSync(file, '{"sites":["a.example.com"]}')
    run(s, CLOUD_HOST, `await call('browser-settings:create-project-file', 'w1')`)
    expect(readFileSync(file, 'utf8')).toBe('{"sites":["a.example.com"]}')
  })

  it('a workspace with no project folder: get-project-file null, list-sign-ins [], the others refused', () => {
    const s = setup()
    const lines = run(s, CLOUD_HOST, `
      out(await call('browser-settings:get-project-file', 'other'))
      out(await call('browser-settings:list-sign-ins', 'other'))
      out(await fail(() => call('browser-settings:create-project-file', 'other')))
      out(await fail(() => call('browser-settings:forget-all-sign-ins', 'other')))
    `)
    expect(lines.map(line => JSON.parse(line))).toEqual([null, [], 'error: Open a folder to see its .nexgile/browser.json.', 'error: Open a folder to see its .nexgile/browser.json.'])
    expect(existsSync(join(s.project, '.nexgile'))).toBe(false)
  })

  it('secrets: set, list by key name only, delete; bad input refused', () => {
    const s = setup()
    const lines = run(s, CLOUD_HOST, `
      await call('browser-settings:set-secret', 'staging-admin', 'Value-123')
      out(await call('browser-settings:get-saved-secrets', ['staging-admin', 'other', 7]))
      out(await fail(() => call('browser-settings:set-secret', 'k', 5)))
      out(await fail(() => call('browser-settings:delete-secret', 5)))
      await call('browser-settings:delete-secret', 'staging-admin')
      out(await call('browser-settings:get-saved-secrets', ['staging-admin']))
    `)
    expect(lines.map(line => JSON.parse(line))).toEqual([['staging-admin'], 'error: Invalid secret', 'error: Invalid secret', []])
    expect(lines.join('\n')).not.toContain('Value-123')
  })

  it('sign-ins: list, forget one, forget all; bad input refused', () => {
    const s = setup(STAGING_FILE)
    const lines = run(s, CLOUD_HOST, `
      const { saveBrowserSignIn } = await import('@nexgile/shared/config/browser-credentials')
      const folder = ${JSON.stringify(s.project)}
      for (const session of ['main', 'other']) await saveBrowserSignIn({ folder, environment: 'staging', kind: 'staging', session, cookies: 1, sites: ['staging.example.com'], state: { cookies: [] } })
      out((await call('browser-settings:list-sign-ins', 'w1')).map(x => x.session).sort())
      out((await call('browser-settings:forget-sign-in', 'w1', 'staging', 'main')).map(x => x.session))
      out(await fail(() => call('browser-settings:forget-sign-in', 'w1', 'staging', 3)))
      out(await call('browser-settings:forget-all-sign-ins', 'w1'))
      out(await call('browser-settings:list-sign-ins', 'w1'))
    `)
    expect(lines.map(line => JSON.parse(line))).toEqual([['main', 'other'], ['other'], 'error: Invalid sign-in', [], []])
  })

  it('a forgotten sign-in is told to the host, so that the open browsers stop naming it; a refused one is not', () => {
    const s = setup(STAGING_FILE)
    const lines = run(s, DESKTOP_HOST, `
      await fail(() => call('browser-settings:forget-sign-in', 'w1', 'staging', 3))
      out(hostCalls)
      await call('browser-settings:forget-sign-in', 'w1', 'staging', 'main')
      await call('browser-settings:forget-all-sign-ins', 'w1')
      out(hostCalls)
    `)
    expect(JSON.parse(lines[0]!)).toEqual([])
    expect(JSON.parse(lines[1]!)).toEqual([
      ['afterSignInsForgotten', { folder: s.project, environment: 'staging', session: 'main' }],
      ['afterSignInsForgotten', { folder: s.project }],
    ])
  })

  it('several repositories: each file is read, approved, created and withdrawn by its name; no path is taken for one (#1280)', () => {
    const s = setup()
    for (const [name, file] of [['web', STAGING_FILE], ['api', { sites: ['api.example.com'] }], ['docs', null]] as const) {
      mkdirSync(join(s.project, name, ...(file ? ['.nexgile'] : [])), { recursive: true })
      if (file) writeFileSync(join(s.project, name, '.nexgile', 'browser.json'), JSON.stringify(file))
    }
    const at = (name: string) => JSON.stringify(join(s.project, name))
    const host = `{
      checkBrowser: () => null,
      projectFolder: () => ${at('api')},
      projectPlaces: () => [{ id: 'acme/api', folder: ${at('api')} }, { id: 'acme/docs', folder: ${at('docs')} }, { id: 'acme/web', folder: ${at('web')} }],
      afterSignInsForgotten: (which) => { hostCalls.push(which) },
    }`
    const lines = run(s, host, `
      const states = (info) => [info.place, info.state, info.places.map(p => p.id + ' ' + p.state).join(', ')]
      const get = (place) => call('browser-settings:get-project-file', 'w1', place)
      out(states(await get()))
      const web = await get('acme/web')
      out([...states(web), web.environments.map(e => e.name)])
      out(states(await call('browser-settings:approve-project-file', 'w1', web.digest, 'acme/web')))
      out(states(await get()))
      out(states(await call('browser-settings:create-project-file', 'w1', 'acme/docs')))
      out(await call('browser-settings:open-project-file', 'w1', 'acme/web'))
      const { saveBrowserSignIn } = await import('@nexgile/shared/config/browser-credentials')
      await saveBrowserSignIn({ folder: ${at('web')}, environment: 'staging', kind: 'staging', session: 'main', cookies: 1, sites: [], state: { cookies: [] } })
      out([(await call('browser-settings:list-sign-ins', 'w1')).length, (await call('browser-settings:list-sign-ins', 'w1', 'acme/web')).length])
      out(await call('browser-settings:forget-sign-in', 'w1', 'staging', 'main', 'acme/web'))
      await call('browser-settings:forget-all-sign-ins', 'w1', 'acme/web')
      out(hostCalls.map(w => w.folder))
      out(states(await call('browser-settings:revoke-project-file', 'w1', 'acme/web')))
      out([await fail(() => get('acme/gone')), await fail(() => get(${at('web')})), await fail(() => call('browser-settings:approve-project-file', 'w1', web.digest, '../web'))])
    `).map(line => JSON.parse(line))
    expect(lines[0]).toEqual(['acme/api', 'untrusted', 'acme/api untrusted, acme/docs none, acme/web untrusted'])
    expect(lines[1]).toEqual(['acme/web', 'untrusted', 'acme/api untrusted, acme/docs none, acme/web untrusted', ['staging']])
    expect(lines[2]).toEqual(['acme/web', 'trusted', 'acme/api untrusted, acme/docs none, acme/web trusted'])
    // The approval of one is not the other's
    expect(lines[3]).toEqual(['acme/api', 'untrusted', 'acme/api untrusted, acme/docs none, acme/web trusted'])
    expect(lines[4]![0]).toBe('acme/docs')
    expect(existsSync(join(s.project, 'docs', '.nexgile', 'browser.json'))).toBe(true)
    expect(lines[5]).toEqual({ path: join(s.project, 'web', '.nexgile', 'browser.json') })
    expect(lines[6]).toEqual([0, 1])
    expect(lines[7]).toEqual([])
    expect(lines[8]).toEqual([join(s.project, 'web'), join(s.project, 'web')])
    expect(lines[9]).toEqual(['acme/web', 'untrusted', expect.stringContaining('acme/web untrusted')])
    expect(lines[10]).toEqual([`error: ${PLACE_GONE}`, `error: ${PLACE_GONE}`, `error: ${PLACE_GONE}`])
  })

  it('one repository, or a host without places (the desktop): no choice, and a place given is not looked at', () => {
    const s = setup(STAGING_FILE)
    const only = `{ checkBrowser: () => null, projectPlaces: () => [{ id: 'acme/web', folder: ${JSON.stringify(s.project)} }] }`
    const answer = (host: string) => JSON.parse(run(s, host, `
      const info = await call('browser-settings:get-project-file', 'w1'${host === only ? '' : ", 'acme/other'"})
      out([info.state, 'place' in info, 'places' in info])
    `)[0]!)
    expect(answer(only)).toEqual(['untrusted', false, false])
    expect(answer(DESKTOP_HOST)).toEqual(['untrusted', false, false])
  })
})
