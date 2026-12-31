/**
 * RUN-05 steps 3 and 4: the trust channels behind RUN-10's guard. Trusting is the workspace owner's (D11), untrusting
 * an editor's, the summary a viewer's; a platform service outside its list is refused; core's `trust:add` and
 * `trust:remove` are replaced in the cloud (core's handler is never called) and answer core's `{ success, folders }`;
 * without a trust service every call is `NOT_OFFERED_IN_CLOUD`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HandlerFn, Principal, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { isFolderTrusted } from '@nexgile/shared/config'
import { CodedError, RPC_CHANNELS, TRUST_REFUSED_NO_REPOSITORY } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import { createChannelGuard } from '../../channel-guard.ts'
import { setLogWriters } from '../../log.ts'
import { registerTrustHandlers, setTrustService, trustOverrides } from '../channels.ts'
import { REFUSED_PATH, REFUSED_WORKSPACE_ROOT, TrustService } from '../service.ts'
import { clonedCheckout, git, restoreTrustedFolders, saveTrustedFolders, untrustAllIn } from './fixtures.ts'

const posix = process.platform !== 'win32'
const ch = RPC_CHANNELS.cloudWorkspace
let base: string
let savedFolders: string[]
let restoreLog: () => void

const person = (role: Principal['role'], sub = `usr_${role}`): Principal => ({ sub, orgId: 'o', workspaceId: 'w', role, name: 'P', kind: 'person', tokenId: 't' })
const platform = (name: string): Principal => ({ sub: `platform:${name}`, orgId: 'o', workspaceId: 'w', role: 'platform', name, kind: 'platform', tokenId: 't', actingFor: { sub: 'usr_owner' } })
const ctx = (principal?: Principal): RequestContext => ({ clientId: 'c1', workspaceId: null, webContentsId: null, ...(principal ? { principal } : {}) })

function fakeServer() {
  const handlers = new Map<string, HandlerFn>()
  const server: RpcServer & { call(c: string, x: RequestContext, ...a: unknown[]): Promise<unknown> } = {
    handle(channel, fn) {
      if (handlers.has(channel)) throw new Error(`Handler already registered for channel: ${channel}`)
      handlers.set(channel, fn)
    },
    push() {},
    invokeClient: async () => undefined,
    hasClientCapability: () => false,
    findClientsWithCapability: () => [],
    async call(channel, x, ...args) {
      const fn = handlers.get(channel)
      if (!fn) throw new CodedError('CHANNEL_NOT_FOUND', `No handler for: ${channel}`)
      return await fn(x, ...args)
    },
  }
  return server
}

async function codeOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p
    return null
  } catch (error) {
    return (error as { code?: string }).code ?? 'not-coded'
  }
}

let coreCalls: string[] = []
function guardedServer() {
  const raw = fakeServer()
  const guard = createChannelGuard(CLOUD_CHANNELS)
  const server = guard.wrap(raw, trustOverrides())
  // Core's own handlers, as server-core registers them: never called in the cloud
  server.handle(RPC_CHANNELS.trust.ADD, () => { coreCalls.push('add'); return { success: true, folders: [] } })
  server.handle(RPC_CHANNELS.trust.REMOVE, () => { coreCalls.push('remove'); return { success: true, folders: [] } })
  server.handle(RPC_CHANNELS.trust.REFUSAL, () => { coreCalls.push('refusal'); return null })
  registerTrustHandlers(server)
  expect(guard.unusedOverrides()).toEqual([])
  return raw
}

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'trust-channels-')))
  mkdirSync(join(base, 'workspace'), { recursive: true })
  savedFolders = saveTrustedFolders()
  restoreLog = setLogWriters({ info: () => {}, warn: () => {}, error: () => {} })
})
afterAll(() => {
  setTrustService(null)
  restoreLog()
  restoreTrustedFolders(savedFolders)
  rmSync(base, { recursive: true, force: true })
})
beforeEach(() => {
  untrustAllIn(base)
  rmSync(join(base, 'config'), { recursive: true, force: true })
  coreCalls = []
})

describe.skipIf(!posix)('trust channels', () => {
  it('without a trust service every trust call is NOT_OFFERED_IN_CLOUD', async () => {
    setTrustService(null)
    const raw = guardedServer()
    const owner = ctx(person('owner'))
    for (const [channel, args] of [[ch.GET_TRUST_SUMMARY, ['/data/workspace/acme/app']], [ch.TRUST_REPOSITORY, ['/data/workspace/acme/app', 'a'.repeat(40)]], [ch.UNTRUST_REPOSITORY, ['/x']], [RPC_CHANNELS.trust.ADD, ['/x']], [RPC_CHANNELS.trust.REMOVE, ['/x']]] as const) {
      expect(await codeOf(raw.call(channel, owner, ...args))).toBe('NOT_OFFERED_IN_CLOUD')
    }
    expect(coreCalls).toEqual([])
  })

  it('checks roles, refuses platform services, routes trust:add and trust:remove to the service', async () => {
    const app = clonedCheckout(base, 'app', join(base, 'workspace', 'acme', 'app'), { 'README.md': '# app\n' })
    const events: unknown[] = []
    const service = new TrustService({
      configDir: join(base, 'config'),
      workspaceRoot: join(base, 'workspace'),
      checkouts: () => [{ nameWithOwner: 'acme/app', path: app.checkout, defaultBranch: 'main' }],
      emit: batch => { events.push(...batch) },
      statusChanged: () => {},
    })
    setTrustService(service)
    const raw = guardedServer()
    const head = git(app.checkout, 'rev-parse', 'HEAD')

    // Roles
    for (const role of ['viewer', 'editor', 'owner'] as const) {
      expect(await raw.call(ch.GET_TRUST_SUMMARY, ctx(person(role)), app.checkout)).toMatchObject({ headSha: head, trusted: null })
    }
    for (const role of ['viewer', 'editor'] as const) {
      expect(await codeOf(raw.call(ch.TRUST_REPOSITORY, ctx(person(role)), app.checkout, head))).toBe('FORBIDDEN_ROLE')
      expect(await codeOf(raw.call(RPC_CHANNELS.trust.ADD, ctx(person(role)), app.checkout))).toBe('FORBIDDEN_ROLE')
      expect(await codeOf(raw.call(RPC_CHANNELS.trust.REMOVE, ctx(person(role)), app.checkout))).toBe('FORBIDDEN_ROLE')
    }
    expect(await codeOf(raw.call(ch.UNTRUST_REPOSITORY, ctx(person('viewer')), app.checkout))).toBe('FORBIDDEN_ROLE')
    // No caller, and a platform service: trust is never a service's
    expect(await codeOf(raw.call(ch.TRUST_REPOSITORY, ctx(), app.checkout, head))).toBe('AUTH_FAILED')
    for (const name of ['test', 'scheduler', 'github']) {
      expect(await codeOf(raw.call(ch.TRUST_REPOSITORY, ctx(platform(name)), app.checkout, head))).toBe('NOT_OFFERED_IN_CLOUD')
      expect(await codeOf(raw.call(RPC_CHANNELS.trust.ADD, ctx(platform(name)), app.checkout))).toBe('NOT_OFFERED_IN_CLOUD')
    }
    expect(isFolderTrusted(app.checkout)).toBe(false)
    expect(events).toEqual([])

    // The owner trusts through the cloud channel; the record names them
    const trusted = await raw.call(ch.TRUST_REPOSITORY, ctx(person('owner', 'usr_alice')), app.checkout, head) as { trusted: { by: string } }
    expect(trusted.trusted.by).toBe('usr_alice')
    expect(isFolderTrusted(app.checkout)).toBe(true)
    // An editor untrusts
    await raw.call(ch.UNTRUST_REPOSITORY, ctx(person('editor', 'usr_bob')), app.checkout)
    expect(isFolderTrusted(app.checkout)).toBe(false)
    expect(events).toMatchObject([{ type: 'repository.trusted', userId: 'usr_alice' }, { type: 'repository.untrusted', userId: 'usr_bob' }])

    // Settings' trust:add and trust:remove: the service, at the HEAD now, answering core's shape
    const added = await raw.call(RPC_CHANNELS.trust.ADD, ctx(person('owner', 'usr_carol')), app.checkout) as { success: boolean; folders: Array<{ path: string }> }
    expect(added.success).toBe(true)
    expect(added.folders.map(f => f.path)).toContain(app.checkout)
    expect(events.at(-1)).toMatchObject({ type: 'repository.trusted', userId: 'usr_carol', data: { commitSha: head } })
    const removed = await raw.call(RPC_CHANNELS.trust.REMOVE, ctx(person('owner')), app.checkout) as { success: boolean; folders: Array<{ path: string }> }
    expect(removed.success).toBe(true)
    expect(removed.folders.map(f => f.path)).not.toContain(app.checkout)
    expect(coreCalls).toEqual([])

    // trust:add of anything but the checkout: refused, as on the cloud channel
    for (const path of ['/', '/data', join(base, 'workspace'), join(base, 'config')]) {
      expect(await codeOf(raw.call(RPC_CHANNELS.trust.ADD, ctx(person('owner')), path))).toBe('NOT_OFFERED_IN_CLOUD')
    }
    try {
      await raw.call(RPC_CHANNELS.trust.ADD, ctx(person('owner')), '/')
    } catch (error) {
      expect((error as Error).message).toBe(REFUSED_PATH)
    }
    expect(isFolderTrusted('/data')).toBe(false)
  })

  it('says why a folder can never be trusted, so that the app offers no button for it (#1112)', async () => {
    const app = clonedCheckout(base, 'why', join(base, 'workspace', 'acme', 'why'), { 'README.md': '# why\n' })
    mkdirSync(join(base, 'workspace', 'e2e'), { recursive: true })
    mkdirSync(join(base, 'workspace', 'acme', 'why-other'), { recursive: true })
    mkdirSync(join(app.checkout, 'api', 'src'), { recursive: true })
    symlinkSync(join(base, 'workspace', 'e2e'), join(app.checkout, 'leads-out'))
    setTrustService(new TrustService({
      configDir: join(base, 'config'),
      workspaceRoot: join(base, 'workspace'),
      checkouts: () => [{ nameWithOwner: 'acme/why', path: app.checkout, defaultBranch: 'main' }],
      emit: () => {},
      statusChanged: () => {},
    }))
    const raw = guardedServer()
    for (const role of ['viewer', 'editor', 'owner'] as const) {
      const why = (path: string) => raw.call(RPC_CHANNELS.trust.REFUSAL, ctx(person(role)), path)
      expect(await why(app.checkout)).toBeNull()
      expect(await why(join(base, 'workspace', 'e2e'))).toBe(REFUSED_PATH)
      expect(await why(join(app.checkout, '..', 'why'))).toBeNull()
      expect(await why(`${app.checkout}/../../e2e`)).toBe(REFUSED_PATH)
      expect(await why(join(base, 'workspace'))).toBe(REFUSED_WORKSPACE_ROOT)
      // A folder in the repository is trusted with it: a page that asks for the repository gets it, an older one words
      const around = (path: string) => raw.call(RPC_CHANNELS.trust.REFUSAL, ctx(person(role)), path, { repository: true })
      expect(await why(join(app.checkout, 'api'))).toBe(REFUSED_PATH)
      expect(await around(join(app.checkout, 'api', 'src'))).toEqual({ nameWithOwner: 'acme/why', path: app.checkout })
      expect(await around(app.checkout)).toBeNull()
      expect(await around(`${app.checkout}-other`)).toBe(REFUSED_PATH)
      expect(await around(join(app.checkout, 'leads-out'))).toBe(REFUSED_PATH)
      expect(await around(join(app.checkout, 'missing'))).toBe(REFUSED_PATH)
    }
    setTrustService(null)
    expect(await guardedServer().call(RPC_CHANNELS.trust.REFUSAL, ctx(person('owner')), app.checkout)).toBe(REFUSED_PATH)
    expect(coreCalls).toEqual([])
  })

  it('a worktree of a connected repository, such as the one a chat from a computer brought, names that repository', async () => {
    const workspaceRoot = join(base, 'workspace')
    const configDir = join(base, 'config-worktrees')
    const app = clonedCheckout(base, 'moved', join(workspaceRoot, 'acme', 'moved'), { 'src/a.ts': 'export {}\n' })
    const strange = clonedCheckout(base, 'strange', join(workspaceRoot, 'e2e', 'strange'), { 'src/a.ts': 'export {}\n' })
    const worktrees = join(configDir, 'worktrees')
    mkdirSync(join(worktrees, 'plain'), { recursive: true })
    git(app.checkout, 'worktree', 'add', '-q', '-b', 'voucher', join(worktrees, 'moved-voucher'))
    git(strange.checkout, 'worktree', 'add', '-q', '-b', 'voucher', join(worktrees, 'strange-voucher'))
    symlinkSync(join(base, 'workspace', 'e2e'), join(worktrees, 'moved-voucher', 'leads-out'))
    setTrustService(new TrustService({ configDir, workspaceRoot, checkouts: () => [{ nameWithOwner: 'acme/moved', path: app.checkout, defaultBranch: 'main' }], emit: () => {}, statusChanged: () => {} }))
    const around = (path: string) => guardedServer().call(RPC_CHANNELS.trust.REFUSAL, ctx(person('owner')), path, { repository: true })
    const repository = { nameWithOwner: 'acme/moved', path: app.checkout }
    expect(await around(join(worktrees, 'moved-voucher'))).toEqual(repository)
    expect(await around(join(worktrees, 'moved-voucher', 'src'))).toEqual(repository)
    // Not of a connected repository, not a worktree, the folder above them, or a link out of one: nobody can trust it
    for (const path of ['strange-voucher', 'plain', 'missing', 'moved-voucher/leads-out', '']) expect(await around(join(worktrees, path))).toBe(REFUSED_PATH)
    setTrustService(null)
  })

  it('a workspace without a repository does not ask to trust its repositories one by one', async () => {
    let checkouts: { nameWithOwner: string; path: string }[] = []
    const workspaceRoot = join(base, 'workspace')
    mkdirSync(workspaceRoot, { recursive: true })
    setTrustService(new TrustService({ configDir: join(base, 'config'), workspaceRoot, checkouts: () => checkouts, emit: () => {}, statusChanged: () => {} }))
    const why = () => guardedServer().call(RPC_CHANNELS.trust.REFUSAL, ctx(person('owner')), workspaceRoot, { repository: true })
    expect(await why()).toBe(TRUST_REFUSED_NO_REPOSITORY)
    expect(TRUST_REFUSED_NO_REPOSITORY).not.toContain('one by one')
    // Once one is connected, that is what to do
    checkouts = [{ nameWithOwner: 'acme/first', path: join(workspaceRoot, 'acme', 'first') }]
    expect(await why()).toBe(REFUSED_WORKSPACE_ROOT)
    setTrustService(null)
  })
})
