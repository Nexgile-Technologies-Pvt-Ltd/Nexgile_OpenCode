/**
 * What the requirements of an item said when the work on it began, on PostgreSQL through platform-api's routes (QAL, #1865): when the
 * words are kept and kept anew, which new texts mark an item and which do not, a whole requirement that gets or loses a criterion, the
 * item's page, the lists, "It still fits", rights, other organisations and a part of the project. Run by
 * `bun run test:platform begun-with` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { WorkItemDetail, type WorkItemReworded } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person } from '../../../../test/helpers/two-orgs.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { writeAreaMember } from '../../areas/store.ts'
import { materializeInTx } from '../../collab/materialize.ts'
import { setSpecFeatures } from '../../features.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { applyFromTasks, applyStatusFromPullRequest, itemStillFits, type WorkItemsContext } from '../service.ts'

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

/** Writes the requirements as the co-editing service does. */
async function write(p: Pick<Project, 'documentId'>, markdown: string): Promise<void> {
  const out = await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId: p.documentId, markdown, actorUserId: P.editor.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), { userId: P.editor.userId })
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
const context = (): WorkItemsContext => ({ ...sctx, limits: w.deps.workItems?.limits ?? undefined }) as unknown as WorkItemsContext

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
    expect([...errorOf(refused), refused.body.error?.details]).toEqual([409, 'conflict', { reason: 'reworded' }])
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
