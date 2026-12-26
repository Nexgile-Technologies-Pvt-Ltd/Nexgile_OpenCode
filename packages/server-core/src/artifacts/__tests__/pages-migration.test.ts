/**
 * ART-10 (#243): pages become html artifacts. The one-time move from pages/ to
 * artifacts/, the page files following their artifact (and back), and the page
 * tools as aliases that make and change html artifacts.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ArtifactChangedEvent, PageConfig } from '@nexgile/core/types'
import {
  __resetPagesMigrationMemo,
  computePageContentDigest,
  createPage,
  loadPageConfig,
  loadPageContent,
  loadWorkspacePages,
  migratePagesToArtifacts,
  PAGES_MIGRATION_MARKER,
  savePageContent,
  buildPageRefreshMatchers,
} from '@nexgile/shared/pages'
import { readArtifactVersion, listArtifactVersions } from '@nexgile/shared/artifacts/store'
import { ArtifactService, type ArtifactWorkspace } from '../service'
import { buildPagesToolCallbacks } from '../../pages/tool-callbacks'
import { buildArtifactToolCallbacks } from '../tool-callbacks'
import { buildScriptEnv, executeScriptAction, type ScriptAction } from '@nexgile/shared/automations'

let workspace: ArtifactWorkspace
let service: ArtifactService
let events: ArtifactChangedEvent[]
let pageChanges: string[]

const STATIC_HTML = '<!doctype html><html><body><h1>Release notes</h1></body></html>'
const INTERACTIVE_HTML = '<!doctype html><html><body><button id="go">Create issue</button><script>1</script></body></html>'
const LIVE_HTML = '<!doctype html><html><body><div id="chart"></div><script>2</script></body></html>'

function writeLegacyPage(slug: string, config: Omit<PageConfig, 'slug'>, html: string | null, extra?: (dir: string) => void): void {
  const dir = join(workspace.rootPath, 'pages', slug)
  mkdirSync(join(dir, 'data'), { recursive: true })
  writeFileSync(join(dir, 'page.json'), JSON.stringify({ ...config, slug }, null, 2))
  if (html !== null) writeFileSync(join(dir, 'index.html'), html)
  extra?.(dir)
}

/** Three pages as the current release keeps them: static, interactive with a grant, live with a schedule and data. */
function seedThreePages(): void {
  const now = Date.UTC(2026, 10, 1)
  writeLegacyPage('release-notes', {
    schemaVersion: 1, id: 'page_aaaa1111', name: 'Release notes', description: 'Notes for the release.', kind: 'static',
    contentDigest: computePageContentDigest(STATIC_HTML), createdAt: now, updatedAt: now,
    claudeArtifact: { url: 'https://claude.ai/artifact/abc123', artifactId: 'abc123', publishedContentDigest: computePageContentDigest(STATIC_HTML), publishedAt: now, updatedAt: now },
  }, STATIC_HTML, (dir) => writeFileSync(join(dir, 'thumbnail.jpg'), 'JPEG'))
  writeLegacyPage('issue-maker', {
    schemaVersion: 1, id: 'page_bbbb2222', name: 'Issue maker', kind: 'interactive', projectId: 'proj-1',
    contentDigest: computePageContentDigest(INTERACTIVE_HTML), createdAt: now, updatedAt: now,
    grants: [{ id: 'grant_1a2b3c4d', description: 'Create an issue', action: { kind: 'api', sourceSlug: 'github', method: 'POST', pathPattern: '/repos/.*/issues' }, contentDigest: computePageContentDigest(INTERACTIVE_HTML), createdAt: now, expiresAt: now + 30 * 86_400_000 }],
  }, INTERACTIVE_HTML)
  writeLegacyPage('build-health', {
    schemaVersion: 1, id: 'page_cccc3333', name: 'Build health', description: 'Live build status.', kind: 'live',
    contentDigest: computePageContentDigest(LIVE_HTML), createdAt: now, updatedAt: now,
    refresh: { cron: '*/5 * * * *', script: 'scripts/build-health.ts', runtime: 'bun' },
  }, LIVE_HTML, (dir) => {
    writeFileSync(join(dir, 'data', 'snapshot.json'), JSON.stringify({ generatedAt: 1, kv: { status: 'green' }, series: {} }))
    writeFileSync(join(dir, 'data', 'store.sqlite'), 'SQLITE')
  })
}

beforeEach(() => {
  __resetPagesMigrationMemo()
  workspace = { id: 'ws-1', rootPath: mkdtempSync(join(tmpdir(), 'pages-migration-')) }
  service = new ArtifactService()
  events = []
  pageChanges = []
  service.onChanged((_ws, event) => events.push(event))
  service.onPageChanged((_ws, slug) => pageChanges.push(slug))
})

afterEach(() => {
  rmSync(workspace.rootPath, { recursive: true, force: true })
})

describe('the move from pages/ to artifacts/', () => {
  it('makes three html artifacts with the same ids, names, content, grants, schedule and data', async () => {
    seedThreePages()
    const legacyBefore = readFileSync(join(workspace.rootPath, 'pages', 'issue-maker', 'page.json'), 'utf-8')
    const result = migratePagesToArtifacts(workspace.rootPath, () => {})
    expect(result.migrated.sort()).toEqual(['build-health', 'issue-maker', 'release-notes'])
    expect(result.skipped).toEqual([])

    const artifacts = await service.list(workspace)
    expect(artifacts.map((a) => [a.id, a.type, a.name, a.currentVersion]).sort()).toEqual([
      ['build-health', 'html', 'Build health', 1],
      ['issue-maker', 'html', 'Issue maker', 1],
      ['release-notes', 'html', 'Release notes', 1],
    ])
    const maker = artifacts.find((a) => a.id === 'issue-maker')!
    expect(maker.provenance).toMatchObject({ place: 'chat', createdBy: 'agent', sessionId: '', projectId: 'proj-1' })
    expect(maker.description).toBe('The "Issue maker" page.')
    expect(artifacts.find((a) => a.id === 'build-health')!.icon).toBe('chart')

    for (const [slug, html] of [['release-notes', STATIC_HTML], ['issue-maker', INTERACTIVE_HTML], ['build-health', LIVE_HTML]] as const) {
      const v1 = await readArtifactVersion(workspace.rootPath, slug, 1)
      expect(v1.content).toBe(html)
      expect(loadPageContent(workspace.rootPath, slug)).toBe(html)
    }

    // The page itself, read through the pages API, is the same page, now in the artifact's folder.
    const pages = loadWorkspacePages(workspace.rootPath)
    expect(pages.map((p) => p.config.id).sort()).toEqual(['page_aaaa1111', 'page_bbbb2222', 'page_cccc3333'])
    expect(pages.every((p) => p.folderPath.startsWith(join(workspace.rootPath, 'artifacts')))).toBe(true)
    expect(loadPageConfig(workspace.rootPath, 'issue-maker')!.grants![0]!.id).toBe('grant_1a2b3c4d')
    expect(loadPageConfig(workspace.rootPath, 'release-notes')!.claudeArtifact!.url).toBe('https://claude.ai/artifact/abc123')
    expect(readFileSync(join(workspace.rootPath, 'artifacts', 'release-notes', 'thumbnail.jpg'), 'utf-8')).toBe('JPEG')
    expect(JSON.parse(readFileSync(join(workspace.rootPath, 'artifacts', 'build-health', 'data', 'snapshot.json'), 'utf-8')).kv.status).toBe('green')
    expect(existsSync(join(workspace.rootPath, 'artifacts', 'build-health', 'data', 'store.sqlite'))).toBe(true)

    // The refresh schedule is still there for the scheduler.
    const matchers = buildPageRefreshMatchers(workspace.rootPath)
    expect(matchers.map((m) => m.cron)).toEqual(['*/5 * * * *'])

    // pages/ is left as it was, plus the marker.
    expect(readFileSync(join(workspace.rootPath, 'pages', 'issue-maker', 'page.json'), 'utf-8')).toBe(legacyBefore)
    expect(JSON.parse(readFileSync(join(workspace.rootPath, 'pages', PAGES_MIGRATION_MARKER), 'utf-8')).migrated).toHaveLength(3)
  })

  it('the refresh schedule runs after the move and writes to the artifact\'s data', async () => {
    seedThreePages()
    mkdirSync(join(workspace.rootPath, 'scripts'), { recursive: true })
    writeFileSync(join(workspace.rootPath, 'scripts', 'build-health.ts'), [
      "import { writeFileSync } from 'node:fs'",
      "import { join } from 'node:path'",
      "writeFileSync(join(process.env.NEXGILE_PAGE_DATA_DIR!, 'snapshot.json'), JSON.stringify({ generatedAt: 2, kv: { status: 'red' }, series: {} }))",
      "console.log(process.env.NEXGILE_PAGE_DIR)",
    ].join('\n'))
    migratePagesToArtifacts(workspace.rootPath, () => {})

    const [matcher] = buildPageRefreshMatchers(workspace.rootPath)
    const action = matcher!.actions[0] as ScriptAction
    const env = buildScriptEnv('SchedulerTick', { workspaceId: workspace.id, timestamp: Date.now(), localTime: '10:00', utcTime: 't' } as never, { workspaceRootPath: workspace.rootPath, page: action.page })
    const result = await executeScriptAction(action, { workspaceRootPath: workspace.rootPath, env })
    expect(result.success).toBe(true)
    expect(result.stdout.trim()).toBe(join(workspace.rootPath, 'artifacts', 'build-health'))

    const artifactData = join(workspace.rootPath, 'artifacts', 'build-health', 'data', 'snapshot.json')
    expect(JSON.parse(readFileSync(artifactData, 'utf-8')).kv.status).toBe('red')
    expect(loadPageConfig(workspace.rootPath, 'build-health')!.lastRefresh!.ok).toBe(true)
    // The old folder is not written.
    expect(JSON.parse(readFileSync(join(workspace.rootPath, 'pages', 'build-health', 'data', 'snapshot.json'), 'utf-8')).kv.status).toBe('green')
  }, 30_000)

  it('running it twice changes nothing the second time', () => {
    seedThreePages()
    migratePagesToArtifacts(workspace.rootPath, () => {})
    const snapshot = () => readdirSync(join(workspace.rootPath, 'artifacts'), { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => { const p = join(e.parentPath, e.name); return `${p}:${statSync(p).mtimeMs}:${readFileSync(p, 'utf-8').length}` })
      .sort()
    const before = snapshot()
    const again = migratePagesToArtifacts(workspace.rootPath, () => {})
    expect(again).toEqual({ alreadyDone: true, migrated: [], skipped: [] })
    expect(snapshot()).toEqual(before)
  })

  it('skips a page with a corrupt page.json with a logged reason, and moves the others', () => {
    seedThreePages()
    mkdirSync(join(workspace.rootPath, 'pages', 'broken'), { recursive: true })
    writeFileSync(join(workspace.rootPath, 'pages', 'broken', 'page.json'), '{ not json')
    writeFileSync(join(workspace.rootPath, 'pages', 'broken', 'index.html'), '<p>x</p>')
    const logged: string[] = []
    const result = migratePagesToArtifacts(workspace.rootPath, (m) => logged.push(m))
    expect(result.migrated).toHaveLength(3)
    expect(result.skipped).toHaveLength(1)
    expect(result.skipped[0]!.slug).toBe('broken')
    expect(result.skipped[0]!.reason).toContain('page.json is not valid JSON')
    expect(logged.some((m) => m.startsWith('skipped page "broken": page.json is not valid JSON'))).toBe(true)
    expect(existsSync(join(workspace.rootPath, 'artifacts', 'broken'))).toBe(false)
    expect(JSON.parse(readFileSync(join(workspace.rootPath, 'pages', PAGES_MIGRATION_MARKER), 'utf-8')).skipped[0].slug).toBe('broken')
  })

  it('runs by itself the first time anything reads the workspace\'s pages', () => {
    seedThreePages()
    expect(loadWorkspacePages(workspace.rootPath)).toHaveLength(3)
    expect(existsSync(join(workspace.rootPath, 'pages', PAGES_MIGRATION_MARKER))).toBe(true)
  })
})

describe('a page and its artifact follow each other', () => {
  it('an artifact update rewrites the page\'s index.html and digest; a restore too', async () => {
    seedThreePages()
    migratePagesToArtifacts(workspace.rootPath, () => {})
    const next = STATIC_HTML.replace('Release notes', 'Release notes 2')
    await service.update(workspace, 'release-notes', { base: 1, content: next, changeNote: 'Title' }, { kind: 'user' })
    expect(loadPageContent(workspace.rootPath, 'release-notes')).toBe(next)
    expect(loadPageConfig(workspace.rootPath, 'release-notes')!.contentDigest).toBe(computePageContentDigest(next))
    expect(pageChanges).toEqual(['release-notes'])
    await service.restoreVersion(workspace, 'release-notes', 1)
    expect(loadPageContent(workspace.rootPath, 'release-notes')).toBe(STATIC_HTML)
    // The claude.ai pointer stays on the page.
    expect(loadPageConfig(workspace.rootPath, 'release-notes')!.claudeArtifact!.url).toBe('https://claude.ai/artifact/abc123')
  })

  it('a page content change writes the artifact\'s next version; a rename follows', async () => {
    const page = createPage(workspace.rootPath, { name: 'Ops board', kind: 'interactive', content: '<p>one</p>' })
    await service.syncPage(workspace, page.slug)
    expect(events.at(-1)).toMatchObject({ id: page.slug, version: 1, change: 'created' })
    savePageContent(workspace.rootPath, page.slug, '<p>two</p>')
    const synced = await service.syncPage(workspace, page.slug)
    expect(synced!.currentVersion).toBe(2)
    expect((await readArtifactVersion(workspace.rootPath, page.slug)).content).toBe('<p>two</p>')
    await service.rename(workspace, page.slug, 'Ops board two')
    expect(loadPageConfig(workspace.rootPath, page.slug)!.name).toBe('Ops board two')
    // Nothing changed since: no new version.
    await service.syncPage(workspace, page.slug)
    expect((await listArtifactVersions(workspace.rootPath, page.slug)).length).toBe(2)
  })

  it('deleting the artifact deletes the page', async () => {
    const page = createPage(workspace.rootPath, { name: 'Short lived', content: '<p>x</p>' })
    await service.syncPage(workspace, page.slug)
    await service.delete(workspace, page.slug)
    expect(loadPageConfig(workspace.rootPath, page.slug)).toBeNull()
    expect(pageChanges).toContain(page.slug)
  })
})

// Found by hand (#1122): the agent made "Shop file counter" with create_artifact, as its guide says to. Nobody
// answered the page's request to run its script: no question to the person, and a button that did nothing
describe('an html artifact whose code asks the app for something is a page', () => {
  const ASKS = `<!doctype html><button>Count</button><script>parent.postMessage({ protocol: 'craft-pages/v1', type: 'ready' }, '*')</script>`
  const AGENT = { kind: 'agent' as const, facts: { sessionId: 'chat-1' } }
  const make = (content: string, more: Partial<Parameters<ArtifactService['create']>[1]> = {}) =>
    service.create(workspace, { type: 'html', name: 'Shop file counter', description: 'Counts files.', icon: 'folder', content, ...more }, AGENT)

  it('gets its page record when it is made, and follows it from then on', async () => {
    const { config } = await make(ASKS)
    // Live: the data written to it later reaches the views that are open
    expect(loadPageConfig(workspace.rootPath, config.id)).toMatchObject({ slug: config.id, name: 'Shop file counter', description: 'Counts files.', kind: 'live', contentDigest: computePageContentDigest(ASKS) })
    expect(pageChanges).toContain(config.id)
    await service.update(workspace, config.id, { base: 1, content: `${ASKS}<p>v2</p>`, changeNote: 'More' }, AGENT)
    expect(loadPageContent(workspace.rootPath, config.id)).toBe(`${ASKS}<p>v2</p>`)
    // One record for both: listing makes no second artifact of it
    expect((await service.list(workspace)).map((a) => a.id)).toEqual([config.id])
    const copy = await service.duplicate(workspace, config.id)
    expect(loadPageConfig(workspace.rootPath, copy.id)?.grants).toBeUndefined()
    expect(loadPageContent(workspace.rootPath, copy.id)).toBe(`${ASKS}<p>v2</p>`)
  })

  it('gets it with the version that first asks', async () => {
    const { config } = await make(STATIC_HTML)
    expect(loadPageConfig(workspace.rootPath, config.id)).toBeNull()
    await service.update(workspace, config.id, { base: 1, content: ASKS, changeNote: 'Live' }, AGENT)
    expect(loadPageConfig(workspace.rootPath, config.id)?.contentDigest).toBe(computePageContentDigest(ASKS))
  })

  it('one that somebody sent here, and a doc that writes about the protocol, stay as they are', async () => {
    const sent = await make(ASKS, { origin: 'imported' })
    const doc = await make('# craft-pages/v1\n', { type: 'doc' })
    expect(loadPageConfig(workspace.rootPath, sent.config.id)).toBeNull()
    expect(loadPageConfig(workspace.rootPath, doc.config.id)).toBeNull()
  })
})

describe('the page tools are aliases that make and change html artifacts', () => {
  function pageTools() {
    return buildPagesToolCallbacks({
      workspaceId: workspace.id,
      workspaceRootPath: workspace.rootPath,
      artifactService: service,
      artifactFacts: () => ({ sessionId: 'chat-7', turnId: 'msg-3' }),
    })
  }

  it('create_page makes an html artifact with the session\'s provenance; update_page writes v2', async () => {
    const tools = pageTools()
    const created = await tools.createPage({ name: 'Team metrics', description: 'Weekly team metrics.', kind: 'live', content: '<p>v1</p>' })
    const artifact = await service.get(workspace, created.slug)
    expect(artifact).toMatchObject({ type: 'html', name: 'Team metrics', currentVersion: 1 })
    expect(artifact!.provenance).toMatchObject({ sessionId: 'chat-7', turnId: 'msg-3', place: 'chat', createdBy: 'agent' })
    expect(events.at(-1)).toMatchObject({ id: created.slug, change: 'created' })

    await tools.updatePage(created.slug, { content: '<p>v2</p>' })
    expect((await service.get(workspace, created.slug))!.currentVersion).toBe(2)
    expect(events.at(-1)).toMatchObject({ id: created.slug, version: 2, change: 'updated' })
  })

  it('write_page_data writes the artifact\'s data store and tells open views; delete_page deletes the artifact', async () => {
    const tools = pageTools()
    const created = await tools.createPage({ name: 'Live numbers', kind: 'live', content: '<p>n</p>' })
    const written = await tools.writePageData(created.slug, { set: { status: 'green' }, appendSeries: { builds: [{ t: 1, v: 3 }] } })
    expect(written.kvCount).toBe(1)
    expect(JSON.parse(readFileSync(join(workspace.rootPath, 'artifacts', created.slug, 'data', 'snapshot.json'), 'utf-8')).kv.status).toBe('green')
    expect(events.at(-1)).toMatchObject({ id: created.slug, change: 'data' })

    await tools.deletePage(created.slug)
    expect(await service.get(workspace, created.slug)).toBeNull()
    expect(events.at(-1)).toMatchObject({ id: created.slug, change: 'deleted' })
  })

  it('write_artifact_data on a page\'s artifact records the write on the page, as write_page_data does', async () => {
    const page = createPage(workspace.rootPath, { name: 'Data page', kind: 'live', content: '<p>d</p>' })
    await service.syncPage(workspace, page.slug)
    const written: string[] = []
    const artifacts = buildArtifactToolCallbacks({
      workspace,
      facts: () => ({ sessionId: 's' }),
      workingDirectory: () => workspace.rootPath,
      isAttended: () => true,
      confirm: async () => true,
      service,
      onPageDataWritten: (slug) => written.push(slug),
    })
    const result = await artifacts.writeData(page.slug, { set: { a: 1 } })
    expect(result.kvCount).toBe(1)
    expect(loadPageConfig(workspace.rootPath, page.slug)!.lastRefresh?.ok).toBe(true)
    expect(written).toEqual([page.slug])
  })
})
