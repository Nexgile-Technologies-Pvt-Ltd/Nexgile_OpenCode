/**
 * LIV-5 on PostgreSQL, through the API and SPC-02's live documents: whoever decided on suggestions can undo that decision for a day. The
 * document is as it was to the last mark, and the suggestions wait again: one, many at once, those that an accepted one took along, and
 * several decisions one after the other. What somebody changed since stays as it is; sources and comments come back with their suggestion;
 * nobody else can undo it, on no other document, and twice is once. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createDb, type Db } from '@nexgile/db'
import { DecideSuggestionsResult, SUGGESTION_LIMITS, SpecCommentThreadList, UndoDecisionsResult } from '@nexgile/platform-client'
import { suggestionsIn, type SpecDocumentKind } from '@nexgile/spec-editor'
import { addKnowledgeFile } from '../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { clearQuotes } from '../../knowledge/removal/remove.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { applyServerChange, readLiveDocument, startCollab, type CollabService } from '../collab/index.ts'
import { commentsEnv, createThread } from '../comments.ts'
import { UNDO_KEPT_MS } from '../decision-undos.ts'
import { checkNamedSources, type NamedSource } from '../requirement-sources.ts'
import { EVIDENCE_PUSH_JOB } from '../rule-evidence/jobs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { decideSuggestions, makeSuggestion, reconcileSuggestions, startSuggestions, suggestionsEnv, undoDecisions, type SuggestionActor } from '../suggestions.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let service: CollabService
let collabDb: Db
let stopSuggestions: (() => void) | undefined
let sctx: SpecsContext
let A = ''
let projectId = ''
/** Two who decide, one who may only suggest, one who may only read, and one of another organisation. */
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'viewer' | 'outsider', Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'udo')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.commenter = await w.signIn(`udo-commenter-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.commenter, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      projectId = (await createProject(tx, sctx, actor, { name: 'Undo', key: 'UDO', description: 'LIV-5', visibility: 'private' })).id
      for (const role of ['editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, actor, projectId, P[role].userId, role)
    },
    { userId: P.owner.userId },
  )
  collabDb = await createDb({ url: w.t.url, env: 'test', poolMax: 8, acquireTimeoutMs: 3000, statementTimeoutMs: 5000 })
  service = await startCollab({
    db: collabDb,
    config: { ...w.deps.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: w.deps.logger,
    authenticator: w.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  stopSuggestions = startSuggestions(suggestionsEnv(w.deps))
}, 120_000)

afterAll(async () => {
  stopSuggestions?.()
  await service?.close()
  await collabDb?.close()
  await w?.close()
}, 60_000)

// every test starts with the limits of a minute unused
beforeEach(() => {
  w.clock.now += 121_000
})

interface Doc {
  id: string
  kind: SpecDocumentKind
}

let specs = 0
async function newSpec(kind: 'requirements' | 'design', markdown: string): Promise<Doc> {
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, { name: `Undo ${++specs}`, type: 'feature', description: 'LIV-5', markdown: { [kind]: markdown } })
      return { id: made.documents.find((d) => d.kind === kind)!.id, kind }
    },
    { userId: P.owner.userId },
  )
}
const newDoc = (...lines: string[]) => newSpec('design', `# Design\n\n${lines.join('\n\n')}\n`)
const ONE = 'The answer comes fast enough.'
const TWO = 'A buyer can pay by card.'
const THREE = 'The shop closes at night.'

const suggestionsPath = (doc: Pick<Doc, 'id'>, orgId = A) => `/api/v1/orgs/${orgId}/documents/${doc.id}/suggestions`
async function suggest(doc: Doc, kind: 'insert' | 'delete' | 'replace', exact: string, text?: string, who = P.commenter): Promise<string> {
  w.clock.now += 1100
  const res = await w.call(who, 'POST', suggestionsPath(doc), { kind, anchor: { quote: { exact } }, ...(text === undefined ? {} : { text }) })
  expect([res.status, res.status === 201 ? null : res.body]).toEqual([201, null])
  return res.body.id
}
const decideOne = async (who: Person, id: string, decision: 'accept' | 'reject', note?: string) => {
  const res = await w.call(who, 'POST', `/api/v1/orgs/${A}/suggestions/${id}/${decision}`, note ? { note } : {})
  expect([res.status, res.status === 200 ? null : res.body]).toEqual([200, null])
}
const decideAll = async (who: Person, doc: Doc, decision: 'accept' | 'reject', ids?: string[]) => {
  const res = await w.call(who, 'POST', `${suggestionsPath(doc)}/decide`, { decision, ...(ids ? { ids } : {}) })
  expect([res.status, res.status === 200 ? null : res.body]).toEqual([200, null])
  return DecideSuggestionsResult.parse(res.body)
}
const undoRaw = (who: Person | null, doc: Pick<Doc, 'id'>, body: unknown, orgId = A) => w.call(who, 'POST', `${suggestionsPath(doc, orgId)}/undo`, body)
async function undo(who: Person, doc: Doc, ids: string[]) {
  const res = await undoRaw(who, doc, { ids })
  expect([res.status, res.status === 200 ? null : res.body]).toEqual([200, null])
  const { undone, refused } = UndoDecisionsResult.parse(res.body)
  for (const s of undone) expect(s).toMatchObject({ status: 'pending', decidedBy: null, decidedAt: null, decisionNote: null })
  return { undone: undone.map((s) => s.id).sort(), refused: Object.fromEntries(refused.map((r) => [r.id, r.reason])) }
}

/** The document as it is, with every mark. */
const jsonOf = (doc: Doc) => readLiveDocument(A, doc.id, ({ doc: live, adapter, kind }) => adapter.read(live, kind).toJSON() as unknown)
const markdownOf = async (doc: Doc) => (await readLiveDocument(A, doc.id, ({ doc: live, adapter, kind }) => adapter.toMarkdown(live, kind))) ?? ''
const marksOf = async (doc: Doc) => [...((await readLiveDocument(A, doc.id, ({ doc: live, adapter, kind }) => suggestionsIn(adapter.read(live, kind)))) ?? new Map()).keys()].sort()
const statuses = async (doc: Doc) => Object.fromEntries(((await w.t.admin`select id, status from spec_suggestions where document_id = ${doc.id}`) as Array<{ id: string; status: string }>).map((r) => [r.id, r.status]))
const textOf = async (id: string) => ((await w.t.admin`select before_text as before, after_text as after from spec_suggestions where id = ${id}`) as Array<{ before: string; after: string }>)[0]!
const verbsOf = async (id: string) => ((await w.t.admin`select verb from spec_activity where object_id = ${id} order by id`) as Array<{ verb: string }>).map((r) => r.verb)
const keptOf = async (doc: Doc) => ((await w.t.admin`select count(*)::int as n from spec_decision_undos where document_id = ${doc.id}`) as Array<{ n: number }>)[0]!.n
/** Somebody types: `text` goes where `at` stands. */
const type = (doc: Doc, at: string, text: string) =>
  applyServerChange(A, doc.id, { kind: 'edit', actorUserId: P.owner.userId } as never, ({ doc: live, adapter, kind }) => {
    const found = adapter.findQuote(live, kind, { exact: at, prefix: '', suffix: '' })
    if (found.from === undefined) throw new Error(`not in the document once: ${at}`)
    adapter.edit(live, kind, (tr) => void tr.insertText(text, found.from!, found.to!), 'test')
  })

describe('one decision', () => {
  for (const decision of ['accept', 'reject'] as const) {
    test(`${decision}: undone, the document has every mark of before, and the suggestion waits as if nobody had decided`, async () => {
      const doc = await newDoc(ONE, TWO)
      const id = await suggest(doc, 'replace', 'fast enough', 'within 2 seconds')
      const before = await jsonOf(doc)
      const texts = await textOf(id)
      await decideOne(P.editor, id, decision, 'I looked at it')
      expect(await jsonOf(doc)).not.toEqual(before)
      expect(await undo(P.editor, doc, [id])).toEqual({ undone: [id], refused: {} })
      expect(await jsonOf(doc)).toEqual(before)
      expect(await markdownOf(doc)).toContain(ONE)
      expect(await textOf(id)).toEqual(texts)
      expect(await keptOf(doc)).toBe(0)
      expect(await verbsOf(id)).toEqual(['specs.suggestion.created', `specs.suggestion.${decision}ed`, 'specs.suggestion.reopened'])
      const audits = (await w.t.admin`select actor_id as actor, details from audit_events where action = 'specs.suggestion.reopened' and target_id = ${id}`) as Array<{ actor: string; details: unknown }>
      expect(audits).toHaveLength(1)
      expect(audits[0]!.actor).toBe(P.editor.userId)
      expect(JSON.stringify(audits[0]!.details)).not.toContain('seconds')
      // it can be decided again, the other way too, and whoever proposed it hears of each decision
      await decideOne(P.editor, id, decision === 'accept' ? 'reject' : 'accept')
      expect(await markdownOf(doc)).toContain(decision === 'accept' ? ONE : 'comes within 2 seconds')
      const told = (await w.t.admin`select payload->>'decision' as decision from notifications where user_id = ${P.commenter.userId} and type = 'specs.suggestion.decided' and payload->>'suggestionId' = ${id} order by created_at, id`) as Array<{ decision: string }>
      expect(told.map((t) => t.decision)).toEqual(decision === 'accept' ? ['accepted', 'rejected'] : ['rejected', 'accepted'])
    })
  }

  for (const [kind, exact, text] of [['insert', 'pay by card', ' or by invoice'], ['delete', 'The answer comes fast enough.'], ['delete', 'fast ']] as const) {
    test(`${kind} “${text ?? exact}”, accepted and rejected, comes back`, async () => {
      const doc = await newDoc(ONE, TWO)
      const id = await suggest(doc, kind, exact, text)
      const before = await jsonOf(doc)
      for (const decision of ['accept', 'reject'] as const) {
        await decideOne(P.editor, id, decision)
        expect((await undo(P.editor, doc, [id])).undone).toEqual([id])
        expect(await jsonOf(doc)).toEqual(before)
      }
    })
  }

  test('a text of 18,000 characters in place of a word, and the word again', async () => {
    const doc = await newDoc(ONE)
    const long = `soon ${'and always '.repeat(1650)}`.trim()
    const id = await suggest(doc, 'replace', 'fast enough', long)
    const before = await jsonOf(doc)
    await decideOne(P.editor, id, 'accept')
    expect(await markdownOf(doc)).toContain(long)
    expect((await undo(P.editor, doc, [id])).undone).toEqual([id])
    expect(await jsonOf(doc)).toEqual(before)
  })

  test('a second time, twice at once and by a second tab: undone once', async () => {
    const doc = await newDoc(ONE)
    const id = await suggest(doc, 'replace', 'fast enough', 'soon')
    const before = await jsonOf(doc)
    await decideOne(P.editor, id, 'accept')
    const both = await Promise.all([undo(P.editor, doc, [id]), undo(P.editor, doc, [id]), undo(P.editor, doc, [id])])
    expect(both.map((r) => r.undone.length).sort()).toEqual([0, 0, 1])
    expect(both.filter((r) => r.undone.length === 0).map((r) => r.refused)).toEqual([{ [id]: 'waiting' }, { [id]: 'waiting' }])
    expect(await jsonOf(doc)).toEqual(before)
    expect(await undo(P.editor, doc, [id])).toEqual({ undone: [], refused: { [id]: 'waiting' } })
    expect((await verbsOf(id)).filter((v) => v.endsWith('reopened'))).toHaveLength(1)
  })
})

describe('many at once', () => {
  for (const decision of ['accept', 'reject'] as const) {
    test(`“${decision} all” is one decision: one id undoes all of it, and what was decided before stays`, async () => {
      const doc = await newDoc(ONE, TWO, THREE)
      const earlier = await suggest(doc, 'replace', 'at night', 'at 8 pm')
      await decideOne(P.editor, earlier, 'accept')
      const ids = [await suggest(doc, 'replace', 'fast enough', 'within 2 seconds'), await suggest(doc, 'insert', 'pay by card', ' or by invoice'), await suggest(doc, 'delete', 'The answer comes ')].sort()
      const before = await jsonOf(doc)
      expect((await decideAll(P.editor, doc, decision)).decided).toHaveLength(3)
      expect(await marksOf(doc)).toEqual([])
      expect(await undo(P.editor, doc, [ids[1]!])).toEqual({ undone: ids, refused: {} })
      expect(await jsonOf(doc)).toEqual(before)
      expect(await marksOf(doc)).toEqual(ids)
      expect((await statuses(doc))[earlier]).toBe('accepted')
    })
  }

  test('those that an accepted one took along wait again as well', async () => {
    const doc = await newDoc(ONE)
    const [mine, other] = [await suggest(doc, 'replace', 'fast enough', 'within 2 seconds'), await suggest(doc, 'replace', 'fast enough', 'soon', P.owner)]
    const before = await jsonOf(doc)
    await decideOne(P.editor, mine, 'accept')
    expect(await statuses(doc)).toEqual({ [mine]: 'accepted', [other]: 'outdated' })
    expect(await undo(P.editor, doc, [mine])).toEqual({ undone: [mine, other].sort(), refused: {} })
    expect(await jsonOf(doc)).toEqual(before)
    expect(await statuses(doc)).toEqual({ [mine]: 'pending', [other]: 'pending' })
    // and the other one can be taken instead
    await decideOne(P.editor, other, 'accept')
    expect(await markdownOf(doc)).toContain('The answer comes soon.')
  })

  test('a suggestion around it keeps what it proposes, before and after', async () => {
    const doc = await newDoc(ONE)
    const env = suggestionsEnv(w.deps)
    const agent: SuggestionActor = { userId: P.commenter.userId, source: 'agent', sourceDetails: { model: 'test' } }
    const outer = (await makeSuggestion(env, agent, A, doc.id, { kind: 'insert', anchor: { quote: { exact: ONE } }, text: ' It never takes long.' })).row.id
    const inner = await suggest(doc, 'replace', 'never takes long', 'takes 1 second at most')
    const [was, before] = [await textOf(outer), await jsonOf(doc)]
    await decideOne(P.editor, inner, 'accept')
    expect((await textOf(outer)).after).toContain('takes 1 second at most')
    expect((await undo(P.editor, doc, [inner])).undone).toEqual([inner])
    expect(await textOf(outer)).toEqual(was)
    expect(await jsonOf(doc)).toEqual(before)
    // the program's text is as it proposed it: “Accept all” does not leave it out
    expect((await decideAll(P.editor, doc, 'accept', [outer])).skipped).toEqual([])
  })

  test('500 of one document: decided and undone, each within 4 seconds, with the marks of before', async () => {
    const lines = Array.from({ length: 500 }, (_, i) => `Line ${i} says that the answer number ${i} comes fast enough.`)
    const doc = await newDoc(...lines)
    const env = suggestionsEnv(w.deps)
    const ids: string[] = []
    await applyServerChange(A, doc.id, { kind: 'suggestions', actorUserId: P.commenter.userId } as never, ({ doc: live, adapter, kind }) => {
      adapter.edit(
        live,
        kind,
        (tr) => {
          const at: number[] = []
          tr.doc.descendants((node, pos) => {
            const i = node.isText ? node.text!.indexOf('fast enough') : -1
            if (i >= 0) at.push(pos + i)
          })
          const mark = (name: string, id: string) => tr.doc.type.schema.marks[name]!.create({ suggestionId: id })
          for (const from of at.reverse()) {
            const id = Bun.randomUUIDv7()
            ids.push(id)
            tr.addMark(from, from + 11, mark('suggestionDelete', id))
            tr.insert(from + 11, tr.doc.type.schema.text('soon', [mark('suggestionInsert', id)]))
          }
        },
        'test',
      )
    })
    const [{ project }] = (await w.t.admin`select project_id as project from spec_documents where id = ${doc.id}`) as [{ project: string }]
    await w.t.admin`
      insert into spec_suggestions (id, org_id, project_id, document_id, author_user_id, source, source_key, kind, anchor, before_text, after_text, status, created_at, updated_at)
      select id, ${A}, ${project}, ${doc.id}, ${P.commenter.userId}, 'person', 'test', 'replace', '{}'::jsonb, 'fast enough', 'soon', 'pending', now(), now() from unnest(${`{${ids.join(',')}}`}::uuid[]) id`
    const before = await jsonOf(doc)
    const actor = { userId: P.editor.userId, source: 'person' as const }
    let start = performance.now()
    expect((await decideSuggestions(env, actor, A, doc.id, { decision: 'accept' }, { canUndo: true })).decided).toHaveLength(500)
    const decided = performance.now() - start
    expect(await keptOf(doc)).toBe(1)
    start = performance.now()
    const { undone, refused } = await undoDecisions(env, actor, A, doc.id, [ids[0]!])
    const took = performance.now() - start
    expect([undone.length, refused.length]).toEqual([500, 0])
    expect(await jsonOf(doc)).toEqual(before)
    console.log(`LIV-5: 500 suggestions decided in ${Math.round(decided)} ms, undone in ${Math.round(took)} ms`)
    expect(decided).toBeLessThan(4000)
    expect(took).toBeLessThan(4000)
  })
})

describe('several decisions, and other people', () => {
  test('one after the other: the last first, or all in one request', async () => {
    const doc = await newDoc(ONE, TWO, THREE)
    const ids = [await suggest(doc, 'replace', 'fast enough', 'soon'), await suggest(doc, 'delete', TWO), await suggest(doc, 'insert', 'at night', ' and on Sundays')]
    const states = [await jsonOf(doc)]
    for (const [i, id] of ids.entries()) {
      w.clock.now += 1000
      await decideOne(P.editor, id, i === 1 ? 'accept' : 'reject')
      states.push(await jsonOf(doc))
    }
    for (const id of [...ids].reverse()) {
      states.pop()
      expect((await undo(P.editor, doc, [id])).undone).toEqual([id])
      expect(await jsonOf(doc)).toEqual(states.at(-1)!)
    }
    for (const id of ids) {
      w.clock.now += 1000
      await decideOne(P.editor, id, 'accept')
    }
    expect((await undo(P.editor, doc, ids)).undone).toEqual([...ids].sort())
    expect(await jsonOf(doc)).toEqual(states[0]!)
  })

  test('where somebody typed since, it stays decided; the rest of the same decision comes back', async () => {
    const doc = await newDoc(ONE, TWO, THREE)
    const ids = [await suggest(doc, 'replace', 'fast enough', 'within 2 seconds'), await suggest(doc, 'replace', 'by card', 'by invoice')]
    await decideAll(P.editor, doc, 'accept')
    await type(doc, 'within 2 seconds', 'within 3 seconds')
    await type(doc, 'closes at night', 'closes at 8 pm')
    expect(await undo(P.editor, doc, ids)).toEqual({ undone: [ids[1]!], refused: { [ids[0]!]: 'changed' } })
    const text = await markdownOf(doc)
    for (const words of ['The answer comes within 3 seconds.', TWO, 'The shop closes at 8 pm.']) expect(text).toContain(words)
    expect(await marksOf(doc)).toEqual([ids[1]!])
    expect(await statuses(doc)).toEqual({ [ids[0]!]: 'accepted', [ids[1]!]: 'pending' })
    // what is left of the decision can be undone once the words are there again
    await type(doc, 'within 3 seconds', 'within 2 seconds')
    expect(await undo(P.editor, doc, [ids[0]!])).toEqual({ undone: [ids[0]!], refused: {} })
    expect(await keptOf(doc)).toBe(0)
  })

  test('lines that somebody wrote before, after and between do not matter', async () => {
    const doc = await newDoc(ONE, TWO, THREE)
    const ids = [await suggest(doc, 'delete', ONE), await suggest(doc, 'delete', THREE)]
    await decideAll(P.editor, doc, 'accept')
    await type(doc, 'A buyer can', 'Since 2026 every buyer can')
    expect((await undo(P.editor, doc, ids)).undone).toEqual([...ids].sort())
    const text = await markdownOf(doc)
    expect(text.indexOf(ONE)).toBeLessThan(text.indexOf('Since 2026'))
    expect(text.indexOf('Since 2026')).toBeLessThan(text.indexOf(THREE))
  })

  test('only who decided: the other one hears that it is not theirs, and nothing changes', async () => {
    const doc = await newDoc(ONE)
    const id = await suggest(doc, 'replace', 'fast enough', 'soon')
    await decideOne(P.editor, id, 'accept')
    const after = await jsonOf(doc)
    expect(await undo(P.owner, doc, [id])).toEqual({ undone: [], refused: { [id]: 'not_yours' } })
    expect(await jsonOf(doc)).toEqual(after)
  })

  test('the look after each change passes over a suggestion that somebody decides at this moment, and neither waits for the other', async () => {
    const doc = await newDoc(ONE)
    const id = await suggest(doc, 'replace', 'fast enough', 'soon')
    const look = () => reconcileSuggestions(suggestionsEnv(w.deps), { orgId: A, documentId: doc.id, specId: null })
    await w.t.db.withOrg(
      A,
      async (tx) => {
        await tx.sql`select id from spec_suggestions where id = ${id} for update`
        await applyServerChange(A, doc.id, { kind: 'edit', actorUserId: P.owner.userId } as never, ({ doc: live, adapter, kind }) => adapter.edit(live, kind, (tr) => void tr.delete(1, tr.doc.content.size - 1), 'test'))
        expect(await Promise.race([look(), Bun.sleep(4000).then(() => 'it waits')])).toEqual({ outdated: 0, filled: 0, back: 0 })
      },
      { userId: P.editor.userId },
    )
    // the look that every change starts by itself may have it in its hands just now: then this one passes over it as well, and it turns a moment later
    for (let i = 0; i < 50 && (await look(), (await statuses(doc))[id] !== 'outdated'); i++) await Bun.sleep(100)
    expect(await statuses(doc)).toEqual({ [id]: 'outdated' })
  })

  test('taken back by its author, or gone from the text: neither waits again', async () => {
    const doc = await newDoc(ONE, TWO)
    const [mine, gone] = [await suggest(doc, 'replace', 'fast enough', 'soon'), await suggest(doc, 'replace', 'by card', 'by invoice')]
    expect((await w.call(P.commenter, 'POST', `/api/v1/orgs/${A}/suggestions/${mine}/withdraw`)).status).toBe(200)
    await w.t.admin`update spec_suggestions set status = 'outdated' where id = ${gone}`
    expect(await undo(P.editor, doc, [mine, gone])).toEqual({ undone: [], refused: { [mine]: 'gone', [gone]: 'gone' } })
  })

  test('for a day: then the text is no longer kept', async () => {
    const doc = await newDoc(ONE, TWO)
    const [first, second] = [await suggest(doc, 'replace', 'fast enough', 'soon'), await suggest(doc, 'replace', 'by card', 'by invoice')]
    await decideOne(P.editor, first, 'accept')
    await decideOne(P.editor, second, 'accept')
    w.clock.now += UNDO_KEPT_MS - 1000
    expect((await undo(P.editor, doc, [first])).undone).toEqual([first])
    w.clock.now += 2000
    expect(await undo(P.editor, doc, [second])).toEqual({ undone: [], refused: { [second]: 'not_kept' } })
  })

  test('30 random decisions of two people, undone in a random order: at the end nobody decided anything', async () => {
    let seed = 1897
    const random = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n
    const doc = await newDoc(...Array.from({ length: 10 }, (_, i) => `Line ${i} says that word ${i} comes fast enough, and nothing else.`))
    const ids: string[] = []
    for (let i = 0; i < 10; i++) {
      ids.push(await suggest(doc, 'replace', `word ${i}`, `term ${i}`), await suggest(doc, 'delete', `Line ${i} `), await suggest(doc, 'insert', `says that word ${i}`.slice(0, 9), ` X${i}`).catch(() => ids[0]!))
    }
    const waiting = new Set(await marksOf(doc))
    const before = await jsonOf(doc)
    const stacks = new Map([[P.editor, [] as string[][]], [P.owner, [] as string[][]]])
    while (waiting.size > 0) {
      const who = random(2) ? P.editor : P.owner
      const chosen = [...waiting].filter(() => random(4) === 0).slice(0, 4)
      if (chosen.length === 0) continue
      w.clock.now += 5000
      const { decided } = await decideAll(who, doc, random(2) ? 'accept' : 'reject', chosen)
      for (const { id } of decided) waiting.delete(id)
      stacks.get(who)!.push(decided.map((s) => s.id))
      // now and then somebody thinks again at once
      if (random(5) === 0) {
        w.clock.now += 5000
        for (const id of (await undo(who, doc, stacks.get(who)!.pop()!)).undone) waiting.add(id)
      }
      expect(await marksOf(doc)).toEqual([...waiting].sort())
    }
    while ([...stacks.values()].some((s) => s.length > 0)) {
      const [who, stack] = [...stacks][random(2)]!
      if (stack.length === 0) continue
      w.clock.now += 5000
      const ids = stack.pop()!
      expect(await undo(who, doc, ids)).toEqual({ undone: [...ids].sort(), refused: {} })
    }
    expect(await jsonOf(doc)).toEqual(before)
    expect(new Set(Object.values(await statuses(doc)))).toEqual(new Set(['pending']))
  })
})

describe('sources and comments', () => {
  const C1 = 'WHEN a buyer asks within 14 days THE SYSTEM SHALL accept the request.'
  const C2 = 'WHEN the order is a gift THE SYSTEM SHALL ask for the giver.'
  const PERIOD = 'Buyers may ask for a refund within 14 days of the purchase.'
  const requirements = `# Requirements: Refunds\n\n## Introduction\n\nWords.\n\n## Requirements\n\n### Requirement 1: Request a refund\n\n**User Story:** As a buyer, I want my money back.\n\n#### Acceptance Criteria\n\n1. ${C1}\n2. ${C2}\n`
  const agent = (): SuggestionActor => ({ userId: P.commenter.userId, source: 'agent', sourceDetails: { model: 'test' } })
  let numbers = 0
  const file = () => addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: `Policy ${++numbers}.md`, createdBy: P.owner.userId, chunks: [{ path: ['Refunds'], text: PERIOD }], versions: [{ version: 1, uploadedAt: new Date(w.clock.now - 86_400_000) }] })
  async function sourced(doc: Doc, exact: string, text: string, fileId: string): Promise<string> {
    const named: NamedSource[] = [{ anchor: '1.1', fileId, quote: PERIOD }]
    const { checked, refused } = await w.t.db.withOrg(A, (tx) => checkNamedSources(tx, { userId: P.commenter.userId }, projectId, named), { userId: P.commenter.userId })
    expect(refused).toEqual([])
    return (await makeSuggestion(suggestionsEnv(w.deps), agent(), A, doc.id, { kind: 'replace', anchor: { quote: { exact } }, text }, { strict: true, items: [{ anchor: '1.1', checked: checked[0]! }] })).row.id
  }
  /** Each source of the document as the database holds it, but for when it was last touched. */
  const sourcesOf = async (doc: Doc) =>
    (await w.t.admin`select to_jsonb(r) || jsonb_build_object('part', (select to_jsonb(p) - 'checked_at' from requirement_source_files p where p.source_id = r.id)) as row from requirement_sources r where r.document_id = ${doc.id} order by r.id`) as Array<{ row: Record<string, unknown> }>

  for (const decision of ['accept', 'reject'] as const) {
    test(`${decision}: undone, its source waits with it as it did, and counts when it is accepted`, async () => {
      const doc = await newSpec('requirements', requirements)
      const id = await sourced(doc, 'within 14 days', 'within 30 days', await file())
      const before = await sourcesOf(doc)
      expect(before).toHaveLength(1)
      await decideOne(P.editor, id, decision)
      expect((await sourcesOf(doc)).map(({ row }) => row.activated_at !== null)).toEqual(decision === 'accept' ? [true] : [])
      expect((await undo(P.editor, doc, [id])).undone).toEqual([id])
      expect(await sourcesOf(doc)).toEqual(before)
      await decideOne(P.editor, id, 'accept')
      expect((await sourcesOf(doc)).map(({ row }) => [row.activated_at !== null, row.anchor])).toEqual([[true, '1.1']])
    })
  }

  test('the lines of code whose place it took count again, where their rule stands now', async () => {
    const doc = await newSpec('requirements', requirements)
    const code = Bun.randomUUIDv7()
    const key = 'a'.repeat(64)
    await w.t.admin`
      insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, label, quote, quote_sha256, wording_key, source, created_by, activated_at)
      values (${code}, ${A}, ${projectId}, ${doc.id}, '1.1', ${C1}, 'conclusion', 'Read from the code', 'It accepts the request.', ${key}, ${key}, 'agent', ${P.commenter.userId}, now())`
    const id = await sourced(doc, 'within 14 days', 'within 30 days', await file())
    // the new source is lines of code for the new words: they take the place of the conclusion
    await w.t.admin`update requirement_sources set kind = 'code', file_id = null, file_version = null, wording_key = ${'b'.repeat(64)} where suggestion_id = ${id}`
    await decideOne(P.editor, id, 'accept')
    const removed = async () => ((await w.t.admin`select removed_at is not null as removed, anchor, anchor_text as text from requirement_sources where id = ${code}`) as Array<Record<string, unknown>>)[0]
    expect((await removed())!.removed).toBe(true)
    expect((await undo(P.editor, doc, [id])).undone).toEqual([id])
    expect(await removed()).toEqual({ removed: false, anchor: '1.1', text: C1 })
  })

  test('lines of code that count again, or wait again, are followed from the commit they were read at, when a push came meanwhile', async () => {
    const [installation, git, repository, now] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(w.clock.now)]
    const [read, pushed] = ['1'.repeat(40), '2'.repeat(40)]
    await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', '{}'::jsonb, ${P.owner.userId}, ${now}, ${now})`
    await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at, head_commit, head_branch)
      values (${git}, ${A}, ${installation}, 'github', '53100', 'octo-org/shop', 'main', true, 'https://github.test/octo-org/shop', 'https://github.test/octo-org/shop.git', ${now}, ${read}, 'main')`
    await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id, specs_root, steering_root, created_at, updated_at) values (${repository}, ${A}, ${projectId}, ${git}, '.nexgile/specs', '.nexgile/steering', ${now}, ${now})`
    const queued = async () => ((await w.t.admin`delete from jobs where kind = ${EVIDENCE_PUSH_JOB} returning payload`) as Array<{ payload: { commit: string } }>).map((j) => j.payload)
    for (const head of [read, pushed]) {
      const doc = await newSpec('requirements', requirements)
      const id = await sourced(doc, 'within 14 days', 'within 30 days', await file())
      await w.t.admin`insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, blob_sha, lines, state, checked_at)
        select id, ${A}, ${projectId}, ${repository}, 'octo-org/shop', 'src/refunds.ts', 3, 4, ${read}, ${'3'.repeat(40)}, 'if (days > 14) refuse()', 'checked', now() from requirement_sources where suggestion_id = ${id}`
      await decideOne(P.editor, id, 'reject')
      await w.t.admin`update repositories set head_commit = ${head} where id = ${git}`
      await queued()
      expect((await undo(P.editor, doc, [id])).undone).toEqual([id])
      // read at the commit of now there is nothing to follow
      expect(await queued()).toEqual(head === read ? [] : ([{ projectId, repositoryId: repository, commit: pushed, before: null }] as never))
    }
  })

  for (const decision of ['accept', 'reject'] as const) {
    test(`${decision}: undone, its file is looked at again, since nobody held a later version against a source that was not there`, async () => {
      const doc = await newSpec('requirements', requirements)
      const fileId = await file()
      const id = await sourced(doc, 'within 14 days', 'within 30 days', fileId)
      await decideOne(P.editor, id, decision)
      // the job has followed the file meanwhile
      await w.t.admin`update knowledge_files set sources_due_at = null where id = ${fileId}`
      expect((await undo(P.editor, doc, [id])).undone).toEqual([id])
      expect((await w.t.admin`select sources_due_at is not null as due from knowledge_files where id = ${fileId}`) as unknown).toEqual([{ due: true }])
    })
  }

  test('a source that a person took away after the decision stays away', async () => {
    const doc = await newSpec('requirements', requirements)
    const id = await sourced(doc, 'within 14 days', 'within 30 days', await file())
    await decideOne(P.editor, id, 'accept')
    const [source] = (await w.t.admin`select id from requirement_sources where suggestion_id = ${id}`) as [{ id: string }]
    expect((await w.call(P.editor, 'DELETE', `/api/v1/orgs/${A}/documents/${doc.id}/sources/${source.id}`)).status).toBe(204)
    expect((await undo(P.editor, doc, [id])).undone).toEqual([id])
    expect((await w.t.admin`select activated_at is not null and removed_at is not null as away from requirement_sources where suggestion_id = ${id}`) as unknown).toEqual([{ away: true }])
  })

  test('its file was removed: the suggestion waits again without it, and none of its words are kept', async () => {
    const doc = await newSpec('requirements', requirements)
    const fileId = await file()
    const id = await sourced(doc, 'within 14 days', 'within 30 days', fileId)
    await decideOne(P.editor, id, 'reject')
    const kept = async () => JSON.stringify(await w.t.admin`select sources from spec_decision_undos where document_id = ${doc.id}`)
    expect(await kept()).toContain(PERIOD)
    await w.t.db.withOrg(A, (tx) => clearQuotes(tx, fileId, new Date(w.clock.now)), { userId: P.owner.userId })
    await w.t.admin`delete from knowledge_files where id = ${fileId}`
    expect(await kept()).not.toContain(PERIOD)
    expect((await undo(P.editor, doc, [id])).undone).toEqual([id])
    expect(await sourcesOf(doc)).toEqual([])
  })

  test('the comment that an accepted one settled is open again; one whose suggestion was rejected hears that it waits', async () => {
    const doc = await newDoc(ONE, TWO)
    const thread = async (exact: string) => (await createThread({ ...commentsEnv(w.deps), rateLimits: undefined }, { ...agent() }, A, doc.id, { anchor: { type: 'quote', quote: { exact } }, body: 'How fast?' } as never)).id
    const [settled, open] = [await thread('fast enough'), await thread('by card')]
    const env = suggestionsEnv(w.deps)
    const answer = async (exact: string, text: string, answersThreadId: string) => (await makeSuggestion(env, agent(), A, doc.id, { kind: 'replace', anchor: { quote: { exact } }, text, answersThreadId } as never)).row.id
    const [yes, no] = [await answer('fast enough', 'soon', settled), await answer('by card', 'by invoice', open)]
    const threads = async () => {
      const { items } = SpecCommentThreadList.parse((await w.call(P.editor, 'GET', `/api/v1/orgs/${A}/documents/${doc.id}/comment-threads?status=all`)).body)
      return [settled, open].map((id) => items.find((t) => t.id === id)!).map((t) => [t.status, t.comments.at(-1)!.body])
    }
    await decideOne(P.editor, yes, 'accept')
    await decideOne(P.editor, no, 'reject')
    expect((await threads()).map(([status]) => status)).toEqual(['resolved', 'open'])
    expect((await undo(P.editor, doc, [yes, no])).undone).toEqual([yes, no].sort())
    expect(await threads()).toEqual([
      ['open', 'Open again: the change that settled this comment waits for a decision again.'],
      ['open', 'The suggestion that answers this comment waits for a decision again: its rejection was undone.'],
    ])
    await decideOne(P.editor, yes, 'accept')
    expect((await threads())[0]![0]).toBe('resolved')
    // a long text settles a comment like a short one
    await undo(P.editor, doc, [yes])
    const third = await thread('A buyer')
    const long = `Every buyer ${'who asks for it '.repeat(400)}`.trim()
    await decideOne(P.editor, await answer('A buyer', long, third), 'accept')
    expect(((await w.t.admin`select status from spec_comment_threads where id = ${third}`) as unknown)).toEqual([{ status: 'resolved' }])
    expect(await markdownOf(doc)).toContain(long)
  })
})

describe('refused', () => {
  test('an approved document: accepted text stays until it is opened again, a rejection is undone', async () => {
    const doc = await newDoc(ONE, TWO)
    const [yes, no] = [await suggest(doc, 'replace', 'fast enough', 'soon'), await suggest(doc, 'replace', 'by card', 'by invoice')]
    await decideOne(P.editor, yes, 'accept')
    await decideOne(P.editor, no, 'reject')
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${doc.id}`
    const text = await markdownOf(doc)
    const refused = await undoRaw(P.editor, doc, { ids: [yes] })
    expect([refused.status, refused.body.error.code]).toEqual([409, 'document_locked'])
    expect((await undo(P.editor, doc, [no])).undone).toEqual([no])
    expect(await markdownOf(doc)).toBe(text)
    await w.t.admin`update spec_documents set lock = 'none' where id = ${doc.id}`
    expect((await undo(P.editor, doc, [yes])).undone).toEqual([yes])
  })

  test('the change of the document is not stored: 503, everything is as it was, and the next time it works', async () => {
    const doc = await newDoc(ONE)
    const id = await suggest(doc, 'replace', 'fast enough', 'soon')
    await decideOne(P.editor, id, 'accept')
    const after = await jsonOf(doc)
    const env = { ...suggestionsEnv(w.deps), applyServerChange: () => Promise.reject(new Error('the disk is full')) }
    const err = (await undoDecisions(env, { userId: P.editor.userId, source: 'person' }, A, doc.id, [id]).catch((e: unknown) => e)) as { code?: string }
    expect(err.code).toBe('unavailable')
    expect([await jsonOf(doc), await statuses(doc), await keptOf(doc)]).toEqual([after, { [id]: 'accepted' }, 1])
    expect((await undo(P.editor, doc, [id])).undone).toEqual([id])
  })

  test('who may not decide, who is not there, and what is not a request', async () => {
    const [doc, elsewhere] = [await newDoc(ONE), await newDoc(TWO)]
    const [id, other] = [await suggest(doc, 'replace', 'fast enough', 'soon'), await suggest(elsewhere, 'replace', 'by card', 'by invoice')]
    await decideOne(P.editor, id, 'accept')
    await decideOne(P.editor, other, 'accept')
    const after = await jsonOf(doc)
    for (const [who, status] of [[P.commenter, 403], [P.viewer, 403], [P.outsider, 404], [null, 401]] as const) expect([status, (await undoRaw(who, doc, { ids: [id] })).status]).toEqual([status, status])
    // of another document, and of none
    for (const ids of [[other], [id, other], [crypto.randomUUID()]]) expect((await undoRaw(P.editor, doc, { ids })).status).toBe(404)
    expect((await undoRaw(P.editor, { id: crypto.randomUUID() }, { ids: [id] })).status).toBe(404)
    expect((await undoRaw(P.outsider, doc, { ids: [id] }, c.orgB.id)).status).toBe(404)
    const many = Array.from({ length: SUGGESTION_LIMITS.bulkMax + 1 }, () => crypto.randomUUID())
    for (const body of [{}, { ids: [] }, { ids: ['1; drop table specs'] }, { ids: many }, { ids: [id], force: true }, { ids: id }, null]) expect((await undoRaw(P.editor, doc, body)).status).toBe(400)
    expect(await jsonOf(doc)).toEqual(after)
    expect(await statuses(doc)).toEqual({ [id]: 'accepted' })
    // the same id twice is one
    expect((await undo(P.editor, doc, [id, id])).undone).toEqual([id])
  })

  test('nobody sees what is kept: not another person, and not another organisation', async () => {
    const doc = await newDoc(ONE)
    await decideOne(P.editor, await suggest(doc, 'replace', 'fast enough', 'soon'), 'accept')
    const rows = (orgId: string, userId: string) => w.t.db.withOrg(orgId, (tx) => tx.sql<{ id: string }>`select id from spec_decision_undos where document_id = ${doc.id}`, { userId })
    expect(await rows(A, P.editor.userId)).toHaveLength(1)
    expect(await rows(c.orgB.id, P.outsider.userId)).toHaveLength(0)
    const [row] = (await w.t.admin`select places::text as places, decided_by as by from spec_decision_undos where document_id = ${doc.id}`) as [{ places: string; by: string }]
    expect([row.by, row.places.includes('fast enough')]).toEqual([P.editor.userId, true])
    expect(w.lines.join('\n')).not.toContain('fast enough')
  })
})
