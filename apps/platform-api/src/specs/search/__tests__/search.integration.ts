/**
 * SPC-14's search on PostgreSQL (M2): the route `specs.search.query` and the MCP tool `search_specs` over chunks the
 * M1 indexer wrote from real changes (SPC-02's co-editing service through a real Bun server and a person's provider,
 * SPC-04's suggestions, SPC-05's threads, SPC-10's items). The issue's acceptance criteria 1 to 5 and 9 to 13 at the
 * service level: a typed word found within 5 s under its heading and marked, stemming and phrases, an item key first,
 * the filters, who finds what (a project the person cannot view, a removed member, another organisation), a pending
 * suggestion not found until accepted, the MCP tool equal to the route, the request rules and limits, hostile
 * queries, the 3 s timeout; and the issue's timing, a p95 under 300 ms over 100 searches with 200,000 chunks in one
 * organisation, with the plan's GIN index. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import type { SpecsSearchPage, SpecsSearchResult } from '@nexgile/platform-client'
import { createCollabProvider, yjsAdapter, type CollabProvider, type CollabSocket, type CollabTicket, type SpecDocumentKind } from '@nexgile/spec-editor'
import { cpus } from 'node:os'
import * as Y from 'yjs'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { addMember, BASE, createOrg, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import type { SpecsCollabConfig } from '../../../config.ts'
import { FlagService } from '../../../flags/flags.ts'
import { changeFlag, dbFlagSource } from '../../../flags/store.ts'
import { MemoryRateLimitStore, scaledRateLimitStore } from '../../../http/middleware/rate-limit.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { createCapturingLogger, createLogger } from '../../../observability/logger.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../../server.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../activity.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, type SpecsContext } from '../../store.ts'
import { SEARCH_HANDLER, startSearchIndex } from '../index.ts'
import { SOME_OF_THE_WORDS } from '../../../mcp/tools/search-specs.ts'
import { searchTestHooks } from '../routes.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
/** The app of most tests: a real server for the co-editing sockets, and limits 100 times the stated ones. */
let app: WorldApp
let servers: RunningServers
let collab: CollabService
let A = ''
let B = ''
let wsBase = ''
let sctx: SpecsContext
let queue: JobQueue
let owner: Person
let stopIndex: () => void
const ORIGIN = new URL(BASE).origin
const registry = new JobRegistry()
const quiet = createLogger({ env: 'test', version: 'test', level: 'fatal', format: 'json', write: () => {} })
const KIND = specsActivityJobKind(SEARCH_HANDLER)
const machine = `${cpus()[0]?.model ?? 'unknown CPU'}, ${cpus().length} cores`
const providers: CollabProvider[] = []
/** Made-up words the tests search for (afterAll: none is in a log line). */
const secretWords: string[] = []
const secret = (word: string) => {
  secretWords.push(word)
  return word
}

/** The production debounce of materialization (2 s, at most 10 s): what a person typing waits for. */
const config = (): SpecsCollabConfig => ({ ...app.config.specsCollab, allowedOrigins: [ORIGIN], groupCommitMs: 20, roomUnloadMs: 200 })

beforeAll(async () => {
  // the tool answers as the route of this file with the switch off; with it on it finds what the page of all kinds finds (everywhere/__tests__/agent.integration.ts)
  w = await orgsWorld({ closed: ['specs.full_depth'] })
  c = await twoOrgs(w, 'srq')
  A = c.orgA.id
  B = c.orgB.id
  owner = c.members.A.owner
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  stopIndex = startSearchIndex({ db: w.t.db, logger: quiet })
  registerSpecsActivityJobs(registry)
  app = w.app({
    config: { port: 0, internalPort: 0 },
    deps: { rateLimitStore: scaledRateLimitStore(new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now }), 100) },
  })
  const webSockets = new WebSocketRouteRegistry()
  collab = await startCollab({ db: w.t.db, config: config(), logger: app.deps.logger, authenticator: app.deps.authenticator, audit: app.deps.auditSink, now: () => w.clock.now, webSockets, flags: w.deps.flags })
  servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  wsBase = `ws://127.0.0.1:${servers.public.port}`
}, 120_000)

afterAll(async () => {
  for (const p of providers) p.destroy()
  stopIndex?.()
  await collab?.close()
  servers?.forceClose()
  // PLT-01 never logs a query string; the search never logs its words either
  const logs = [...(app?.lines ?? []), ...(w?.lines ?? [])].join('\n')
  for (const word of secretWords) expect(logs.includes(word)).toBe(false)
  await w?.close()
})

beforeEach(() => {
  searchTestHooks.sleepSeconds = 0
})

let n = 0

interface Made {
  projectId: string
  key: string
  specId: string
  specSlug: string
  docs: Record<string, string>
}

/** A project of `orgId` with one spec (requirements first), made by `by` (the organisation's owner). */
async function aProject(options: { orgId?: string; by?: Person; visibility?: 'private' | 'organisation'; spec?: string } = {}): Promise<Made> {
  const by = options.by ?? owner
  const actor = { userId: by.userId, source: 'person' as const }
  const key = `SQ${(++n).toString(36).toUpperCase()}${Date.now().toString(36).slice(-2).toUpperCase()}`.replace(/[^A-Z0-9]/g, 'X').slice(0, 6)
  return w.t.db.withOrg(
    options.orgId ?? A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: `Search ${key}`, key, description: 'SPC-14', visibility: options.visibility ?? 'private' })
      const { spec, documents } = await createSpec(tx, sctx, actor, project.id, { name: options.spec ?? 'Sign in', type: 'feature', flow: 'requirements-first' })
      return { projectId: project.id, key, specId: spec.id, specSlug: spec.slug, docs: Object.fromEntries(documents.map((d) => [d.kind, d.id])) }
    },
    { userId: by.userId },
  )
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
async function until<T>(check: () => Promise<T | null | undefined | false>, what: string, ms = 10_000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const out = await check()
    if (out) return out
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await tick(25)
  }
}

/** Writes a document as a server change (stored, materialized at once); waits until its chunks hold `marker`. */
async function writeDoc(orgId: string, documentId: string, markdown: string, marker: string, by: Person = owner): Promise<void> {
  await applyServerChange(orgId, documentId, { kind: 'api', actorUserId: by.userId, ref: 'search-test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'search-test'))
  await until(async () => {
    const rows = (await w.t.admin`select 1 from spec_search_chunks where document_id = ${documentId} and object_type = 'document' and strpos(text, ${marker}) > 0 limit 1`) as unknown[]
    return rows.length > 0
  }, `the chunks of ${documentId} with "${marker}"`)
}

/** Claims the queued activity jobs (comments, items) and runs them as the worker would. */
async function runActivityJobs(): Promise<void> {
  const def = registry.get(KIND)!
  const { logger } = createCapturingLogger({ env: 'test', version: 'test' })
  for (const job of await queue.claim('search-test', [KIND], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind: KIND, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() }
    await def.handler(job.payload, ctx)
    await queue.complete(job.id, 'search-test')
  }
}

type Who = Pick<Person, 'cookie' | 'csrfToken'> | null

/** GET the search route of `orgId` (A by default) as `who`. */
function search(who: Who, q: string, extra: Record<string, string> = {}, options: { orgId?: string; via?: WorldApp; headers?: Record<string, string> } = {}) {
  const params = new URLSearchParams({ q, ...extra })
  return (options.via ?? app).call(who, 'GET', `/api/v1/orgs/${options.orgId ?? A}/specs-search?${params}`, undefined, options.headers)
}

/** The page of a search that must answer 200. */
async function found(who: Who, q: string, extra: Record<string, string> = {}, options: { orgId?: string } = {}): Promise<SpecsSearchPage> {
  const res = await search(who, q, extra, options)
  if (res.status !== 200) throw new Error(`search "${q}" answered ${res.status} ${res.text}`)
  return res.body as SpecsSearchPage
}

const marked = (r: SpecsSearchResult) => r.snippet.marks.map(([a, b]) => r.snippet.text.slice(a, b))

const REQUIREMENTS = `# Requirements: Sign in

## Requirement 1: Passwords

**User Story:** As a member, I want to sign in with a password, so that my work is mine.

### Acceptance Criteria

1. WHEN the password is wrong THEN THE SYSTEM SHALL say so without saying which part was wrong.

## Requirement 2

**User Story:** As an admin, I want repeated failures to stop, so that guessing does not work.

### Acceptance Criteria

1. WHEN five sign-ins fail in a row THEN THE SYSTEM SHALL lock the account for 15 minutes.

## Requirement 3: Unlocking

**User Story:** As a member, I want to know when I can try again.

### Acceptance Criteria

1. WHEN an admin unlocks it THEN THE SYSTEM SHALL lock the account no longer and email the member.
`

// ---- AC1: typed, found ------------------------------------------------------------------------------------------

async function ticketFor(who: Person, documentId: string): Promise<CollabTicket> {
  const res = await app.call(who, 'POST', `/api/v1/orgs/${A}/documents/${documentId}/collab-ticket`)
  if (res.status !== 201) throw new Error(`ticket ${res.status}`)
  return res.body
}

/** A person's editor connection (SPC-02's provider over a real socket, no offline copy). */
function connectEditor(who: Person, documentId: string, kind: SpecDocumentKind): CollabProvider {
  const provider = createCollabProvider({
    documentId,
    doc: new Y.Doc(),
    kind,
    getTicket: () => ticketFor(who, documentId),
    createSocket: (url) => new WebSocket(url.replace('ws://localhost:8080', wsBase), { headers: { origin: ORIGIN, cookie: who.cookie } } as unknown as string[]) as unknown as CollabSocket,
    backoff: { minMs: 50, maxMs: 200 },
  })
  providers.push(provider)
  return provider
}

describe('typed in the editor (AC1)', () => {
  test('"lockout" typed under Requirement 2 is found within 5 s, with its heading path and the word marked', async () => {
    const m = await aProject()
    await writeDoc(A, m.docs.requirements!, REQUIREMENTS, 'lock the account for 15 minutes')
    expect((await found(owner, 'lockout', { projectId: m.projectId })).items).toEqual([])
    const editor = connectEditor(owner, m.docs.requirements!, 'requirements')
    await until(async () => editor.status() === 'synced', 'the editor synced')
    const doc = editor.doc()
    const before = yjsAdapter.toMarkdown(doc, 'requirements')
    expect(before).toContain('lock the account for 15 minutes.')
    const line = '1. WHEN five sign-ins fail in a row THEN THE SYSTEM SHALL lock the account for 15 minutes.'
    const typedAt = performance.now()
    yjsAdapter.applyMarkdown(doc, before.replace(line, `${line}\n2. WHEN the lockout ends THEN THE SYSTEM SHALL record it in the audit trail.`), 'requirements', 'editor')
    const page = await until(async () => {
      const p = await found(owner, 'lockout', { projectId: m.projectId })
      return p.items.length > 0 ? p : null
    }, 'the typed word in search', 10_000)
    const ms = performance.now() - typedAt
    console.log(`[spc-14] typed to found: ${ms.toFixed(0)} ms (materialization debounce ${config().materializeDebounceMs} ms; ${machine})`)
    expect(ms).toBeLessThan(5000)
    const [hit] = page.items
    expect(hit).toMatchObject({ objectType: 'document', documentKind: 'requirements', specSlug: m.specSlug, specTitle: 'Sign in', projectKey: m.key, headingPath: 'Requirement 2 > Acceptance Criteria', title: 'Requirements' })
    expect(marked(hit!)).toEqual(['lockout'])
    expect(hit!.url).toMatch(new RegExp(`^/o/[^/]+/specs/${m.key}/s/${m.specSlug}/requirements\\?block=\\d+$`))
    editor.destroy()
  })
})

// ---- AC2, AC3: words, keys, filters ------------------------------------------------------------------------------

describe('words and filters (AC2, AC3)', () => {
  let m: Made
  let keys: string[] = []

  beforeAll(async () => {
    m = await aProject()
    await writeDoc(A, m.docs.requirements!, REQUIREMENTS, 'email the member')
  })

  test('"locked" finds "lock the account" (stemmed); a phrase with -email leaves out the section that says email', async () => {
    const stemmed = await found(owner, 'locked', { projectId: m.projectId })
    expect(stemmed.items.map((r) => r.headingPath).sort()).toEqual(['Requirement 2 > Acceptance Criteria', 'Requirement 3: Unlocking > Acceptance Criteria'])
    expect(stemmed.items.every((r) => marked(r).every((word) => /^lock/i.test(word)))).toBe(true)
    const phrase = await found(owner, '"lock the account" -email', { projectId: m.projectId })
    expect(phrase.items.map((r) => r.headingPath)).toEqual(['Requirement 2 > Acceptance Criteria'])
    // the heading path is searched too: the sections under "Requirement 3: Unlocking", and only they
    const heading = await found(owner, 'unlocking', { projectId: m.projectId })
    expect(heading.items.length).toBeGreaterThan(0)
    expect(heading.items.every((r) => r.headingPath?.startsWith('Requirement 3: Unlocking'))).toBe(true)
  })

  test('an item key goes first, above chunks that repeat it; NEX-1 does not find NEX-12', async () => {
    for (let i = 1; i <= 12; i++) {
      const made = await app.call(owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${m.projectId}/work-items`, { title: `Throttle step ${i}`, specId: m.specId })
      expect(made.status).toBe(201)
      keys.push(made.body.key)
    }
    const twelve = keys[11]!
    expect(twelve).toBe(`${m.key}-12`)
    await writeDoc(A, m.docs.design!, `# Design: Sign in\n\n## Throttling\n\nSee ${twelve}. ${twelve} and ${twelve} again: ${twelve} decides the throttle.\n`, 'decides the throttle')
    const thread = await app.call(owner, 'POST', `/api/v1/orgs/${A}/documents/${m.docs.design}/comment-threads`, { anchor: { type: 'document' }, body: `${twelve} ${twelve} ${twelve}` })
    expect(thread.status).toBe(201)
    await runActivityJobs()
    const page = await found(owner, twelve.toLowerCase(), { projectId: m.projectId })
    expect(page.items[0]).toMatchObject({ objectType: 'work_item', anchor: { key: twelve }, title: 'Throttle step 12', url: expect.stringMatching(new RegExp(`/specs/${m.key}/items/${twelve}$`)) })
    expect(page.items.map((r) => r.objectType)).toEqual(expect.arrayContaining(['document', 'comment']))
    const one = await found(owner, `${m.key}-1`, { projectId: m.projectId })
    expect(one.items[0]).toMatchObject({ objectType: 'work_item', anchor: { key: `${m.key}-1` } })
    expect(one.items.some((r) => r.anchor.key === twelve)).toBe(false)
  })

  test('a key typed without its hyphen: the item first, then what holds the two words, since they can be a name too ("Tax 2027")', async () => {
    await writeDoc(A, m.docs.design!, `# Design: Sign in\n\n## Throttling\n\nSee ${keys[11]}, which decides the throttle.\n\n## Forms\n\nThe form ${m.key} 3 is sent in May, the form ${m.key} 2027 in June.\n`, 'is sent in May')
    const types = async (q: string) => (await found(owner, q)).items.map((r) => r.objectType)
    for (const q of [`${m.key} 3`, `${m.key.toLowerCase()} 3`]) expect((await found(owner, q)).items[0]).toMatchObject({ objectType: 'work_item', anchor: { key: `${m.key}-3` } })
    expect(await types(`${m.key} 3`)).toContain('document')
    // no item has these numbers: the words alone
    expect(await types(`${m.key} 2027`)).toEqual(['document'])
    expect(await types(`${m.key} 2028`)).toEqual([])
  })

  test('in:comments is:open lockout: only open threads; is:resolved the resolved one; in:documents no comment', async () => {
    const open = await app.call(owner, 'POST', `/api/v1/orgs/${A}/documents/${m.docs.requirements}/comment-threads`, { anchor: { type: 'document' }, body: 'The lockout stays at 15 minutes' })
    const closed = await app.call(owner, 'POST', `/api/v1/orgs/${A}/documents/${m.docs.requirements}/comment-threads`, { anchor: { type: 'document' }, body: 'Should the lockout grow each time?' })
    expect((await app.call(owner, 'POST', `/api/v1/orgs/${A}/comment-threads/${closed.body.id}/resolve`, {})).status).toBe(200)
    await writeDoc(A, m.docs.requirements!, `${REQUIREMENTS}\n## Requirement 4\n\n### Acceptance Criteria\n\n1. THE SYSTEM SHALL show the lockout end time.\n`, 'lockout end time')
    await runActivityJobs()
    const openOnly = await found(owner, 'in:comments is:open lockout', { projectId: m.projectId })
    expect(openOnly.items.map((r) => [r.objectType, r.anchor.threadId, r.anchor.resolved])).toEqual([['comment', open.body.id, false]])
    expect(openOnly.items[0]!.url).toEndWith(`?thread=${open.body.id}`)
    const resolved = await found(owner, 'in:comments is:resolved lockout', { projectId: m.projectId })
    expect(resolved.items.map((r) => r.anchor.threadId)).toEqual([closed.body.id])
    const docsOnly = await found(owner, 'in:documents lockout', { projectId: m.projectId })
    expect(docsOnly.items.length).toBeGreaterThan(0)
    expect(docsOnly.items.every((r) => r.objectType === 'document')).toBe(true)
  })

  test('kind:, spec:, project:, assignee:me and the slug of a spec', async () => {
    const mine = await app.call(owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${m.projectId}/work-items`, { title: 'Captcha after the lockout', specId: m.specId, assigneeId: owner.userId })
    expect(mine.status).toBe(201)
    await app.call(owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${m.projectId}/work-items`, { title: 'Captcha wording', specId: m.specId })
    await runActivityJobs()
    expect((await found(owner, 'assignee:me captcha', { projectId: m.projectId })).items.map((r) => r.anchor.key)).toEqual([mine.body.key])
    expect((await found(owner, 'in:items captcha', { projectId: m.projectId })).items).toHaveLength(2)
    expect((await found(owner, 'kind:design throttle', { projectId: m.projectId })).items.every((r) => r.documentKind === 'design')).toBe(true)
    expect((await found(owner, 'kind:design throttle', { projectId: m.projectId })).items.length).toBeGreaterThan(0)
    // A document of the Design page is a design too (its kind is `system_design`).
    const page = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, { userId: owner.userId, source: 'person' }, m.projectId, { kind: 'system_design', scope: 'overview', name: 'quota-design', title: 'Quota design' }), { userId: owner.userId })
    await writeDoc(A, page.id, '# Quota design\n\n## Overview\n\nThe quotavalve closes at the limit.\n', 'quotavalve')
    for (const kind of ['design', 'system_design']) expect((await found(owner, `kind:${kind} quotavalve`, { projectId: m.projectId })).items.map((r) => r.documentId)).toEqual([page.id])
    expect((await found(owner, 'kind:requirements quotavalve', { projectId: m.projectId })).items).toEqual([])
    expect((await found(owner, `spec:${m.specSlug} lockout`, { projectId: m.projectId })).items.length).toBeGreaterThan(0)
    expect((await found(owner, 'spec:no-such-spec lockout', { projectId: m.projectId })).items).toEqual([])
    // project: keeps to that project among every project the person can view
    const other = await aProject()
    await writeDoc(A, other.docs.requirements!, REQUIREMENTS, 'email the member')
    const every = new Set((await found(owner, 'unlocking', { limit: '50' })).items.map((r) => r.projectKey))
    expect(every.has(m.key) && every.has(other.key)).toBe(true)
    expect((await found(owner, `project:${other.key} unlocking`)).items.every((r) => r.projectKey === other.key)).toBe(true)
    // the slug of a spec typed alone: that spec's documents first, from their first chunk
    const slug = await found(owner, m.specSlug, { projectId: m.projectId })
    expect(slug.items[0]).toMatchObject({ objectType: 'document', specSlug: m.specSlug })
  })

  test('a spec is found by its name, with documents that do not say it or are still empty', async () => {
    const named = await aProject({ spec: 'Zirconium scheduler' })
    const first = async (q: string, by: Person = owner) => (await found(by, q)).items.map((r) => [r.specSlug, r.documentKind, r.snippet.text] as const)
    // Its three documents are empty: one result opens it.
    for (const q of ['zirconium', 'Scheduler Zirconium', '"Zirconium scheduler"', named.specSlug, 'zirconium in:documents', `zirconium project:${named.key}`]) {
      expect(await first(q)).toEqual([['zirconium-scheduler', 'requirements', '']])
    }
    for (const q of ['irconium', 'zirconium throttle', 'zirconium in:comments', 'zirconium kind:tasks', 'zirconium spec:sign-in']) expect(await first(q)).toEqual([])
    // Who cannot view the project does not learn the name.
    expect(await first('zirconium', c.members.A.editor)).toEqual([])
    // With text, the passages that hold the word follow, and the leading one comes once over all pages.
    await writeDoc(A, named.docs.requirements!, ['# Requirements', ...Array.from({ length: 6 }, (_, i) => `## Rule ${i + 1}\n\nThe zirconium batch ${i + 1} starts at night.`)].join('\n\n'), 'batch 6 starts')
    const seen: string[] = []
    let cursor: string | null = null
    do {
      const page: SpecsSearchPage = await found(owner, 'zirconium', { limit: '3', ...(cursor ? { cursor } : {}) })
      seen.push(...page.items.map((r) => String(r.anchor.block ?? 'start')))
      cursor = page.nextCursor
    } while (cursor && seen.length < 40)
    expect(seen.length).toBeGreaterThanOrEqual(6)
    expect(new Set(seen).size).toBe(seen.length)
  })

  test("a feature or another document of the project's own is found first by its name, before longer names and before texts that say it more often", async () => {
    const own = await aProject({ spec: 'Payments' })
    const make = (body: Parameters<typeof createProjectDoc>[4]) => w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, { userId: owner.userId, source: 'person' }, own.projectId, body), { userId: owner.userId })
    const feature = await make({ kind: 'feature', name: 'vanadium-limits', title: 'Vanadium limits', markdown: '# Limits\n\n## Rules\n\nAt most 60 are kept.\n' })
    const design = await make({ kind: 'system_design', scope: 'service', name: 'vanadium-limits-design', title: 'Vanadium limits design' })
    await writeDoc(A, design.id, '# Vanadium limits design\n\n## Vanadium limits\n\nThe vanadium limits are read from a table.\n', 'read from a table')
    await writeDoc(A, own.docs.requirements!, '# Requirements\n\n## Vanadium limits\n\nVanadium limits, vanadium limits.\n', 'vanadium limits.')
    const names = async (q: string) => [...new Set((await found(owner, q, { projectId: own.projectId })).items.map((r) => r.documentId))]
    for (const q of ['vanadium limits', '"Vanadium limits"', 'limits vanadium', 'vanadium-limits']) expect((await names(q))[0]).toBe(feature.id)
    expect((await names('vanadium limits')).slice(0, 2)).toEqual([feature.id, design.id])
    // A filter keeps to its kinds
    expect((await names('kind:design vanadium limits'))[0]).toBe(design.id)
    expect(await names('kind:feature vanadium limits')).toEqual([feature.id])
    // Every project has the built-in skills: their names are no reason to come first
    await writeDoc(A, design.id, '# Vanadium limits design\n\n## Old specs\n\nCompare old specs with this page.\n', 'Compare old specs')
    expect((await names('old specs'))[0]).toBe(design.id)
  })

  test('the number of a criterion, which no text says, opens the criterion in a feature and in a change (DPH-1)', async () => {
    const m = await aProject()
    const deep = (id: string, criteria: readonly string[]) => `### ${id}: Match an invoice\n\n**User Story:** As a clerk, I want to see at once what does not match.\n\n#### Acceptance Criteria\n\n${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n`
    const feature = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, { userId: owner.userId, source: 'person' }, m.projectId, { kind: 'feature', name: 'matching', title: 'Matching' }), { userId: owner.userId })
    const [amount, order] = [secret('Zirconamount'), secret('Zirconorder')]
    await writeDoc(A, feature.id, `# Matching\n\n## Requirements\n\n${deep('REQ-ZIR-001', ['WHEN an invoice comes, THE SYSTEM SHALL look for its order.', `IF the ${amount} differs, THE SYSTEM SHALL hold the invoice.`])}\n${deep('REQ-ZIR-002', ['THE SYSTEM SHALL say who matched it.'])}`, amount)
    await writeDoc(A, m.docs.requirements!, `# Requirements: Sign in\n\n${deep('REQ-ZIR-007', [`THE SYSTEM SHALL name the ${order}.`])}`, order)
    const places = async (q: string, who: Who = owner) => (await found(who, q, { projectId: m.projectId })).items.map((r) => [r.documentKind, r.url.split('?')[1], r.headingPath, r.snippet.text])
    const second = ['feature', 'place=AC-ZIR-001.2', 'REQ-ZIR-001: Match an invoice', `AC-ZIR-001.2 IF the ${amount} differs, THE SYSTEM SHALL hold the invoice.`]
    for (const typed of ['AC-ZIR-001.2', 'ac-zir-001.2', ' ZIR-001.2 ']) expect((await places(typed))[0]).toEqual(second)
    expect((await places('AC-ZIR-007.1'))[0]).toEqual(['requirements', 'place=AC-ZIR-007.1', 'REQ-ZIR-007: Match an invoice', `AC-ZIR-007.1 THE SYSTEM SHALL name the ${order}.`])
    // the requirement has its passage, and one criterion that is not there leads nowhere
    expect((await places('REQ-ZIR-001'))[0]![2]).toContain('REQ-ZIR-001')
    expect((await places('AC-ZIR-001.9')).filter(([, at]) => at?.startsWith('place='))).toEqual([])
    // one result a page still finds it, and a filter that leaves out its document does not
    expect((await found(owner, 'AC-ZIR-001.2', { projectId: m.projectId, limit: '1' })).items.map((r) => r.url.split('?')[1])).toEqual(['place=AC-ZIR-001.2'])
    expect((await places('AC-ZIR-001.2 kind:design')).filter(([, at]) => at?.startsWith('place='))).toEqual([])
    expect((await found(c.members.B.owner, 'AC-ZIR-001.2', {}, { orgId: B })).items).toEqual([])
    // another member without a role on the project
    const stranger = await w.signIn(`srq-stranger-${n}@a.test`)
    await addMember(w, A, stranger, 'editor')
    expect((await found(stranger, 'AC-ZIR-001.2')).items).toEqual([])
  })

  test('the skills that every project is given come after what people wrote, however often they say the words; a skill of their own does not (#1180)', async () => {
    const own = await aProject({ spec: 'Ledger' })
    await writeDoc(A, own.docs.requirements!, '# Requirements\n\n## Rule 1\n\nA payment is kept with its rhodium rate, and nothing else about rhodium is written.\n', 'rhodium rate')
    const [given] = (await w.t.admin`select id from spec_documents where project_id = ${own.projectId} and skill_source is not null order by name limit 1`) as Array<{ id: string }>
    const skill = (heading: string) => `---\nname: Rates\ndescription: How rates are read.\n---\n\n## ${heading}\n\n${'Rhodium, rhodium and rhodium. '.repeat(5)}\n`
    await writeDoc(A, given!.id, skill('Rhodium'), 'Rhodium, rhodium')
    const order = async (q: string, extra: Record<string, string> = {}) => [...new Set((await found(owner, q, { projectId: own.projectId, ...extra })).items.map((r) => r.documentId))]
    expect(await order('rhodium')).toEqual([own.docs.requirements!, given!.id])
    expect(await order('kind:skill rhodium')).toEqual([given!.id])
    // on the pages too: the first holds one result
    const first = await found(owner, 'rhodium', { projectId: own.projectId, limit: '1' })
    expect(first.items.map((r) => r.documentId)).toEqual([own.docs.requirements!])
    expect(await order('rhodium', { limit: '1', cursor: first.nextCursor! })).toEqual([given!.id])
    const theirs = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, { userId: owner.userId, source: 'person' }, own.projectId, { kind: 'skill', name: 'rates-of-ours', title: 'Rates of ours', markdown: skill('Rhodium rates') }), { userId: owner.userId })
    await writeDoc(A, theirs.id, skill('Rhodium rates of ours'), 'Rhodium, rhodium')
    expect(await order('rhodium')).toEqual([theirs.id, own.docs.requirements!, given!.id])
  })

  test('pages: a cursor to the next page, no result twice, the last page without a cursor', async () => {
    const seen: string[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const page: SpecsSearchPage = await found(owner, 'throttle', { projectId: m.projectId, limit: '5', ...(cursor ? { cursor } : {}) })
      seen.push(...page.items.map((r) => `${r.objectType}:${r.objectId}:${r.anchor.block ?? ''}`))
      cursor = page.nextCursor
      pages++
    } while (cursor && pages < 10)
    expect(pages).toBe(3)
    expect(new Set(seen).size).toBe(seen.length)
    // the twelve items and the design section that says "throttling"
    expect(seen.length).toBe(13)
  })
})

// ---- AC4: who finds what -----------------------------------------------------------------------------------------

describe('who finds what (AC4)', () => {
  test('a private project: an organisation editor without a role finds nothing, even a unique word; a role finds it; removed, nothing again', async () => {
    const m = await aProject()
    const word = secret('quokkalith')
    await writeDoc(A, m.docs.requirements!, `${REQUIREMENTS}\nThe ${word} rule.\n`, word)
    const editor = c.members.A.editor
    expect((await found(owner, word)).items.map((r) => r.projectKey)).toEqual([m.key])
    expect((await found(c.members.A.admin, word)).items.map((r) => r.projectKey)).toEqual([m.key])
    expect((await found(editor, word)).items).toEqual([])
    expect((await search(editor, word, { projectId: m.projectId })).status).toBe(404)
    expect((await app.call(owner, 'PUT', `/api/v1/orgs/${A}/spec-projects/${m.projectId}/members/${editor.userId}`, { role: 'viewer' })).status).toBeLessThan(300)
    expect((await found(editor, word)).items.map((r) => r.projectKey)).toEqual([m.key])
    expect((await app.call(owner, 'DELETE', `/api/v1/orgs/${A}/spec-projects/${m.projectId}/members/${editor.userId}`)).status).toBe(204)
    // nothing is cached: the next search does not find it
    expect((await found(editor, word)).items).toEqual([])
  })

  test('an organisation-wide project: the view-only organisation role finds it; another organisation answers 404; a deleted spec is gone at once', async () => {
    const m = await aProject({ visibility: 'organisation' })
    const word = secret('marzipanic')
    await writeDoc(A, m.docs.requirements!, `${REQUIREMENTS}\nThe ${word} rule.\n`, word)
    expect((await found(c.members.A.viewer, word)).items.map((r) => r.projectKey)).toEqual([m.key])
    // a member of B only: A does not exist for them, nor does the project
    expect((await search(c.members.B.owner, word)).status).toBe(404)
    expect((await search(c.members.B.owner, word, { projectId: m.projectId })).status).toBe(404)
    // B's own search finds nothing of A
    expect((await found(c.members.B.owner, word, {}, { orgId: B })).items).toEqual([])
    expect((await app.call(owner, 'DELETE', `/api/v1/orgs/${A}/specs/${m.specId}`)).status).toBe(204)
    expect((await found(c.members.A.viewer, word)).items).toEqual([])
  })
})

// ---- AC5: suggestions --------------------------------------------------------------------------------------------

describe('suggestions (AC5)', () => {
  test('text only in a pending suggestion is not found; accepted, it is found within 5 s', async () => {
    const m = await aProject()
    const word = secret('quarantinex')
    await writeDoc(A, m.docs.requirements!, REQUIREMENTS, 'email the member')
    const made = await app.call(c.members.A.admin, 'POST', `/api/v1/orgs/${A}/documents/${m.docs.requirements}/suggestions`, { kind: 'replace', anchor: { quote: { exact: 'for 15 minutes' } }, text: `for 15 minutes, then a ${word} period` })
    expect(made.status).toBe(201)
    // the suggestion is marks in the live document; its Markdown copy, and so the index, has the text as if rejected
    await tick(500)
    expect((await found(owner, word, { projectId: m.projectId })).items).toEqual([])
    expect(((await w.t.admin`select count(*)::int as n from spec_search_chunks where strpos(text, ${word}) > 0`) as Array<{ n: number }>)[0]!.n).toBe(0)
    const acceptedAt = performance.now()
    expect((await app.call(owner, 'POST', `/api/v1/orgs/${A}/suggestions/${made.body.id}/accept`, {})).status).toBe(200)
    const page = await until(async () => {
      const p = await found(owner, word, { projectId: m.projectId })
      return p.items.length > 0 ? p : null
    }, 'the accepted words in search')
    const ms = performance.now() - acceptedAt
    console.log(`[spc-14] accepted suggestion to found: ${ms.toFixed(0)} ms (${machine})`)
    expect(ms).toBeLessThan(5000)
    expect(page.items[0]).toMatchObject({ headingPath: 'Requirement 2 > Acceptance Criteria' })
    expect(marked(page.items[0]!)).toEqual([word])
  })
})

// ---- AC9: the MCP tool and tokens --------------------------------------------------------------------------------

async function connectMcp(token: string, via: Pick<WorldApp, 'fetch'> = app): Promise<Client> {
  const client = new Client({ name: 'Search test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => via.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  return client
}

interface ToolAnswer {
  isError?: boolean
  structuredContent?: { results: Array<SpecsSearchResult & { organisation: string }>; partly?: true }
  content: Array<{ type: string; text: string }>
}

async function personalToken(who: Person, orgId: string, scopes: string[]): Promise<string> {
  const { token } = await w.t.db.withOrg(
    orgId,
    (tx) => insertToken(tx, { kind: 'personal', userId: who.userId, name: 'Search agent', scopes, serviceRole: null, createdBy: who.userId, createdAt: new Date(w.clock.now), expiresAt: new Date(w.clock.now + 86_400_000) }),
    { userId: who.userId },
  )
  return token
}

describe('the MCP tool and API tokens (AC9)', () => {
  test('search_specs finds what its person finds on the route, in the same order', async () => {
    const m = await aProject()
    await writeDoc(A, m.docs.requirements!, REQUIREMENTS, 'email the member')
    await app.call(owner, 'POST', `/api/v1/orgs/${A}/documents/${m.docs.requirements}/comment-threads`, { anchor: { type: 'document' }, body: 'Lock the account for longer?' })
    await app.call(owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${m.projectId}/work-items`, { title: 'Lock the account after five failures', specId: m.specId })
    await runActivityJobs()
    const rest = await found(owner, 'lock account', { projectId: m.projectId, limit: '20' })
    expect(new Set(rest.items.map((r) => r.objectType))).toEqual(new Set(['document', 'comment', 'work_item']))
    const grant = await issueTestGrant({ db: w.t.db, userId: owner.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const client = await connectMcp(grant.accessToken)
    try {
      const out = (await client.callTool({ name: 'search_specs', arguments: { project: m.key, query: 'lock account', limit: 20 } })) as ToolAnswer
      expect(out.isError).toBeUndefined()
      const results = out.structuredContent!.results
      expect(results.every((r) => r.organisation === c.orgA.slug)).toBe(true)
      // the route answers a path of the web app; an agent outside it gets the whole address, as from every other tool
      const site = new URL(app.config.publicUrl).origin
      expect(results.map(({ organisation: _, ...r }) => r)).toEqual(rest.items.map((r) => ({ ...r, url: `${site}${r.url}` })))
      expect(out.content[0]!.text).toContain(`(work item ${m.key}-1)`)
      // BRN-1.3: a document's hit and a comment's name the document's id, so an agent can read it or comment on it
      expect(out.content[0]!.text).toContain(`(requirements of spec ${rest.items.find((r) => r.objectType === 'document')!.specSlug} in ${m.key}, document \`${m.docs.requirements}\``)
      expect(out.content[0]!.text).toContain(`(comment on requirements of spec`)
      expect(out.content[0]!.text.match(new RegExp(`document \`${m.docs.requirements}\``, 'g'))!.length).toBe(results.filter((r) => r.documentId === m.docs.requirements).length)
      // a project the person cannot open is not_found, as for every tool
      const editorGrant = await issueTestGrant({ db: w.t.db, userId: c.members.A.editor.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
      const editorClient = await connectMcp(editorGrant.accessToken)
      try {
        const refused = (await editorClient.callTool({ name: 'search_specs', arguments: { project: m.key, query: 'lock' } })) as ToolAnswer
        expect(refused.isError).toBe(true)
        expect(refused.content[0]!.text).toContain('not found')
        const none = (await editorClient.callTool({ name: 'search_specs', arguments: { query: 'lock account' } })) as ToolAnswer
        expect(none.structuredContent!.results.some((r) => r.projectKey === m.key)).toBe(false)
        // why nothing was found, so that an agent does not take it for "nobody wrote it"
        for (const [query, says] of [
          ['zebra quagga', 'one word at a time, or put "or" between them'],
          ['zebra or quagga', 'Nothing matches. Try another word'],
          ['zebra', 'Nothing matches. Try another word'],
          ['kind:requirements', 'Nothing was searched'],
        ] as const) {
          const answer = (await client.callTool({ name: 'search_specs', arguments: { project: m.key, query } })) as ToolAnswer
          expect([query, answer.structuredContent!.results, answer.content[0]!.text]).toEqual([query, [], expect.stringContaining(says)])
        }
      } finally {
        await editorClient.close()
      }
    } finally {
      await client.close()
    }
  })

  test('a personal API token: without specs:read 403; with it, the results of its person', async () => {
    const m = await aProject()
    await writeDoc(A, m.docs.requirements!, REQUIREMENTS, 'email the member')
    const without = await personalToken(owner, A, ['org:read'])
    const refused = await search(null, 'unlocking', { projectId: m.projectId }, { headers: { authorization: `Bearer ${without}` } })
    expect(refused.status).toBe(403)
    const reading = await personalToken(owner, A, ['specs:read'])
    const ok = await search(null, 'unlocking', { projectId: m.projectId }, { headers: { authorization: `Bearer ${reading}` } })
    expect(ok.status).toBe(200)
    expect(ok.body.items).toEqual((await found(owner, 'unlocking', { projectId: m.projectId })).items)
  })

  test('QAL-2: when no text has all of the words an agent gets what has the most of them and reads so; a text with all of them in another organisation goes before', async () => {
    const both = await w.signIn(`srq-most-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, both, 'admin')
    await addMember(w, B, both, 'admin')
    const word = secret('axolotlade')
    const inA = await aProject()
    const inB = await aProject({ orgId: B, by: c.members.B.owner })
    await writeDoc(A, inA.docs.requirements!, `${REQUIREMENTS}\nThe ${word} contract ends.\n`, word)
    await writeDoc(B, inB.docs.requirements!, `${REQUIREMENTS}\nThe ${word} contract ends when nobody pays.\n`, word, c.members.B.owner)
    const grant = await issueTestGrant({ db: w.t.db, userId: both.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const client = await connectMcp(grant.accessToken)
    const ask = async (args: Record<string, unknown>) => {
      const out = (await client.callTool({ name: 'search_specs', arguments: args })) as ToolAnswer
      const { results, partly } = out.structuredContent!
      return { keys: [...new Set(results.map((r) => r.projectKey))].toSorted(), partly, saysSo: out.content[0]!.text.startsWith(SOME_OF_THE_WORDS), text: out.content[0]!.text }
    }
    try {
      expect(await ask({ query: `${word} contract ends because nobody pays` })).toMatchObject({ keys: [inB.key], partly: undefined, saysSo: false })
      const some = await ask({ project: inA.key, query: `${word} contract ends because nobody pays` })
      expect(some).toMatchObject({ keys: [inA.key], partly: true, saysSo: true })
      expect(some.text).toContain(`\n- **`)
      // of each organisation
      expect(await ask({ query: `${word} contract quokkaquokka` })).toMatchObject({ keys: [inA.key, inB.key].toSorted(), partly: true, saysSo: true })
      expect(await ask({ query: `${word} contract quokkaquokka`, limit: 1 })).toMatchObject({ keys: [expect.any(String)], partly: true })
      expect(await ask({ query: `${word}x quokkaquokka` })).toMatchObject({ keys: [], partly: undefined, saysSo: false, text: expect.stringContaining('Nothing has all of these words') })
    } finally {
      await client.close()
    }
  })

  test('the kill switch: an organisation with specs.enabled off is left out of the tool and its route answers 403', async () => {
    const both = await w.signIn(`srq-both-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, both, 'admin')
    await addMember(w, B, both, 'admin')
    const word = secret('pangolinade')
    const inA = await aProject()
    const inB = await aProject({ orgId: B, by: c.members.B.owner })
    await writeDoc(A, inA.docs.requirements!, `${REQUIREMENTS}\n${word}\n`, word)
    await writeDoc(B, inB.docs.requirements!, `${REQUIREMENTS}\n${word}\n`, word, c.members.B.owner)
    const flags = new FlagService({ env: 'test', source: dbFlagSource(w.t.db), logger: w.deps.logger })
    await flags.start()
    const gated = w.app({ deps: { flags } })
    const audit = createAuditSink({ db: w.t.db, env: 'test' })
    const grant = await issueTestGrant({ db: w.t.db, userId: both.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const client = await connectMcp(grant.accessToken, gated)
    const orgsOf = async () => {
      const out = (await client.callTool({ name: 'search_specs', arguments: { query: word } })) as ToolAnswer
      return [...new Set(out.structuredContent!.results.map((r) => r.organisation))].sort()
    }
    try {
      expect(await orgsOf()).toEqual([c.orgA.slug, c.orgB.slug].sort())
      await changeFlag(w.t.db, 'specs.enabled', () => ({ enabled: true, denyOrgs: [A] }), { audit, operator: 'ops@nexgile.test', reason: 'SPC-14 integration test' })
      await until(async () => (await search(both, word, {}, { via: gated })).status === 403, 'the switch applied')
      expect((await search(both, word, {}, { via: gated })).body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'specs.enabled' } })
      expect(await orgsOf()).toEqual([c.orgB.slug])
    } finally {
      await changeFlag(w.t.db, 'specs.enabled', () => ({ enabled: true }), { audit, operator: 'ops@nexgile.test', reason: 'SPC-14 integration test done' })
      await client.close()
      await flags.stop()
    }
  })
})

// ---- AC10, AC11, AC13: the request rules, hostile queries, the timeout ------------------------------------------

describe('the request rules (AC10)', () => {
  test('401 signed out; 400 for each rule, with no search run (none counted); the 31st search of a minute 429 with Retry-After', async () => {
    // the stated limits: an app of its own (the shared one multiplies them)
    const strict = w.app()
    const who = await strict.signIn(`srq-limit-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, who, 'editor')
    expect((await search(null, 'lockout', {}, { via: strict })).status).toBe(401)
    const bad: Array<[string, Record<string, string>]> = [
      ['', {}],
      ['   ', {}],
      ['x'.repeat(201), {}],
      ['😀'.repeat(201), {}],
      ['lockout', { limit: '51' }],
      ['lockout', { limit: '0' }],
      ['lockout', { type: 'spec' }],
      ['lockout', { projectId: 'NEX' }],
      ['lockout', { cursor: Buffer.from(JSON.stringify({ v: 1, p: 11, o: 500 })).toString('base64url') }],
      ['lockout', { cursor: 'junk!' }],
      ['lockout', { other: '1' }],
    ]
    // more refused requests than the minute allows searches: none of them counts
    for (let round = 0; round < 3; round++) {
      for (const [q, extra] of bad) {
        const res = await search(who, q, extra, { via: strict })
        expect([res.status, res.body.error?.code]).toEqual([400, 'validation_failed'])
      }
    }
    for (let i = 0; i < 30; i++) expect((await search(who, `lockout ${i}`, {}, { via: strict })).status).toBe(200)
    const limited = await search(who, 'lockout', {}, { via: strict })
    expect(limited.status).toBe(429)
    const retryAfter = Number(limited.headers.get('retry-after'))
    expect(retryAfter).toBeGreaterThan(0)
    // the window slides: 30 searches right after it started count until 2 s (60 s / 30) into the next one
    expect(retryAfter).toBeLessThanOrEqual(62)
    expect(limited.body.error).toMatchObject({ code: 'rate_limited', details: { retryAfterSeconds: retryAfter } })
    // after the longest time it can be told it searches again (the header goes by the machine's clock, not this one)
    w.clock.now += 62_000
    expect((await search(who, 'lockout', {}, { via: strict })).status).toBe(200)
  })
})

describe('hostile queries (AC11)', () => {
  test('each answers 200 with a list, never 500, and the table is still there', async () => {
    const m = await aProject()
    await writeDoc(A, m.docs.requirements!, REQUIREMENTS, 'email the member')
    const hostile = [
      "'); drop table spec_search_chunks; --",
      '<script>alert(1)</script>',
      '&|!:*()',
      '"unclosed',
      '-',
      'the and of',
      '😀'.repeat(200),
      'abc',
      '\\',
      "' or 1=1 --",
      'in:',
      '-lock',
      'lock:*',
      '((((((((((lock',
      `${'a'.repeat(100)} ${'b'.repeat(99)}`,
    ]
    for (const q of hostile) {
      for (const extra of [{}, { projectId: m.projectId }] as Array<Record<string, string>>) {
        const res = await search(owner, q, extra)
        expect([q, res.status]).toEqual([q, 200])
        expect(Array.isArray(res.body.items)).toBe(true)
      }
    }
    expect(((await w.t.admin`select count(*)::int as n from spec_search_chunks where project_id = ${m.projectId}`) as Array<{ n: number }>)[0]!.n).toBeGreaterThan(0)
  })

  test('HTML in a document is plain text in the snippet; only the matched words are marked, as ranges', async () => {
    const m = await aProject()
    await writeDoc(A, m.docs.requirements!, `${REQUIREMENTS}\n## Requirement 9\n\nThe lockout page shows <img src=x onerror=alert(1)> and <b>bold</b> as typed.\n`, 'onerror')
    const page = await found(owner, 'lockout page', { projectId: m.projectId })
    const hit = page.items.find((r) => r.headingPath === 'Requirement 9')!
    expect(hit.snippet.text).toContain('<img src=x onerror=alert(1)>')
    expect(hit.snippet.text).not.toContain('<mark')
    expect(hit.snippet.text).not.toMatch(/[]/)
    expect(marked(hit)).toEqual(['lockout', 'page'])
  })

  test('words in angle brackets are found and the snippet keeps the brackets: PostgreSQL reads no HTML tag in a chunk', async () => {
    const m = await aProject()
    const line = 'The checkout form uses <DatePicker> and returns List<Order>; a note says <b onmouseover="alert(1)">bold</b> here.'
    await writeDoc(A, m.docs.requirements!, `${REQUIREMENTS}\n## Requirement 9\n\n${line}\n`, 'checkout')
    // a word that is only inside the brackets
    const picker = await found(owner, 'DatePicker', { projectId: m.projectId })
    const hit = picker.items.find((r) => r.headingPath === 'Requirement 9')!
    expect(hit.snippet.text).toContain('<DatePicker>')
    expect(hit.snippet.text).toContain('List<Order>')
    expect(hit.snippet.text).toContain('<b onmouseover="alert(1)">bold</b>')
    expect(hit.snippet.text).not.toMatch(/[\uE000\uE001\u001F]/)
    expect(marked(hit)).toEqual(['DatePicker'])
    // typed with its brackets, and the word after one
    expect((await found(owner, '<DatePicker>', { projectId: m.projectId })).items.some((r) => r.headingPath === 'Requirement 9')).toBe(true)
    expect((await found(owner, 'Order', { projectId: m.projectId })).items.some((r) => r.headingPath === 'Requirement 9')).toBe(true)
    // the stored chunk holds U+001F after each <, the snippet and the route never do
    const rows = (await w.t.admin`select text from spec_search_chunks where project_id = ${m.projectId} and heading_path = 'Requirement 9'`) as Array<{ text: string }>
    expect(rows[0]!.text).toContain('<\u001FDatePicker>')
  })

  test('the code that a document links is found by the name of its file, of its class and of a folder', async () => {
    const m = await aProject()
    await writeDoc(A, m.docs.requirements!, `${REQUIREMENTS}\n## Requirement 9\n\nCode: #[[file:media/src/UserService/UserHandler.h]], served at https://example.test/api/reviews.\n`, 'UserHandler')
    for (const q of ['UserHandler.h', 'UserHandler', 'UserService', 'media/src', 'media/src/UserService/UserHandler.h', 'src/UserService', '"UserService/UserHandler.h"', 'reviews', 'example.test']) {
      const hit = (await found(owner, q, { projectId: m.projectId })).items.find((r) => r.headingPath === 'Requirement 9')
      expect([q, hit !== undefined, /\u001F/.test(hit?.snippet.text ?? '')]).toEqual([q, true, false])
    }
    // the snippet has the path as it was written
    expect((await found(owner, 'UserHandler', { projectId: m.projectId })).items.map((r) => r.snippet.text).join('\n')).toContain('#[[file:media/src/UserService/UserHandler.h]]')
    expect((await found(owner, 'UserService/OtherHandler.h', { projectId: m.projectId })).items).toEqual([])
    // a chunk stored before holds the path as one word, and is found by the whole path as it was
    await w.t.admin`update spec_search_chunks set text = replace(text, chr(31), '') where project_id = ${m.projectId} and heading_path = 'Requirement 9'`
    expect((await found(owner, 'media/src/UserService/UserHandler.h', { projectId: m.projectId })).items.some((r) => r.headingPath === 'Requirement 9')).toBe(true)
  })
})

describe('the timeout (AC13)', () => {
  test('a search slower than 3 s answers 503 unavailable with Retry-After 5, counted and logged without its words', async () => {
    // a word with hits, so the statement reaches the sleep whatever order PostgreSQL joins in
    searchTestHooks.sleepSeconds = 5
    const started = performance.now()
    const res = await search(owner, 'in:documents lockout')
    const ms = performance.now() - started
    searchTestHooks.sleepSeconds = 0
    expect(res.status).toBe(503)
    expect(res.headers.get('retry-after')).toBe('5')
    expect(res.body.error).toMatchObject({ code: 'unavailable', message: 'Search took too long. Try more specific words.', details: { reason: 'search_timeout' } })
    // stopped at 3 s, not after the 5 s sleep
    expect(ms).toBeLessThan(4500)
    expect(await app.deps.metrics.registry.render()).toContain('specs_search_timeouts_total{route="rest"} 1')
    const line = app.logs().find((l) => l.event === 'specs.search.timeout')
    expect(line).toMatchObject({ org_id: A, filters: ['in'], route: 'specs.search.query' })
    // the next search is not slowed (the timeout is the search transaction's own)
    expect((await search(owner, 'lockout')).status).toBe(200)
  })
})

// ---- timings: 200,000 chunks -------------------------------------------------------------------------------------

/** A small deterministic generator (mulberry32), so every run searches the same words. */
function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const STOP = new Set('this that with from they them then than when what which will shall there their these those have been were into each only also such must does more most some other over under about after before your yours very just like make made used uses using where while would could should every'.split(' '))

/** The sentences of the repository's documentation: real English text, with its real spread of common and rare words. In the same order on every machine. */
async function corpus(): Promise<string[]> {
  const root = new URL('../../../../../../docs/', import.meta.url).pathname
  const out = new Set<string>()
  for (const path of [...new Bun.Glob('**/*.md').scanSync({ cwd: root })].sort()) {
    const text = await Bun.file(`${root}${path}`).text()
    for (const s of text.split(/(?<=[.!?])\s+|\n+/)) {
      const t = s.replace(/[#*`|>[\]]+/g, ' ').replace(/\s+/g, ' ').trim()
      if (t.length >= 30 && t.length <= 400) out.add(t)
    }
  }
  return [...out]
}

describe('timings (200,000 chunks)', () => {
  test('500 searches of one to four words, with and without filters, in an organisation of 200,000 chunks: p95 under 300 ms, through the GIN index', async () => {
    const perfOwner = await app.signIn(`srq-perf-${Date.now().toString(36)}@a.test`)
    const org = await createOrg(app, perfOwner, 'Search timings', `srq-perf-${Date.now().toString(36)}`)
    const projects: Made[] = []
    for (let p = 0; p < 10; p++) {
      for (let s = 0; s < 3; s++) {
        if (s === 0) projects.push(await aProject({ orgId: org.id, by: perfOwner, spec: `Area ${p} part ${s}` }))
        else
          await w.t.db.withOrg(org.id, (tx) => createSpec(tx, sctx, { userId: perfOwner.userId, source: 'person' }, projects[p]!.projectId, { name: `Area ${p} part ${s}`, type: 'feature', flow: 'requirements-first' }), {
            userId: perfOwner.userId,
          })
      }
    }
    const sentences = await corpus()
    expect(sentences.length).toBeGreaterThan(5000)
    const seeded = performance.now()
    await w.t.admin`create table search_perf_corpus (id integer primary key, s text not null)`
    await w.t.admin`insert into search_perf_corpus (id, s) select i::integer, s from jsonb_array_elements_text(${JSON.stringify(sentences)}::text::jsonb) with ordinality as t(s, i)`
    // 7 of 8 chunks are document sections of 4 to 9 sentences under a heading; 1 of 8 is a comment (half resolved)
    for (let from = 1; from <= 200_000; from += 25_000) {
      await w.t.admin`
        with docs as (select row_number() over (order by id) - 1 as k, id, org_id, project_id, spec_id from spec_documents where org_id = ${org.id}),
          nd as (select count(*)::integer as c from docs),
          nc as (select count(*)::integer as c from search_perf_corpus)
        insert into spec_search_chunks (org_id, project_id, object_type, object_id, document_id, spec_id, chunk_index, heading_path, anchor, text, text_hash)
        select d.org_id, d.project_id,
          case when g.n % 8 = 0 then 'comment' else 'document' end,
          case when g.n % 8 = 0 then gen_random_uuid() else d.id end,
          d.id, d.spec_id, g.n,
          case when g.n % 8 = 0 then null else 'Section ' || (g.n % 40) || ' > ' || split_part(t.text, ' ', 2) end,
          case when g.n % 8 = 0 then jsonb_build_object('threadId', gen_random_uuid(), 'resolved', g.n % 16 = 0) else jsonb_build_object('block', g.n % 500) end,
          t.text, encode(sha256(convert_to(t.text, 'UTF8')), 'hex')
        from generate_series(${from}::integer, ${from + 24_999}::integer) g(n)
        join docs d on d.k = g.n % (select c from nd)
        cross join lateral (
          select string_agg(s.s, ' ' order by s.id) as text from search_perf_corpus s
          where s.id between 1 + (g.n * 7919) % (select c from nc) and 1 + (g.n * 7919) % (select c from nc) + 3 + g.n % 6
        ) t`
    }
    await w.t.admin`analyze spec_search_chunks`
    const [count] = (await w.t.admin`select count(*)::integer as n, avg(length(text))::integer as chars from spec_search_chunks where org_id = ${org.id}`) as Array<{ n: number; chars: number }>
    expect(count!.n).toBe(200_000)
    const seedMs = performance.now() - seeded
    // some open threads, items and filters to search with
    const next = random(14)
    const words = (s: string) => (s.match(/[A-Za-z]{4,}/g) ?? []).map((x) => x.toLowerCase()).filter((x) => !STOP.has(x))
    const filters = ['in:documents', `project:${projects[3]!.key}`, 'in:comments is:open', 'kind:requirements', 'in:comments']
    // their words are drawn from our own documentation, which changes every day, and a word of every third passage takes longest: of only 100, p95 was between 207 and 303 ms by who was drawn
    const queries: string[] = []
    while (queries.length < 510) {
      const ws = words(sentences[Math.floor(next() * sentences.length)]!)
      const size = 1 + (queries.length % 4)
      if (ws.length < size) continue
      const start = Math.floor(next() * (ws.length - size + 1))
      const text = ws.slice(start, start + size).join(' ')
      queries.push(queries.length % 3 === 2 ? `${filters[queries.length % filters.length]} ${text}` : text)
    }
    // ten to warm the caches, as a running database has them; then the 500 measured
    for (const q of queries.slice(0, 10)) expect((await search(perfOwner, q, {}, { orgId: org.id })).status).toBe(200)
    const times: number[] = []
    let results = 0
    for (const q of queries.slice(10)) {
      const t0 = performance.now()
      const res = await search(perfOwner, q, {}, { orgId: org.id })
      times.push(performance.now() - t0)
      expect([q, res.status]).toEqual([q, 200])
      results += res.body.items.length
    }
    times.sort((a, b) => a - b)
    const p = (q: number) => times[Math.min(times.length - 1, Math.ceil(q * times.length) - 1)]!
    console.log(
      `[spc-14] ${times.length} searches over ${count!.n} chunks (avg ${count!.chars} chars, seeded in ${(seedMs / 1000).toFixed(1)} s): p50 ${p(0.5).toFixed(1)} ms, p95 ${p(0.95).toFixed(1)} ms, max ${times[times.length - 1]!.toFixed(1)} ms, ${(results / times.length).toFixed(1)} results a search (${machine})`,
    )

    // QAL-2: a question of which one word stands nowhere, so that what holds the most of the others is looked for
    const slow: Array<{ ms: number; q: string }> = []
    let partly = 0
    for (let i = 0; i < 50; i++) {
      const few = Array.from({ length: 2 + (i % 7) }, () => words(sentences[Math.floor(next() * sentences.length)]!)).map((ws) => ws[Math.floor(next() * ws.length)] ?? 'system')
      const q = `${few.join(' ')} quokkaquokka`
      const t0 = performance.now()
      const res = await search(perfOwner, q, { partly: 'true' }, { orgId: org.id })
      slow.push({ ms: performance.now() - t0, q })
      expect([q, res.status]).toEqual([q, 200])
      if (res.body.partly) partly += 1
    }
    slow.sort((x, y) => x.ms - y.ms)
    expect(partly).toBe(50)
    expect(slow[47]!.ms).toBeLessThan(1_500)
    console.log(`[qal-2] 50 searches of 3 to 9 words that stand nowhere together: ${partly} answered with some of the words, p50 ${slow[24]!.ms.toFixed(0)} ms, p95 ${slow[47]!.ms.toFixed(0)} ms, longest ${slow[49]!.ms.toFixed(0)} ms ("${slow[49]!.q}")`)

    // the plan of the function's query as PostgreSQL runs it (a SQL function's body is planned without its parameter
    // values: a generic plan), for a word of the first measured search. LNG-2: the search calls `spec_search_languages`,
    // which asks the English passages by `tsv` and the others by `search_words`, each through its own index
    const [fn] = (await w.t.admin`select prosrc from pg_proc where proname = 'spec_search_languages'`) as Array<{ prosrc: string }>
    const params = ['p_english', 'p_configs', 'p_queries', 'p_whole', 'p_projects', 'p_types', 'p_spec_ids', 'p_kinds', 'p_statuses', 'p_assignee', 'p_resolved', 'p_key', 'p_slug_specs', 'p_limit', 'p_offset']
    let body = fn!.prosrc
    params.forEach((name, i) => {
      body = body.replace(new RegExp(`\\b${name}\\b`, 'g'), () => `$${i + 1}`)
    })
    // of a word that is in enough passages: PostgreSQL leaves out more English words than STOP has, such as "same", and the sentences are those of the documentation, which changes
    let word = ''
    for (const candidate of queries.slice(10).filter((q) => !q.includes(':')).flatMap(words)) {
      const [has] = (await w.t.admin`select count(*)::integer as passages from spec_search_chunks where org_id = ${org.id} and tsv @@ websearch_to_tsquery('english', ${candidate})`) as Array<{ passages: number }>
      if (has!.passages < 500) continue
      word = candidate
      break
    }
    expect(word).toMatch(/^[a-z]+$/)
    const asked = (config: string) => `websearch_to_tsquery('${config}', '${word}') || websearch_to_tsquery('simple', '${word}')`
    const planOf = async (orgId: string, ids: string[]) => {
      for (const id of [orgId, ...ids]) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
      return await w.t.admin.begin(async (tx) => {
        await tx`select set_config('app.org_id', ${orgId}, true)`
        await tx`set local plan_cache_mode = force_generic_plan`
        await tx.unsafe(`prepare spc14_plan (tsquery, text[], tsquery[], boolean, uuid[], text[], uuid[], text[], text[], uuid, boolean, text, uuid[], integer, integer) as ${body}`)
        // EXECUTE takes no subquery: the word (letters only) and the ids (checked above) are written into the statement
        const rows = (await tx.unsafe(
          `explain (analyze, buffers) execute spc14_plan(${asked('english')}, '{english,german}'::text[], array[${asked('english')}, ${asked('german')}], false, '{${ids.join(',')}}'::uuid[], null, null, null, null, null, null, null, null, 21, 0)`,
        )) as Array<Record<string, string>>
        await tx.unsafe('deallocate spc14_plan')
        return rows.map((r) => Object.values(r)[0]).join('\n')
      })
    }
    const plan = await planOf(org.id, projects.map((m) => m.projectId))
    console.log(`[spc-14] plan of spec_search_languages for "${word}":\n${plan}`)
    expect(plan).toContain('Bitmap Index Scan on spec_search_chunks_org_tsv')
    expect(plan).toContain('Bitmap Index Scan on spec_search_chunks_org_search_words')
    expect(plan).not.toContain('spec_search_chunks_org_id_project_id_idx')
    expect(p(0.95)).toBeLessThan(300)

    // #1629: an organisation of a hundred passages beside it reads its own alone, whatever the others wrote
    const smallOwner = await app.signIn(`srq-small-${Date.now().toString(36)}@a.test`)
    const small = await createOrg(app, smallOwner, 'Small beside large', `srq-small-${Date.now().toString(36)}`)
    const own = await aProject({ orgId: small.id, by: smallOwner, spec: 'Small' })
    await w.t.admin`
      insert into spec_search_chunks (org_id, project_id, object_type, object_id, document_id, spec_id, chunk_index, heading_path, anchor, text, text_hash)
      select d.org_id, d.project_id, 'document', d.id, d.id, d.spec_id, 1000 + c.chunk_index, c.heading_path, c.anchor, c.text, c.text_hash
      from (select * from spec_search_chunks where org_id = ${org.id} and object_type = 'document' and tsv @@ websearch_to_tsquery('english', ${word}) order by id limit 100) c
      cross join (select * from spec_documents where org_id = ${small.id} and project_id = ${own.projectId} and spec_id is not null order by id limit 1) d`
    const [holds] = (await w.t.admin`
      select count(*) filter (where org_id = ${small.id})::integer as own, count(*)::integer as everybody
      from spec_search_chunks where tsv @@ websearch_to_tsquery('english', ${word})`) as Array<{ own: number; everybody: number }>
    expect(holds!.own).toBeGreaterThanOrEqual(100)
    expect(holds!.everybody).toBeGreaterThan(holds!.own * 3)
    const smallPlan = await planOf(small.id, [own.projectId])
    // what a scan of the table read: the rows it gave and those it left out
    const read = [...smallPlan.matchAll(/Bitmap Heap Scan on spec_search_chunks[^\n]*rows=(\d+) loops=1\)((?:\n(?!\s*->)[^\n]*)*)/g)].map((m) => Number(m[1]) + [...m[2]!.matchAll(/Rows Removed by (?:Filter|Index Recheck): (\d+)/g)].reduce((sum, r) => sum + Number(r[1]), 0))
    console.log(`[spc-14] "${word}" in ${holds!.everybody} passages, ${holds!.own} of the small organisation, which reads ${read.join(' + ')}`)
    expect(read.length).toBeGreaterThan(0)
    expect(Math.max(...read)).toBeLessThanOrEqual(holds!.own)
    const found = await search(smallOwner, word, {}, { orgId: small.id })
    expect(found.status).toBe(200)
    expect(found.body.items.length).toBeGreaterThan(0)
    expect(found.body.items.every((item: { projectId: string }) => item.projectId === own.projectId)).toBe(true)
    // and an organisation without the word finds nothing of theirs
    const other = await createOrg(app, smallOwner, 'Without a passage', `srq-none-${Date.now().toString(36)}`)
    await aProject({ orgId: other.id, by: smallOwner, spec: 'Empty' })
    expect((await search(smallOwner, `"${word}"`, {}, { orgId: other.id })).body.items).toEqual([])
    await w.t.admin`drop table search_perf_corpus`
  }, 600_000)
})
