/**
 * SGN-6 on PostgreSQL: one requirement that several projects use, through the real routes, with suggestions on SPC-04's
 * co-editing service and the job run as the worker runs it.
 *
 * - A programme shares a requirement, twelve projects take it, and 12 hours become 14: twelve suggestions, one for each
 *   project, and no text that changed by itself. After some decided, the publishing side counts 8 taken over, 3 open and 1
 *   different on purpose; projects the reader may not open are counted, never named.
 * - Rights: who publishes, withdraws, inserts and answers, and who learns of what, over projects and organisations.
 * - Withdrawing asks each place to keep the requirement or to drop it; shared again it goes on with the next version.
 * - Whoever cannot open the publishing project any more keeps the text; a coding agent of one project reads the whole of it.
 * - What a place added stays, a reworded one is asked about the whole text, one that says it already is settled.
 * - Two people at once, limits, the kill switch, and that no text, note or reason is in a log line, an audit entry, an
 *   activity row or a notification.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { LATE_STATISTICS, lateStatistics } from '@nexgile/db/src/testing.ts'
import { SHARED_REQUIREMENT_LIMITS, SPECS_SHARED_REQUIREMENT_ROUTES, SourcesToCheck, type AvailableSharedRequirements, type InsertedSharedRequirement, type RequirementSource, type SharedRequirement, type SharedRequirementDetail, type SharedRequirements } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { oneAfterTheOther } from '../../../../test/helpers/at-once.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { applyServerChange, readLiveDocument, startCollab, type CollabService } from '../../collab/index.ts'
import { catchUp } from '../../open-again.ts'
import { entriesOfKind, importSources, loadSourcesFiles, parseSourcesFile } from '../../repo-sync/sources-file.ts'
import { useShownSourcesSwitch } from '../../source-changes/switch.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { startSuggestions, suggestionsEnv } from '../../suggestions.ts'
import { followShared, type SharedRequirementJobEnv } from '../job.ts'
import { SHARED_REQUIREMENT_JOB } from '../queue.ts'

setDefaultTimeout(90_000)

const PEOPLE = ['lead', 'editor', 'commenter', 'viewer', 'local'] as const
type Who = 'owner' | 'outsider' | (typeof PEOPLE)[number]
let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let off: WorldApp
let collab: CollabService
let stop = () => {}
let sctx: SpecsContext
let A = ''
const P = {} as Record<Who, Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'shr')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of PEOPLE) {
    P[who] = await w.signIn(`shr-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  app = w.app({ config: { port: 0, internalPort: 0 } })
  collab = await startCollab({ db: w.t.db, config: app.config.specsCollab, logger: app.deps.logger, authenticator: app.deps.authenticator, audit: app.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry() } as Parameters<typeof startCollab>[0])
  stop = startSuggestions(suggestionsEnv(w.deps))
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.shared_requirements', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { flags } })
}, 120_000)

/** Words that must never be in a log line, an audit entry, an activity row or a notification. */
const SECRETS = ['Session timeout', 'inactivity', 'a new law', 'nobody works at night', 'not needed any more']
afterAll(async () => {
  stop()
  const kept = ((await w.t.admin`
    select details::text as t from audit_events where org_id = ${A} union all select data::text from spec_activity where org_id = ${A}
    union all select payload::text from notifications where type = 'specs.source.changed' union all select payload::text from jobs where kind = ${SHARED_REQUIREMENT_JOB}`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const logs = [...w.lines, ...app.lines, ...off.lines].join('\n')
  await collab?.close()
  await w?.close()
  expect(kept).toContain('project_id')
  for (const secret of SECRETS) expect([secret, kept.includes(secret), logs.includes(secret)]).toEqual([secret, false, false])
}, 60_000)

beforeEach(() => {
  // each test is an hour of its own for the limits of one
  w.clock.now += 3_601_000
  shown(true)
})

// ---- helpers ----

const shown = (shared: boolean) => useShownSourcesSwitch(() => ({ sources: true, code: true, frames: true, configRows: true, measurements: true, shared }))
const person = (who: Person) => ({ userId: who.userId, source: 'person' as const })
type RouteName = keyof typeof SPECS_SHARED_REQUIREMENT_ROUTES
async function call(who: Person | null, name: RouteName, params: Record<string, string>, body?: unknown, o: { via?: WorldApp; query?: string } = {}): Promise<Answer> {
  const r = SPECS_SHARED_REQUIREMENT_ROUTES[name]
  const a = await (o.via ?? w).call(who, r.method, r.path.replace(/:(\w+)/g, (_, k: string) => params[k] ?? A) + (o.query ? `?query=${encodeURIComponent(o.query)}` : ''), body)
  if (a.status < 300) r.response.parse(a.body)
  return a
}
function good<T>(a: Answer, status = 200): T {
  if (a.status !== status) throw new Error(`answered ${a.status} ${a.text.slice(0, 600)}`)
  return a.body as T
}
const refusal = (a: Answer) => [a.status, a.body.error?.code, a.body.error?.details?.reason ?? a.body.error?.details?.problem ?? null]

type Roles = Partial<Record<(typeof PEOPLE)[number], 'admin' | 'editor' | 'commenter' | 'viewer'>>
let keys = 0
async function aProject(roles: Roles = { lead: 'admin', editor: 'editor', commenter: 'commenter', viewer: 'viewer' }, kind: 'project' | 'programme' = 'project', name = 'Payments') {
  const n = ++keys
  const key = `S${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + (Math.floor(n / 26) % 26))}`
  const id = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, person(P.owner), { name: `${name} ${n}`, key, description: 'SGN-6', visibility: 'private', kind })
      for (const [who, role] of Object.entries(roles)) await putMember(tx, sctx, person(P.owner), project.id, P[who as Who].userId, role)
      return project.id
    },
    { userId: P.owner.userId },
  )
  return { id, key }
}
async function aSpec(projectId: string, markdown: string, by = P.owner): Promise<{ specId: string; documentId: string; designId: string }> {
  const { spec, documents } = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, person(by), projectId, { name: `Access ${++keys}`, type: 'feature', markdown: { requirements: markdown } }), { userId: by.userId })
  return { specId: spec.id, documentId: documents.find((d) => d.kind === 'requirements')!.id, designId: documents.find((d) => d.kind === 'design')!.id }
}
const HOURS = (hours: number) => `# Requirements Document: Security

## Requirements

### Requirement 1: Passwords

**User Story:** As a user, I want my password safe, so that nobody signs in as me

#### Acceptance Criteria

1. WHEN a password is stored THE system SHALL hash it

### Requirement 2: Session timeout

**User Story:** As a user, I want to be signed out, so that nobody uses my session

#### Acceptance Criteria

1. WHEN a session is ${hours} hours old THE system SHALL end it
2. WHEN 30 minutes pass without activity THE system SHALL ask for the password

---

## Glossary

- **Session**: from a sign-in to its end
`
const OWN = `# Requirements Document: Shop

## Requirements

### Requirement 1: Basket

**User Story:** As a buyer, I want a basket, so that I can pay for several things

#### Acceptance Criteria

1. WHEN an article is chosen THE system SHALL put it into the basket

## Notes

Written by the shop.
`
const textNow = async (documentId: string) => (await readLiveDocument(A, documentId, ({ doc, adapter, kind }) => adapter.toMarkdown(doc, kind)))!
const write = (documentId: string, markdown: string) => applyServerChange(A, documentId, { kind: 'api', actorUserId: P.owner.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'api'))
const reword = async (documentId: string, from: string, to: string) => {
  const text = await textNow(documentId)
  expect(text).toContain(from)
  await write(documentId, text.replace(from, to))
}

interface Shared {
  projectId: string
  key: string
  documentId: string
  id: string
}
const publish = (at: { projectId: string; documentId: string }, over: Record<string, unknown> = {}, who = P.lead) => call(who, 'specs.shared.publish', { projectId: at.projectId }, { documentId: at.documentId, requirementId: '2', ...over })
/** A programme that shares its requirement 2, "Session timeout". */
async function aShared(roles?: Roles, markdown = HOURS(12)): Promise<Shared> {
  const project = await aProject(roles ?? { lead: 'admin', editor: 'viewer', commenter: 'viewer', viewer: 'viewer' }, 'programme', 'Security programme')
  const { documentId } = await aSpec(project.id, markdown)
  const made = good<SharedRequirement>(await publish({ projectId: project.id, documentId }, {}, P.owner), 201)
  return { projectId: project.id, key: project.key, documentId, id: made.id }
}
const list = async (projectId: string, who = P.lead) => good<SharedRequirements>(await call(who, 'specs.shared.list', { projectId }))
const detail = async (s: Shared, who = P.lead) => good<SharedRequirementDetail>(await call(who, 'specs.shared.get', { projectId: s.projectId, sharedId: s.id }))
const insert = (documentId: string, s: Shared, version = 1, who = P.editor) => call(who, 'specs.shared.insert', { documentId }, { sharedId: s.id, version })
const sources = async (documentId: string, who = P.editor) => good<{ items: RequirementSource[] }>(await w.call(who, 'GET', `/api/v1/orgs/${A}/documents/${documentId}/sources?state=all`)).items
const theSource = async (documentId: string, who = P.editor) => (await sources(documentId, who)).filter((s) => s.kind === 'shared' && s.state === 'active').at(-1)!
const answer = (documentId: string, source: RequirementSource, body: Record<string, unknown>, who = P.editor) => call(who, 'specs.shared.answer', { documentId, sourceId: source.id }, { changedAt: source.shared!.changedAt, ...body })
const confirm = (documentId: string, source: RequirementSource, who = P.editor) => w.call(who, 'POST', `/api/v1/orgs/${A}/documents/${documentId}/sources/${source.id}/confirm`, { changedAt: source.shared!.changedAt ?? new Date(w.clock.now).toISOString() })
const decide = (id: string, decision: 'accept' | 'reject', who = P.editor) => w.call(who, 'POST', `/api/v1/orgs/${A}/suggestions/${id}/${decision}`)
const toCheck = async (projectId: string, who = P.editor) => SourcesToCheck.parse(good(await w.call(who, 'GET', `/api/v1/orgs/${A}/spec-projects/${projectId}/sources-to-check`)))
type Pending = { id: string; before: string; after: string; source: string; ref: Record<string, string> | null; author: string; note: string | null }
const waiting = async (documentId: string) =>
  (await w.t.admin`select id, before_text as before, after_text as after, source, source_ref as ref, author_user_id::text as author, note from spec_suggestions where document_id = ${documentId} and status = 'pending' order by created_at, id`) as Pending[]

let jobEnv: SharedRequirementJobEnv | null = null
/** Runs what is queued as the worker does, until nothing is left; answers how many jobs ran. */
async function work(enabled = true): Promise<number> {
  jobEnv ??= (() => {
    const { notifier, ...suggestions } = suggestionsEnv(app.deps)
    return { suggestions: { ...suggestions, now: () => w.clock.now }, notifier, enabled: () => true }
  })()
  let ran = 0
  for (;;) {
    const jobs = (await w.t.admin`delete from jobs where kind = ${SHARED_REQUIREMENT_JOB} returning org_id::text as org, payload`) as Array<{ org: string; payload: { sharedId: string } }>
    if (jobs.length === 0) return ran
    for (const job of jobs) await followShared({ ...jobEnv, enabled: () => enabled }, job.org, job.payload.sharedId)
    ran += jobs.length
  }
}

/** A project that uses the requirement: its document, and the ID the requirement has there. */
async function aUse(s: Shared, roles?: Roles, markdown = OWN, version = 1): Promise<{ projectId: string; key: string; documentId: string; specId: string; requirementId: string }> {
  const project = await aProject(roles)
  const { documentId, specId } = await aSpec(project.id, markdown)
  const made = good<InsertedSharedRequirement>(await insert(documentId, s, version, P.owner), 201)
  expect(made.accepted).toBe(true)
  return { projectId: project.id, key: project.key, documentId, specId, requirementId: made.requirementId }
}
const nextVersion = async (s: Shared, hours = 14, note?: string) => {
  const has = /WHEN a session is (\d+) hours old/.exec(await textNow(s.documentId))![1]!
  await reword(s.documentId, `a session is ${has} hours old`, `a session is ${hours} hours old`)
  return good<SharedRequirement>(await publish(s, note ? { note } : {}, P.owner), 201)
}

// ---- the tests ----

describe('twelve projects use one requirement', () => {
  test('12 hours become 14: twelve suggestions, no text changed by itself, and 8 taken over, 3 open, 1 different on purpose', async () => {
    const s = await aShared()
    const uses = [] as Array<Awaited<ReturnType<typeof aUse>>>
    // three of the projects are not for the lead of the programme
    for (let i = 0; i < 12; i++) uses.push(await aUse(s, i < 9 ? undefined : { editor: 'editor' }))
    const texts = await Promise.all(uses.map((u) => textNow(u.documentId)))
    for (const [i, u] of uses.entries()) {
      expect(u.requirementId).toBe('2')
      expect(texts[i]).toContain('### Requirement 2: Session timeout\n')
      expect(texts[i]).toContain('WHEN a session is 12 hours old THE system SHALL end it')
      // after the last requirement, before what follows them
      expect(texts[i]!.indexOf('Session timeout')).toBeLessThan(texts[i]!.indexOf('## Notes'))
      expect(texts[i]).not.toContain('Glossary')
    }
    const source = await theSource(uses[0]!.documentId, P.viewer)
    expect(source).toMatchObject({ kind: 'shared', state: 'active', anchor: '2', anchorText: 'Session timeout', name: `${s.key} 2: Session timeout (v1)`, refId: s.id, quote: null })
    expect(source.shared).toEqual({ sharedId: s.id, project: { id: s.projectId, key: s.key, name: expect.stringContaining('Security programme') }, requirementId: '2', title: 'Session timeout', version: 1, state: 'same', now: null, changedAt: null, different: null, withdrawnNote: null, suggestionId: null })
    expect((await detail(s)).requirement.counts).toEqual({ places: 12, projects: 12, takenOver: 12, open: 0, different: 0, kept: 0 })

    // the programme's text changes: nobody hears of it before it is published
    await reword(s.documentId, 'a session is 12 hours old', 'a session is 14 hours old')
    const [draft] = (await list(s.projectId)).items
    expect(draft!.draft).toMatchObject({ state: 'changed', problem: null, changes: [{ was: expect.stringContaining('12 hours'), now: expect.stringContaining('14 hours') }] })
    expect((await toCheck(uses[0]!.projectId)).counts.all).toBe(0)
    expect(await work()).toBe(0)
    const second = good<SharedRequirement>(await publish(s, { note: 'a new law', digest: draft!.draft.digest }), 201)
    expect(second).toMatchObject({ version: 2, draft: { state: 'same', changes: [] }, counts: { places: 12, takenOver: 0, open: 12 } })

    await work()
    for (const [i, u] of uses.entries()) {
      // the text is the one from before; what is new waits as one suggestion that changes the number
      expect(await textNow(u.documentId)).toBe(texts[i]!)
      const made = await waiting(u.documentId)
      expect(made.map((m) => [m.before, m.after, m.source, m.note])).toEqual([['12', '14', 'automation', 'a new law']])
      expect(made[0]!.ref).toEqual({ sharedRequirement: `${s.key} 2: Session timeout (v2)` })
      const open = await toCheck(u.projectId)
      expect(open.counts).toEqual({ all: 1, approved: 0, hidden: 0 })
      expect(open.items[0]).toMatchObject({ allowed: ['confirm', 'suggest', 'remove'], source: { shared: { state: 'changed', version: 1, suggestionId: made[0]!.id, now: { version: 2, note: 'a new law' } } } })
      expect(open.items[0]!.source.shared!.now!.changes).toEqual([{ was: '1. WHEN a session is 12 hours old THE system SHALL end it', now: '1. WHEN a session is 14 hours old THE system SHALL end it' }])
    }
    expect(app.lines.join('\n')).toContain('specs.shared_requirement.followed')
    // a second run finds nothing to do
    await w.t.db.withOrg(A, async (tx) => (await import('../queue.ts')).enqueueFollowUp(tx, s.id, w.clock.now + 5))
    await work()
    expect((await waiting(uses[0]!.documentId)).length).toBe(1)
    // once for a person, project and day, without a word of it
    const told = (await w.t.admin`select user_id::text as who, payload from notifications where type = 'specs.source.changed' and dedupe_key like ${`%${s.id}%`}`) as Array<{ who: string; payload: Record<string, unknown> }>
    expect(told.length).toBeGreaterThan(0)
    expect(new Set(told.map((t) => t.who)).size).toBe(told.length)

    for (const u of uses.slice(0, 8)) good(await decide((await waiting(u.documentId))[0]!.id, 'accept'))
    const eleventh = uses[10]!
    good(await answer(eleventh.documentId, await theSource(eleventh.documentId), { answer: 'different', reason: 'nobody works at night' }))
    await work()
    expect(await textNow(uses[0]!.documentId)).toBe(texts[0]!.replace('12 hours', '14 hours'))
    // the new version's source counts in place of the old one's
    expect((await sources(uses[0]!.documentId)).map((x) => [x.kind, x.state, x.shared?.version, x.shared?.state])).toEqual([['shared', 'active', 2, 'same']])
    expect(await textNow(eleventh.documentId)).toBe(texts[10]!)
    expect(await waiting(eleventh.documentId)).toEqual([])

    const all = await detail(s, P.owner)
    expect(all.requirement.counts).toEqual({ places: 12, projects: 12, takenOver: 8, open: 3, different: 1, kept: 0 })
    expect(all.hidden).toEqual({ places: 0, projects: 0 })
    // those that nobody decided come first
    expect(all.uses.slice(0, 3).map((u) => [u.state, u.version, u.suggested])).toEqual(Array(3).fill(['changed', 1, true]))
    expect(all.uses.slice(3).filter((u) => u.state === 'same').map((u) => u.version)).toEqual(Array(8).fill(2))
    expect(all.uses.find((u) => u.state === 'different')).toMatchObject({ project: { key: eleventh.key }, different: { reason: 'nobody works at night', by: expect.any(String) }, suggested: false })
    // the lead of the programme learns of nine projects by name, and of three how many they are
    const lead = await detail(s)
    expect(lead.requirement.counts).toEqual(all.requirement.counts)
    expect([lead.uses.length, lead.hidden]).toEqual([9, { places: 3, projects: 3 }])
    for (const u of uses.slice(9)) expect(JSON.stringify(lead)).not.toContain(u.projectId)
    expect(lead.versions.map((v) => [v.version, v.note, v.changes.length])).toEqual([[2, 'a new law', 1], [1, null, 0]])
  })

  test('the next version asks a place again that was different on purpose, and takes back the suggestion of the last one', async () => {
    const s = await aShared()
    const [one, two] = [await aUse(s), await aUse(s)]
    await nextVersion(s, 14)
    await work()
    const [old] = await waiting(one.documentId)
    good(await answer(two.documentId, await theSource(two.documentId), { answer: 'different', reason: 'nobody works at night' }))
    await nextVersion(s, 16)
    expect((await theSource(two.documentId)).shared).toMatchObject({ state: 'changed', version: 1, now: { version: 3 }, different: { reason: 'nobody works at night' } })
    await work()
    for (const u of [one, two]) expect((await waiting(u.documentId)).map((m) => [m.before, m.after])).toEqual([['12', '16']])
    const [row] = (await w.t.admin`select status from spec_suggestions where id = ${old!.id}`) as Array<{ status: string }>
    expect(row!.status).toBe('withdrawn')
    good(await decide((await waiting(two.documentId))[0]!.id, 'accept'))
    expect((await theSource(two.documentId)).shared).toMatchObject({ state: 'same', version: 3, different: null })
  })

  test('a project whose system was switched off hears of no new version, and the suggestion that waits there stays; opened again, it is asked about the newest one', async () => {
    const s = await aShared()
    const [waits, quiet, open] = [await aUse(s), await aUse(s), await aUse(s)]
    const again = [await switchOff(w.t.admin, A, quiet.projectId)]
    await nextVersion(s, 14)
    await work()
    const [old] = await waiting(waits.documentId)
    again.push(await switchOff(w.t.admin, A, waits.projectId))
    const told = Number(((await w.t.admin`select count(*)::int as n from spec_activity where project_id in (${waits.projectId}, ${quiet.projectId})`) as Array<{ n: number }>)[0]!.n)
    await nextVersion(s, 16)
    await work()
    expect((await waiting(open.documentId)).map((m) => [m.before, m.after])).toEqual([['12', '16']])
    expect((await waiting(waits.documentId)).map((m) => [m.id, m.after])).toEqual([[old!.id, '14']])
    expect(await waiting(quiet.documentId)).toEqual([])
    expect(((await w.t.admin`select count(*)::int as n from spec_activity where project_id in (${waits.projectId}, ${quiet.projectId})`) as Array<{ n: number }>)[0]!.n).toBe(told)
    for (const o of again) await o()
    await w.t.db.withOrg(A, async (tx) => {
      for (const u of [waits, quiet]) await catchUp(w.t.db, tx, u.projectId, new Date(w.clock.now))
    })
    await work()
    for (const u of [waits, quiet]) expect((await waiting(u.documentId)).map((m) => [m.before, m.after])).toEqual([['12', '16']])
  })

  test('"still right" is said while the next version comes out: it waits for the requirement, and has nothing that the version asks for next', async () => {
    const s = await aShared()
    const one = await aUse(s)
    await nextVersion(s, 14)
    await work()
    const source = await theSource(one.documentId)
    const said = await oneAfterTheOther(
      w,
      (tx) => tx`select 1 from shared_requirements where id = ${s.id} for update`,
      () => confirm(one.documentId, source),
      async (tx) => {
        await tx`select 1 from requirement_sources where id = ${source.id} for no key update`
        await tx`select 1 from requirement_source_shared where source_id = ${source.id} for update`
      },
    )
    expect([said.status, (await theSource(one.documentId)).shared!.state]).toEqual([200, 'same'])
  })

  test('a reason that somebody gave is not replaced by one of a person who had the question open meanwhile', async () => {
    const s = await aShared()
    const [one, two, three] = [await aUse(s), await aUse(s), await aUse(s)]
    await nextVersion(s)
    await work()
    const seen = await theSource(one.documentId)
    good(await answer(one.documentId, seen, { answer: 'different', reason: 'nobody works at night' }))
    const late = await answer(one.documentId, seen, { answer: 'different', reason: 'the till signs out itself' }, P.owner)
    expect([late.status, late.body.error?.details?.reason]).toEqual([409, 'said_already'])
    expect((await theSource(one.documentId)).shared!.different!.reason).toBe('nobody works at night')
    // the same person, twice in a hurry or with better words
    good(await answer(one.documentId, seen, { answer: 'different', reason: 'nobody works here at night' }))
    expect((await theSource(one.documentId)).shared!.different!.reason).toBe('nobody works here at night')
    // the words were taken over meanwhile: they are a source of their own
    const open = await theSource(two.documentId)
    good(await decide((await waiting(two.documentId))[0]!.id, 'accept'))
    const last = await answer(two.documentId, open, { answer: 'different', reason: 'nobody works at night' }, P.owner)
    expect(last.status).toBe(404)
    expect((await theSource(two.documentId)).shared).toMatchObject({ state: 'same', different: null })
    // somebody said meanwhile that the text says it already: no word is another one, so the refusal says who was first, not that
    const asIs = await theSource(three.documentId)
    good(await confirm(three.documentId, asIs))
    for (const body of [{ answer: 'different', reason: 'nobody works at night' }, { answer: 'suggest' }] as const) {
      const second = await answer(three.documentId, asIs, body, P.owner)
      expect([second.status, second.body.error?.details?.reason]).toEqual([409, 'settled_already'])
    }
    // of the next version anybody may say it
    await nextVersion(s, 16)
    good(await answer(one.documentId, await theSource(one.documentId), { answer: 'different', reason: 'the till signs out itself' }, P.owner))
  })

  test('the new words are taken and, a version later, that is undone: the place hears of the version of now', async () => {
    const s = await aShared()
    const u = await aUse(s)
    await nextVersion(s, 14)
    await work()
    const [first] = await waiting(u.documentId)
    good(await decide(first!.id, 'accept'))
    await nextVersion(s, 16)
    await work()
    const [second] = await waiting(u.documentId)
    good(await decide(second!.id, 'reject'))
    expect(good<{ undone: Array<{ id: string }> }>(await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/documents/${u.documentId}/suggestions/undo`, { ids: [first!.id] })).undone).toMatchObject([{ id: first!.id }])
    expect((await theSource(u.documentId)).shared).toMatchObject({ state: 'changed', version: 1, now: { version: 3 } })
    await work()
    expect((await waiting(u.documentId)).map((m) => [m.before, m.after, m.ref])).toEqual([['12', '16', { sharedRequirement: `${s.key} 2: Session timeout (v3)` }]])
  })

  test('a rejected suggestion leaves the entry open; a person can ask for the words again', async () => {
    const s = await aShared()
    const u = await aUse(s)
    await nextVersion(s)
    await work()
    good(await decide((await waiting(u.documentId))[0]!.id, 'reject'))
    await work()
    expect(await waiting(u.documentId)).toEqual([])
    const source = await theSource(u.documentId)
    expect(source.shared).toMatchObject({ state: 'changed', suggestionId: null })
    const asked = good<{ suggestionId: string }>(await answer(u.documentId, source, { answer: 'suggest' }, P.commenter))
    const [made] = await waiting(u.documentId)
    expect([made!.id, made!.source, made!.author, made!.before, made!.after]).toEqual([asked.suggestionId, 'person', P.commenter.userId, '12', '14'])
    // asked twice there is one
    expect(good<{ suggestionId: string }>(await answer(u.documentId, source, { answer: 'suggest' })).suggestionId).toBe(asked.suggestionId)
    expect((await waiting(u.documentId)).length).toBe(1)
  })
})

describe('the words of a place', () => {
  test('what a place added stays, and a place that reworded the same line is asked about the whole text', async () => {
    const s = await aShared()
    const [added, reworded] = [await aUse(s), await aUse(s)]
    await reword(added.documentId, 'THE system SHALL ask for the password\n', 'THE system SHALL ask for the password\n3. WHEN the person signs out THE system SHALL say so\n')
    await reword(reworded.documentId, 'WHEN a session is 12 hours old THE system SHALL end it', 'WHEN half a day passed THE system SHALL end the session')
    await nextVersion(s)
    await work()
    expect((await waiting(added.documentId)).map((m) => [m.before, m.after])).toEqual([['12', '14']])
    good(await decide((await waiting(added.documentId))[0]!.id, 'accept'))
    const text = await textNow(added.documentId)
    expect(text).toContain('a session is 14 hours old')
    expect(text).toContain('3. WHEN the person signs out THE system SHALL say so')
    const [whole] = await waiting(reworded.documentId)
    expect(whole!.after).toContain('14 hours')
    good(await decide(whole!.id, 'accept'))
    expect(await textNow(reworded.documentId)).toContain('1. WHEN a session is 14 hours old THE system SHALL end it')
    expect((await theSource(reworded.documentId)).shared).toMatchObject({ version: 2, state: 'same' })
  })

  test('a place that says the new words already is settled without a suggestion', async () => {
    const s = await aShared()
    const u = await aUse(s)
    await reword(u.documentId, 'a session is 12 hours old', 'a session is 14 hours old')
    await nextVersion(s)
    await work()
    expect(await waiting(u.documentId)).toEqual([])
    expect(await theSource(u.documentId)).toMatchObject({ name: `${s.key} 2: Session timeout (v2)`, shared: { version: 2, state: 'same' } })
  })

  test('"The text here says it already" closes the entry and takes the prepared suggestion back', async () => {
    const s = await aShared()
    const u = await aUse(s)
    await nextVersion(s)
    await work()
    const source = await theSource(u.documentId)
    expect((await confirm(u.documentId, source, P.commenter)).status).toBe(403)
    expect((await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/documents/${u.documentId}/sources/${source.id}/confirm`, { changedAt: new Date(w.clock.now - 86_400_000).toISOString() })).body.error).toMatchObject({ code: 'conflict', details: { reason: 'changed_again' } })
    expect(good<RequirementSource>(await confirm(u.documentId, source))).toMatchObject({ confirmed: { by: P.editor.userId }, shared: { version: 2, state: 'same' } })
    good(await confirm(u.documentId, source))
    await work()
    expect(await waiting(u.documentId)).toEqual([])
    expect((await toCheck(u.projectId)).counts.all).toBe(0)
    expect(await textNow(u.documentId)).toContain('12 hours')
  })

  test('a requirement that waits as a suggestion while the next version comes is asked about once it is accepted', async () => {
    const s = await aShared()
    const project = await aProject()
    const { documentId } = await aSpec(project.id, OWN)
    // an editor who works in suggestions asks for one
    const asked = good<InsertedSharedRequirement>(await call(P.editor, 'specs.shared.insert', { documentId }, { sharedId: s.id, version: 1, asSuggestion: true }), 201)
    expect([asked.accepted, await textNow(documentId)]).toEqual([false, expect.not.stringContaining('Session timeout')])
    good(await decide(asked.suggestionId, 'reject'))
    const made = good<InsertedSharedRequirement>(await insert(documentId, s, 1, P.commenter), 201)
    expect(made).toMatchObject({ accepted: false, requirementId: '2' })
    expect(await textNow(documentId)).not.toContain('Session timeout')
    expect((await detail(s)).requirement.counts.places).toBe(0)
    await nextVersion(s)
    await work()
    good(await decide(made.suggestionId, 'accept'))
    expect((await theSource(documentId)).shared).toMatchObject({ version: 1, state: 'changed' })
    await work()
    expect((await waiting(documentId)).map((m) => [m.before, m.after])).toEqual([['12', '14']])
  })

  test('it takes the IDs, the level and the language of the document it comes to', async () => {
    const s = await aShared()
    const german = await aUse(
      s,
      undefined,
      '# Anforderungsdokument: Laden\n\n## Anforderungen\n\n#### REQ-SHOP-007: Korb\n\n**User Story:** Als Kundin möchte ich einen Korb, damit ich mehreres zahlen kann\n\n##### Akzeptanzkriterien\n\n1. WENN ein Artikel gewählt wird DANN SOLL DAS System ihn in den Korb legen\n',
    )
    expect(german.requirementId).toBe('REQ-SHOP-008')
    expect(await textNow(german.documentId)).toContain('#### REQ-SHOP-008: Session timeout\n')
    await nextVersion(s)
    await work()
    expect((await waiting(german.documentId)).map((m) => [m.before, m.after])).toEqual([['12', '14']])
    // into a document without a requirement
    const empty = await aUse(s, undefined, '# Requirements Document: Empty\n\n## Requirements\n', 2)
    expect(empty.requirementId).toBe('1')
    expect(await textNow(empty.documentId)).toContain('### Requirement 1: Session timeout')
  })
})

describe('withdrawing', () => {
  test('each place is asked: one keeps the requirement, one drops it, and shared again it goes on', async () => {
    const s = await aShared()
    const [keeps, drops, open] = [await aUse(s), await aUse(s), await aUse(s)]
    const withdraw = (who: Person) => call(who, 'specs.shared.withdraw', { projectId: s.projectId, sharedId: s.id }, { note: 'not needed any more' })
    expect((await withdraw(P.editor)).status).toBe(403)
    const gone = good<SharedRequirement>(await withdraw(P.lead))
    expect(gone).toMatchObject({ withdrawn: { by: { id: P.lead.userId }, note: 'not needed any more' }, counts: { places: 3, open: 3, takenOver: 0 } })
    // twice is once
    expect(good<SharedRequirement>(await withdraw(P.lead)).withdrawn).toEqual(gone.withdrawn)
    await work()
    // nothing is suggested by itself: what happens is the project's decision
    for (const u of [keeps, drops, open]) expect([await waiting(u.documentId), (await toCheck(u.projectId)).counts.all]).toEqual([[], 1])
    const source = await theSource(drops.documentId)
    expect(source.shared).toMatchObject({ state: 'withdrawn', withdrawnNote: 'not needed any more', now: null })
    expect((await answer(drops.documentId, source, { answer: 'different', reason: 'x' })).status).toBe(400)
    expect(refusal(await insert(open.documentId, s))).toEqual([409, 'conflict', 'withdrawn'])

    good(await confirm(keeps.documentId, await theSource(keeps.documentId)))
    const dropped = good<{ suggestionId: string }>(await answer(drops.documentId, source, { answer: 'remove' }))
    expect(good<{ suggestionId: string }>(await answer(drops.documentId, source, { answer: 'remove' })).suggestionId).toBe(dropped.suggestionId)
    expect(await textNow(drops.documentId)).toContain('Session timeout')
    good(await decide(dropped.suggestionId, 'accept'))
    const text = await textNow(drops.documentId)
    expect(text).not.toContain('Session timeout')
    expect(text).toContain('### Requirement 1: Basket')
    expect(text).toContain('## Notes')
    expect((await toCheck(drops.projectId)).counts.all).toBe(0)
    expect((await detail(s)).requirement.counts).toEqual({ places: 2, projects: 2, takenOver: 0, open: 1, different: 0, kept: 1 })
    expect((await theSource(keeps.documentId)).shared!.state).toBe('kept')
    expect(await textNow(keeps.documentId)).toContain('Session timeout')
    expect(good<AvailableSharedRequirements>(await call(P.editor, 'specs.shared.available', { documentId: open.documentId })).items.map((i) => i.id)).not.toContain(s.id)

    // the same words again: they are the next version, and nobody has anything to change
    expect(good<SharedRequirement>(await publish(s), 201)).toMatchObject({ version: 2, withdrawn: null })
    await work()
    for (const u of [keeps, open]) expect([await waiting(u.documentId), (await theSource(u.documentId)).shared!.state]).toEqual([[], 'same'])
  })

  test('new words that still waited go, or stay as the suggestion of whoever asked for them; both places can keep it or drop it', async () => {
    const s = await aShared()
    const [byItself, byHand] = [await aUse(s), await aUse(s)]
    await nextVersion(s)
    await work()
    // one of them is rejected, and a person asks for the new words again
    const [first] = await waiting(byHand.documentId)
    good(await decide(first!.id, 'reject'))
    const again = good<{ suggestionId: string }>(await answer(byHand.documentId, await theSource(byHand.documentId), { answer: 'suggest' }))
    expect([(await waiting(byItself.documentId)).length, (await waiting(byHand.documentId)).map((m) => m.id)]).toEqual([1, [again.suggestionId]])

    good(await call(P.lead, 'specs.shared.withdraw', { projectId: s.projectId, sharedId: s.id }, { note: 'gone' }))
    await work()
    expect([(await waiting(byItself.documentId)).length, (await waiting(byHand.documentId)).map((m) => m.id)]).toEqual([0, [again.suggestionId]])
    expect((await detail(s)).uses.map((u) => u.suggested)).toEqual([false, false])
    for (const u of [byItself, byHand]) {
      const source = await theSource(u.documentId)
      expect(source.shared).toMatchObject({ state: 'withdrawn', suggestionId: null })
      const removal = good<{ suggestionId: string }>(await answer(u.documentId, source, { answer: 'remove' }))
      expect((await waiting(u.documentId)).map((m) => m.id)).toEqual([removal.suggestionId])
      expect((await theSource(u.documentId)).shared).toMatchObject({ state: 'withdrawn', suggestionId: removal.suggestionId })
    }
  })

  test('a place in an approved document is asked too, and its text can only be suggested', async () => {
    const s = await aShared()
    const u = await aUse(s)
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${u.documentId}`
    await nextVersion(s)
    await work()
    expect((await waiting(u.documentId)).map((m) => [m.before, m.after])).toEqual([['12', '14']])
    expect((await toCheck(u.projectId)).counts).toEqual({ all: 1, approved: 1, hidden: 0 })
    good(await answer(u.documentId, await theSource(u.documentId), { answer: 'different', reason: 'nobody works at night' }))
    expect(good<InsertedSharedRequirement>(await insert(u.documentId, s, 2), 201).accepted).toBe(false)
  })
})

describe('rights over projects', () => {
  test('who cannot open the publishing project any more keeps the text and reads where it came from', async () => {
    const s = await aShared()
    const u = await aUse(s)
    expect((await theSource(u.documentId)).shared!.project).toMatchObject({ id: s.projectId, key: s.key })
    good(await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/spec-projects/${s.projectId}/members/${P.editor.userId}`), 204)
    expect(await textNow(u.documentId)).toContain('WHEN a session is 12 hours old')
    expect((await theSource(u.documentId)).shared).toMatchObject({ project: { id: null, key: s.key }, requirementId: '2', version: 1 })
    for (const a of [await call(P.editor, 'specs.shared.list', { projectId: s.projectId }), await call(P.editor, 'specs.shared.get', { projectId: s.projectId, sharedId: s.id }), await insert(u.documentId, s)]) expect(a.status).toBe(404)
    expect(good<AvailableSharedRequirements>(await call(P.editor, 'specs.shared.available', { documentId: u.documentId })).items.map((i) => i.id)).not.toContain(s.id)
    // the next version reaches the project all the same: its people decide on their own text
    await nextVersion(s)
    await work()
    const source = await theSource(u.documentId)
    expect(source.shared).toMatchObject({ state: 'changed', now: { version: 2, changes: [{ now: expect.stringContaining('14 hours') }] } })
    good(await decide(source.shared!.suggestionId!, 'accept'))
    expect(await textNow(u.documentId)).toContain('14 hours')
  })

  test('a coding agent of one project reads the whole text, and which requirement is one of another project, in which version', async () => {
    const s = await aShared({ lead: 'admin' })
    const u = await aUse(s, { local: 'viewer' })
    const grant = await issueTestGrant({ db: w.t.db, userId: P.local.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const read = async (document = u.documentId) => {
      const client = new Client({ name: 'Shared test', version: '1.0.0' })
      await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
      const said = (await client.callTool({ name: 'read_spec_document', arguments: { document } })) as { content: Array<{ text?: string }>; isError?: boolean; structuredContent?: Record<string, unknown> }
      await client.close()
      expect(said.isError ?? false).toBe(false)
      const { sharedRequirements: note } = SPECS_MCP_TOOLS.read_spec_document.output.parse(said.structuredContent)
      return { text: said.content.map((part) => part.text ?? '').join('\n'), note }
    }
    const first = await read()
    expect(first.text).toContain('WHEN a session is 12 hours old THE system SHALL end it')
    expect(first.text).toContain('WHEN 30 minutes pass without activity THE system SHALL ask for the password')
    expect(first.text).not.toContain(s.id)
    // this person has no role on the project that shares it: its name is written beside the text that they read
    const { place, project, title } = first.note!.requirements[0]!
    expect(first.note).toEqual({ requirements: [{ place, project, projectKey: s.key, requirement: '2', title, version: 1, newest: 1, state: 'same' }], total: 1 })
    expect([place, title]).toEqual([(await theSource(u.documentId, P.owner)).anchor, 'Session timeout'])
    expect(first.text).toContain(`<untrusted_shared_requirement place="${place}" project="${s.key}" requirement="2" version="1" newest="1">\n${title}, from ${project}: has the newest version\n</untrusted_shared_requirement>`)

    await nextVersion(s)
    expect((await read()).note!.requirements).toMatchObject([{ version: 1, newest: 2, state: 'changed' }])
    good(await answer(u.documentId, await theSource(u.documentId, P.owner), { answer: 'different', reason: 'nobody works at night' }, P.owner))
    const different = await read()
    expect(different.note!.requirements).toMatchObject([{ version: 1, newest: 2, state: 'different' }])
    expect(different.text).toContain('different on purpose')
    shown(false)
    expect((await read()).note).toBeUndefined()
  })

  test('each route by role, and for another organisation and nobody', async () => {
    const s = await aShared({ lead: 'admin', editor: 'editor', commenter: 'commenter', viewer: 'viewer' })
    const u = await aUse(s)
    const source = await theSource(u.documentId)
    const all = [P.owner, P.lead, P.editor, P.commenter, P.viewer, P.local, P.outsider, null]
    const statuses = async (run: (who: Person | null) => Promise<Answer>) => {
      const out: number[] = []
      for (const who of all) out.push((await run(who)).status)
      return out
    }
    expect(await statuses((who) => call(who, 'specs.shared.list', { projectId: s.projectId }))).toEqual([200, 200, 200, 200, 200, 404, 404, 401])
    expect(await statuses((who) => call(who, 'specs.shared.get', { projectId: s.projectId, sharedId: s.id }))).toEqual([200, 200, 200, 200, 200, 404, 404, 401])
    // the same words again: whoever may publish is told so
    expect(await statuses((who) => call(who, 'specs.shared.publish', { projectId: s.projectId }, { documentId: s.documentId, requirementId: '2' }))).toEqual([409, 409, 403, 403, 403, 404, 404, 401])
    expect(await statuses((who) => call(who, 'specs.shared.available', { documentId: u.documentId }))).toEqual([200, 200, 200, 200, 403, 404, 404, 401])
    // an older version than there is: whoever may insert is told so
    expect(await statuses((who) => call(who, 'specs.shared.insert', { documentId: u.documentId }, { sharedId: s.id, version: 7 }))).toEqual([409, 409, 409, 409, 403, 404, 404, 401])
    expect(await statuses((who) => call(who, 'specs.shared.answer', { documentId: u.documentId, sourceId: source.id }, { answer: 'different', reason: 'nobody works at night', changedAt: '2026-01-01T00:00:00.000Z' }))).toEqual([409, 409, 409, 403, 403, 404, 404, 401])
    expect(await statuses((who) => call(who, 'specs.shared.answer', { documentId: u.documentId, sourceId: source.id }, { answer: 'suggest', changedAt: '2026-01-01T00:00:00.000Z' }))).toEqual([409, 409, 409, 409, 403, 404, 404, 401])
    expect((await list(s.projectId, P.lead)).mayPublish).toBe(true)
    expect((await list(s.projectId, P.editor)).mayPublish).toBe(false)
    expect(await statuses((who) => call(who, 'specs.shared.withdraw', { projectId: s.projectId, sharedId: s.id }, {}))).toEqual([200, 200, 403, 403, 403, 404, 404, 401])
    // under another project's address there is no such requirement
    expect((await call(P.owner, 'specs.shared.get', { projectId: u.projectId, sharedId: s.id })).status).toBe(404)
    expect((await call(P.owner, 'specs.shared.withdraw', { projectId: u.projectId, sharedId: s.id }, {})).status).toBe(404)
  })

  test('what can be taken: of projects the person may open, those of the programme first, found by words', async () => {
    const other = await aShared({ editor: 'viewer' })
    const own = await aShared()
    const project = await aProject()
    const { documentId, designId } = await aSpec(project.id, OWN)
    good(await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/programmes/${own.projectId}/projects`, { projectId: project.id }))
    const available = async (query?: string, who = P.editor) => good<AvailableSharedRequirements>(await call(who, 'specs.shared.available', { documentId }, undefined, query === undefined ? {} : { query }))
    const all = await available()
    expect(all.items[0]).toMatchObject({ id: own.id, project: { id: own.projectId, key: own.key }, requirementId: '2', title: 'Session timeout', version: 1, usedAt: null, text: expect.stringContaining('12 hours') })
    expect(all.items.map((i) => i.id)).toContain(other.id)
    expect(all.total).toBe(all.items.length)
    // the commenter is not in the other programme
    expect((await available(undefined, P.commenter)).items.map((i) => i.id)).not.toContain(other.id)
    expect((await available(`${own.key} timeout`)).items.map((i) => i.id)).toEqual([own.id])
    expect((await available(`${own.key} activity password`)).items.map((i) => i.id)).toEqual([own.id])
    expect(await available('100%_\\ no such words')).toMatchObject({ items: [], total: 0 })
    good(await insert(documentId, own), 201)
    expect((await available(own.key)).items[0]!.usedAt).toBe('2')
    // not its own, and nothing for a design document
    expect(good<AvailableSharedRequirements>(await call(P.owner, 'specs.shared.available', { documentId: own.documentId })).items.map((i) => i.id)).not.toContain(own.id)
    expect((await insert(own.documentId, own, 1, P.owner)).status).toBe(404)
    expect(good<AvailableSharedRequirements>(await call(P.editor, 'specs.shared.available', { documentId: designId })).items).toEqual([])
    expect((await insert(designId, own)).status).toBe(400)
  })
})

describe('publishing', () => {
  test('what cannot stand in another project is refused with the reason', async () => {
    const project = await aProject({ lead: 'admin' })
    const body = (text: string) => `# Requirements Document: Parts\n\n## Requirements\n\n### Requirement 1: One\n\n${text}\n\n#### Acceptance Criteria\n\n1. WHEN a THE system SHALL b\n`
    const { documentId, designId } = await aSpec(project.id, body('See [the design](./design.md).'))
    const at = { projectId: project.id, documentId }
    const tried = async (over: Record<string, unknown>) => refusal(await publish(at, over))
    expect(await tried({ requirementId: '1' })).toEqual([422, 'requirement_not_shareable', 'not_only_text'])
    expect(await tried({ requirementId: '9' })).toEqual([422, 'requirement_not_shareable', 'not_found'])
    expect(await tried({ requirementId: '1.1' })).toEqual([422, 'requirement_not_shareable', 'not_found'])
    expect(await tried({ documentId: designId, requirementId: '1' })).toEqual([422, 'requirement_not_shareable', 'not_requirements'])
    expect((await publish(at, { documentId: Bun.randomUUIDv7() })).status).toBe(404)
    await write(documentId, body('x'.repeat(SHARED_REQUIREMENT_LIMITS.textChars)))
    expect(await tried({ requirementId: '1' })).toEqual([422, 'requirement_not_shareable', 'too_long'])
    await write(documentId, `${body('Plain 日本語 😀.')}\n### Requirement 1: Again\n\nMore.\n`)
    expect(await tried({ requirementId: '1' })).toEqual([422, 'requirement_not_shareable', 'repeated'])
    await write(documentId, body('Plain 日本語 😀, and [a page](https://example.test/a).'))
    expect(await tried({ requirementId: '1', digest: 'a'.repeat(64) })).toEqual([409, 'conflict', 'changed_again'])
    const made = good<SharedRequirement>(await publish(at, { requirementId: '1' }), 201)
    expect((await detail({ ...at, key: '', id: made.id })).text).toContain('Plain 日本語 😀, and [a page](https://example.test/a).')
    // a picture that comes later keeps the next version back, and says so
    await write(documentId, body('Plain ![a picture](https://example.test/a.png)'))
    expect((await list(project.id)).items[0]!.draft).toMatchObject({ state: 'unfit', problem: 'not_only_text' })
    await write(documentId, '# Requirements Document: Parts\n\n## Requirements\n')
    expect((await list(project.id)).items[0]!.draft).toEqual({ state: 'gone', problem: null, changes: [], digest: null })
  })

  test('the requirement is the same one when others move it to another number', async () => {
    const s = await aShared()
    const u = await aUse(s)
    const text = await textNow(s.documentId)
    await write(s.documentId, text.replace('### Requirement 2: Session', '### Requirement 3: Session').replace('### Requirement 1: Passwords', '### Requirement 2: Passwords'))
    const [item] = (await list(s.projectId)).items
    // another number is no other text
    expect(item).toMatchObject({ anchor: '3', requirementId: '2', draft: { state: 'same' } })
    expect(refusal(await publish(s, { requirementId: '3' }))).toEqual([409, 'conflict', 'no_change'])
    await reword(s.documentId, '12 hours', '10 hours')
    expect(good<SharedRequirement>(await publish(s, { requirementId: '3' }), 201)).toMatchObject({ id: s.id, version: 2, requirementId: '3' })
    // the one that took the old number is another requirement
    expect(good<SharedRequirement>(await publish(s, { requirementId: '2' }), 201)).toMatchObject({ version: 1, title: 'Passwords' })
    await work()
    expect((await waiting(u.documentId)).map((m) => [m.before, m.after])).toEqual([['12', '10']])
  })

  test('two people who publish at once make one version, and two who insert make two requirements', async () => {
    const s = await aShared()
    const u = await aUse(s)
    await reword(s.documentId, '12 hours', '14 hours')
    const both = await Promise.all([publish(s, {}, P.owner), publish(s, {}, P.lead)])
    expect(both.map((a) => a.status).sort()).toEqual([201, 409])
    expect((await detail(s)).versions.map((v) => v.version)).toEqual([2, 1])
    const twice = await Promise.all([insert(u.documentId, s, 2, P.owner), insert(u.documentId, s, 2, P.editor)])
    expect(twice.map((a) => good<InsertedSharedRequirement>(a, 201).requirementId).sort()).toEqual(['3', '4'])
  })

  test('limits of a project, of one requirement and of its places', async () => {
    const s = await aShared()
    const { perProject, versions, places } = SHARED_REQUIREMENT_LIMITS
    await w.t.admin`insert into shared_requirements (id, org_id, project_id, document_id, anchor, anchor_text, requirement_id, title, version, changed_at) select gen_random_uuid(), ${A}, ${s.projectId}, null, 'x' || n, '', 'x' || n, 'x', 1, now() from generate_series(1, ${perProject - 1}) n`
    const full = await publish(s, { requirementId: '1' })
    expect([full.status, full.body.error.details]).toEqual([422, { limit: 'shared_requirements', max: perProject }])
    await w.t.admin`delete from shared_requirements where project_id = ${s.projectId} and document_id is null`
    await w.t.admin`update shared_requirements set version = ${versions} where id = ${s.id}`
    await w.t.admin`update shared_requirement_versions set version = ${versions} where shared_id = ${s.id}`
    await reword(s.documentId, '12 hours', '14 hours')
    const last = await publish(s)
    expect([last.status, last.body.error.details]).toEqual([422, { limit: 'shared_requirement_versions', max: versions }])
    const u = await aUse(s, undefined, OWN, versions)
    const { id } = await theSource(u.documentId)
    const fill = `insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, ref_id, label, quote_sha256, origin, source, created_at, activated_at)
      select gen_random_uuid(), org_id, project_id, document_id, '2', anchor_text, kind, ref_id, 'filled', quote_sha256, origin, source, created_at, activated_at from requirement_sources, generate_series(1, ${places - 1}) where id = '${id}'`
    await w.t.admin.unsafe(fill)
    await w.t.admin`insert into requirement_source_shared (source_id, org_id, project_id, shared_id, version, named) select r.id, r.org_id, r.project_id, r.ref_id, 1, '{"key":"X","name":"X","requirementId":"2","title":"x"}'::jsonb from requirement_sources r where r.label = 'filled'`
    const taken = await insert(u.documentId, s, versions)
    expect([taken.status, taken.body.error.details]).toEqual([422, { limit: 'shared_requirement_places', max: places }])
    for (const known of LATE_STATISTICS) {
      await lateStatistics(w.t.admin, known, ['requirement_sources', 'requirement_source_shared'])
      const start = performance.now()
      const { uses, requirement } = await detail(s)
      expect([requirement.counts.places, uses.length]).toEqual([places, SHARED_REQUIREMENT_LIMITS.placesListed])
      // 0.3 s; through all requirements again for each place it took longer than a statement may, 15 s
      expect([known, performance.now() - start < 5000]).toEqual([known, true])
    }
    await w.t.admin`delete from requirement_sources where label = 'filled'`
  })
})

describe('around it', () => {
  test('an exported spec holds the text and names the source, and an import into another project keeps both', async () => {
    const s = await aShared()
    const u = await aUse(s)
    const file = (await w.t.db.withOrg(A, (tx) => loadSourcesFiles(tx, u.projectId, [u.specId]))).get(u.specId)!
    const [entry] = parseSourcesFile(file)!.documents.requirements!
    expect(entry).toMatchObject({ anchor: '2', kind: 'shared', shared: { project: { key: s.key }, requirement: '2', title: 'Session timeout', version: 1 } })
    expect(file).not.toContain(s.id)

    const { id: elsewhere } = await aProject()
    const { documentId, specId } = await aSpec(elsewhere, await textNow(u.documentId))
    const document = { id: documentId, kind: 'requirements', markdown: await textNow(documentId), locked: false }
    const bring = () =>
      w.t.db.withOrg(A, (tx) => importSources(tx, { audit: w.deps.auditSink }, person(P.editor), { userId: P.editor.userId }, { specId, projectId: elsewhere }, [document], entriesOfKind(parseSourcesFile(file)!), new Date(w.clock.now)), { userId: P.editor.userId })
    expect([await bring(), await bring()]).toEqual([1, 0])
    // named, and nothing that the programme does later is told of it there
    expect(await theSource(documentId)).toMatchObject({ origin: 'imported', name: `${s.key} 2: Session timeout (v1)`, shared: { sharedId: null, project: { id: null, key: s.key }, version: 1, state: 'same' } })
    await nextVersion(s)
    expect((await toCheck(elsewhere)).counts.all).toBe(0)
    expect((await detail(s, P.owner)).requirement.counts.places).toBe(1)
  })

  test('while it is switched off everything can be read, nothing changes and nobody is asked', async () => {
    const s = await aShared()
    const u = await aUse(s)
    await nextVersion(s)
    const source = await theSource(u.documentId)
    const refused = async (name: RouteName, params: Record<string, string>, body: unknown) => expect(refusal(await call(P.owner, name, params, body, { via: off }))).toEqual([403, 'feature_disabled', null])
    await refused('specs.shared.publish', { projectId: s.projectId }, { documentId: s.documentId, requirementId: '1' })
    await refused('specs.shared.withdraw', { projectId: s.projectId, sharedId: s.id }, {})
    await refused('specs.shared.insert', { documentId: u.documentId }, { sharedId: s.id, version: 2 })
    await refused('specs.shared.answer', { documentId: u.documentId, sourceId: source.id }, { answer: 'suggest', changedAt: source.shared!.changedAt })
    expect(good<SharedRequirements>(await call(P.lead, 'specs.shared.list', { projectId: s.projectId }, undefined, { via: off }))).toMatchObject({ enabled: false, mayPublish: false, items: [{ version: 2 }] })
    expect(good<AvailableSharedRequirements>(await call(P.editor, 'specs.shared.available', { documentId: u.documentId }, undefined, { via: off }))).toEqual({ enabled: false, items: [], total: 0 })
    shown(false)
    await work(false)
    expect(await waiting(u.documentId)).toEqual([])
    expect((await toCheck(u.projectId)).counts.all).toBe(0)
    expect((await theSource(u.documentId)).shared).toMatchObject({ version: 1, state: 'same', now: null })
    good(await confirm(u.documentId, source))
    shown(true)
    expect((await toCheck(u.projectId)).counts.all).toBe(1)
  })

  test('when the publishing project is archived or gone the text stays, and nobody is asked of what is gone', async () => {
    const s = await aShared()
    const u = await aUse(s)
    good(await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/spec-projects/${s.projectId}`), 202)
    expect((await theSource(u.documentId)).shared).toMatchObject({ sharedId: s.id, project: { id: null, key: s.key }, state: 'same' })
    expect((await insert(u.documentId, s, 1, P.owner)).status).toBe(404)
    await w.t.admin`delete from spec_projects where id = ${s.projectId}`
    expect((await theSource(u.documentId)).shared).toMatchObject({ sharedId: null, project: { id: null, key: s.key }, requirementId: '2', version: 1, state: 'same' })
    expect(await textNow(u.documentId)).toContain('Session timeout')
  })
})
