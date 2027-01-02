/**
 * TRC-1 on PostgreSQL, through the routes and SPC-02's co-editing service: a source of a criterion with the words of
 * its file, who may add and remove, what a reader without the right sees (checked when reading), the other kinds of
 * source, a source that follows its criterion when the text is renumbered, moved, reworded, deleted and undone, the
 * sources of a version, the limits and the kill switch. What an agent names with a suggestion is
 * suggestion-sources.integration.ts. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { commentMention, KnowledgeQuotes, RequirementSource, RequirementSourceList, REQUIREMENT_SOURCE_LIMITS, SpecApprovals, VersionRequirementSources } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { addKnowledgeFile } from '../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { deleteFile, updateFile } from '../../knowledge/files.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../collab/index.ts'
import { forgetMentions } from '../comments-privacy.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let service: CollabService
let sctx: SpecsContext
let A = ''
let projectId = ''
let otherProject = ''
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'viewer' | 'guest' | 'outsider', Person>
const files = {} as Record<'policy' | 'orgwide' | 'elsewhere' | 'empty', string>

/** Texts and names that must never reach a log line or an audit row. */
const SECRET = { file: 'Refund policy.md', quote: 'Buyers may ask for a refund within 14 days', statement: 'Decided by the head of support on 3 March 2026', page: 'https://rules.example.test/refunds' }

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'src')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.commenter = await w.signIn(`src-commenter-${Date.now().toString(36)}@a.test`)
  P.guest = await w.signIn(`src-guest-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.commenter, 'editor')
  await addMember(w, A, P.guest, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      projectId = (await createProject(tx, sctx, actor, { name: 'Sources', key: 'SRC', description: 'TRC-1', visibility: 'private' })).id
      otherProject = (await createProject(tx, sctx, actor, { name: 'Elsewhere', key: 'ELS', description: '', visibility: 'private' })).id
      await putMember(tx, sctx, actor, projectId, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, projectId, P.viewer.userId, 'viewer')
      await putMember(tx, sctx, actor, projectId, P.commenter.userId, 'commenter')
    },
    { userId: P.owner.userId },
  )
  files.policy = await file(projectId, SECRET.file, [
    { path: ['Refunds'], text: `General words.\n\n${SECRET.quote.replace(' within', '\nwithin')} of the pur\u00ADchase.` },
    { path: ['Refunds', 'Gifts'], text: 'A gift is paid back to the giver only.' },
  ], 3)
  files.orgwide = await file(null, 'Company rules.md', [{ path: ['Rules'], text: 'Every refund is paid within 5 working days.' }])
  files.elsewhere = await file(otherProject, 'Elsewhere.md', [{ path: [], text: 'Nobody outside this project reads these words.' }])
  files.empty = await file(projectId, 'Scan.pdf', [])
  app = w.app({ config: { port: 0, internalPort: 0 } })
  service = await startCollab({
    db: w.t.db,
    config: { ...app.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: app.deps.logger,
    authenticator: app.deps.authenticator,
    audit: app.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
}, 120_000)

afterAll(async () => {
  await service?.close()
  const logs = [...(app?.lines ?? []), ...(w?.lines ?? [])].join('\n')
  const audits = JSON.stringify(await w.t.admin`select details from audit_events where action like 'specs.source.%'`)
  const activity = JSON.stringify(await w.t.admin`select data from spec_activity where verb like 'specs.source.%'`)
  for (const text of Object.values(SECRET)) for (const place of [logs, audits, activity]) expect(place.includes(text)).toBe(false)
  await w?.close()
}, 60_000)

const file = (project: string | null, name: string, chunks: Array<{ path: string[]; text: string }>, version = 1): Promise<string> =>
  addKnowledgeFile(w.t.admin, { orgId: A, projectId: project, name, createdBy: P.owner.userId, chunks, versions: [{ version }] })

const CRITERIA = {
  a: 'WHEN a buyer asks within 14 days THE SYSTEM SHALL accept the request.',
  b: 'WHEN the order is a gift THE SYSTEM SHALL ask for the giver.',
  c: 'WHEN a refund is accepted THE SYSTEM SHALL pay it to the original card.',
}
const requirements = (one: string[], two: string[], intro = 'Words.') =>
  `# Requirements: Refunds\n\n## Introduction\n\n${intro}\n\n## Requirements\n\n### Requirement 1: Request a refund\n\n**User Story:** As a buyer, I want my money back.\n\n#### Acceptance Criteria\n\n${one.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n\n### Requirement 2: Pay a refund\n\n#### Acceptance Criteria\n\n${two.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n`

let specs = 0
async function newDoc(markdown = requirements([CRITERIA.a, CRITERIA.b], [CRITERIA.c])): Promise<{ id: string; specId: string }> {
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, { name: `Refunds ${++specs}`, type: 'feature', description: '', markdown: { requirements: markdown } })
      return { id: made.documents.find((d) => d.kind === 'requirements')!.id, specId: made.spec.id }
    },
    { userId: P.owner.userId },
  )
}

/** The document's text changed as an editor's change would be stored. */
const rewrite = (documentId: string, markdown: string, kind: SpecDocumentKind = 'requirements') =>
  applyServerChange(A, documentId, { kind: 'suggestions', actorUserId: P.editor.userId, ref: 'test' }, ({ doc, adapter }) => adapter.applyMarkdown(doc, markdown, kind, 'test'))

const path = (documentId: string) => `/api/v1/orgs/${A}/documents/${documentId}/sources`
const add = (who: Person | null, documentId: string, body: unknown, headers?: Record<string, string>) => w.call(who, 'POST', path(documentId), body, headers)
const policy = (quote: string = SECRET.quote, more: Record<string, unknown> = {}) => ({ kind: 'knowledge', fileId: files.policy, quote, ...more })
async function list(who: Person, documentId: string, query = ''): Promise<RequirementSource[]> {
  const res = await w.call(who, 'GET', `${path(documentId)}${query}`)
  expect(res.status).toBe(200)
  return RequirementSourceList.parse(res.body).items
}
async function added(who: Person, documentId: string, body: unknown): Promise<RequirementSource> {
  const res = await add(who, documentId, body)
  expect([res.status, res.body?.error?.code ?? null, res.body?.error?.details ?? null]).toEqual([201, null, null])
  return RequirementSource.parse(res.body)
}
const places = async (documentId: string) => Object.fromEntries((await list(P.viewer, documentId)).map((s) => [s.quote ?? s.kind, s.anchorGone ? `gone ${s.anchor}` : s.anchor]))
const markdownOf = async (documentId: string) => (await w.call(P.owner, 'GET', `/api/v1/orgs/${A}/documents/${documentId}/markdown`)).text
const HIDDEN_KEYS = ['anchor', 'anchorGone', 'anchorText', 'createdAt', 'documentId', 'id', 'kind', 'readable', 'state']
const shown = (s: object) => Object.entries(s).filter(([, v]) => v !== null).map(([k]) => k).sort()

describe('the sentences of a file a person can choose from', () => {
  const quotes = (who: Person | null, fileId: string, query = '') => w.call(who, 'GET', `/api/v1/orgs/${A}/knowledge/${fileId}/quotes${query}`)

  test('in the order of the file, with the headings above each; only those with every word asked for; each is one the server takes as a source', async () => {
    const all = KnowledgeQuotes.parse((await quotes(P.viewer, files.policy)).body)
    expect(all).toEqual({
      version: 3,
      more: false,
      items: [
        { text: 'Refunds', headingPath: ['Refunds'] },
        { text: 'General words.', headingPath: ['Refunds'] },
        { text: `${SECRET.quote} of the purchase.`, headingPath: ['Refunds'] },
        { text: 'Gifts', headingPath: ['Refunds', 'Gifts'] },
        { text: 'A gift is paid back to the giver only.', headingPath: ['Refunds', 'Gifts'] },
      ],
    })
    const found = KnowledgeQuotes.parse((await quotes(P.viewer, files.policy, `?q=${encodeURIComponent('GIVER gift')}`)).body)
    expect(found.items.map((i) => i.text)).toEqual(['A gift is paid back to the giver only.'])
    expect((await quotes(P.viewer, files.policy, '?q=nowhere')).body).toEqual({ version: 3, more: false, items: [] })
    const doc = await newDoc()
    for (const item of all.items) {
      const made = await added(P.editor, doc.id, { anchor: '1.1', target: policy(item.text, { version: all.version, section: item.headingPath.join(' > ') }) })
      expect([made.quote, made.headingPath, made.fileVersion]).toEqual([item.text, item.headingPath, 3])
    }
  })

  test('a file without text has none; a file the reader may not open, a deleted one and another organisation answer 404; signed out 401', async () => {
    expect((await quotes(P.viewer, files.empty)).body).toEqual({ version: null, more: false, items: [] })
    expect((await quotes(P.commenter, files.orgwide)).status).toBe(200)
    const gone = await file(projectId, 'Gone.md', [{ path: [], text: 'These words are gone by now, all of them.' }])
    await w.t.db.withOrg(A, (tx) => deleteFile(tx, gone), { userId: P.owner.userId })
    const answers = [await quotes(P.editor, files.elsewhere), await quotes(P.guest, files.policy), await quotes(P.outsider, files.policy), await quotes(P.editor, gone), await quotes(P.editor, crypto.randomUUID()), await quotes(null, files.policy)]
    expect(answers.map((r) => r.status)).toEqual([404, 404, 404, 404, 404, 401])
    for (const r of answers) expect(r.text).not.toContain('words')
    expect((await quotes(P.editor, files.policy, `?q=${'x'.repeat(2000)}`)).status).toBe(400)
  })
})

describe('adding a source', () => {
  test('an editor names a file: the source holds the version, the headings and the words of the file, and the document does not change', async () => {
    const doc = await newDoc()
    const before = await markdownOf(doc.id)
    const s = await added(P.editor, doc.id, { anchor: '1.2', target: policy('“buyers may ask for a REFUND within 14 days of the purchase.”') })
    expect(s).toMatchObject({
      documentId: doc.id, anchor: '1.2', anchorText: CRITERIA.b, anchorGone: false, state: 'active', kind: 'knowledge', readable: true, name: SECRET.file, fileId: files.policy,
      fileVersion: 3, fileCurrentVersion: 3, fileState: 'here', headingPath: ['Refunds'], quote: `${SECRET.quote} of the purchase.`, origin: 'named', changedAfterNamed: false,
      createdBy: P.editor.userId, source: 'person', suggestionId: null,
    })
    expect(await list(P.viewer, doc.id)).toEqual([s])
    expect(await markdownOf(doc.id)).toBe(before)
    // the project's event stream hears of it, with ids only
    const [event] = (await w.t.admin`select verb, object_type, document_id, data from spec_activity where object_id = ${s.id}`) as Array<Record<string, unknown>>
    expect(event).toEqual({ verb: 'specs.source.added', object_type: 'requirement_source', document_id: doc.id, data: { project_id: projectId, document_id: doc.id, kind: 'knowledge', proposed: false } })
  })

  test('a requirement, a heading by its words, and a file of the organisation', async () => {
    const doc = await newDoc()
    expect((await added(P.editor, doc.id, { anchor: 'Requirement 2', target: { kind: 'knowledge', fileId: files.orgwide, quote: 'Every refund is paid within 5 working days' } })).anchor).toBe('2')
    expect((await added(P.editor, doc.id, { anchor: 'Introduction', target: policy() })).anchor).toBe('#introduction')
  })

  test('words that are not in the file, or not enough of them, never become a source', async () => {
    const doc = await newDoc()
    const refused = async (body: unknown) => {
      const res = await add(P.editor, doc.id, body)
      return [res.status, res.body.error.code, res.body.error.details?.problem]
    }
    expect(await refused({ anchor: '1.2', target: policy('Buyers may ask for a refund within 30 days') })).toEqual([422, 'source_refused', 'quote_not_found'])
    expect(await refused({ anchor: '1.2', target: policy('14') })).toEqual([422, 'source_refused', 'quote_too_short'])
    expect(await refused({ anchor: '1.2', target: policy('a refund '.repeat(200)) })).toEqual([422, 'source_refused', 'quote_too_long'])
    expect(await refused({ anchor: '1.2', target: policy(SECRET.quote, { version: 2 }) })).toEqual([422, 'source_refused', 'version_not_kept'])
    expect(await refused({ anchor: '9.9', target: policy() })).toEqual([422, 'source_refused', 'anchor_not_found'])
    const twice = await newDoc(`${requirements([CRITERIA.a, CRITERIA.b], [CRITERIA.c])}\n### Requirement 1: Written twice\n\n#### Acceptance Criteria\n\n1. THE SYSTEM SHALL keep both.\n`)
    const repeated = await add(P.editor, twice.id, { anchor: '1.1', target: policy() })
    expect([repeated.status, repeated.body.error.code, repeated.body.error.details]).toEqual([422, 'source_refused', { problem: 'anchor_repeated' }])
    // named exactly, each of the two takes one
    for (const [anchor, kept, words] of [['1.1~1', '1.1', CRITERIA.a], ['1.1~2', '1.1~2', 'THE SYSTEM SHALL keep both.']] as const) {
      const made = await added(P.editor, twice.id, { anchor, target: policy() })
      expect([made.anchor, made.anchorText]).toEqual([kept, words])
    }
    expect(await refused({ anchor: '1.2', target: { kind: 'knowledge', fileId: files.empty, quote: SECRET.quote } })).toEqual([422, 'source_refused', 'no_text'])
    // a file of another project, one the person may not open and one that does not exist look the same
    for (const [who, fileId] of [[P.owner, files.elsewhere], [P.editor, files.elsewhere], [P.editor, crypto.randomUUID()]] as const) {
      const res = await add(who, doc.id, { anchor: '1.2', target: { kind: 'knowledge', fileId, quote: 'Nobody outside this project' } })
      expect([res.status, res.body.error.details.problem]).toEqual([422, 'not_found'])
    }
    expect(await list(P.viewer, doc.id)).toEqual([])
  })

  test('once per place: a double click and two people at once make one', async () => {
    const doc = await newDoc()
    const results = await Promise.all([P.editor, P.owner, P.editor].map((who) => add(who, doc.id, { anchor: '1.1', target: policy() })))
    expect(results.map((r) => r.status).sort()).toEqual([201, 422, 422])
    expect(results.filter((r) => r.status === 422).map((r) => r.body.error.details.problem)).toEqual(['already_there', 'already_there'])
    // the same request again answers what the first did
    const key = { 'Idempotency-Key': crypto.randomUUID() }
    const first = await add(P.editor, doc.id, { anchor: '1.2', target: policy() }, key)
    const again = await add(P.editor, doc.id, { anchor: '1.2', target: policy() }, key)
    expect([first.status, again.status, again.body.id]).toEqual([201, 201, first.body.id])
    expect((await list(P.viewer, doc.id)).length).toBe(2)
  })

  test('the other kinds: a page, a work item, a comment, what a person said', async () => {
    const doc = await newDoc()
    const web = await added(P.editor, doc.id, { anchor: '1.1', target: { kind: 'web', url: SECRET.page, title: 'Refund rules', quote: 'Fourteen days.' } })
    expect(web).toMatchObject({ kind: 'web', url: SECRET.page, name: 'Refund rules', quote: 'Fourteen days.' })
    for (const url of ['javascript:alert(1)', 'https://user:pass@example.test/', 'file:///etc/passwd', 'not an address', `https://example.test/${'語'.repeat(400)}`]) {
      expect((await add(P.editor, doc.id, { anchor: '1.1', target: { kind: 'web', url } })).status).toBe(400)
    }
    const said = await added(P.editor, doc.id, { anchor: '1.1', target: { kind: 'statement', statement: SECRET.statement } })
    expect(said).toMatchObject({ kind: 'statement', quote: SECRET.statement, createdByName: expect.any(String) })
    const item = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/work-items`, { title: 'Agree on the days' })
    expect(item.status).toBe(201)
    const work = await added(P.editor, doc.id, { anchor: '1.1', target: { kind: 'work_item', workItemId: item.body.id } })
    expect(work).toMatchObject({ kind: 'work_item', refId: item.body.id, name: expect.stringMatching(/^SRC-\d+ Agree on the days$/) })
    const thread = await w.call(P.commenter, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/comment-threads`, { anchor: { type: 'document' }, body: `${commentMention(P.editor.userId, 'Eddie Editor')} fourteen days, please.` })
    expect(thread.status).toBe(201)
    const comment = await added(P.editor, doc.id, { anchor: '1.1', target: { kind: 'comment', commentId: thread.body.comments[0].id } })
    // a person it mentions is a name there, without the address of the mention
    expect(comment).toMatchObject({ kind: 'comment', quote: '@Eddie Editor fourteen days, please.', comment: { source: 'person', sourceRef: {} } })
    // what somebody said in a comment is a statement with its words: when the account of a person it mentions is deleted, their name goes out of both
    await w.t.admin`update requirement_sources set ref_id = ${thread.body.comments[0].id}, quote = '@Eddie Editor fourteen days, please.' where id = ${said.id}`
    // another name from today, in both; and back to the one that they had
    const quotes = async () => [((await w.t.admin`select quote from requirement_sources where id = ${said.id}`) as Array<{ quote: string }>)[0]!.quote, (await list(P.viewer, doc.id)).find((s) => s.kind === 'comment')!.quote]
    expect(await forgetMentions(w.t.db, P.editor.userId, { was: ['Eddie Editor'], now: 'Eda $& New' })).toBeGreaterThanOrEqual(1)
    expect(await quotes()).toEqual(['@Eda $& New fourteen days, please.', '@Eda $& New fourteen days, please.'])
    await forgetMentions(w.t.db, P.editor.userId, { was: ['Eda $& New'], now: 'Eddie Editor' })
    expect(await quotes()).toEqual(['@Eddie Editor fourteen days, please.', '@Eddie Editor fourteen days, please.'])
    // a quote that is as long as one may be has no room for longer words: its end goes, and the rest of the account does not wait for it
    await w.t.admin`update requirement_sources set quote = ${`@Eddie Editor ${'x'.repeat(986)}`} where id = ${said.id}`
    await forgetMentions(w.t.db, P.editor.userId, { was: ['Eddie Editor'], now: 'Eda Somewhat Longer' })
    expect((await quotes())[0]).toBe(`@Eda Somewhat Longer ${'x'.repeat(978)}…`)
    await forgetMentions(w.t.db, P.editor.userId, { was: ['Eda Somewhat Longer'], now: 'Bo' })
    await w.t.admin`update requirement_sources set quote = ${`@Bo ${'x'.repeat(996)}`} where id = ${said.id}`
    const [{ body, mentions }] = (await w.t.admin`select body, mentions::text as mentions from spec_comments where id = ${thread.body.comments[0].id}`) as [{ body: string; mentions: string }]
    expect(await forgetMentions(w.t.db, P.editor.userId)).toBeGreaterThanOrEqual(1)
    expect((await quotes())[0]).toBe(`@Deleted user ${'x'.repeat(985)}…`)
    await w.t.admin`update spec_comments set body = ${body.replace('[Bo]', '[Eddie Editor]')}, mentions = ${mentions}::uuid[] where id = ${thread.body.comments[0].id}`
    await w.t.admin`update requirement_sources set quote = '@Eddie Editor fourteen days, please.' where id = ${said.id}`
    expect(await forgetMentions(w.t.db, P.editor.userId)).toBeGreaterThanOrEqual(1)
    const [statement] = (await w.t.admin`select quote, quote_sha256 = encode(sha256(convert_to(quote, 'UTF8')), 'hex') as same from requirement_sources where id = ${said.id}`) as Array<{ quote: string; same: boolean }>
    expect(statement!.same).toBe(true)
    expect([statement!.quote, (await list(P.viewer, doc.id)).find((s) => s.kind === 'comment')!.quote]).toEqual(['@Deleted user fourteen days, please.', '@Deleted user fourteen days, please.'])
    // what an agent wrote for somebody is not said to be theirs
    await w.t.admin`update spec_comments set source = 'agent', source_ref = '{"model":"m"}' where id = ${thread.body.comments[0].id}`
    expect((await list(P.viewer, doc.id)).find((s) => s.kind === 'comment')).toMatchObject({ name: comment.name, comment: { source: 'agent', sourceRef: { model: 'm' } } })
    // a deleted comment leaves nothing of its text
    await w.t.admin`update spec_comments set body = '', mentions = '{}', deleted_at = now() where id = ${thread.body.comments[0].id}`
    expect((await list(P.viewer, doc.id)).find((s) => s.kind === 'comment')).toMatchObject({ readable: true, quote: null })
    expect((await add(P.editor, doc.id, { anchor: '1.2', target: { kind: 'comment', commentId: thread.body.comments[0].id } })).body.error.details.problem).toBe('not_found')
    expect((await add(P.editor, doc.id, { anchor: '1.2', target: { kind: 'work_item', workItemId: crypto.randomUUID() } })).body.error.details.problem).toBe('not_found')
  })
})

describe('who may', () => {
  test('viewers read; commenters add only to a suggestion of their own; editors add and remove; others get nothing', async () => {
    const doc = await newDoc()
    const body = { anchor: '1.2', target: policy() }
    const status = async (who: Person | null, b: unknown = body) => (await add(who, doc.id, b)).status
    expect([await status(P.viewer), await status(P.commenter), await status(P.outsider), await status(null)]).toEqual([403, 403, 404, 401])
    const s = await added(P.owner, doc.id, body)
    for (const [who, expected] of [[P.viewer, 403], [P.commenter, 403], [P.outsider, 404], [null, 401]] as const) {
      expect((await w.call(who, 'DELETE', `${path(doc.id)}/${s.id}`)).status).toBe(expected)
    }
    expect((await w.call(P.outsider, 'GET', path(doc.id))).status).toBe(404)
    // another document's path does not reach it
    const other = await newDoc()
    expect((await w.call(P.editor, 'DELETE', `${path(other.id)}/${s.id}`)).status).toBe(404)
    expect((await w.call(P.editor, 'DELETE', `${path(doc.id)}/${s.id}`)).status).toBe(204)
    expect((await w.call(P.editor, 'DELETE', `${path(doc.id)}/${s.id}`)).status).toBe(204)
    expect(await list(P.viewer, doc.id)).toEqual([])
    // it can be named again
    await added(P.editor, doc.id, body)
  })

  test('a source of a suggestion waits with it, and only its author adds one', async () => {
    const doc = await newDoc()
    const made = await w.call(P.commenter, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/suggestions`, { kind: 'replace', anchor: { quote: { exact: 'ask for the giver' } }, text: 'pay the giver' })
    expect(made.status).toBe(201)
    const s = await added(P.commenter, doc.id, { anchor: '1.2', suggestionId: made.body.id, target: policy('A gift is paid back to the giver only') })
    // the place has the words it will have
    expect(s).toMatchObject({ state: 'proposed', suggestionId: made.body.id, anchor: '1.2', anchorText: 'WHEN the order is a gift THE SYSTEM SHALL pay the giver.', headingPath: ['Refunds', 'Gifts'] })
    expect(await list(P.viewer, doc.id)).toEqual([])
    expect((await list(P.viewer, doc.id, '?state=proposed')).map((x) => x.id)).toEqual([s.id])
    const theirs = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/suggestions`, { kind: 'delete', anchor: { quote: { exact: 'Words.' } } })
    expect((await add(P.commenter, doc.id, { anchor: '1.2', suggestionId: theirs.body.id, target: policy() })).status).toBe(403)
    const other = await newDoc()
    expect((await add(P.commenter, other.id, { anchor: '1.2', suggestionId: made.body.id, target: policy() })).status).toBe(400)
    // its author takes it back: nothing is kept of it
    expect((await w.call(P.commenter, 'DELETE', `${path(doc.id)}/${s.id}`)).status).toBe(204)
    expect((await w.t.admin`select 1 from requirement_sources where id = ${s.id}`).length).toBe(0)
  })

  test('an approved document keeps its sources as they are', async () => {
    const doc = await newDoc()
    const s = await added(P.editor, doc.id, { anchor: '1.2', target: policy() })
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${doc.id}`
    const res = await add(P.editor, doc.id, { anchor: '1.1', target: policy() })
    expect([res.status, res.body.error.code]).toEqual([409, 'document_locked'])
    expect((await w.call(P.editor, 'DELETE', `${path(doc.id)}/${s.id}`)).status).toBe(409)
    expect((await add(P.commenter, doc.id, { anchor: '1.1', target: policy() })).status).toBe(403)
    expect((await list(P.viewer, doc.id)).length).toBe(1)
  })

  test('the reader’s rights are read each time: a file moved out of reach shows its place, kind and date only', async () => {
    const doc = await newDoc()
    const id = await file(projectId, 'Moving.md', [{ path: ['Part'], text: 'These words will move to another project.' }])
    const s = await added(P.editor, doc.id, { anchor: '1.1', target: { kind: 'knowledge', fileId: id, quote: 'These words will move' } })
    expect((await list(P.viewer, doc.id))[0]).toMatchObject({ readable: true, name: 'Moving.md' })
    const config = { projectMaxFiles: 1000, orgMaxBytes: 1024 ** 3 }
    await w.t.db.withOrg(A, (tx) => updateFile(tx, { audit: w.deps.auditSink, config }, { userId: P.owner.userId }, id, { projectId: otherProject }), { userId: P.owner.userId })
    const [hidden] = await list(P.viewer, doc.id)
    expect(hidden).toMatchObject({ id: s.id, anchor: '1.1', kind: 'knowledge', readable: false, createdAt: s.createdAt })
    expect(shown(hidden!)).toEqual(HIDDEN_KEYS)
    expect(JSON.stringify(hidden)).not.toContain(id)
    // the owner, who reads both projects, still sees it
    expect((await list(P.owner, doc.id))[0]).toMatchObject({ readable: true, fileId: id })
  })

  test('a person with a share of the document only sees what the document’s readers see, not the project’s files', async () => {
    const doc = await newDoc()
    await added(P.editor, doc.id, { anchor: '1.1', target: policy() })
    await added(P.editor, doc.id, { anchor: '1.1', target: { kind: 'knowledge', fileId: files.orgwide, quote: 'Every refund is paid within 5 working days' } })
    await added(P.editor, doc.id, { anchor: '1.1', target: { kind: 'statement', statement: SECRET.statement } })
    expect((await w.call(P.guest, 'GET', path(doc.id))).status).toBe(404)
    const share = await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/documents/${doc.id}/shares/${P.guest.userId}`, { role: 'viewer' })
    expect(share.status).toBeLessThan(300)
    expect((await list(P.guest, doc.id)).map((s) => [s.kind, s.readable, s.name])).toEqual([['knowledge', false, null], ['knowledge', true, 'Company rules.md'], ['statement', true, null]])
  })

  test('a deleted file leaves its name, version and words to the project’s people', async () => {
    const doc = await newDoc()
    const id = await file(projectId, 'Old rules.md', [{ path: [], text: 'These words outlive their file.' }], 2)
    await added(P.editor, doc.id, { anchor: '1.1', target: { kind: 'knowledge', fileId: id, quote: 'These words outlive their file' } })
    await w.t.db.withOrg(A, (tx) => deleteFile(tx, id), { userId: P.owner.userId })
    const deleted = { readable: true, name: 'Old rules.md', fileVersion: 2, fileState: 'deleted', fileId: null, fileCurrentVersion: null, quote: 'These words outlive their file' }
    expect((await list(P.viewer, doc.id))[0]).toMatchObject(deleted)
    await w.t.admin`delete from knowledge_files where id = ${id}`
    expect((await list(P.viewer, doc.id))[0]).toMatchObject(deleted)
    const res = await add(P.editor, doc.id, { anchor: '1.2', target: { kind: 'knowledge', fileId: id, quote: 'These words outlive their file' } })
    expect(res.body.error.details.problem).toBe('not_found')
  })

  test('a file attached to a chat is its owner’s only', async () => {
    const doc = await newDoc()
    const [chat] = await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id, title) values (gen_random_uuid(), ${A}, ${projectId}, ${P.editor.userId}, 'Mine') returning id`
    const [a] = await w.t.admin`
      insert into spec_agent_chat_attachments (id, org_id, chat_id, user_id, name, content_type, size_bytes, sha256, status, text)
      values (gen_random_uuid(), ${A}, ${chat.id}, ${P.editor.userId}, 'Notes.docx', 'text/plain', 10, ${'0'.repeat(64)}, 'ready', ${'# Call\n\n## Decisions\n\nWe pay back within a week.\n'}) returning id`
    const target = { kind: 'attachment', attachmentId: a.id, quote: 'We pay back within a week' }
    expect((await add(P.owner, doc.id, { anchor: '2.1', target })).body.error.details.problem).toBe('not_found')
    expect(await added(P.editor, doc.id, { anchor: '2.1', target })).toMatchObject({ kind: 'attachment', name: 'Notes.docx', headingPath: ['Call', 'Decisions'], quote: 'We pay back within a week' })
    expect(shown((await list(P.owner, doc.id))[0]!)).toEqual(HIDDEN_KEYS)
  })
})

describe('the text changes', () => {
  test('a source stays with its criterion when it is renumbered, moved, reworded, deleted and brought back', async () => {
    const doc = await newDoc()
    await added(P.editor, doc.id, { anchor: '1.1', target: policy() })
    await added(P.editor, doc.id, { anchor: '1.2', target: policy('A gift is paid back to the giver only') })
    await added(P.editor, doc.id, { anchor: '#introduction', target: { kind: 'statement', statement: SECRET.statement } })
    const [q1, q2] = [SECRET.quote, 'A gift is paid back to the giver only']
    // a new criterion above both
    await rewrite(doc.id, requirements(['WHEN it is Sunday THE SYSTEM SHALL wait.', CRITERIA.a, CRITERIA.b], [CRITERIA.c]))
    expect(await places(doc.id)).toMatchObject({ [q1]: '1.2', [q2]: '1.3', [SECRET.statement]: '#introduction' })
    // one moved under the other requirement and reworded in the same change
    await rewrite(doc.id, requirements(['WHEN it is Sunday THE SYSTEM SHALL wait.', CRITERIA.a], [CRITERIA.c, 'WHEN the order is a gift card THE SYSTEM SHALL ask for the giver first.']))
    expect(await places(doc.id)).toMatchObject({ [q1]: '1.2', [q2]: '2.2' })
    expect((await list(P.viewer, doc.id)).find((s) => s.quote === q2)!.anchorText).toBe('WHEN the order is a gift card THE SYSTEM SHALL ask for the giver first.')
    // deleted: the neighbour that takes its number does not take its source, and the row stays for the history
    await rewrite(doc.id, requirements([CRITERIA.b, CRITERIA.a], [CRITERIA.c]))
    await rewrite(doc.id, requirements([CRITERIA.b], [CRITERIA.c]))
    expect(await places(doc.id)).toMatchObject({ [q1]: 'gone 1.2' })
    // brought back elsewhere
    await rewrite(doc.id, requirements([CRITERIA.b], [CRITERIA.c, CRITERIA.a]))
    expect(await places(doc.id)).toMatchObject({ [q1]: '2.2' })
  })

  test('two criteria with one number, as the editor writes a new one until the list is numbered again: neither gets the source of the other', async () => {
    const doc = await newDoc()
    await added(P.editor, doc.id, { anchor: '1.2', target: policy() })
    const fresh = 'WHEN it is Sunday THE SYSTEM SHALL wait.'
    const twice = requirements([CRITERIA.a, fresh, CRITERIA.b], [CRITERIA.c]).replace('3. WHEN the order', '2. WHEN the order')
    await rewrite(doc.id, twice)
    expect(await places(doc.id)).toEqual({ [SECRET.quote]: '1.2~2' })
    await added(P.editor, doc.id, { anchor: '1.2~1', target: { kind: 'statement', statement: SECRET.statement } })
    // the new one is deleted again, and that is undone
    await rewrite(doc.id, requirements([CRITERIA.a, CRITERIA.b], [CRITERIA.c]))
    expect(await places(doc.id)).toEqual({ [SECRET.quote]: '1.2', [SECRET.statement]: 'gone 1.2' })
    await rewrite(doc.id, twice)
    expect(await places(doc.id)).toEqual({ [SECRET.quote]: '1.2~2', [SECRET.statement]: '1.2' })
    await rewrite(doc.id, requirements([CRITERIA.a, fresh, CRITERIA.b], [CRITERIA.c]))
    expect(await places(doc.id)).toEqual({ [SECRET.quote]: '1.3', [SECRET.statement]: '1.2' })
  })

  test('LNK-3: a criterion that is split in two has its sources at both, and once again when the two become one', async () => {
    const doc = await newDoc()
    const both = 'WHEN the same item is in both baskets THE SYSTEM SHALL keep the higher number and tell the customer about the change.'
    const [head, tail] = ['WHEN the same item is in both baskets THE SYSTEM SHALL keep the higher number', 'and tell the customer about the change.']
    await rewrite(doc.id, requirements([CRITERIA.a, both, CRITERIA.b], [CRITERIA.c]))
    await added(P.editor, doc.id, { anchor: '1.2', target: policy() })
    await added(P.editor, doc.id, { anchor: '1.2', target: { kind: 'statement', statement: SECRET.statement } })
    await added(P.editor, doc.id, { anchor: '1.3', target: policy('A gift is paid back to the giver only') })
    const at = async () => (await list(P.viewer, doc.id)).map((s) => `${s.anchorGone ? 'gone ' : ''}${s.anchor} ${s.kind === 'statement' ? 'said' : s.quote === SECRET.quote ? 'policy' : 'gift'}`).sort()
    expect(await at()).toEqual(['1.2 policy', '1.2 said', '1.3 gift'])
    // Enter in the middle of it
    await rewrite(doc.id, requirements([CRITERIA.a, head, tail, CRITERIA.b], [CRITERIA.c]))
    const split = ['1.2 policy', '1.2 said', '1.3 policy', '1.3 said', '1.4 gift']
    expect(await at()).toEqual(split)
    const [first, second] = (await list(P.viewer, doc.id)).filter((s) => s.quote === SECRET.quote)
    expect({ ...second, id: '', anchor: '', anchorText: '' }).toEqual({ ...first!, id: '', anchor: '', anchorText: '' })
    expect([first!.fileId, second!.fileId]).toEqual([files.policy, files.policy])
    // a new one beside it has none, and the second half is written out
    await rewrite(doc.id, requirements([CRITERIA.a, head, 'WHEN the number changes THE SYSTEM SHALL tell the customer about the change.', CRITERIA.b, 'WHEN it is Sunday THE SYSTEM SHALL wait.'], [CRITERIA.c]))
    expect(await at()).toEqual(split)
    // undone: nothing is left over as a source without a place
    await rewrite(doc.id, requirements([CRITERIA.a, head, tail, CRITERIA.b], [CRITERIA.c]))
    await rewrite(doc.id, requirements([CRITERIA.a, both, CRITERIA.b], [CRITERIA.c]))
    expect(await at()).toEqual(['1.2 policy', '1.2 said', '1.3 gift'])
    // written anew as three at once
    await rewrite(doc.id, requirements([CRITERIA.a, 'WHEN the same item is in both baskets THE SYSTEM SHALL keep one.', 'THE SYSTEM SHALL take the higher number.', 'THE SYSTEM SHALL tell the customer about the change.', CRITERIA.b], [CRITERIA.c]))
    expect(await at()).toEqual(['1.2 policy', '1.2 said', '1.3 policy', '1.3 said', '1.4 policy', '1.4 said', '1.5 gift'])
  })

  test('LNK-3: lines of code go with both halves, and what speaks of one place does not', async () => {
    const doc = await newDoc()
    const both = 'WHEN the same item is in both baskets THE SYSTEM SHALL keep the higher number and tell the customer about the change.'
    await rewrite(doc.id, requirements([both], [CRITERIA.c]))
    const source = await added(P.editor, doc.id, { anchor: '1.1', target: { kind: 'statement', statement: SECRET.statement } })
    const as = async (kind: string) => await w.t.admin`insert into requirement_sources select (jsonb_populate_record(r, jsonb_build_object('id', gen_random_uuid(), 'kind', ${kind}::text))).* from requirement_sources r where id = ${source.id} returning id`
    const [code] = await as('code')
    await as('open_point')
    const named = await added(P.editor, doc.id, { anchor: '1.1', target: policy() })
    await w.t.admin`insert into requirement_source_files (source_id, org_id, project_id, file_id, state, now_version, changed_at) values (${named.id}, ${A}, ${projectId}, ${files.policy}, 'gone', 2, now())`
    await w.t.admin`insert into requirement_source_code (source_id, org_id, project_id, repository, path, line_from, line_to, commit_sha, blob_sha, lines, state, checked_at) values (${code.id}, ${A}, ${projectId}, 'shop/web', 'src/cart.ts', 3, 9, ${'a'.repeat(40)}, ${'b'.repeat(40)}, 'const higher = 1', 'checked', now())`
    await rewrite(doc.id, requirements(['WHEN the same item is in both baskets THE SYSTEM SHALL keep the higher number', 'and tell the customer about the change.'], [CRITERIA.c]))
    const rows = await w.t.admin`select r.anchor, r.kind, c.path, c.line_from as "from", c.lines, c.state from requirement_sources r left join requirement_source_code c on c.source_id = r.id where r.document_id = ${doc.id} and r.kind <> 'knowledge' order by 1, 2`
    const lines = { path: 'src/cart.ts', from: 3, lines: 'const higher = 1', state: 'checked' }
    const none = { path: null, from: null, lines: null, state: null }
    expect(rows.map((r: Record<string, unknown>) => ({ ...r }))).toEqual([{ anchor: '1.1', kind: 'code', ...lines }, { anchor: '1.1', kind: 'open_point', ...none }, { anchor: '1.1', kind: 'statement', ...none }, { anchor: '1.2', kind: 'code', ...lines }, { anchor: '1.2', kind: 'statement', ...none }])
    const ofFile = await w.t.admin`select r.anchor, f.file_id as file, f.state from requirement_source_files f join requirement_sources r on r.id = f.source_id where r.document_id = ${doc.id} order by 1`
    expect(ofFile.map((r: Record<string, unknown>) => ({ ...r }))).toEqual(['1.1', '1.2'].map((anchor) => ({ anchor, file: files.policy, state: 'gone' })))
  })

  test('a version lists the sources of its time, at the places of its time', async () => {
    const doc = await newDoc()
    const first = await added(P.editor, doc.id, { anchor: '1.2', target: policy() })
    const name = async (n: string) => {
      const res = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/documents/${doc.id}/versions`, { name: n })
      expect(res.status).toBe(201)
      return res.body.id as string
    }
    const versionOf = async (who: Person, id: string) => {
      const res = await w.call(who, 'GET', `/api/v1/orgs/${A}/document-versions/${id}/sources`)
      expect(res.status).toBe(200)
      return VersionRequirementSources.parse(res.body).items
    }
    const one = await name('Last week')
    await rewrite(doc.id, requirements(['WHEN it is Sunday THE SYSTEM SHALL wait.', CRITERIA.a, CRITERIA.b], [CRITERIA.c]))
    expect((await w.call(P.editor, 'DELETE', `${path(doc.id)}/${first.id}`)).status).toBe(204)
    const second = await added(P.editor, doc.id, { anchor: '1.3', target: { kind: 'statement', statement: SECRET.statement } })
    const two = await name('Today')
    expect((await versionOf(P.viewer, one)).map((s) => [s.id, s.anchor, s.state, s.quote])).toEqual([[first.id, '1.2', 'removed', SECRET.quote]])
    expect((await versionOf(P.viewer, two)).map((s) => [s.id, s.anchor, s.state])).toEqual([[second.id, '1.3', 'active']])
    // a proposed source is not one of the version
    expect((await w.call(P.outsider, 'GET', `/api/v1/orgs/${A}/document-versions/${one}/sources`)).status).toBe(404)
  })
})

describe('limits, pages and the switch', () => {
  test('one place holds so many sources, the list comes in pages, and a cursor of another list is refused', async () => {
    const doc = await newDoc()
    for (let i = 0; i < REQUIREMENT_SOURCE_LIMITS.perAnchor; i++) await added(i % 2 ? P.editor : P.owner, doc.id, { anchor: '1.1', target: { kind: 'statement', statement: `Decision number ${i}` } })
    const full = await add(P.editor, doc.id, { anchor: '1.1', target: policy() })
    expect([full.status, full.body.error.code, full.body.error.details]).toEqual([422, 'limit_reached', { limit: 'requirement_sources', max: REQUIREMENT_SOURCE_LIMITS.perAnchor }])
    await added(P.editor, doc.id, { anchor: '1.2', target: policy() })
    const seen: string[] = []
    let cursor: string | null = ''
    while (cursor !== null) {
      const res = await w.call(P.viewer, 'GET', `${path(doc.id)}?limit=20${cursor ? `&cursor=${cursor}` : ''}`)
      const page = RequirementSourceList.parse(res.body)
      seen.push(...page.items.map((s) => s.id))
      cursor = page.nextCursor
    }
    expect([seen.length, new Set(seen).size]).toEqual([51, 51])
    expect((await list(P.viewer, doc.id, '?anchor=1.2')).length).toBe(1)
    expect((await w.call(P.viewer, 'GET', `${path(doc.id)}?cursor=abc`)).status).toBe(400)
  })

  test('SRC-16: a source of a file says how much the file counts now, also while it waits with a suggestion; other sources and people without the file get none', async () => {
    const doc = await newDoc()
    const [rule, call] = (await Promise.all(['Level rule.md', 'Level call.md'].map((name) => file(projectId, name, [{ path: [], text: `${SECRET.quote}, says ${name}.` }])))) as [string, string]
    const trust = (who: Person, fileId: string, level: string | null) => w.call(who, 'PUT', `/api/v1/orgs/${A}/knowledge/${fileId}/trust`, { level })
    expect((await trust(P.owner, rule, 'approved')).status).toBe(200)
    expect((await trust(P.editor, call, 'conversation')).status).toBe(200)
    for (const [anchor, id] of [['1.1', rule], ['1.2', call]] as const) await added(P.editor, doc.id, { anchor, target: { kind: 'knowledge', fileId: id, quote: SECRET.quote } })
    await added(P.editor, doc.id, { anchor: '1.2', target: { kind: 'statement', statement: 'Decided in the meeting' } })
    const says = async () => Object.fromEntries((await list(P.viewer, doc.id)).map((s) => [`${s.kind} ${s.fileId === rule ? 'rule' : s.fileId === call ? 'call' : ''}`, s.trust]))
    expect(await says()).toEqual({ 'knowledge rule': 'approved', 'knowledge call': 'conversation', 'statement ': undefined })
    expect((await trust(P.owner, rule, null)).status).toBe(200)
    expect(await says()).toMatchObject({ 'knowledge rule': 'working' })
    await w.t.admin`update knowledge_files set project_id = ${otherProject} where id = ${call}`
    const hidden = (await list(P.viewer, doc.id)).find((s) => !s.readable)!
    expect([hidden.kind, hidden.trust]).toEqual(['knowledge', undefined])
  })

  test('REG-3: a source says that its file is a draft or replaced, and the approval counts the places that rest on such files, for those who may read them', async () => {
    const doc = await newDoc()
    const names = ['Prices.md', 'Old prices.md', 'Maybe prices.md', 'Good prices.md']
    const [draft, old, likely, good] = (await Promise.all(names.map((name) => file(projectId, name, [{ path: [], text: `${SECRET.quote}, says ${name}.` }])))) as [string, string, string, string]
    const state = (fileId: string, body: object) => w.call(P.editor, 'PUT', `/api/v1/orgs/${A}/knowledge/${fileId}/state`, body)
    for (const [id, body] of [[draft, { state: 'draft' }], [old, { state: 'replaced' }], [good, { state: 'valid' }]] as const) expect((await state(id, body)).status).toBe(200)
    await w.t.admin`update knowledge_files set state_found = 'draft', state_found_words = 'DRAFT', state_found_place = 'header' where id = ${likely}`
    const from = (fileId: string) => ({ kind: 'knowledge', fileId, quote: SECRET.quote })
    // 1.1 rests on the draft twice over, 1.2 on a replaced one, 2.1 on one that looks like a draft; the good one counts nowhere
    for (const [anchor, id] of [['1.1', draft], ['1.1', likely], ['1.2', old], ['1.2', good], ['2.1', likely]] as const) await added(P.editor, doc.id, { anchor, target: from(id) })
    const says = Object.fromEntries((await list(P.viewer, doc.id)).map((s) => [`${s.anchor} ${s.name}`, s.documentState]))
    expect(says).toEqual({
      '1.1 Prices.md': { state: 'draft', likely: false },
      '1.1 Maybe prices.md': { state: 'draft', likely: true },
      '1.2 Old prices.md': { state: 'replaced', likely: false },
      '1.2 Good prices.md': { state: 'valid', likely: false },
      '2.1 Maybe prices.md': { state: 'draft', likely: true },
    })
    const restsOn = async (who: Person) => {
      const res = await w.call(who, 'GET', `/api/v1/orgs/${A}/specs/${doc.specId}/approvals`)
      expect(res.status).toBe(200)
      return SpecApprovals.parse(res.body).phases.map((p) => p.restsOn)
    }
    expect((await restsOn(P.viewer))[0]).toEqual({ draft: 1, replaced: 1, likely: 2 })
    // said to be none: the place counts no more
    await state(draft, { state: 'unknown' })
    await state(old, { state: 'valid' })
    expect((await restsOn(P.viewer))[0]).toEqual({ draft: 0, replaced: 0, likely: 2 })
    // someone with the document alone reads neither the files nor how many there are
    await w.t.admin`update knowledge_files set project_id = ${otherProject} where id = ${likely}`
    expect((await restsOn(P.viewer))[0]).toBeUndefined()
    expect((await list(P.viewer, doc.id)).filter((s) => !s.readable)).toHaveLength(2)
  })

  test('kill switch: nothing is added or listed, and what was there comes back', async () => {
    const doc = await newDoc()
    const s = await added(P.editor, doc.id, { anchor: '1.1', target: policy() })
    const set = async (enabled: boolean) => {
      await changeFlag(w.t.db, 'specs.requirement_sources', () => ({ enabled }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `TRC-1 test: ${enabled ? 'on' : 'off'}` })
      await w.deps.flags.refresh()
    }
    await set(false)
    try {
      const res = await add(P.editor, doc.id, { anchor: '1.2', target: policy() })
      expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
      expect(await list(P.viewer, doc.id)).toEqual([])
      await rewrite(doc.id, requirements([CRITERIA.b, CRITERIA.a], [CRITERIA.c]))
    } finally {
      await set(true)
    }
    expect((await list(P.viewer, doc.id)).map((x) => [x.id, x.anchor])).toEqual([[s.id, '1.2']])
  })
})
