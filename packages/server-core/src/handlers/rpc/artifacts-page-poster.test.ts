import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { createPage, loadPageContent } from '@nexgile/shared/pages'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { notifyPagePoster, registerArtifactsHandlers } from './artifacts'
import { getArtifactService } from '../../artifacts/service'

// ART-28 (#261, 261.3): a page's picture is the page thumbnailer's. A new version of the page asks for one at once,
// and the gallery's cards hear when it is there (#1795).

const WORKSPACE_ID = 'ws-page-poster-test'
const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null
let root: string

function harness() {
  /** Each poster asked for, with the content it would draw. */
  const posters: Array<[slug: string, content: string | null]> = []
  const pushed: Array<{ channel: string; args: unknown[] }> = []
  const server: RpcServer = {
    handle() {},
    push(channel, _target, ...args) { pushed.push({ channel, args }) },
    async invokeClient() { return undefined },
    hasClientCapability() { return false },
    findClientsWithCapability() { return [] },
  }
  const noop = () => {}
  registerArtifactsHandlers(server, {
    sessionManager: {
      getArtifactSessionFacts: () => null,
      notifyConfigFileChange: noop,
      enqueuePageThumbnail: (_workspaceId: string, workspaceRootPath: string, slug: string) => { if (workspaceRootPath === root) posters.push([slug, loadPageContent(root, slug)]) },
    } as unknown as HandlerDeps['sessionManager'],
    oauthFlowStore: {} as HandlerDeps['oauthFlowStore'],
    platform: {
      appRootPath: '/', resourcesPath: '/', isPackaged: false, appVersion: '0.0.0-test', isDebugMode: true,
      logger: { info: noop, warn: noop, error: noop, debug: noop },
      imageProcessor: { getMetadata: async () => null, process: async () => Buffer.from('') },
    },
  } as HandlerDeps)
  return { posters, pushed }
}

describe("the poster of a page the agent made", () => {
  beforeAll(() => { savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null })
  afterAll(() => {
    if (savedConfig === null) rmSync(configFile, { force: true })
    else writeFileSync(configFile, savedConfig)
  })
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'page-poster-ws-'))
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configFile, JSON.stringify({
      workspaces: [{ id: WORKSPACE_ID, name: 'Posters', slug: 'posters', rootPath: root, createdAt: 1 }],
      activeWorkspaceId: WORKSPACE_ID,
    }))
  })
  afterEach(() => { rmSync(root, { recursive: true, force: true }) })

  it('is asked for with each new version, not first when somebody opens Creations', async () => {
    const service = getArtifactService()
    const workspace = { id: WORKSPACE_ID, rootPath: root }
    const page = createPage(root, { name: 'Package updates', content: '<!doctype html><p>One</p>' })
    await service.syncPage(workspace, page.slug)
    const { posters } = harness()

    await service.update(workspace, page.slug, { base: 1, content: '<!doctype html><p>Two</p>' }, { kind: 'user' })
    expect(posters).toEqual([[page.slug, '<!doctype html><p>Two</p>']])

    // A doc has no picture: its card shows its words
    posters.length = 0
    await service.create(workspace, { type: 'doc', name: 'Release notes', description: 'Notes.', icon: 'doc', content: '# Notes' }, { kind: 'user' })
    expect(posters).toEqual([])
  })

  it('tells the cards of the gallery when it is drawn, and nobody when the page is gone', async () => {
    const service = getArtifactService()
    const workspace = { id: WORKSPACE_ID, rootPath: root }
    const page = createPage(root, { name: 'Package updates', content: '<!doctype html><p>One</p>' })
    await service.syncPage(workspace, page.slug)
    const { pushed } = harness()

    await notifyPagePoster({ workspaceId: WORKSPACE_ID, workspaceRootPath: root, slug: page.slug })
    expect(pushed).toContainEqual({ channel: RPC_CHANNELS.artifacts.THUMBNAIL_CHANGED, args: [WORKSPACE_ID, { id: page.slug, version: 1 }] })

    pushed.length = 0
    await notifyPagePoster({ workspaceId: WORKSPACE_ID, workspaceRootPath: root, slug: 'gone-page' })
    expect(pushed).toEqual([])
  })
})
