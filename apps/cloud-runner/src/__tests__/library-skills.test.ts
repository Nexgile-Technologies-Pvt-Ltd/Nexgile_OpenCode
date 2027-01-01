/**
 * SAG-03 steps 4 and 6, the runner's half (`src/library-skills.ts`) against RUN-01's fake platform: the start's list,
 * entry and sync; `skills:syncLibrary` as platform-api's skills service calls it, through the runner's channel guard
 * and core's handler; a 5xx (bundle or list) keeps the last checkout; the bundle client's limits; `skills:exportBundle`
 * (a tar over 10 MB refused with `bundle_too_large` before anything is sent). Skills load with source `org` from
 * `<org-skills>/library-<orgId>/`, as on the desktop.
 *
 * The engine's modules are imported once NEXGILE_CONFIG_DIR points at a temporary folder (they read it on import).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HandlerFn, Principal, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { OrgSkillsEnvironment } from '@nexgile/shared/skills'
import { startFakePlatform, type FakePlatform } from './helpers/fake-platform.ts'
import type { CodeCompletion } from '@nexgile/server-core/services/code-completion'

const configDir = mkdtempSync(join(tmpdir(), 'nexgile-library-skills-'))
const previousConfigDir = process.env.NEXGILE_CONFIG_DIR

type Shared = typeof import('@nexgile/shared/skills')
type Runner = typeof import('../library-skills.ts')
let shared: Shared
let runner: Runner
let packLibraryBundle: typeof import('@nexgile/shared/skills/library-bundle').packLibraryBundle
let createPlatformApi: typeof import('../platform-api.ts').createPlatformApi

let platform: FakePlatform
let sessionToken: string
let root: string
let env: OrgSkillsEnvironment
let lines: string[] = []
let restoreLog = () => {}
const started: Array<{ stop(): void }> = []

const enc = new TextEncoder()
const bundleOf = (name: string, body = 'Do it.') =>
  packLibraryBundle(name, [{ path: 'SKILL.md', bytes: enc.encode(`---\nname: ${name}\ndescription: Use ${name} when asked.\n---\n${body}\n`) }])
const noSleep = async () => {}

function library(extra: Partial<Parameters<Runner['createRunnerLibrarySkills']>[0]> = {}) {
  const api = createPlatformApi({ baseUrl: platform.url, backoffMs: 1, sleep: noSleep })
  const lib = runner.createRunnerLibrarySkills({ api, orgId: platform.orgId, token: () => sessionToken, env, backoffMs: 1, sleep: noSleep, ...extra })
  started.push(lib)
  return lib
}

const entryId = () => shared.libraryEntryId(platform.orgId)
const entryDir = () => join(root, entryId())
const stateOf = () => JSON.parse(readFileSync(join(entryDir(), 'state.json'), 'utf8')) as { sha?: string; lastError?: { code: string } }
/** The library's folder of skills that loads now (the checkout in use). */
const loadedFolder = () => shared.listOrgSkillFolders(env).folders.find(f => f.dir.startsWith(entryDir()))?.dir
/** The library skills that load now. */
const loading = () => {
  const dir = loadedFolder()
  return dir ? readdirSync(dir).filter(n => existsSync(join(dir, n, 'SKILL.md'))).sort() : []
}
const listCalls = () => platform.requests.filter(r => r.method === 'GET' && r.path === '/internal/v1/runner/library-skills').length
const bundleCalls = () => platform.requests.flatMap(r => {
  const m = r.method === 'GET' ? /\/library-skills\/([^/]+)\/versions\/(\d+)\/bundle$/.exec(r.path) : null
  return m ? [`${m[1]}@${m[2]}`] : []
})
/** The runner's handlers as `handlers.ts` registers them (once: core starts its organisation skills sync then). */
let registered: Map<string, HandlerFn> | null = null
async function runnerHandlers(): Promise<Map<string, HandlerFn>> {
  if (registered) return registered
  const { registerRunnerHandlers, createRunnerGuard } = await import('../handlers.ts')
  const { createHeadlessPlatform } = await import('@nexgile/server-core/runtime')
  const handlers = new Map<string, HandlerFn>()
  const server: RpcServer = {
    handle(channel, fn) { handlers.set(channel, fn) },
    push() {},
    invokeClient: async () => undefined,
    hasClientCapability: () => false,
    findClientsWithCapability: () => [],
  }
  const sessionManager = new Proxy({}, { get: (_t, p) => (p === 'waitForInit' ? () => new Promise(() => {}) : () => undefined) })
  const quiet = { info() {}, warn() {}, error() {}, debug() {} }
  const deps = { sessionManager, platform: { ...createHeadlessPlatform(), logger: quiet }, oauthFlowStore: {}, skillsLibrary: 'host' } as unknown as Parameters<typeof registerRunnerHandlers>[2]
  const browser = new Proxy({}, { get: () => () => undefined }) as Parameters<typeof registerRunnerHandlers>[4]['browser']
  registerRunnerHandlers(createRunnerGuard(false), server, deps, {} as Parameters<typeof registerRunnerHandlers>[3], { testHandlers: false, browser, codeCompletion: { forget() {} } as unknown as CodeCompletion })
  // Core's own first organisation skills sync (no library entry has a client yet) ends before a test goes on
  await Bun.sleep(50)
  while (shared.isOrgSkillsSyncing()) await Bun.sleep(5)
  registered = handlers
  return handlers
}

/** A caller: platform-api's `service` acting for an automation, or a person. */
function caller(sub: string, kind: Principal['kind'] = 'platform'): RequestContext {
  return {
    clientId: `c-${sub}`,
    workspaceId: null,
    webContentsId: null,
    principal: kind === 'platform'
      ? { sub, orgId: platform.orgId, workspaceId: platform.workspaceId, role: 'platform', name: sub, kind: 'platform', tokenId: 't', actingFor: { sub: 'automation:skills-library' } } as Principal
      : { sub, orgId: platform.orgId, workspaceId: platform.workspaceId, role: 'owner', name: 'Owner', kind: 'person', tokenId: 't' } as Principal,
  }
}
const refusal = (work: () => unknown) => Promise.resolve().then(work)

const syncLines = () => lines.filter(l => l.includes(' skills.library_sync ')).map(l => JSON.parse(l.slice(l.indexOf('{'))) as Record<string, unknown>)

beforeAll(async () => {
  process.env.NEXGILE_CONFIG_DIR = configDir
  shared = await import('@nexgile/shared/skills')
  runner = await import('../library-skills.ts')
  ;({ packLibraryBundle } = await import('@nexgile/shared/skills/library-bundle'))
  ;({ createPlatformApi } = await import('../platform-api.ts'))
  const { setLogWriters } = await import('../log.ts')
  const keep = (l: string) => { lines.push(l) }
  restoreLog = setLogWriters({ info: keep, warn: keep, error: keep, debug: keep })
})

afterAll(() => {
  restoreLog()
  shared.setOrgSkillsEnvironmentForTests(undefined)
  if (previousConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR
  else process.env.NEXGILE_CONFIG_DIR = previousConfigDir
  rmSync(configDir, { recursive: true, force: true })
})

beforeEach(async () => {
  platform = await startFakePlatform()
  const reg = await fetch(`${platform.url}/internal/v1/runner/register`, {
    method: 'POST',
    headers: { authorization: `Bearer ${platform.bootstrapToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ runnerVersion: '1', protocolVersion: 1 }),
  })
  sessionToken = (await reg.json() as { sessionToken: string }).sessionToken
  root = mkdtempSync(join(configDir, 'org-skills-'))
  env = {
    root,
    home: configDir,
    git: async () => ({ code: 1, stdout: '', stderr: 'no git in this test', timedOut: false }),
    now: () => Date.now(),
    policy: () => shared.evaluateSkillsPolicy({ kind: 'policy', file: 'test', policy: {} }),
  }
  shared.setOrgSkillsEnvironmentForTests(env)
  lines = []
})

afterEach(async () => {
  for (const lib of started.splice(0)) lib.stop()
  await platform.stop()
})

describe('the runner\'s Skills Library (SAG-03)', () => {
  it('starts with one list: the organisation\'s entry, no other library entry, a sync from that list; skills load as org skills', async () => {
    // An entry of another organisation left on the volume goes at the start
    const stale = join(root, shared.libraryEntryId(crypto.randomUUID()))
    mkdirSync(join(stale, 'checkouts'), { recursive: true })
    platform.setLibrarySkills([{ name: 'pdf-forms', version: 1, tar: bundleOf('pdf-forms') }, { name: 'release-notes', version: 3, tar: bundleOf('release-notes') }], {
      organisation: { name: 'Acme', path: '/o/acme/specs/skills-library' },
    })
    const lib = library()
    await lib.start()

    expect(listCalls()).toBe(1)
    expect(bundleCalls().sort()).toEqual(['pdf-forms@1', 'release-notes@3'])
    expect(shared.readLibraryEntries(root)).toEqual([{ kind: 'library', id: entryId(), orgId: platform.orgId, orgName: 'Acme', shownUrl: '/o/acme/specs/skills-library' }])
    expect(existsSync(stale)).toBe(false)
    const revision = platform.librarySkillList().revision
    expect(stateOf().sha).toBe(revision)
    expect(loading()).toEqual(['pdf-forms', 'release-notes'])
    expect(shared.getOrgSkillsState(env).repositories.find(r => r.id === entryId())).toMatchObject({ status: 'ok', skills: ['pdf-forms', 'release-notes'] })
    expect(lib.organisation()).toEqual({ name: 'Acme', path: '/o/acme/specs/skills-library' })

    expect(syncLines()).toEqual([{ result: 'ok', changed: true, revision: revision.slice(0, 12), skills: 2 }])
    // Never a skill's name or the session token in a line
    for (const line of lines) {
      expect(line).not.toContain('pdf-forms')
      expect(line).not.toContain(sessionToken)
    }
  })

  it('skills:syncLibrary from platform-api\'s skills service: a new version, a removed skill, a renamed organisation, the kill switch', async () => {
    const handler = (await runnerHandlers()).get('skills:syncLibrary')!
    const skills = caller('platform:skills')

    platform.setLibrarySkills([{ name: 'pdf-forms', version: 1, tar: bundleOf('pdf-forms') }])
    const lib = library()
    await lib.start()
    expect(loading()).toEqual(['pdf-forms'])

    // An approval: a new version of one skill and a new skill; the unchanged one is not downloaded again
    platform.setLibrarySkills([
      { name: 'pdf-forms', version: 2, tar: bundleOf('pdf-forms', 'Do it better.') },
      { name: 'release-notes', version: 1, tar: bundleOf('release-notes') },
    ])
    expect(await handler(skills)).toEqual({ revision: platform.librarySkillList().revision })
    expect(bundleCalls()).toEqual(['pdf-forms@1', 'pdf-forms@2', 'release-notes@1'])
    expect(loading()).toEqual(['pdf-forms', 'release-notes'])
    expect(readFileSync(join(loadedFolder()!, 'pdf-forms', 'SKILL.md'), 'utf8')).toContain('Do it better.')

    // A deprecation removes the skill; the organisation renamed meanwhile shows its new name and page
    platform.setLibrarySkills([{ name: 'release-notes', version: 1, tar: bundleOf('release-notes') }], { organisation: { name: 'Acme Labs', path: '/o/acme-labs/specs/skills-library' } })
    await handler(skills)
    expect(loading()).toEqual(['release-notes'])
    for (let i = 0; i < 50 && shared.readLibraryEntries(root)[0]?.orgName !== 'Acme Labs'; i++) await Bun.sleep(10)
    expect(shared.readLibraryEntries(root)).toEqual([{ kind: 'library', id: entryId(), orgId: platform.orgId, orgName: 'Acme Labs', shownUrl: '/o/acme-labs/specs/skills-library' }])

    // The kill switch: revision disabled and nothing loads
    platform.setLibrarySkills([{ name: 'release-notes', version: 1, tar: bundleOf('release-notes') }], { disabled: true })
    expect(await handler(skills)).toEqual({ revision: 'disabled' })
    expect(loading()).toEqual([])
    expect(syncLines().map(l => [l.result, l.changed, l.revision])).toEqual([
      ['ok', true, expect.any(String)],
      ['ok', true, expect.any(String)],
      ['ok', true, expect.any(String)],
      ['ok', true, 'disabled'],
    ])

    // Only platform-api's skills service may ask: a person, and another service, are refused before any sync
    const before = listCalls()
    await expect(refusal(() => handler(caller('owner-1', 'person')))).rejects.toMatchObject({ code: 'NOT_OFFERED_IN_CLOUD' })
    await expect(refusal(() => handler(caller('platform:code-index')))).rejects.toMatchObject({ code: 'NOT_OFFERED_IN_CLOUD' })
    expect(listCalls()).toBe(before)
  })

  it('a 5xx keeps the last checkout: the bundle route failing, the list failing, and a start whose list fails', async () => {
    platform.setLibrarySkills([{ name: 'pdf-forms', version: 1, tar: bundleOf('pdf-forms') }])
    const first = library()
    await first.start()
    const revision = stateOf().sha
    expect(loading()).toEqual(['pdf-forms'])

    // A new version whose download fails (retried, then given up): the copy in use stays, the error shows
    platform.setLibrarySkills([{ name: 'pdf-forms', version: 2, tar: bundleOf('pdf-forms', 'Newer.') }])
    platform.route('GET', '/internal/v1/runner/library-skills/pdf-forms/versions/2/bundle', () => Response.json({ error: 'unavailable' }, { status: 503 }))
    await shared.syncLibraryEntries(env)
    expect(bundleCalls().filter(b => b === 'pdf-forms@2')).toHaveLength(4)
    expect(stateOf()).toMatchObject({ sha: revision, lastError: { code: 'library' } })
    expect(loading()).toEqual(['pdf-forms'])
    expect(syncLines().at(-1)).toEqual({ result: 'error', changed: false, revision: revision!.slice(0, 12), skills: 1, code: 'library' })

    // The list failing: the same
    platform.route('GET', '/internal/v1/runner/library-skills', () => Response.json({ error: 'unavailable' }, { status: 500 }))
    await shared.syncLibraryEntries(env)
    expect(stateOf().sha).toBe(revision)
    expect(loading()).toEqual(['pdf-forms'])

    // A restart while the platform still fails: the entry as the volume holds it, its copy keeps loading
    first.stop()
    const second = library()
    await second.start()
    expect(syncLines().at(-1)).toEqual({ result: 'error', changed: false, step: 'list', code: 'unavailable' })
    expect(shared.readLibraryEntries(root)).toEqual([{ kind: 'library', id: entryId(), orgId: platform.orgId, orgName: 'Fake organisation', shownUrl: '/o/fake-org/specs/skills-library' }])
    expect(loading()).toEqual(['pdf-forms'])

    // The platform back: the next sync (core's six-hourly one, or skills:syncLibrary) loads the new version
    platform.unroute('GET', '/internal/v1/runner/library-skills')
    platform.unroute('GET', '/internal/v1/runner/library-skills/pdf-forms/versions/2/bundle')
    await shared.syncLibraryEntries(env)
    expect(stateOf().sha).toBe(platform.librarySkillList().revision)
    expect(readFileSync(join(loadedFolder()!, 'pdf-forms', 'SKILL.md'), 'utf8')).toContain('Newer.')
  })

  it('downloads a bundle with the session token, follows no redirect, and refuses one that is no tar or past 10 MB', async () => {
    const api = createPlatformApi({ baseUrl: platform.url, backoffMs: 1, sleep: noSleep })
    const seen: Array<{ url: string; init: RequestInit }> = []
    let answer: () => Response = () => new Response(new Uint8Array([1]), { headers: { 'content-type': 'application/x-tar' } })
    const client = runner.createRunnerLibraryClient({
      api,
      orgId: platform.orgId,
      token: () => sessionToken,
      retries: 0,
      fetch: async (url, init) => {
        seen.push({ url, init })
        return answer()
      },
    })
    expect(await client.bundle('pdf-forms', 7)).toEqual(new Uint8Array([1]))
    expect(seen[0]!.url).toBe(`${platform.url}/internal/v1/runner/library-skills/pdf-forms/versions/7/bundle`)
    expect(seen[0]!.init).toMatchObject({ method: 'GET', redirect: 'error', headers: { authorization: `Bearer ${sessionToken}`, accept: 'application/x-tar' } })

    answer = () => Response.json({ url: 'https://storage.example/signed' })
    await expect(client.bundle('pdf-forms', 7)).rejects.toMatchObject({ code: 'invalid_answer' })
    answer = () => new Response(new Uint8Array(8), { headers: { 'content-type': 'application/x-tar', 'content-length': String(10 * 1024 * 1024 + 1) } })
    await expect(client.bundle('pdf-forms', 7)).rejects.toThrow('larger than')
    // No length declared: the body is cut off once it passes the limit
    answer = () => new Response(new ReadableStream({
      pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024)) },
    }), { headers: { 'content-type': 'application/x-tar' } })
    await expect(client.bundle('pdf-forms', 7)).rejects.toThrow('larger than')
    answer = () => Response.json({ error: { code: 'not_found', message: 'x' } }, { status: 404 })
    await expect(client.bundle('pdf-forms', 7)).rejects.toMatchObject({ status: 404, code: 'not_found' })
  })

  it('skills:exportBundle packs a global, workspace or project skill for platform-api\'s skills service; over 10 MB is bundle_too_large before anything is sent', async () => {
    const handler = (await runnerHandlers()).get('skills:exportBundle')!
    const { addWorkspace, CONFIG_DIR } = await import('@nexgile/shared/config')
    const { addTrustedFolder, removeTrustedFolder } = await import('@nexgile/shared/config')
    const { readLibraryBundle } = await import('@nexgile/shared/skills/library-bundle')
    const configFile = join(CONFIG_DIR, 'config.json')
    const savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf8') : null
    const folder = mkdtempSync(join(tmpdir(), 'sag03-export-'))
    try {
      mkdirSync(CONFIG_DIR, { recursive: true })
      writeFileSync(configFile, JSON.stringify({ workspaces: [], activeWorkspaceId: null }))
      writeFileSync(join(folder, 'config.json'), JSON.stringify({ id: 'ws-sag03-export', name: 'SAG03 export', slug: 'sag03-export' }))
      const workspace = addWorkspace({ name: 'SAG03 export', rootPath: folder })
      const skillAt = (dir: string, name: string) => {
        mkdirSync(join(dir, name), { recursive: true })
        writeFileSync(join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: Use ${name} when asked.\n---\nDo it.\n`)
        return join(dir, name)
      }
      skillAt(join(workspace.rootPath, 'skills'), 'pdf-forms')
      const project = join(workspace.rootPath, 'projects', 'app')
      skillAt(shared.projectSkillsDirs(project)[0]!, 'release-notes')
      addTrustedFolder(project)
      const skills = caller('platform:skills')

      const exported = await handler(skills, workspace.id, { slug: 'pdf-forms', source: 'workspace' }) as { name: string; tarBase64: string; sha256: string }
      const tar = new Uint8Array(Buffer.from(exported.tarBase64, 'base64'))
      expect(exported.name).toBe('pdf-forms')
      expect(exported.sha256).toBe(new Bun.CryptoHasher('sha256').update(tar).digest('hex'))
      expect(readLibraryBundle(tar).name).toBe('pdf-forms')
      const fromProject = await handler(skills, workspace.id, { slug: 'release-notes', source: 'project', workingDirectory: 'projects/app' }) as { name: string }
      expect(fromProject.name).toBe('release-notes')
      // what **Save for me** keeps of an agent's suggestion is in the runner's own folder of skills
      const mine = skillAt(shared.globalNexgileSkillsDir(), 'java-without-jdk')
      try {
        shared.invalidateSkillsCache()
        const saved = await handler(skills, workspace.id, { slug: 'java-without-jdk', source: 'global' }) as { name: string }
        expect(saved.name).toBe('java-without-jdk')
      } finally {
        rmSync(mine, { recursive: true, force: true })
        shared.invalidateSkillsCache()
      }

      // Past 10 MB: refused from the folder's sizes, before a byte is read or sent
      const big = skillAt(join(workspace.rootPath, 'skills'), 'big-data')
      writeFileSync(join(big, 'data.bin'), '')
      truncateSync(join(big, 'data.bin'), 10 * 1024 * 1024 + 1)
      // A new skill folder: the engine's watcher would drop the cached list
      shared.invalidateSkillsCache()
      await expect(refusal(() => handler(skills, workspace.id, { slug: 'big-data', source: 'workspace' }))).rejects.toMatchObject({ code: 'HANDLER_ERROR', data: { reason: 'bundle_too_large' } })
      // No such skill, a project folder outside the workspace, a project skill without its folder, a bad name
      for (const request of [
        { slug: 'missing', source: 'workspace' },
        { slug: 'release-notes', source: 'project', workingDirectory: '../../' },
        { slug: 'release-notes', source: 'project' },
        { slug: '../pdf-forms', source: 'workspace' },
        { slug: 'pdf-forms', source: 'global' },
      ]) {
        await expect(refusal(() => handler(skills, workspace.id, request))).rejects.toMatchObject({ code: 'HANDLER_ERROR', data: { reason: 'skill_not_found' } })
      }
      await expect(refusal(() => handler(skills, crypto.randomUUID(), { slug: 'pdf-forms', source: 'workspace' }))).rejects.toMatchObject({ data: { reason: 'skill_not_found' } })
      // Only platform-api's skills service
      await expect(refusal(() => handler(caller('owner-1', 'person'), workspace.id, { slug: 'pdf-forms', source: 'workspace' }))).rejects.toMatchObject({ code: 'NOT_OFFERED_IN_CLOUD' })
      await expect(refusal(() => handler(caller('platform:code-index'), workspace.id, { slug: 'pdf-forms', source: 'workspace' }))).rejects.toMatchObject({ code: 'NOT_OFFERED_IN_CLOUD' })
      removeTrustedFolder(project)
    } finally {
      if (savedConfig === null) rmSync(configFile, { force: true })
      else writeFileSync(configFile, savedConfig)
      rmSync(folder, { recursive: true, force: true })
    }
  })
})
