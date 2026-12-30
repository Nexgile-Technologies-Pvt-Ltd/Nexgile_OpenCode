/**
 * What the requirements of an item said when the work on it began, on PostgreSQL through platform-api's routes (QAL, #1865): when the
 * words are kept and kept anew, which new texts mark an item and which do not, a whole requirement that gets or loses a criterion, the
 * item's page, the lists, "It still fits", rights, other organisations and a part of the project. Run by
 * `bun run test:platform begun-with` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { WorkItemDetail, type WorkItemReworded } from '@nexgile/platform-client'
import { yjsAdapter } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person } from '../../../../test/helpers/two-orgs.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { writeAreaMember } from '../../areas/store.ts'
import { materializeInTx } from '../../collab/materialize.ts'
import { docOf, loadDocumentInTx, storeUpdatesInTx } from '../../collab/persistence.ts'
import { setSpecFeatures } from '../../features.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { applyFromTasks, applyStatusFromPullRequest, createWorkItem, itemStillFits, type WorkItemsContext } from '../service.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let A = ''
let B = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'part' | 'outsider', Person>
let keys = 0

const text = (o: { returned?: string; keep?: string; gift?: string; second?: boolean; third?: string } = {}) => `# Requirements: Returns

## Requirement 1: Send it back

**User Story:** As a shopper, I want to send an item back, so that I get my money.

### Acceptance Criteria

1. ${o.returned ?? 'THE SYSTEM SHALL take an item back within 30 days'}
${o.second === false ? '' : `2. ${o.keep ?? 'THE SYSTEM SHALL pay the money back within 5 days'}\n`}${o.gift ? `3. ${o.gift}\n` : ''}
## Requirement 2: Ask the carrier

**User Story:** As a shopper, I want a label, so that the carrier takes the parcel.

### Acceptance Criteria

1. ${o.third ?? 'THE SYSTEM SHALL print a label'}
`
const FOURTEEN = 'THE SYSTEM SHALL take an item back within 14 days'

interface Project {
  id: string
  key: string
  specId: string
  slug: string
  documentId: string
}
interface Item {
  id: string
  key: string
  version: number
}

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => w.call(who, method, path, body, headers)
const errorOf = (res: Answer) => [res.status, res.body.error?.code]
function good<T extends Answer>(res: T): T {
  if (res.status >= 300) throw new Error(`answered ${res.status} ${res.text}`)
  return res
}

async function project(markdown = text()): Promise<Project> {
  const key = `BW${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  return await w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Returns ${key}`, key, description: 'QAL', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.commenter.userId, 'commenter')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      const { spec, documents } = await createSpec(tx, sctx, actor, p.id, { name: `returns ${key.toLowerCase()}`, type: 'feature', description: 'Returns', markdown: { requirements: markdown } })
      return { id: p.id, key, specId: spec.id, slug: spec.slug, documentId: documents.find((d) => d.kind === 'requirements')!.id }
    },
    { userId: P.owner.userId },
  )
}

/** Writes the requirements as the co-editing service does: the change of the shared document, and its text. */
async function write(p: Pick<Project, 'documentId'>, markdown: string): Promise<void> {
  const out = await w.t.db.withOrg(
    A,
    async (tx) => {
      const loaded = (await loadDocumentInTx(tx, p.documentId))!
      const doc = docOf(loaded)
      const before = Y.encodeStateVector(doc)
      yjsAdapter.applyMarkdown(doc, markdown, loaded.kind, 'import')
      await storeUpdatesInTx(tx, p.documentId, [{ update: Y.encodeStateAsUpdate(doc, before), actorUserId: P.editor.userId, source: 'person' }], [])
      return await materializeInTx(tx, { audit: w.deps.auditSink }, { documentId: p.documentId, markdown: yjsAdapter.toMarkdown(doc, loaded.kind), actorUserId: P.editor.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes })
    },
    { userId: P.editor.userId },
  )
  if (out.status !== 'changed') throw new Error(`not written: ${out.status}`)
}

const item = async (p: Project, requirementIds: string[], body: Record<string, unknown> = {}): Promise<Item> =>
  good(await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/work-items`, { title: 'Take it back', specId: p.specId, requirementIds, ...body })).body
const itemPath = (key: string, orgId = A) => `${org(orgId)}/work-items/${key}`
const read = async (key: string, who: Person = P.viewer): Promise<WorkItemDetail> => WorkItemDetail.parse(good(await call(who, 'GET', itemPath(key))).body)
const change = async (key: string, body: Record<string, unknown>) => good(await call(P.editor, 'PATCH', itemPath(key), { version: (await read(key)).version, ...body })).body
const short = (r: WorkItemReworded | undefined) => r && { isBegun: r.isBegun, lines: r.lines.map((l) => [l.criterion, l.then, l.now]) }
const reworded = async (key: string) => short((await read(key)).reworded)
/** The criteria that the list of the project says are others for the item. */
const listed = async (p: Project, key: string, who: Person = P.viewer): Promise<string[] | undefined> =>
  (good(await call(who, 'GET', `${org()}/spec-projects/${p.id}/work-items?limit=200`)).body.items as Array<{ key: string; rewordedCriteria?: string[] }>).find((i) => i.key === key)!.rewordedCriteria
const fits = async (who: Person | null, key: string, words: string, headers?: Record<string, string>) => call(who, 'POST', `${itemPath(key)}/still-fits`, { key: words }, headers)
const itemEvents = async (itemId: string) =>
  (await w.t.admin`select new, source, actor_user_id as actor from work_item_events where item_id = ${itemId} and field = 'stillFits' order by at, id`) as Array<Record<string, unknown>>
const kept = async (itemId: string) =>
  (await w.t.admin`select criterion_id as criterion, whole, words, is_begun as begun, changed_at is not null as changed from work_item_requirement_words where work_item_id = ${itemId} order by criterion_id`) as Array<Record<string, unknown>>
const context = (): WorkItemsContext => ({ audit: w.deps.auditSink, now: () => w.clock.now })

async function mint(who: Person, scopes: string[]): Promise<Record<string, string>> {
  const at = new Date(w.clock.now)
  const { token } = await w.t.db.withOrg(A, (tx) => insertToken(tx, { kind: 'personal', userId: who.userId, name: `fits ${Math.random()}`, scopes, serviceRole: null, createdBy: who.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) }))
  return { authorization: `Bearer ${token}` }
}

const BACK = 'THE SYSTEM SHALL take an item back within 30 days'
const PAID = 'THE SYSTEM SHALL pay the money back within 5 days'

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'bgw')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const k of ['commenter', 'part'] as const) {
    P[k] = await w.signIn(uniqueEmail(`bgw-${k}`))
    await addMember(w, A, P[k], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
})

afterAll(async () => {
  await w?.close()
})

describe('an item in progress', () => {
  test('says what its requirement said then and what it says now, on its page and in the list; the old words take it back', async () => {
    const p = await project()
    const it = await item(p, ['1.1'], { status: 'in_progress' })
    const other = await item(p, ['1.2', '2.1'], { status: 'in_progress' })
    expect([await reworded(it.key), await listed(p, it.key)]).toEqual([undefined, undefined])

    await write(p, text({ returned: FOURTEEN }))
    expect(await reworded(it.key)).toEqual({ isBegun: true, lines: [['1.1', BACK, FOURTEEN]] })
    expect(await listed(p, it.key)).toEqual(['1.1'])
    // whoever names another criterion hears nothing
    expect([await reworded(other.key), await listed(p, other.key)]).toEqual([undefined, undefined])
    const since = (await read(it.key)).reworded!.lines[0]!.since
    expect(Math.abs(Date.parse(since) - Date.now())).toBeLessThan(60_000)

    // another change of the same sentence: what was agreed stays the first one, and so does the day
    await write(p, text({ returned: 'THE SYSTEM SHALL take an item back within 7 days' }))
    expect(await reworded(it.key)).toEqual({ isBegun: true, lines: [['1.1', BACK, 'THE SYSTEM SHALL take an item back within 7 days']] })
    expect((await read(it.key)).reworded!.lines[0]!.since).toBe(since)

    await write(p, text())
    expect([await reworded(it.key), await listed(p, it.key)]).toEqual([undefined, undefined])
  })

  test('other spaces, other capitals and a change next to it say nothing; a criterion that is gone says so', async () => {
    const p = await project()
    const it = await item(p, ['1.2'], { status: 'in_progress' })
    await write(p, text({ keep: 'THE SYSTEM SHALL  pay the money back within 5 DAYS' }))
    expect(await reworded(it.key)).toBeUndefined()
    await write(p, text({ returned: FOURTEEN, gift: 'THE SYSTEM SHALL wrap a gift' }))
    expect(await reworded(it.key)).toBeUndefined()
    await write(p, text({ second: false }))
    expect(await reworded(it.key)).toEqual({ isBegun: true, lines: [['1.2', PAID, null]] })
    expect(await listed(p, it.key)).toEqual(['1.2'])
    await write(p, text())
    expect(await reworded(it.key)).toBeUndefined()
  })

  test('a whole requirement: a criterion that comes to it is marked, one that came and went is not', async () => {
    const p = await project()
    const it = await item(p, ['1'], { status: 'in_progress' })
    expect(await kept(it.id)).toEqual([
      { criterion: '1.1', whole: '1', words: BACK, begun: true, changed: false },
      { criterion: '1.2', whole: '1', words: PAID, begun: true, changed: false },
    ])
    const gift = 'THE SYSTEM SHALL let whoever got a gift send it back'
    await write(p, text({ gift }))
    expect(await reworded(it.key)).toEqual({ isBegun: true, lines: [['1.3', null, gift]] })
    expect(await listed(p, it.key)).toEqual(['1.3'])
    await write(p, text({ gift: `${gift} within 60 days` }))
    expect(await reworded(it.key)).toEqual({ isBegun: true, lines: [['1.3', null, `${gift} within 60 days`]] })
    await write(p, text())
    expect(await reworded(it.key)).toBeUndefined()
    expect(await kept(it.id)).toHaveLength(2)
  })

  test('a criterion written before the others gives them other numbers, and only the new one is news', async () => {
    const p = await project()
    const [whole, second] = [await item(p, ['1'], { status: 'in_progress' }), await item(p, ['1.2'], { status: 'in_progress' })]
    const gift = 'THE SYSTEM SHALL wrap a gift'
    // 1.1 stays, the gift is 1.2 now, and the money of 1.2 is 1.3
    await write(p, text({ keep: `${gift}\n3. ${PAID}` }))
    expect((await read(whole.key)).reworded!.lines.map(({ since: _s, ...l }) => l)).toEqual([{ criterion: '1.2', then: PAID, now: gift, movedTo: '1.3' }])
    expect(await listed(p, whole.key)).toEqual(['1.2'])
    expect((await read(second.key)).reworded!.lines.map(({ since: _s, ...l }) => l)).toEqual([{ criterion: '1.2', then: PAID, now: gift, movedTo: '1.3' }])
    // its number is put right: the money is what it is about, as before
    await change(second.key, { requirementIds: ['1.3'] })
    expect([await reworded(second.key), await listed(p, second.key)]).toEqual([undefined, undefined])
    good(await fits(P.editor, whole.key, (await read(whole.key)).reworded!.key))
    expect((await kept(whole.id)).map((k) => [k.criterion, k.words])).toEqual([['1.1', BACK], ['1.2', gift], ['1.3', PAID]])
    await write(p, text())
    expect((await read(whole.key)).reworded!.lines.map((l) => [l.criterion, l.then, l.now, l.movedTo])).toEqual([['1.2', gift, PAID, undefined]])
  })

  test('two criteria that changed places say nothing to an item that has both, and do to one that has one', async () => {
    const p = await project()
    const [both, one] = [await item(p, ['1.1', '1.2'], { status: 'in_progress' }), await item(p, ['1.1'], { status: 'in_progress' })]
    await write(p, text({ returned: PAID, keep: BACK }))
    expect([await reworded(both.key), await listed(p, both.key)]).toEqual([undefined, undefined])
    expect((await read(one.key)).reworded!.lines.map((l) => [l.then, l.now, l.movedTo])).toEqual([[BACK, PAID, '1.2']])
    // with the right number it is about what it was about
    await change(one.key, { requirementIds: ['1.2'] })
    expect([await reworded(one.key), await listed(p, one.key)]).toEqual([undefined, undefined])
  })

  test('a criterion named with the slug of its spec, and one that no document has', async () => {
    const p = await project()
    const it = await item(p, [`${p.slug}:1.1`, '9.9'], { status: 'in_progress' })
    expect((await kept(it.id)).map((k) => [k.criterion, k.whole])).toEqual([['1.1', null]])
    await write(p, text({ returned: FOURTEEN }))
    expect(await reworded(it.key)).toEqual({ isBegun: true, lines: [['1.1', BACK, FOURTEEN]] })
  })

  test('an item without a spec, and one without requirements, keep nothing and are read as before', async () => {
    const p = await project()
    const loose = good(await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/work-items`, { title: 'Loose', status: 'in_progress' })).body as Item
    const none = await item(p, [], { status: 'in_progress' })
    await write(p, text({ returned: FOURTEEN }))
    for (const i of [loose, none]) expect([await kept(i.id), await reworded(i.key), await listed(p, i.key)]).toEqual([[], undefined, undefined])
  })
})

describe('when the words are kept', () => {
  test('an item that nobody began says what it said when it was made, and the list says nothing; whoever begins reads the new words', async () => {
    const p = await project()
    const it = await item(p, ['1.1'], { status: 'ready' })
    await write(p, text({ returned: FOURTEEN }))
    expect(await reworded(it.key)).toEqual({ isBegun: false, lines: [['1.1', BACK, FOURTEEN]] })
    expect(await listed(p, it.key)).toBeUndefined()
    await change(it.key, { status: 'in_progress' })
    expect([await reworded(it.key), await listed(p, it.key)]).toEqual([undefined, undefined])
    await write(p, text())
    expect(await reworded(it.key)).toEqual({ isBegun: true, lines: [['1.1', FOURTEEN, BACK]] })
  })

  test('in review and done go on with the words of the beginning; done is marked too, and taking it up again begins anew', async () => {
    const p = await project()
    const it = await item(p, ['1.1'], { status: 'in_progress' })
    await change(it.key, { status: 'in_review' })
    await write(p, text({ returned: FOURTEEN }))
    await change(it.key, { status: 'done' })
    // it was built for 30 days, whatever the status says
    expect(await reworded(it.key)).toEqual({ isBegun: true, lines: [['1.1', BACK, FOURTEEN]] })
    expect(await listed(p, it.key)).toEqual(['1.1'])
    await change(it.key, { status: 'in_progress' })
    expect(await reworded(it.key)).toBeUndefined()
  })

  test('blocked keeps the words, back to the backlog gives it back, canceled says nothing in the list', async () => {
    const p = await project()
    const it = await item(p, ['1.1'], { status: 'in_progress' })
    await change(it.key, { status: 'blocked', blockedReason: 'Waiting for the carrier' })
    await write(p, text({ returned: FOURTEEN }))
    expect(await listed(p, it.key)).toEqual(['1.1'])
    await change(it.key, { status: 'in_progress' })
    expect(await reworded(it.key)).toEqual({ isBegun: true, lines: [['1.1', BACK, FOURTEEN]] })

    await change(it.key, { status: 'canceled' })
    expect(await listed(p, it.key)).toBeUndefined()
    await change(it.key, { status: 'in_progress' })
    expect(await listed(p, it.key)).toEqual(['1.1'])

    await change(it.key, { status: 'backlog' })
    expect([(await reworded(it.key))!.isBegun, await listed(p, it.key)]).toEqual([false, undefined])
    await change(it.key, { status: 'done' })
    expect(await reworded(it.key)).toBeUndefined()
  })

  test('from ready to blocked and on to in progress is a beginning', async () => {
    const p = await project()
    const it = await item(p, ['1.1'], { status: 'ready' })
    await change(it.key, { status: 'blocked', blockedReason: 'No key yet' })
    await write(p, text({ returned: FOURTEEN }))
    expect((await reworded(it.key))!.isBegun).toBe(false)
    await change(it.key, { status: 'in_progress' })
    expect(await reworded(it.key)).toBeUndefined()
  })

  test('other requirements: those taken off are forgotten, those that come are kept as they are now', async () => {
    const p = await project()
    const it = await item(p, ['1.1', '2.1'], { status: 'in_progress' })
    await write(p, text({ returned: FOURTEEN, third: 'THE SYSTEM SHALL send a label by email' }))
    expect(await listed(p, it.key)).toEqual(['1.1', '2.1'])
    await change(it.key, { requirementIds: ['1.2', '2.1'] })
    expect(await reworded(it.key)).toEqual({ isBegun: true, lines: [['2.1', 'THE SYSTEM SHALL print a label', 'THE SYSTEM SHALL send a label by email']] })
    await change(it.key, { requirementIds: [] })
    expect([await reworded(it.key), await kept(it.id)]).toEqual([undefined, []])
  })

  test('many items made at once: the document is read for the first and again only when it says something else, and not for an item that names nothing', async () => {
    const [p, other] = [await project(), await project(text({ returned: FOURTEEN }))]
    const asked: string[] = []
    const actor = { userId: P.editor.userId, source: 'person' as const }
    const [first, second, none, elsewhere, third] = await w.t.db.withOrg(
      A,
      async (real) => {
        const tx = new Proxy(real, { get: (on, key) => (key === 'named' ? (name: string) => (asked.push(name), on.named(name)) : Reflect.get(on, key, on)) })
        const make = async (of: Project, requirementIds?: string[]) => await createWorkItem(tx, context(), actor, of.id, { title: 'Take it back', specId: of.specId, status: 'ready', ...(requirementIds ? { requirementIds } : {}) })
        const reads = () => asked.splice(0).filter((name) => name.startsWith('specs.begun_with.'))
        const made = [await make(p, ['1.1'])]
        expect(reads()).toEqual(['specs.begun_with.item', 'specs.begun_with.documents', 'specs.begun_with.keep'])
        made.push(await make(p, ['1']))
        expect(reads()).toEqual(['specs.begun_with.item', 'specs.begun_with.sums', 'specs.begun_with.keep'])
        made.push(await make(p))
        expect(reads()).toEqual([])
        made.push(await make(other, ['1.1']))
        expect(reads()).toContain('specs.begun_with.documents')
        // the same transaction writes the document, as the one that gives a feature back does
        await materializeInTx(tx, { audit: w.deps.auditSink }, { documentId: p.documentId, markdown: text({ returned: FOURTEEN }), actorUserId: P.editor.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes })
        reads()
        made.push(await make(p, ['1.1']))
        expect(reads()).toEqual(['specs.begun_with.item', 'specs.begun_with.sums', 'specs.begun_with.documents', 'specs.begun_with.keep'])
        return made
      },
      { userId: P.editor.userId },
    )
    const words = async (i: { id: string } | undefined) => (await kept(i!.id)).map((k) => [k.criterion, k.whole, k.words, k.begun])
    expect(await words(first)).toEqual([['1.1', null, BACK, false]])
    expect(await words(second)).toEqual([['1.1', '1', BACK, false], ['1.2', '1', PAID, false]])
    expect(await words(none)).toEqual([])
    expect(await words(elsewhere)).toEqual([['1.1', null, FOURTEEN, false]])
    expect(await words(third)).toEqual([['1.1', null, FOURTEEN, false]])
  })

  test('taken up again after its requirements were taken off, it keeps nothing of before', async () => {
    const p = await project()
    const i = await item(p, ['1.1'], { status: 'in_progress' })
    await change(i.key, { status: 'done' })
    await change(i.key, { requirementIds: [], status: 'ready' })
    await change(i.key, { status: 'in_progress' })
    await write(p, text({ returned: FOURTEEN }))
    expect([await kept(i.id), await reworded(i.key)]).toEqual([[], undefined])
  })

  test('the tasks document and a pull request begin and end the work as a person does', async () => {
    const p = await project()
    const [box, pull] = [await item(p, ['1.1'], { status: 'ready' }), await item(p, ['1.1'], { status: 'ready' })]
    await write(p, text({ returned: FOURTEEN }))
    await w.t.db.withOrg(A, async (tx) => {
      await applyFromTasks(tx, context(), box.id, { status: 'done' })
      await applyStatusFromPullRequest(tx, context(), pull.id, 'in_progress', { host: 'github', name: 'acme/shop#7' } as never)
    })
    for (const i of [box, pull]) expect(await kept(i.id)).toEqual([{ criterion: '1.1', whole: null, words: FOURTEEN, begun: true, changed: false }])
  })

  test('a bug report keeps its words too', async () => {
    const p = await project()
    const bug = (days: number) => `# Bug: Late money

## Current Behavior

- C1: WHEN an item came back THEN THE SYSTEM pays after 9 days

## Expected Behavior

- E1: WHEN an item came back THEN THE SYSTEM SHALL pay within ${days} days

## Unchanged Behavior

- U1: WHEN nothing came back THEN THE SYSTEM SHALL CONTINUE TO pay nothing
`
    const made = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, { name: 'late money', type: 'bugfix', description: 'Late', markdown: { bugfix: bug(5) } }), { userId: P.owner.userId })
    const it = await item(p, ['E1', 'U1'], { status: 'in_progress', specId: made.spec.id })
    await write({ documentId: made.documents.find((d) => d.kind === 'bugfix')!.id }, bug(3))
    expect((await reworded(it.key))!.lines.map((l) => l[0])).toEqual(['E1'])
    expect(await listed(p, it.key)).toEqual(['E1'])
  })
})

const waits = async (who: Person, p: Project) =>
  (good(await call(who, 'GET', `${org()}/spec-projects/${p.id}/waits?limit=100`)).body.items as Array<{ kind: string; key?: string; criteria?: string[]; count?: number; weight: string; action: string }>).filter((i) => i.kind === 'reworded_item').map((i) => [i.key, i.criteria, i.count, i.weight, i.action])
const alerts = async (who: Person, p: Project) => (good(await call(who, 'GET', `${org()}/documents/${p.documentId}/alerts`)).body.items as Array<{ kind: string }>).filter((a) => a.kind === 'work_behind')
const revision = async (p: Project) => Number(((await w.t.admin`select revision::text as r from spec_documents where id = ${p.documentId}`) as Array<{ r: string }>)[0]!.r)
const approve = async (p: Project, who = P.owner) => good(await call(who, 'POST', `${org()}/specs/${p.specId}/phases/requirements/approve`, { revision: await revision(p) }))
const reopen = async (p: Project) => good(await call(P.owner, 'POST', `${org()}/specs/${p.specId}/phases/requirements/reopen`, { reason: 'The customer wants 14 days' }))
const told = async (who: Person, p: Project) =>
  ((await w.t.admin`select payload from notifications where user_id = ${who.userId} and type = 'specs.work_item.reworded' and payload ->> 'projectId' = ${p.id} order by created_at, id`) as Array<{ payload: Record<string, unknown> }>).map((r) => r.payload)

describe('who hears of it', () => {
  test('whoever builds it: nothing while the requirements are open again, a notice and a line once they are approved, and once for the same words', async () => {
    const p = await project()
    await approve(p)
    const mine = await item(p, ['1.1'], { status: 'in_progress', assigneeId: P.editor.userId })
    const also = await item(p, ['1'], { status: 'in_review', assigneeId: P.editor.userId })
    const blocked = await item(p, ['1.1'], { status: 'in_progress', assigneeId: P.editor.userId })
    await change(blocked.key, { status: 'blocked', blockedReason: 'No key' })
    await item(p, ['2.1'], { status: 'in_progress', assigneeId: P.editor.userId })
    await item(p, ['1.1'], { status: 'done', assigneeId: P.editor.userId })
    await item(p, ['1.1'], { status: 'ready', assigneeId: P.editor.userId })
    await item(p, ['1.1'], { status: 'in_progress', assigneeId: P.owner.userId })
    await reopen(p)
    await write(p, text({ returned: FOURTEEN }))
    expect([await waits(P.editor, p), await told(P.editor, p)]).toEqual([[], []])
    await approve(p)
    // three items, one notice; whoever approved knows it, and has a line all the same
    expect(await told(P.editor, p)).toEqual([{ projectId: p.id, projectKey: p.key, itemKey: mine.key, actorName: expect.anything(), more: 2 }])
    expect(await told(P.owner, p)).toEqual([])
    expect(await waits(P.editor, p)).toEqual([[mine.key, ['1.1'], 1, 'differs', 'read'], [also.key, ['1.1'], 1, 'differs', 'read']])
    expect(await waits(P.owner, p)).toHaveLength(1)
    expect(await waits(P.viewer, p)).toEqual([])

    // approved again with another sentence that touches none of them: nobody hears it twice
    await reopen(p)
    await write(p, text({ returned: FOURTEEN }).replace('As a shopper, I want a label', 'As a buyer, I want a label'))
    await approve(p)
    expect(await told(P.editor, p)).toHaveLength(1)
    // other words again: once more
    await reopen(p)
    await write(p, text({ returned: 'THE SYSTEM SHALL take an item back within 7 days' }))
    await approve(p)
    expect(await told(P.editor, p)).toHaveLength(2)
    good(await fits(P.editor, mine.key, (await read(mine.key)).reworded!.key))
    expect((await waits(P.editor, p)).map((x) => x[0])).toEqual([also.key])
  })

  test('requirements that nobody ever approved count once they are left alone for ten minutes', async () => {
    const p = await project()
    const it = await item(p, ['1.1'], { status: 'in_progress', assigneeId: P.editor.userId })
    await write(p, text({ returned: FOURTEEN }))
    await w.t.admin`update spec_documents set updated_at = ${new Date(w.clock.now - 9 * 60_000)} where id = ${p.documentId}`
    expect(await waits(P.editor, p)).toEqual([])
    await w.t.admin`update spec_documents set updated_at = ${new Date(w.clock.now - 11 * 60_000)} where id = ${p.documentId}`
    expect((await waits(P.editor, p)).map((x) => x[0])).toEqual([it.key])
    // put off until tomorrow like any other line
    good(await call(P.editor, 'PUT', `${org()}/spec-projects/${p.id}/waits/reworded_item/${it.id}/put-off`, { putOff: true, timeZone: 'UTC' }))
    expect(await waits(P.editor, p)).toEqual([])
  })

  test('an alert beside the requirements names the items, those in work first, and is gone when each still fits', async () => {
    const p = await project()
    const made: Item[] = []
    for (const status of ['done', 'done', 'in_progress', 'in_review'] as const) made.push(await item(p, ['1.1'], { status, title: `Item ${status}` }))
    const canceled = await item(p, ['1.1'], { status: 'in_progress' })
    await change(canceled.key, { status: 'canceled' })
    expect(await alerts(P.owner, p)).toEqual([])
    await write(p, text({ returned: FOURTEEN }))
    const [, , third, fourth] = made
    const [alert] = await alerts(P.owner, p)
    expect(alert).toMatchObject({ kind: 'work_behind', count: 4, mayAct: true, items: [{ key: third!.key, title: 'Item in_progress', isDone: false }, { key: fourth!.key, isDone: false }, { key: made[0]!.key, isDone: true }] })
    expect((await alerts(P.viewer, p))[0]).toMatchObject({ mayAct: false })
    // the same items behind the button of the alert
    const listedKeys = async (query: string) => (good(await call(P.owner, 'GET', `${org()}/spec-projects/${p.id}/work-items?${query}`)).body.items as Item[]).map((i) => i.key)
    expect(await listedKeys(`specId=${p.specId}&reworded=true`)).toEqual(made.map((i) => i.key))
    expect(await listedKeys('reworded=false')).toEqual([canceled.key])
    for (const i of made) good(await fits(P.editor, i.key, (await read(i.key)).reworded!.key))
    expect(await alerts(P.owner, p)).toEqual([])
  })

  test('whoever looks after the page has one line for it on the home once the words are settled, and none for what they build themselves', async () => {
    const p = await project()
    const home = async (of = p) =>
      (good(await call(P.owner, 'GET', `${org()}/spec-projects/${of.id}/waits?limit=100`)).body.items as Array<{ kind: string; alert?: string; key?: string }>).flatMap((i) => (i.kind === 'reworded_item' ? [i.key] : i.alert === 'work_behind' ? [i.alert] : []))
    const own = await item(p, ['1.1'], { status: 'in_progress', assigneeId: P.owner.userId })
    await write(p, text({ returned: FOURTEEN }))
    await w.t.admin`update spec_documents set updated_at = ${new Date(w.clock.now - 9 * 60_000)} where id = ${p.documentId}`
    expect(await home()).toEqual([])
    const settled = (of = p) => w.t.admin`update spec_documents set updated_at = ${new Date(w.clock.now - 11 * 60_000)} where id = ${of.documentId}`
    await settled()
    // their own item alone: its line, and beside the page the alert all the same
    expect([await home(), await alerts(P.owner, p)]).toEqual([[own.key], [expect.objectContaining({ count: 1 })]])
    // what they built and closed is no line of theirs any more
    const over = await project()
    await item(over, ['1.1'], { status: 'done', assigneeId: P.owner.userId })
    await write(over, text({ returned: FOURTEEN }))
    await settled(over)
    expect(await home(over)).toEqual(['work_behind'])
    // somebody else's, or nobody's
    const other = await item(p, ['2.1'], { status: 'in_progress' })
    await write(p, text({ returned: FOURTEEN, third: 'THE SYSTEM SHALL send a label' }))
    expect(await home()).toEqual([])
    await settled()
    expect(await home()).toEqual([own.key, 'work_behind'])
    good(await fits(P.editor, other.key, (await read(other.key)).reworded!.key))
    expect(await home()).toEqual([own.key])
    // written again: nobody is called before it is approved, however long that takes
    await approve(p)
    await reopen(p)
    await settled()
    expect(await home()).toEqual([])
    await approve(p)
    expect(await home()).toEqual([own.key])
  })

  test('a line that is pressed after somebody else was faster names them; nobody where the old words came back', async () => {
    const p = await project()
    const [fitted, closed, given, back] = [0, 1, 2, 3].map(() => item(p, ['1.1'], { status: 'in_progress', assigneeId: P.editor.userId }))
    const made = await Promise.all([fitted!, closed!, given!, back!])
    await write(p, text({ returned: FOURTEEN }))
    await w.t.admin`update spec_documents set updated_at = ${new Date(w.clock.now - 11 * 60_000)} where id = ${p.documentId}`
    const stateOf = async (it: Item) => good(await call(P.editor, 'GET', `${org()}/spec-projects/${p.id}/waits/reworded_item/${it.id}`)).body
    expect(await stateOf(made[0]!)).toMatchObject({ waits: true })
    w.clock.now += 1_000
    good(await fits(P.owner, made[0]!.key, (await read(made[0]!.key)).reworded!.key))
    const patch = async (it: Item, body: Record<string, unknown>) => good(await call(P.admin, 'PATCH', itemPath(it.key), { version: (await read(it.key)).version, ...body }))
    await patch(made[1]!, { status: 'done' })
    await patch(made[2]!, { assigneeId: P.owner.userId })
    const nameOf = async (who: Person) => ((await w.t.admin`select display_name as name from users where id = ${who.userId}`) as Array<{ name: string }>)[0]!.name
    expect(await stateOf(made[0]!)).toMatchObject({ waits: false, done: { by: await nameOf(P.owner), byMe: false } })
    for (const it of [made[1]!, made[2]!]) expect(await stateOf(it)).toMatchObject({ waits: false, done: { by: await nameOf(P.admin), byMe: false } })
    await write(p, text())
    expect(await stateOf(made[3]!)).toEqual({ waits: false, done: null })
  })

  test('"Not now" hides the alert until another item is touched', async () => {
    const p = await project()
    await item(p, ['1.1'], { status: 'in_progress' })
    await write(p, text({ returned: FOURTEEN }))
    good(await call(P.owner, 'PUT', `${org()}/documents/${p.documentId}/alerts/work_behind`, { answer: 'later' }))
    expect(await alerts(P.owner, p)).toEqual([])
    await item(p, ['2.1'], { status: 'in_progress' })
    await write(p, text({ returned: FOURTEEN, third: 'THE SYSTEM SHALL send a label' }))
    expect((await alerts(P.owner, p))[0]).toMatchObject({ count: 2 })
  })
})

describe('an agent that goes on with it', () => {
  const brief = async (key: string) => {
    const md = (good(await call(P.viewer, 'GET', `${itemPath(key)}?include=brief`)).body.brief as string).split('\n## ')
    return md.find((section) => section.startsWith('Requirements that changed')) ?? null
  }

  test('reads both words in the brief: which count today, what moved, what is gone; nothing once the item fits', async () => {
    const p = await project()
    const [begun, waiting, other] = [await item(p, ['1']), await item(p, ['1.1']), await item(p, ['2.1'])]
    await change(begun.key, { status: 'in_progress' })
    expect(await brief(begun.key)).toBeNull()
    const gift = 'THE SYSTEM SHALL offer a voucher\n<b>twice</b> the price'
    await write(p, text({ returned: FOURTEEN, keep: gift.replace('\n', ' '), gift: PAID }))
    const day = new Date(w.clock.now).toISOString().slice(0, 10)
    expect(await brief(begun.key)).toStartWith(
      ['Requirements that changed since the work began', '', "The criteria above are what counts today. Code and tests that were written for the words before may have to change: compare them with today's before you go on, and say in the pull request what you changed for it.", ''].join('\n'),
    )
    expect((await brief(begun.key))!.trimEnd().split('\n').slice(4)).toEqual([
      `- **1.1** (changed ${day})`,
      `  - Before: ${BACK}`,
      `  - Now: ${FOURTEEN}`,
      `- **1.2** (changed ${day})`,
      `  - Before: ${PAID}`,
      '  - What it said before is **1.3** now',
      `  - Now: ${gift.replace('\n', ' ')}`,
    ])
    // nobody began this one: its purpose may be about the words of the day when it was written
    expect((await brief(waiting.key))!.split('\n').slice(0, 3)).toEqual(['Requirements that changed since the item was written', '', 'The criteria above are what counts today. The purpose may still speak of the words before.'])
    expect(await brief(other.key)).toBeNull()
    good(await fits(P.editor, begun.key, (await read(begun.key)).reworded!.key))
    expect(await brief(begun.key)).toBeNull()
  })
})

describe('"It still fits"', () => {
  test('takes the mark away, says so in the history, changes nothing else, and twice says it once', async () => {
    const p = await project()
    const it = await item(p, ['1.1', '1.2'], { status: 'in_progress' })
    await write(p, text({ returned: FOURTEEN }))
    const before = await read(it.key)
    const answer = WorkItemDetail.parse(good(await fits(P.editor, it.key, before.reworded!.key)).body)
    expect(answer.reworded).toBeUndefined()
    expect([answer.version, answer.status, answer.requirementIds]).toEqual([before.version, before.status, before.requirementIds])
    expect(await listed(p, it.key)).toBeUndefined()
    expect(await itemEvents(it.id)).toEqual([{ new: ['1.1'], source: 'person', actor: P.editor.userId }])
    good(await fits(P.editor, it.key, before.reworded!.key))
    expect(await itemEvents(it.id)).toHaveLength(1)
    // from now on it is about 14 days: the old words are others
    await write(p, text())
    expect(await reworded(it.key)).toEqual({ isBegun: true, lines: [['1.1', FOURTEEN, BACK]] })
  })

  test('is about the words that were read: 409 when it says something else again', async () => {
    const p = await project()
    const it = await item(p, ['1'], { status: 'in_progress' })
    await write(p, text({ returned: FOURTEEN }))
    const old = (await read(it.key)).reworded!.key
    await write(p, text({ returned: FOURTEEN, second: false }))
    const refused = await fits(P.editor, it.key, old)
    expect([...errorOf(refused), refused.body.error?.details]).toEqual([409, 'conflict', { reason: 'changed_again' }])
    expect(await listed(p, it.key)).toEqual(['1.1', '1.2'])
    good(await fits(P.editor, it.key, (await read(it.key)).reworded!.key))
    expect((await kept(it.id)).map((k) => [k.criterion, k.words, k.changed])).toEqual([['1.1', FOURTEEN, false]])
  })

  test('before the work began it still does not say that somebody began', async () => {
    const p = await project()
    const it = await item(p, ['1.1'], { status: 'backlog' })
    await write(p, text({ returned: FOURTEEN }))
    good(await fits(P.editor, it.key, (await read(it.key)).reworded!.key))
    expect((await kept(it.id)).map((k) => [k.words, k.begun, k.changed])).toEqual([[FOURTEEN, false, false]])
  })

  test('is for people who may write items: not for a viewer, a commenter, a token, an agent, another organisation or nobody', async () => {
    const p = await project()
    const it = await item(p, ['1.1'], { status: 'in_progress' })
    await write(p, text({ returned: FOURTEEN }))
    const words = (await read(it.key)).reworded!.key
    for (const who of [P.viewer, P.commenter]) expect(errorOf(await fits(who, it.key, words))).toEqual([403, 'forbidden'])
    expect((await fits(P.outsider, it.key, words)).status).toBe(404)
    expect((await call(P.outsider, 'POST', `${itemPath(it.key, B)}/still-fits`, { key: words })).status).toBe(404)
    expect((await fits(null, it.key, words)).status).toBe(401)
    expect((await fits(null, it.key, words, await mint(P.editor, ['specs:read', 'specs:write']))).status).toBeGreaterThanOrEqual(401)
    expect((await fits(P.editor, `${p.key}-999`, words)).status).toBe(404)
    for (const body of [{}, { key: '' }, { key: 5 }, { key: words, note: 'x' }]) expect(errorOf(await call(P.editor, 'POST', `${itemPath(it.key)}/still-fits`, body))).toEqual([400, 'validation_failed'])
    await expect(w.t.db.withOrg(A, (tx) => itemStillFits(tx, context(), { userId: P.editor.userId, source: 'agent' } as never, it.id, words))).rejects.toThrow('Only a person')
    expect(await listed(p, it.key)).toEqual(['1.1'])
    // not on an archived project
    good(await call(P.owner, 'DELETE', `${org()}/spec-projects/${p.id}`))
    expect((await fits(P.editor, it.key, words)).status).toBeGreaterThanOrEqual(400)
  })
})

describe('who sees it', () => {
  test('somebody with a part of the project sees it at the items of the part only, and no other words', async () => {
    const p = await project()
    const inside = await item(p, ['1.1'], { status: 'in_progress' })
    const { featureId, hiddenId, hiddenDocument } = await w.t.db.withOrg(
      A,
      async (tx) => {
        const actor = { userId: P.owner.userId, source: 'person' as const }
        const feature = await createProjectDoc(tx, sctx, actor, p.id, { kind: 'feature', name: 'returns', title: 'Returns' })
        const hidden = await createSpec(tx, sctx, actor, p.id, { name: 'hidden', type: 'feature', description: 'Hidden', markdown: { requirements: text() } })
        await setSpecFeatures(tx, sctx, actor, p.specId, [feature.id])
        await writeAreaMember(tx, { projectId: p.id, userId: P.part.userId, role: 'editor', documentIds: [feature.id], by: P.owner.userId, at: new Date(w.clock.now) })
        return { featureId: feature.id, hiddenId: hidden.spec.id, hiddenDocument: hidden.documents.find((d) => d.kind === 'requirements')!.id }
      },
      { userId: P.owner.userId },
    )
    expect(featureId).toBeString()
    const outside = await item(p, ['1.1'], { status: 'in_progress', specId: hiddenId })
    await write(p, text({ returned: FOURTEEN }))
    await write({ documentId: hiddenDocument }, text({ returned: 'THE SYSTEM SHALL keep a secret' }))
    expect(short((await read(inside.key, P.part)).reworded)!.lines).toEqual([['1.1', BACK, FOURTEEN]])
    expect(await listed(p, inside.key, P.part)).toEqual(['1.1'])
    expect((await call(P.part, 'GET', itemPath(outside.key))).status).toBe(404)
    const seen = await w.t.db.withOrg(A, (tx) => tx.named('test.words')<{ id: string }>`select work_item_id as id from work_item_requirement_words where org_id = ${A} and spec_id in (${p.specId}, ${hiddenId})`, { userId: P.part.userId })
    expect(seen.map((r) => r.id)).toEqual([inside.id])
    good(await fits(P.part, inside.key, (await read(inside.key, P.part)).reworded!.key))
  })

  test('another organisation reads and writes no row, and an item that is deleted for good takes its words along', async () => {
    const p = await project()
    const it = await item(p, ['1.1'], { status: 'in_progress' })
    expect(await w.t.db.withOrg(B, (tx) => tx.named('test.words')`select 1 from work_item_requirement_words where work_item_id = ${it.id}`)).toHaveLength(0)
    await w.t.admin`delete from work_items where id = ${it.id}`
    expect(await kept(it.id)).toEqual([])
  })

  test('a long list names twenty in the order of their numbers, the page names all, and a new text of 100 criteria with 60 items is quick', async () => {
    const many = (days: number, n = 100) => `# Requirements: Many\n\n## Requirement 1: All\n\n### Acceptance Criteria\n\n${Array.from({ length: n }, (_, i) => `${i + 1}. THE SYSTEM SHALL do thing ${i + 1} within ${days} days`).join('\n')}\n`
    const p = await project(many(30))
    const all = await item(p, ['1'], { status: 'in_progress' })
    for (let i = 0; i < 60; i++) await item(p, [`1.${i + 1}`], { status: 'in_progress' })
    const began = performance.now()
    await write(p, many(14))
    expect(performance.now() - began).toBeLessThan(2_000)
    expect(await listed(p, all.key)).toEqual(Array.from({ length: 20 }, (_, i) => `1.${i + 1}`))
    const lines = (await read(all.key)).reworded!.lines
    expect([lines.length, lines[1]!.criterion, lines[99]!.criterion]).toEqual([100, '1.2', '1.100'])
  })
})
