import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { createProject } from '@nexgile/shared/projects'
import { setRulesOfSessions } from '@nexgile/shared/rule-sets/in-force'
import { onRefusedWork, type RefusedWork } from '@nexgile/shared/rule-sets/refused-work'
import { artifactPaths } from '@nexgile/shared/artifacts/store'
import { EMPTY_MANAGED_SETTINGS_STATE, type ManagedSettings } from '@nexgile/shared/managed-settings/types'
import { setManagedSettingsStateForTests } from '@nexgile/shared/managed-settings'
import type { ArtifactsPolicyView } from '@nexgile/shared/artifacts/policy'
import type { ArtifactConfig } from '@nexgile/core/types'
import type { RpcServer, HandlerFn, RequestContext } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerArtifactsHandlers } from './artifacts'
import { registerPagesHandlers } from './pages'
import { registerProjectsHandlers } from './projects'
import { getArtifactService } from '../../artifacts/service'

// ART-37 (#270): the organisation's artifacts policy, enforced where the store is: writes refused
// when off or for a type it does not allow (reading, pinning, deleting stay open), the person's
// switches locked where it decides, retention that never removes a linked artifact, and a deleted
// project's artifacts kept (marked) or deleted as the person chose.

const WORKSPACE_ID = 'ws-art37-test'
const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null
let root: string

function managed(settings: ManagedSettings | null): void {
  setManagedSettingsStateForTests(settings ? { ...EMPTY_MANAGED_SETTINGS_STATE, active: true, settings } : { ...EMPTY_MANAGED_SETTINGS_STATE })
}

function harness(person?: string) {
  const handlers = new Map<string, HandlerFn>()
  const server: RpcServer = {
    handle(channel, handler) { handlers.set(channel, handler) },
    push() {},
    async invokeClient() { return undefined },
    hasClientCapability() { return false },
    findClientsWithCapability() { return [] },
  }
  const noop = () => {}
  const deps = {
    sessionManager: {
      getSession: async () => null,
      getArtifactSessionFacts: () => null,
      notifyConfigFileChange: () => {},
      enqueuePageThumbnail: () => {},
    } as unknown as HandlerDeps['sessionManager'],
    oauthFlowStore: {} as HandlerDeps['oauthFlowStore'],
    platform: {
      appRootPath: '/', resourcesPath: '/', isPackaged: false, appVersion: '0.0.0-test', isDebugMode: true,
      logger: { info: noop, warn: noop, error: noop, debug: noop },
      imageProcessor: { getMetadata: async () => null, process: async () => Buffer.from('') },
    },
  } as HandlerDeps
  registerArtifactsHandlers(server, deps)
  registerPagesHandlers(server, deps)
  registerProjectsHandlers(server, deps)
  const ctx: RequestContext = { clientId: 'c1', workspaceId: WORKSPACE_ID, webContentsId: 1, ...(person && { principal: { kind: 'person' as const, sub: person, name: person, orgId: 'org', workspaceId: WORKSPACE_ID, role: 'editor' as const, tokenId: 't' } }) }
  return (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`no handler for ${channel}`)
    return handler(ctx, ...args) as Promise<any>
  }
}

const doc = (name = 'Release notes') => ({ type: 'doc', name, description: 'Notes.', icon: 'doc', content: '# Notes\n' })

/** Changes an artifact's record on disk (age, references, where it was made). */
function patchRecord(id: string, change: (config: ArtifactConfig) => ArtifactConfig): void {
  const file = artifactPaths(root, id).config
  writeFileSync(file, JSON.stringify(change(JSON.parse(readFileSync(file, 'utf-8')) as ArtifactConfig), null, 2))
}

const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString()

describe('artifacts policy (ART-37)', () => {
  beforeAll(() => {
    savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
  })
  afterAll(() => {
    managed(null)
    setManagedSettingsStateForTests(null)
    if (savedConfig === null) rmSync(configFile, { force: true })
    else writeFileSync(configFile, savedConfig)
  })
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'art37-ws-'))
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configFile, JSON.stringify({
      workspaces: [{ id: WORKSPACE_ID, name: 'ART-37 test', slug: 'art37', rootPath: root, createdAt: 1 }],
      activeWorkspaceId: WORKSPACE_ID,
    }))
    managed(null)
  })
  afterEach(() => {
    managed(null)
    rmSync(root, { recursive: true, force: true })
  })

  it('with artifacts off by the organisation, refuses every write and keeps reading, pinning and deleting open', async () => {
    const call = harness()
    const made = (await call(RPC_CHANNELS.artifacts.CREATE, WORKSPACE_ID, doc())) as ArtifactConfig
    managed({ artifacts: { enabled: false } })
    const off = 'Artifacts are turned off by your organisation.'
    await expect(call(RPC_CHANNELS.artifacts.CREATE, WORKSPACE_ID, doc('Second notes'))).rejects.toThrow(off)
    await expect(call(RPC_CHANNELS.artifacts.UPDATE, WORKSPACE_ID, made.id, { base: 1, content: '# Changed\n' })).rejects.toThrow(off)
    await expect(call(RPC_CHANNELS.artifacts.RENAME, WORKSPACE_ID, made.id, 'Other notes')).rejects.toThrow(off)
    await expect(call(RPC_CHANNELS.artifacts.DUPLICATE, WORKSPACE_ID, made.id)).rejects.toThrow(off)
    await expect(call(RPC_CHANNELS.artifacts.RESTORE_VERSION, WORKSPACE_ID, made.id, 1)).rejects.toThrow(off)
    await expect(call(RPC_CHANNELS.artifacts.SAVE_DRAFT, WORKSPACE_ID, made.id, 1, '# Draft\n')).rejects.toThrow(off)

    expect((await call(RPC_CHANNELS.artifacts.LIST, WORKSPACE_ID)).map((a: ArtifactConfig) => a.id)).toEqual([made.id])
    expect((await call(RPC_CHANNELS.artifacts.GET_VERSION, WORKSPACE_ID, made.id)).content).toBe('# Notes\n')
    expect((await call(RPC_CHANNELS.artifacts.PIN, WORKSPACE_ID, made.id, true)).pinned).toBe(true)
    await call(RPC_CHANNELS.artifacts.DELETE, WORKSPACE_ID, made.id)
    expect(await call(RPC_CHANNELS.artifacts.LIST, WORKSPACE_ID)).toEqual([])
  })

  it('with artifacts off in Settings, says so', async () => {
    const call = harness()
    await call(RPC_CHANNELS.artifacts.SET_SETTINGS, { enabled: false })
    await expect(call(RPC_CHANNELS.artifacts.CREATE, WORKSPACE_ID, doc())).rejects.toThrow('Artifacts are turned off in Settings → Creations.')
    await call(RPC_CHANNELS.artifacts.SET_SETTINGS, { enabled: true })
    expect((await call(RPC_CHANNELS.artifacts.CREATE, WORKSPACE_ID, doc())).name).toBe('Release notes')
  })

  it('a set of rules keeps a creation from going further than it says, for whom it holds (CTL-6)', async () => {
    const [erin, mia] = [harness('erin'), harness('mia')]
    const made = (await mia(RPC_CHANNELS.artifacts.CREATE, WORKSPACE_ID, doc())) as ArtifactConfig
    let most: 'workspace' | 'people' = 'workspace'
    const told: RefusedWork[] = []
    onRefusedWork(one => { told.push(one) })
    setRulesOfSessions(() => null, from => from.includes('person:erin') ? { rules: { sharing: most }, saidBy: { sharing: ['Outside help'] } } : null)
    try {
      const refused = 'The rules do not let you share this so far (set of rules: Outside help).'
      await expect(erin(RPC_CHANNELS.artifacts.SHARE, WORKSPACE_ID, { id: made.id })).rejects.toThrow(refused)
      await expect(erin(RPC_CHANNELS.artifacts.PUBLISH_CLAUDE, WORKSPACE_ID, made.id)).rejects.toThrow(refused)
      await expect(erin(RPC_CHANNELS.pages.PUBLISH_CLAUDE_ARTIFACT, WORKSPACE_ID, 'page')).rejects.toThrow(refused)
      expect((await mia(RPC_CHANNELS.artifacts.SHARE, WORKSPACE_ID, { id: made.id })) as object).toBeDefined()
      // A copy goes to people whom somebody chooses; publishing goes to everybody
      most = 'people'
      expect((await erin(RPC_CHANNELS.artifacts.SHARE, WORKSPACE_ID, { id: made.id })) as object).toBeDefined()
      await expect(erin(RPC_CHANNELS.artifacts.PUBLISH_CLAUDE, WORKSPACE_ID, made.id)).rejects.toThrow(refused)
      // Work inside the workspace goes on
      expect((await erin(RPC_CHANNELS.artifacts.GET_VERSION, WORKSPACE_ID, made.id)).content).toBe('# Notes\n')
      // The administrators read of each of the four tries, and of nothing that was allowed (LST-3)
      expect(told).toEqual(Array.from({ length: 4 }, () => ({ by: 'rules', what: 'sharing', from: expect.arrayContaining(['person:erin']) }) as never))
    } finally {
      setRulesOfSessions(null)
      onRefusedWork(null)
    }
  })

  it('refuses a type the organisation does not allow', async () => {
    const call = harness()
    managed({ artifacts: { allowedTypes: ['doc'] } })
    expect((await call(RPC_CHANNELS.artifacts.CREATE, WORKSPACE_ID, doc())).type).toBe('doc')
    await expect(call(RPC_CHANNELS.artifacts.CREATE, WORKSPACE_ID, { type: 'html', name: 'Status page', description: 'A page.', icon: 'chart', content: '<!doctype html><title>x</title>' }))
      .rejects.toThrow('Your organisation does not allow html artifacts here; the types allowed are doc.')
  })

  it('getPolicy and setSettings: the organisation over the person, locked keys refused', async () => {
    const call = harness()
    managed({ artifacts: { enabled: true, autoCreate: false, export: { formats: ['pdf'] }, retentionDays: 30 } })
    const view = (await call(RPC_CHANNELS.artifacts.GET_POLICY)) as ArtifactsPolicyView
    expect(view.policy).toMatchObject({ enabled: true, autoCreate: false, exportFormats: ['pdf'], retentionDays: 30 })
    expect(view.policy.managed.sort()).toEqual(['autoCreate', 'enabled', 'export.formats', 'retentionDays'])
    expect(view.managedEntries).toEqual([
      { key: 'enabled', value: 'true' },
      { key: 'autoCreate', value: 'false' },
      { key: 'export.formats', value: 'pdf' },
      { key: 'retentionDays', value: '30' },
    ])
    await expect(call(RPC_CHANNELS.artifacts.SET_SETTINGS, { enabled: false })).rejects.toThrow('enabled is set by your organisation.')
    await expect(call(RPC_CHANNELS.artifacts.SET_SETTINGS, { autoCreate: true })).rejects.toThrow('autoCreate is set by your organisation.')
    const narrowed = (await call(RPC_CHANNELS.artifacts.SET_SETTINGS, { capabilities: false, junk: 1 })) as ArtifactsPolicyView
    expect(narrowed.settings.capabilities).toBe(false)
    expect(narrowed.policy.capabilities).toEqual([])
    // The person's value is kept under the managed one
    expect(narrowed.settings.enabled).toBe(true)
  })

  it('retention of 30 days removes an unlinked 40-day-old artifact and keeps a linked one', async () => {
    const call = harness()
    const service = getArtifactService()
    const unlinked = (await call(RPC_CHANNELS.artifacts.CREATE, WORKSPACE_ID, doc('Old notes'))) as ArtifactConfig
    const carded = (await call(RPC_CHANNELS.artifacts.CREATE, WORKSPACE_ID, doc('Shown notes'))) as ArtifactConfig
    const recent = (await call(RPC_CHANNELS.artifacts.CREATE, WORKSPACE_ID, doc('Fresh notes'))) as ArtifactConfig
    const pinned = (await call(RPC_CHANNELS.artifacts.CREATE, WORKSPACE_ID, doc('Pinned notes'))) as ArtifactConfig
    // A chat card in a chat that still exists
    mkdirSync(join(root, 'sessions', 'chat-live'), { recursive: true })
    patchRecord(unlinked.id, c => ({ ...c, updatedAt: daysAgo(40) }))
    patchRecord(carded.id, c => ({ ...c, updatedAt: daysAgo(40), references: { 'chat:chat-live:m1': 1 } }))
    patchRecord(pinned.id, c => ({ ...c, updatedAt: daysAgo(40), pinned: true }))

    // No limit: nothing goes
    expect((await call(RPC_CHANNELS.artifacts.LIST, WORKSPACE_ID)).length).toBe(4)

    managed({ artifacts: { retentionDays: 30 } })
    const ids = (await call(RPC_CHANNELS.artifacts.LIST, WORKSPACE_ID)).map((a: ArtifactConfig) => a.id).sort()
    expect(ids).toEqual([carded.id, recent.id, pinned.id].sort())
    expect(existsSync(artifactPaths(root, unlinked.id).folder)).toBe(false)

    // The card's chat deleted: the next sweep (not within the hour) removes it too
    rmSync(join(root, 'sessions', 'chat-live'), { recursive: true })
    expect(await service.applyRetention({ id: WORKSPACE_ID, rootPath: root }, 30)).toEqual([carded.id])
  })

  it("deleting a project keeps its artifacts marked \"Project deleted\" by default, or deletes them when asked", async () => {
    const call = harness()
    const service = getArtifactService()
    const kept = createProject(root, { name: 'Release' })
    const gone = createProject(root, { name: 'Launch' })
    const inKept = (await call(RPC_CHANNELS.artifacts.CREATE, WORKSPACE_ID, doc('Release notes'))) as ArtifactConfig
    const inGone = (await call(RPC_CHANNELS.artifacts.CREATE, WORKSPACE_ID, doc('Launch notes'))) as ArtifactConfig
    const elsewhere = (await call(RPC_CHANNELS.artifacts.CREATE, WORKSPACE_ID, doc('Other notes'))) as ArtifactConfig
    patchRecord(inKept.id, c => ({ ...c, provenance: { ...c.provenance, projectId: kept.id } }))
    patchRecord(inGone.id, c => ({ ...c, provenance: { ...c.provenance, projectId: gone.id } }))

    await call(RPC_CHANNELS.projects.DELETE, WORKSPACE_ID, kept.slug)
    const marked = await service.get({ id: WORKSPACE_ID, rootPath: root }, inKept.id)
    expect(marked?.projectDeleted?.name).toBe('Release')

    await call(RPC_CHANNELS.projects.DELETE, WORKSPACE_ID, gone.slug, { artifacts: 'delete' })
    expect(await service.get({ id: WORKSPACE_ID, rootPath: root }, inGone.id)).toBeNull()
    expect((await service.get({ id: WORKSPACE_ID, rootPath: root }, elsewhere.id))?.projectDeleted).toBeUndefined()
  })
})
