/**
 * TRC-1.2 on PostgreSQL, with SPC-02's co-editing service: the sources an agent names with a suggestion. They are
 * checked before anything is written, wait with the suggestion, count from the transaction of its decision (one, bulk,
 * accepted after a person changed it), and go when it is rejected, withdrawn or outdated. Then the job that reads the
 * citations in the notes of suggestions from before. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { RequirementSourceList, type RequirementSource } from '@nexgile/platform-client'
import { suggestionsIn } from '@nexgile/spec-editor'
import { addKnowledgeFile } from '../../../test/helpers/knowledge-file.ts'
import { oneAfterTheOther } from '../../../test/helpers/at-once.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { deleteFile } from '../../knowledge/files.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../collab/index.ts'
import { checkNamedSources, SourcesRefused, type NamedSource, type SuggestedSources } from '../requirement-sources.ts'
import { linkSourcesFromNotes, type SourcesFromNotes } from '../sources-from-notes.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { createBlockSuggestion, createSuggestion, decideSuggestion, makeSuggestion, startSuggestions, suggestionsEnv, type SuggestionActor, type SuggestionsEnv } from '../suggestions.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let service: CollabService
let sctx: SpecsContext
let env: SuggestionsEnv
let stopSuggestions: (() => void) | undefined
let A = ''
let projectId = ''
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'commenter', Person>
const files = {} as Record<'policy' | 'shared' | 'sharedOrg' | 'late', string>
let agent: SuggestionActor

const PERIOD = 'Buyers may ask for a refund within 14 days of the purchase.'
const GIFT = 'A gift is paid back to the giver only.'
const DAY = 86_400_000

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'ssr')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.commenter = await w.signIn(`ssr-commenter-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.commenter, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      projectId = (await createProject(tx, sctx, actor, { name: 'Named sources', key: 'NSR', description: 'TRC-1.2', visibility: 'private' })).id
      await putMember(tx, sctx, actor, projectId, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, projectId, P.viewer.userId, 'viewer')
      await putMember(tx, sctx, actor, projectId, P.commenter.userId, 'commenter')
    },
    { userId: P.owner.userId },
  )
  files.policy = await file(projectId, 'refunds_policy (2026).md', [{ path: ['Refunds'], text: PERIOD }, { path: ['Refunds', 'Gifts'], text: GIFT }], [30, 20])
  files.shared = await file(projectId, 'Handbook.md', [{ path: ['Rules'], text: PERIOD }], [30])
  files.sharedOrg = await file(null, 'Handbook.md', [{ path: ['Rules'], text: PERIOD }], [30])
  files.late = await file(projectId, 'Late.md', [{ path: ['Rules'], text: PERIOD }], [-1])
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
  env = suggestionsEnv(w.deps)
  agent = { userId: P.commenter.userId, source: 'agent', sourceRef: 'job_1', sourceDetails: { model: 'test-model' } }
  stopSuggestions = startSuggestions(env)
}, 120_000)

afterAll(async () => {
  stopSuggestions?.()
  await service?.close()
  const logs = [...(app?.lines ?? []), ...(w?.lines ?? [])].join('\n')
  const audits = JSON.stringify(await w.t.admin`select details from audit_events where action like 'specs.source.%'`)
  for (const text of [PERIOD, GIFT, 'refunds_policy']) for (const place of [logs, audits]) expect(place.includes(text)).toBe(false)
  await w?.close()
}, 60_000)

/** A converted file with a version uploaded each of `daysAgo`; the chunks are the last one's. */
const file = (project: string | null, name: string, chunks: Array<{ path: string[]; text: string }>, daysAgo: number[]): Promise<string> =>
  addKnowledgeFile(w.t.admin, { orgId: A, projectId: project, name, createdBy: P.owner.userId, chunks, versions: daysAgo.map((days, i) => ({ version: i + 1, uploadedAt: new Date(w.clock.now - days * DAY) })) })

const C1 = 'WHEN a buyer asks within 14 days THE SYSTEM SHALL accept the request.'
const C2 = 'WHEN the order is a gift THE SYSTEM SHALL ask for the giver.'
const C3 = 'WHEN a refund is accepted THE SYSTEM SHALL pay it to the original card.'
const requirements = (criteria: string[]) =>
  `# Requirements: Refunds\n\n## Introduction\n\nWords.\n\n## Requirements\n\n### Requirement 1: Request a refund\n\n**User Story:** As a buyer, I want my money back.\n\n#### Acceptance Criteria\n\n${criteria.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n`

let specs = 0
async function newDoc(criteria = [C1, C2, C3]): Promise<string> {
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, { name: `Named ${++specs}`, type: 'feature', description: '', markdown: { requirements: requirements(criteria) } })
      return made.documents.find((d) => d.kind === 'requirements')!.id
    },
    { userId: P.owner.userId },
  )
}

const markdownOf = async (documentId: string) => (await w.call(P.owner, 'GET', `/api/v1/orgs/${A}/documents/${documentId}/markdown`)).text
const decide = (id: string, decision: 'accept' | 'reject' | 'withdraw', who = P.editor) => w.call(who, 'POST', `/api/v1/orgs/${A}/suggestions/${id}/${decision}`)
const bulk = (documentId: string, body: unknown) => w.call(P.editor, 'POST', `/api/v1/orgs/${A}/documents/${documentId}/suggestions/decide`, body)
async function list(documentId: string, state?: string): Promise<RequirementSource[]> {
  const res = await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/documents/${documentId}/sources${state ? `?state=${state}` : ''}`)
  expect(res.status).toBe(200)
  return RequirementSourceList.parse(res.body).items
}
const rowsOf = (suggestionId: string) => w.t.admin`select id, activated_at as active, text_changed as changed from requirement_sources where suggestion_id = ${suggestionId}`
async function until(check: () => Promise<boolean>, what: string): Promise<void> {
  const end = Date.now() + 8000
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 10))
  }
}

/** Named sources as the tools check them before they write. */
async function checked(named: NamedSource[], strict = true): Promise<SuggestedSources> {
  const { checked: found, refused } = await w.t.db.withOrg(A, (tx) => checkNamedSources(tx, { userId: P.commenter.userId }, projectId, named), { userId: P.commenter.userId })
  if (refused.length > 0) throw new SourcesRefused(refused)
  return { strict, items: named.map((s, i) => ({ anchor: s.anchor, checked: found[i]! })) }
}
const named = (anchor: string, quote = PERIOD, fileId = files.policy): NamedSource => ({ anchor, fileId, quote })
const replace = async (documentId: string, exact: string, text: string, sources: NamedSource[], who = agent) =>
  (await makeSuggestion(env, who, A, documentId, { kind: 'replace', anchor: { quote: { exact } }, text, note: 'As the policy says' }, await checked(sources))).row.id

describe('what an agent names', () => {
  test('right, wrong and missing quotes, a file that is not there: each with its place in the list and why', async () => {
    const other = crypto.randomUUID()
    const { checked: found, refused } = await w.t.db.withOrg(
      A,
      (tx) =>
        checkNamedSources(tx, { userId: P.commenter.userId }, projectId, [
          named('1.1', '“Buyers may ask for a refund within 14 days”'),
          named('1.1', 'Buyers may ask for a refund within 30 days'),
          { anchor: '1.1', fileId: files.policy },
          named('1.1', PERIOD, other),
          named('1.1', PERIOD, 'refunds_policy (2026).md'),
          named('1.1', 'refund'),
        ]),
      { userId: P.commenter.userId },
    )
    expect(found.map((f) => f && [f.fileVersion, f.headingPath, f.quote])).toEqual([[2, ['Refunds'], 'Buyers may ask for a refund within 14 days'], null, null, null, null, [2, ['Refunds'], 'refund']])
    expect(refused).toEqual([
      { index: 1, problem: 'quote_not_found' },
      { index: 2, problem: 'quote_missing' },
      { index: 3, problem: 'not_found' },
      { index: 4, problem: 'not_found' },
    ])
  })

  test('a place the text will not have refuses the suggestion: nothing of it is written', async () => {
    const doc = await newDoc()
    const before = await markdownOf(doc)
    const err = await replace(doc, 'ask for the giver', 'pay the giver', [named('1.2', GIFT), named('1.9', GIFT)]).catch((e) => e)
    expect(err).toBeInstanceOf(SourcesRefused)
    expect(err.refused).toEqual([{ index: 1, problem: 'anchor_not_found' }])
    expect((await w.t.admin`select 1 from spec_suggestions where document_id = ${doc}`).length).toBe(0)
    expect((await list(doc, 'proposed')).length).toBe(0)
    expect(await markdownOf(doc)).toBe(before)
  })
})

describe('deciding a suggestion that names sources', () => {
  test('accept: they wait, and count from the decision, at the words the text has now', async () => {
    const doc = await newDoc()
    const id = await replace(doc, 'ask for the giver', 'pay the giver', [named('1.2', GIFT), named('1.2')])
    expect(await list(doc)).toEqual([])
    expect((await list(doc, 'proposed')).map((s) => [s.anchor, s.anchorText, s.source, s.origin])).toEqual([['1.2', C2.replace('ask for', 'pay'), 'agent', 'named'], ['1.2', C2.replace('ask for', 'pay'), 'agent', 'named']])
    expect((await decide(id, 'accept')).status).toBe(200)
    const active = await list(doc)
    expect(active.map((s) => [s.anchor, s.state, s.quote, s.fileVersion, s.suggestionId, s.changedAfterNamed, s.anchorGone, s.createdBy, s.sourceRef])).toEqual([
      ['1.2', 'active', GIFT, 2, id, false, false, P.commenter.userId, { model: 'test-model' }],
      ['1.2', 'active', PERIOD, 2, id, false, false, P.commenter.userId, { model: 'test-model' }],
    ])
    const events = (await w.t.admin`select source, actor_user_id::text as actor, data from spec_activity where object_id = ${active[0]!.id}`) as Array<Record<string, unknown>>
    expect(events).toEqual([{ source: 'agent', actor: P.commenter.userId, data: { project_id: projectId, document_id: doc, kind: 'knowledge', proposed: true } }])
  })

  test('the decision and its sources are one transaction: when it fails, the suggestion is pending and its sources still wait', async () => {
    const doc = await newDoc()
    const id = await replace(doc, 'ask for the giver', 'pay the giver', [named('1.2', GIFT)])
    const failing: AuditSink = { ...w.deps.auditSink, record: async () => { throw new Error('the audit log is down') } }
    await expect(decideSuggestion({ ...env, events: { audit: failing } }, { userId: P.editor.userId, source: 'person' }, A, id, 'accept')).rejects.toThrow()
    expect((await w.t.admin`select status from spec_suggestions where id = ${id}`)[0].status).toBe('pending')
    expect((await rowsOf(id)).map((r: { active: Date | null }) => r.active)).toEqual([null])
    expect(await list(doc)).toEqual([])
  })

  test('bulk accept: each keeps its own; the same source of one place from two suggestions counts once', async () => {
    const doc = await newDoc()
    const one = await replace(doc, 'accept the request', 'accept the refund', [named('1.1')])
    const added = await makeSuggestion(env, agent, A, doc, { kind: 'insert', anchor: { quote: { exact: 'within 14 days' } }, text: ' of the purchase', note: 'n' }, await checked([named('1.1')]))
    const three = await replace(doc, 'the original card', 'the card that paid', [named('1.3', PERIOD, files.shared)])
    expect((await list(doc, 'proposed')).length).toBe(3)
    const res = await bulk(doc, { decision: 'accept', source: 'agent' })
    expect([res.status, res.body.decided.length, res.body.skipped]).toEqual([200, 3, []])
    const now = await list(doc)
    // both suggestions named the same words for 1.1: one source of the place
    expect(now.map((s) => [s.anchor, s.fileId, s.anchorGone])).toEqual([['1.1', files.policy, false], ['1.3', files.shared, false]])
    expect(now[0]!.anchorText).toBe('WHEN a buyer asks within 14 days of the purchase THE SYSTEM SHALL accept the refund.')
    expect([one, added.row.id]).toContain(now[0]!.suggestionId!)
    expect(now[1]!.suggestionId).toBe(three)
  })

  /** The list of criteria, as a Refine job writes it again. */
  const listBecomes = (doc: string, now: readonly string[], sources: Parameters<typeof createBlockSuggestion>[4]['sources']) =>
    createBlockSuggestion(env, agent, A, doc, {
      place: (d) => {
        let at: { from: number; to: number } | null = null
        d.descendants((node, pos) => {
          if (node.type.name === 'orderedList') at = { from: pos, to: pos + node.nodeSize }
          return at === null
        })
        return { ...at!, markdown: `${now.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n` }
      },
      note: 'n',
      sources,
    })

  test('a new criterion between two others: it goes to the end with its source, and theirs stay at their numbers', async () => {
    const doc = await newDoc()
    const last = await replace(doc, 'the original card', 'the card that paid', [named('1.3')])
    expect((await decide(last, 'accept')).status).toBe(200)
    const fresh = 'WHEN the item was used THE SYSTEM SHALL refuse.'
    const sources = { strict: false, items: (await checked([named('1.2', GIFT), named('1.7', GIFT)])).items.map((s, i) => ({ ...s, anchorText: i === 0 ? fresh : 'Nothing like it' })) }
    const made = await listBecomes(doc, [C1, fresh, C2, C3.replace('the original card', 'the card that paid')], sources)
    if ('skipped' in made) throw new Error(made.skipped)
    // a place that is not in the text leaves that source out when the caller is not strict (a job's answer)
    expect(made.sources.length).toBe(1)
    expect((await decide(made.row.id, 'accept')).status).toBe(200)
    expect((await list(doc)).map((s) => [s.anchor, s.quote])).toEqual([['1.3', PERIOD], ['1.4', GIFT]])
  })

  test('a list that is written again without its first criterion: the sources of the others follow their text', async () => {
    const doc = await newDoc()
    const last = await replace(doc, 'the original card', 'the card that paid', [named('1.3')])
    expect((await decide(last, 'accept')).status).toBe(200)
    const made = await listBecomes(doc, [C2, C3.replace('the original card', 'the card that paid')], undefined)
    if ('skipped' in made) throw new Error(made.skipped)
    expect((await decide(made.row.id, 'accept')).status).toBe(200)
    await until(async () => (await list(doc)).some((s) => s.anchor === '1.2'), 'the last criterion followed')
    expect((await list(doc)).map((s) => [s.anchor, s.quote])).toEqual([['1.2', PERIOD]])
  })

  test('changed by somebody else before it is accepted: the source stays, marked', async () => {
    const doc = await newDoc()
    const id = await replace(doc, 'ask for the giver', 'pay the giver', [named('1.2', GIFT)])
    await applyServerChange(A, doc, { kind: 'suggestions', actorUserId: P.owner.userId, ref: 'test' }, ({ doc: live, adapter, kind }) => {
      const part = suggestionsIn(adapter.read(live, kind), id).get(id)!.parts.find((p) => p.kind === 'insert')!
      adapter.edit(live, kind, (tr) => tr.insertText('quickly ', part.from + 'pay '.length), 'test')
    })
    const skipped = await bulk(doc, { decision: 'accept', source: 'agent' })
    expect(skipped.body.skipped).toEqual([{ id, reason: 'changed_after_proposal' }])
    expect((await rowsOf(id)).map((r: { active: Date | null }) => r.active)).toEqual([null])
    expect((await decide(id, 'accept')).status).toBe(200)
    expect((await list(doc)).map((s) => [s.anchor, s.anchorText, s.changedAfterNamed, s.quote])).toEqual([['1.2', C2.replace('ask for', 'pay quickly'), true, GIFT]])
  })

  test('changed only by the person who then accepts all: it is taken, and the source stays, marked', async () => {
    const doc = await newDoc()
    const id = await replace(doc, 'ask for the giver', 'pay the giver', [named('1.2', GIFT)])
    const untouched = await replace(doc, 'the original card', 'the card that paid', [named('1.3')])
    await applyServerChange(A, doc, { kind: 'suggestions', actorUserId: P.editor.userId, ref: 'test' }, ({ doc: live, adapter, kind }) => {
      const part = suggestionsIn(adapter.read(live, kind), id).get(id)!.parts.find((p) => p.kind === 'insert')!
      adapter.edit(live, kind, (tr) => tr.insertText('quickly ', part.from + 'pay '.length), 'test')
    })
    const all = await bulk(doc, { decision: 'accept', source: 'agent' })
    expect([all.body.skipped, all.body.decided.map((s: { id: string }) => s.id).sort()]).toEqual([[], [id, untouched].sort()])
    expect((await list(doc)).map((s) => [s.anchor, s.changedAfterNamed])).toEqual([['1.2', true], ['1.3', false]])
  })

  test('rejected, withdrawn and outdated: nothing is left of their sources; another suggestion’s stay', async () => {
    const doc = await newDoc()
    const rejected = await replace(doc, 'accept the request', 'accept the refund', [named('1.1')])
    const withdrawn = await replace(doc, 'ask for the giver', 'pay the giver', [named('1.2', GIFT)])
    const outdated = await replace(doc, 'the original card', 'the card that paid', [named('1.3')])
    const kept = await makeSuggestion(env, agent, A, doc, { kind: 'insert', anchor: { quote: { exact: 'Words.' } }, text: ' More.', note: 'n' }, await checked([named('Introduction', GIFT)]))
    expect((await decide(rejected, 'reject')).status).toBe(200)
    expect((await decide(withdrawn, 'withdraw', P.commenter)).status).toBe(200)
    await applyServerChange(A, doc, { kind: 'suggestions', actorUserId: P.editor.userId, ref: 'test' }, ({ doc: live, adapter, kind }) => {
      adapter.edit(
        live,
        kind,
        (tr) => {
          const { parts } = suggestionsIn(tr.doc, outdated).get(outdated)!
          tr.delete(Math.min(...parts.map((p) => p.from)), Math.max(...parts.map((p) => p.to)))
        },
        'test',
      )
    })
    await until(async () => (await w.t.admin`select status from spec_suggestions where id = ${outdated}`)[0].status === 'outdated', 'outdated')
    for (const id of [rejected, withdrawn, outdated]) expect((await rowsOf(id)).length).toBe(0)
    expect((await list(doc, 'proposed')).map((s) => s.suggestionId)).toEqual([kept.row.id])
    expect(await list(doc)).toEqual([])
    const two = await bulk(doc, { decision: 'reject', source: 'agent' })
    expect(two.body.decided.length).toBe(1)
    expect((await w.t.admin`select 1 from requirement_sources where document_id = ${doc}`).length).toBe(0)
  })

  test('one of its sources is taken away while the suggestion is decided: that waits for the decision, and has nothing that the decision asks for next', async () => {
    const doc = await newDoc()
    const id = await replace(doc, 'accept the request', 'accept the refund', [named('1.1'), named('1.1', GIFT)])
    const [first, second] = await list(doc, 'proposed')
    const remove = (source: RequirementSource) => () => w.call(P.editor, 'DELETE', `/api/v1/orgs/${A}/documents/${doc}/sources/${source.id}`)
    const removed = await oneAfterTheOther(
      w,
      (tx) => tx`select 1 from spec_suggestions where id = ${id} for update`,
      remove(first!),
      (tx) => tx`select 1 from requirement_sources where suggestion_id = ${id} order by id for update`,
    )
    expect(removed.status).toBe(204)
    expect((await list(doc, 'proposed')).map((s) => s.id)).toEqual([second!.id])
    // decided and taken away at the same moment: whichever is first, the source is gone and the other one counts
    const [decided, gone] = await Promise.all([decide(id, 'accept'), remove(second!)()])
    expect([decided.status, gone.status]).toEqual([200, 204])
    for (const state of ['proposed', undefined]) expect(await list(doc, state)).toEqual([])
  })

  test('a file deleted before the decision: the source counts with its name and words, and says that the file is gone', async () => {
    const gone = await file(projectId, 'Going.md', [{ path: ['Rules'], text: PERIOD }], [3])
    const doc = await newDoc()
    const id = await replace(doc, 'accept the request', 'accept the refund', [named('1.1', PERIOD, gone)])
    await w.t.db.withOrg(A, (tx) => deleteFile(tx, gone), { userId: P.owner.userId })
    expect((await decide(id, 'accept')).status).toBe(200)
    expect((await list(doc)).map((s) => [s.anchor, s.name, s.fileState, s.quote])).toEqual([['1.1', 'Going.md', 'deleted', PERIOD]])
  })
})

describe('the job that reads old notes', () => {
  const CITE = '(Source: refunds_policy (2026).md, Refunds > Gifts)'
  /** A suggestion as a Draft job made it before: the citation in the text and in the note, accepted, `days` ago. */
  async function old(documentId: string, exact: string, text: string, note: string, days = 10, accept = true): Promise<string> {
    const s = await createSuggestion(env, agent, A, documentId, { kind: 'replace', anchor: { quote: { exact } }, text, note })
    if (accept) expect((await decide(s.id, 'accept')).status).toBe(200)
    await w.t.admin`update spec_suggestions set created_at = ${new Date(w.clock.now - days * DAY)} where id = ${s.id}`
    return s.id
  }
  const run = (flagOn = true, before = new Date(w.clock.now - DAY)): Promise<SourcesFromNotes> => linkSourcesFromNotes(w.t.db, { events: env.events, flagEnabled: () => flagOn }, () => w.clock.now, { before, batch: 2 })

  test('links the file the note names, marked, without a quote, with the version of that time; run twice, it adds nothing', async () => {
    const doc = await newDoc()
    const gift = await old(doc, 'ask for the giver.', `pay the giver ${CITE}`, CITE)
    // two versions existed; this one was made while the first was current
    const early = await old(doc, 'accept the request.', 'accept the refund (Knowledge: refunds_policy (2026).md, Refunds)', '(Knowledge: refunds_policy (2026).md, Refunds)', 25)
    const pending = await old(doc, 'to the original card.', `to the giver’s card ${CITE}`, CITE, 10, false)
    expect(await run(false)).toEqual({ suggestions: 0, sources: 0 })
    expect(await run()).toEqual({ suggestions: 2, sources: 2 })
    const links = await list(doc)
    expect(links.sort((a, b) => a.anchor.localeCompare(b.anchor)).map((s) => [s.anchor, s.name, s.fileVersion, s.fileCurrentVersion, s.headingPath, s.quote, s.origin, s.suggestionId, s.state, s.source])).toEqual([
      ['1.1', 'refunds_policy (2026).md', 1, 2, ['Refunds'], null, 'note', early, 'active', 'agent'],
      ['1.2', 'refunds_policy (2026).md', 2, 2, ['Refunds', 'Gifts'], null, 'note', gift, 'active', 'agent'],
    ])
    const events = (await w.t.admin`select source, actor_user_id as actor from spec_activity where object_id = ${links[0]!.id}`) as unknown[]
    expect([...events]).toEqual([{ source: 'system', actor: null }])
    expect(await run()).toEqual({ suggestions: 0, sources: 0 })
    // two at once
    await w.t.admin`delete from requirement_sources where document_id = ${doc}`
    const both = await Promise.all([run(), run()])
    expect(both[0]!.sources + both[1]!.sources).toBe(2)
    // a person takes one away: it does not come back
    expect((await w.call(P.editor, 'DELETE', `/api/v1/orgs/${A}/documents/${doc}/sources/${(await list(doc)).find((s) => s.anchor === '1.1')!.id}`)).status).toBe(204)
    expect((await run()).sources).toBe(0)
    expect((await list(doc)).map((s) => s.anchor)).toEqual(['1.2'])
    // the one that waited is accepted now: the next run finds it
    expect((await decide(pending, 'accept')).status).toBe(200)
    expect(await run()).toEqual({ suggestions: 1, sources: 1 })
    expect((await list(doc)).map((s) => s.anchor)).toEqual(['1.2', '1.3'])
  })

  test('the project’s file before the organisation’s of the same name; none for a file added later, renamed or unknown, for text that is gone, and for a new suggestion', async () => {
    const doc = await newDoc()
    await old(doc, 'accept the request.', 'accept the refund (Source: Handbook.md, Rules)', '(Source: Handbook.md, Rules)')
    await old(doc, 'ask for the giver.', 'pay the giver (Source: Late.md, Rules) (Source: Nowhere.md) (Source: Handbook.md.bak, x)', '(Source: Late.md, Rules) (Source: Nowhere.md) (Source: Handbook.md.bak, x)')
    await old(doc, 'to the original card.', `to the giver’s card ${CITE}`, CITE, 0)
    await run()
    expect((await list(doc)).map((s) => [s.anchor, s.fileId])).toEqual([['1.1', files.shared]])
    expect((await list(doc)).some((s) => s.fileId === files.sharedOrg)).toBe(false)
    const lost = await newDoc()
    await old(lost, 'accept the request.', `accept the refund ${CITE}`, CITE)
    await applyServerChange(A, lost, { kind: 'suggestions', actorUserId: P.editor.userId, ref: 'test' }, ({ doc: live, adapter }) => adapter.applyMarkdown(live, requirements([C2, C3]), 'requirements', 'test'))
    await until(async () => !(await markdownOf(lost)).includes('accept the refund'), 'the text is gone')
    await until(async () => !((await w.t.admin`select markdown from spec_documents where id = ${lost}`)[0].markdown as string).includes('accept the refund'), 'stored')
    await run()
    expect(await list(lost)).toEqual([])
  })

  test('by default only suggestions from before sources existed (migration 0151)', async () => {
    const doc = await newDoc()
    const id = await old(doc, 'ask for the giver.', `pay the giver ${CITE}`, CITE, 0)
    const [m] = await w.t.admin`select applied_at from schema_migrations where id = 151`
    const at = (ms: number) => w.t.admin`update spec_suggestions set created_at = ${new Date((m.applied_at as Date).getTime() + ms)} where id = ${id}`
    const deps = { events: env.events, flagEnabled: () => true }
    await at(1000)
    await linkSourcesFromNotes(w.t.db, deps, () => w.clock.now)
    expect(await list(doc)).toEqual([])
    await at(-1000)
    await linkSourcesFromNotes(w.t.db, deps, () => w.clock.now)
    expect((await list(doc)).map((s) => s.anchor)).toEqual(['1.2'])
  })
})
