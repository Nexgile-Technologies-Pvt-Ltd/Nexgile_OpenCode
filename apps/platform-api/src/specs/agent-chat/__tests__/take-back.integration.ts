/**
 * Take back on a card of the chat, on PostgreSQL through the routes of a real app (#1865): what Create and Apply made or changed goes
 * when nobody touched it since, and what somebody worked on stays and is named.
 *
 * Each card is written as the agent's tools store it; everything after it is a request that a person makes.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { AgentChatProposal, AppliedAgentChatProposal, WorkItem } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { CASE_PLACES, ITEM_PLACES } from '../take-back.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let sctx: SpecsContext
let A = ''
let projectId = ''
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'outsider', Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'tkb')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  await addMember(w, A, P.editor, 'editor').catch(() => undefined)
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      projectId = (await createProject(tx, sctx, actor, { name: 'Take back', key: 'TKB', description: '#1865', visibility: 'private' })).id
      await putMember(tx, sctx, actor, projectId, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, projectId, P.viewer.userId, 'viewer')
    },
    { userId: P.owner.userId },
  )
}, 120_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

// ── helpers ───────────────────────────────────────────────────────────────

type Card<K extends AgentChatProposal['kind']> = Omit<Extract<AgentChatProposal, { kind: K }>, 'id' | 'applied'>
interface Asked {
  chatId: string
  messageId: string
  who: Person
}
const DAY = 24 * 60 * 60_000
const at = (path: string) => `/api/v1/orgs/${A}${path}`
const one = async <T>(q: Promise<unknown>) => ((await q) as T[])[0]

/** A chat of `who` with one answer that holds these cards (`p1`, `p2`, …). */
async function answered(who: Person, ...cards: Array<Card<'work_items'> | Card<'work_item_changes'> | Card<'test_cases'>>): Promise<Asked> {
  const [chatId, messageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${who.userId})`
  await say({ chatId, messageId, who }, ...cards)
  return { chatId, messageId, who }
}
async function say(a: Asked, ...cards: Array<Card<'work_items'> | Card<'work_item_changes'> | Card<'test_cases'>>): Promise<Asked> {
  const proposals = cards.map((card, i) => ({ id: `p${i + 1}`, ...card, applied: null }))
  await w.t.admin`
    insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd, proposals)
    values (${a.messageId}, ${A}, ${a.chatId}, 'agent', 'done', 0.5, ${JSON.stringify(proposals)}::text::jsonb)`
  return a
}
const press = async (a: Asked, what: 'apply' | 'take-back', opts: { id?: string; who?: Person | null } = {}) => {
  // the next thing that anybody does is later
  w.clock.now += 1000
  const res = await w.call(opts.who === undefined ? a.who : opts.who, 'POST', at(`/agent-chats/${a.chatId}/messages/${a.messageId}/${what}`), { proposalId: opts.id ?? 'p1' })
  w.clock.now += 1000
  return res
}
/** The card after a press that went through. */
async function pressed<K extends 'work_items' | 'work_item_changes' | 'test_cases'>(a: Asked, what: 'apply' | 'take-back', _kind: K, id?: string) {
  const res = await press(a, what, id ? { id } : {})
  if (res.status !== 200) throw new Error(`${what} answered ${res.status} ${res.text}`)
  return (res.body as AppliedAgentChatProposal).proposal as Extract<AgentChatProposal, { kind: K }>
}
const errorOf = (res: { status: number; body: { error?: { code?: string; details?: { reason?: string } } } }) => [res.status, res.body.error?.code, res.body.error?.details?.reason]

const itemsCard = (titles: string[], more: Partial<Card<'work_items'>> = {}): Card<'work_items'> => ({ kind: 'work_items', summary: 'Create the work', specId: null, items: titles.map((title) => ({ title })), ...more })
const read = async (key: string): Promise<WorkItem | null> => {
  const res = await w.call(P.owner, 'GET', at(`/work-items/${key}`))
  return res.status === 200 ? (res.body as WorkItem) : null
}
const change = async (who: Person, key: string, body: Record<string, unknown>) => {
  const row = (await read(key))!
  const res = await w.call(who, 'PATCH', at(`/work-items/${key}`), { version: row.version, ...body })
  if (res.status !== 200) throw new Error(`PATCH ${key} answered ${res.status} ${res.text}`)
  return res.body as WorkItem
}
const made = async (title: string, more: Record<string, unknown> = {}): Promise<WorkItem> => {
  const res = await w.call(P.owner, 'POST', at(`/spec-projects/${projectId}/work-items`), { title, ...more })
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  return res.body as WorkItem
}
const phase = async (name: string): Promise<{ id: string; name: string }> => {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into spec_project_phases (id, org_id, project_id, name, position) select ${id}, ${A}, ${projectId}, ${name}, coalesce(max(position) + 1, 0) from spec_project_phases where project_id = ${projectId}`
  return { id, name }
}
const phaseNamed = (name: string) => one<{ id: string }>(w.t.admin`select id from spec_project_phases where project_id = ${projectId} and name = ${name}`)
/** Until so many wait for a row that somebody else has. */
async function waitingFor(n: number): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if ((await one<{ n: number }>(w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`))!.n >= n) return
    await Bun.sleep(25)
  }
  throw new Error(`not ${n} transactions wait for a lock`)
}
const label = (i: WorkItem) => ({ id: i.id, key: i.key, title: i.title })
const keysOf = (p: { applied: { workItems?: Array<{ key: string }> } | null }) => (p.applied?.workItems ?? []).map((i) => i.key)

// ── the lists ─────────────────────────────────────────────────────────────

describe('what counts as somebody working with it', () => {
  // A new table that refers to items or test cases has to say here whether a row of it keeps the item (take-back.ts, with its query)
  const columnsTo = async (table: 'work_items' | 'test_cases') =>
    (
      (await w.t.admin`
        select k.conrelid::regclass::text || '.' || a.attname as place
        from pg_constraint k join unnest(k.conkey) n on true join pg_attribute a on a.attrelid = k.conrelid and a.attnum = n
        where k.contype = 'f' and k.confrelid = ${table}::regclass and a.attname <> 'org_id'
        order by 1`) as Array<{ place: string }>
    ).map((r) => r.place)

  test('every column that refers to a work item is on the list', async () => {
    expect(Object.keys(ITEM_PLACES).sort()).toEqual([...new Set(await columnsTo('work_items'))].sort())
  })
  test('every column that refers to a test case is on the list', async () => {
    expect(Object.keys(CASE_PLACES).sort()).toEqual([...new Set(await columnsTo('test_cases'))].sort())
  })
})

// ── work items that Create made ───────────────────────────────────────────

describe('the work items of a card', () => {
  test('nobody touched them: all go, with the phase that the card made, and the card can be applied again', async () => {
    const a = await answered(P.editor, itemsCard(['One of three', 'Two of three', 'Three of three'], { phase: { id: null, name: 'Made by a card' } }))
    const applied = await pressed(a, 'apply', 'work_items')
    const keys = keysOf(applied)
    expect(keys).toHaveLength(3)
    expect(Date.parse(applied.applied!.backUntil!) - w.clock.now).toBeGreaterThan(DAY - 60_000)
    expect(JSON.stringify(applied)).not.toContain('undo')
    expect(await phaseNamed('Made by a card')).toBeDefined()

    const back = await pressed(a, 'take-back', 'work_items')
    expect(back.applied).toBeNull()
    expect(back.takenBack).toEqual({ at: expect.any(String), gone: 3, stays: [] })
    expect(await Promise.all(keys.map(read))).toEqual([null, null, null])
    expect(await phaseNamed('Made by a card')).toBeUndefined()
    const audit = await one<{ details: Record<string, unknown> }>(w.t.admin`select details from audit_events where action = 'specs.agent_chat.proposal_taken_back' and target_id = ${a.chatId}`)
    expect(audit!.details).toMatchObject({ kind: 'work_items', count: 3, skipped_count: 0 })

    const again = await pressed(a, 'apply', 'work_items')
    expect(keysOf(again)).toHaveLength(3)
    // numbers are never used twice, and the card says nothing any more of the time before
    expect(keysOf(again).some((k) => keys.includes(k))).toBe(false)
    expect(again.takenBack).toBeUndefined()
    expect((await pressed(a, 'take-back', 'work_items')).takenBack?.gone).toBe(3)
  })

  test('each way of working with an item keeps it: a change, a comment, a link, a dependency, a child, a canceled one; one that is deleted is not named', async () => {
    const titles = ['edited', 'commented', 'linked', 'waits', 'waited for', 'parent', 'canceled', 'deleted', 'untouched', 'own change', 'with a file']
    const a = await answered(P.editor, itemsCard(titles.map((t) => `Kept: ${t}`)))
    const keys = keysOf(await pressed(a, 'apply', 'work_items'))
    const key = (t: string) => keys[titles.indexOf(t)]!
    await change(P.owner, key('edited'), { priority: 'high' })
    expect((await w.call(P.owner, 'POST', at(`/work-items/${key('commented')}/comments`), { body: 'I take this' })).status).toBe(201)
    expect((await w.call(P.owner, 'POST', at(`/work-items/${key('linked')}/links`), { kind: 'external', url: 'https://example.test/one' })).status).toBeLessThan(300)
    expect((await w.call(P.owner, 'POST', at(`/work-items/${key('waits')}/dependencies`), { waitsFor: key('waited for') })).status).toBeLessThan(300)
    await made('A child', { parent: key('parent') })
    expect((await w.call(P.owner, 'POST', at(`/work-items/${key('canceled')}/cancel`), { version: 1 })).status).toBe(200)
    expect((await w.call(P.owner, 'DELETE', at(`/work-items/${key('deleted')}`))).status).toBeLessThan(300)
    await w.t.admin`
      insert into spec_attachments (id, org_id, project_id, target_type, target_id, name, content_type, size_bytes, sha256)
      values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, 'work_item', ${(await read(key('with a file')))!.id}, 'sketch.png', 'image/png', 10, ${'a'.repeat(64)})`
    // the person who pressed Create worked on it, too
    await change(P.editor, key('own change'), { title: 'Kept: own words' })

    const back = await pressed(a, 'take-back', 'work_items')
    const kept = ['edited', 'commented', 'linked', 'waits', 'waited for', 'parent', 'canceled', 'own change', 'with a file'].map(key)
    expect(back.takenBack!.stays.map((s) => s.name).sort()).toEqual([...kept].sort())
    expect(back.takenBack!.gone).toBe(1)
    expect(await read(key('untouched'))).toBeNull()
    expect((await read(key('edited')))!.priority).toBe('high')
    expect((await read(key('own change')))!.title).toBe('Kept: own words')
  })

  test('Create again after some stayed makes only the others', async () => {
    const a = await answered(P.editor, itemsCard(['Again: kept', 'Again: gone']))
    const [kept] = keysOf(await pressed(a, 'apply', 'work_items'))
    await change(P.owner, kept!, { priority: 'low' })
    expect((await pressed(a, 'take-back', 'work_items')).takenBack).toMatchObject({ gone: 1, stays: [{ name: kept }] })
    const again = await pressed(a, 'apply', 'work_items')
    expect(keysOf(again)).toHaveLength(1)
    expect(again.applied!.duplicates).toEqual([{ key: kept!, title: 'Again: kept' }])
  })

  test('the address that the card gave an item does not keep it; the phase stays while something is in it, or when somebody planned it', async () => {
    const link = { url: 'https://jira.example.test/browse/SHOP-7', title: 'SHOP-7' }
    const a = await answered(P.editor, itemsCard(['With an address'], { items: [{ title: 'With an address', link }], phase: { id: null, name: 'Used by others' } }))
    const [key] = keysOf(await pressed(a, 'apply', 'work_items'))
    const phaseId = (await phaseNamed('Used by others'))!.id
    await made('Put there by somebody', { phaseId })
    expect((await pressed(a, 'take-back', 'work_items')).takenBack).toMatchObject({ gone: 1, stays: [] })
    expect(await read(key!)).toBeNull()
    expect((await phaseNamed('Used by others'))?.id).toBe(phaseId)

    const b = await answered(P.editor, itemsCard(['In a planned phase'], { phase: { id: null, name: 'Planned since' } }))
    await pressed(b, 'apply', 'work_items')
    await w.t.admin`update spec_project_phases set target_date = '2027-01-31' where project_id = ${projectId} and name = 'Planned since'`
    await pressed(b, 'take-back', 'work_items')
    expect(await phaseNamed('Planned since')).toBeDefined()
  })

  test('a phase that was there before the card stays when it is empty again', async () => {
    const there = await phase('There before')
    const a = await answered(P.editor, itemsCard(['Into a phase'], { phase: { id: there.id, name: there.name } }))
    await pressed(a, 'apply', 'work_items')
    expect((await pressed(a, 'take-back', 'work_items')).takenBack?.gone).toBe(1)
    expect((await phaseNamed('There before'))?.id).toBe(there.id)
  })

  test('the items of a spec are canceled, so that their lines leave tasks.md', async () => {
    const specId = await w.t.db.withOrg(
      A,
      async (tx) => (await createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, { name: 'A spec with tasks', type: 'feature', markdown: { tasks: '# Tasks\n' } })).spec.id,
      { userId: P.owner.userId },
    )
    const a = await answered(P.editor, itemsCard(['A task of the spec'], { specId }))
    const [key] = keysOf(await pressed(a, 'apply', 'work_items'))
    expect((await pressed(a, 'take-back', 'work_items')).takenBack).toMatchObject({ gone: 1, stays: [] })
    expect((await read(key!))!.status).toBe('canceled')
    // a canceled one is no duplicate
    expect(keysOf(await pressed(a, 'apply', 'work_items'))).toHaveLength(1)
  })
})

// ── who, when, how often ──────────────────────────────────────────────────

describe('who may, and how long', () => {
  test('pressed twice it is done once; a card that was never applied, or somebody else\'s chat, is refused', async () => {
    const a = await answered(P.editor, itemsCard(['Twice']))
    expect(errorOf(await press(a, 'take-back'))).toEqual([409, 'conflict', 'not_applied'])
    await pressed(a, 'apply', 'work_items')
    const [x, y] = await Promise.all([press(a, 'take-back'), press(a, 'take-back')])
    expect([x!.status, y!.status]).toEqual([200, 200])
    expect(x!.body.proposal.takenBack).toEqual(y!.body.proposal.takenBack)
    expect(((await w.t.admin`select 1 from audit_events where action = 'specs.agent_chat.proposal_taken_back' and target_id = ${a.chatId}`) as unknown[]).length).toBe(1)

    const b = await answered(P.editor, itemsCard(['Of somebody']))
    const [key] = keysOf(await pressed(b, 'apply', 'work_items'))
    expect((await press(b, 'take-back', { who: P.owner })).status).toBe(404)
    expect((await press(b, 'take-back', { who: P.outsider })).status).toBe(404)
    expect((await press(b, 'take-back', { who: null })).status).toBe(401)
    expect((await press(b, 'take-back', { id: 'p2' })).status).toBe(404)
    expect(await read(key!)).not.toBeNull()
  })

  test('a day long; and not by a person who may only read by now', async () => {
    const a = await answered(P.editor, itemsCard(['Late']))
    const card = await pressed(a, 'apply', 'work_items')
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, P.editor.userId, 'viewer'), { userId: P.owner.userId })
    expect((await press(a, 'take-back')).status).toBe(403)
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, P.editor.userId, 'editor'), { userId: P.owner.userId })
    // a session does not last as long as the clock would have to go on, so the card is made older
    await w.t.admin`
      update spec_agent_chat_messages set proposals = jsonb_set(proposals, '{0,undo,doneAt}', to_jsonb(${new Date(w.clock.now - DAY - 5000).toISOString()}::text)) where id = ${a.messageId}`
    expect(errorOf(await press(a, 'take-back'))).toEqual([409, 'conflict', 'not_kept'])
    expect(await read(keysOf(card)[0]!)).not.toBeNull()
  })

  test('a card from before it could be taken back says so', async () => {
    const a = await answered(P.editor, itemsCard(['Old card']))
    await pressed(a, 'apply', 'work_items')
    await w.t.admin`update spec_agent_chat_messages set proposals = proposals #- '{0,undo}' #- '{0,applied,backUntil}' where id = ${a.messageId}`
    expect(errorOf(await press(a, 'take-back'))).toEqual([409, 'conflict', 'not_kept'])
  })
})

// ── changes of work items ─────────────────────────────────────────────────

describe('the changes of a card', () => {
  const changesCard = (changes: Card<'work_item_changes'>['changes']): Card<'work_item_changes'> => ({ kind: 'work_item_changes', summary: 'Plan the items', changes })
  const notes = async (i: WorkItem) => ((await w.t.admin`select body from work_item_comments where item_id = ${i.id}`) as Array<{ body: string }>).map((r) => r.body)

  test('phases, cancels and merges go back, a blocked item with its reason; the card can be applied again', async () => {
    const [early, late] = [await phase('Early'), await phase('Late')]
    const moved = await made('Moved', { phaseId: early.id })
    const none = await made('In no phase')
    const canceled = await made('Canceled')
    const blocked = await change(P.owner, (await made('Blocked')).key, { status: 'blocked', blockedReason: 'Waits for legal' })
    const twin = await change(P.owner, (await made('The twin')).key, { status: 'in_progress' })
    const kept = await made('The kept one')
    const change1 = (i: WorkItem, more: Partial<Card<'work_item_changes'>['changes'][number]>) => ({ item: label(i), version: i.version, reason: 'Because.', ...more })
    const a = await answered(
      P.editor,
      changesCard([change1(moved, { phase: late }), change1(none, { phase: late }), change1(canceled, { cancel: true }), change1(blocked, { cancel: true }), change1(twin, { cancel: true, duplicateOf: label(kept) })]),
    )
    await pressed(a, 'apply', 'work_item_changes')
    expect([(await read(moved.key))!.phaseId, (await read(twin.key))!.status]).toEqual([late.id, 'canceled'])
    expect([(await notes(twin)).length, (await notes(kept)).length]).toEqual([1, 1])

    const back = await pressed(a, 'take-back', 'work_item_changes')
    expect(back.takenBack).toMatchObject({ gone: 5, stays: [] })
    expect([(await read(moved.key))!.phaseId, (await read(none.key))!.phaseId]).toEqual([early.id, null])
    expect((await read(canceled.key))!.status).toBe('backlog')
    expect(await read(blocked.key)).toMatchObject({ status: 'blocked', blockedReason: 'Waits for legal' })
    expect((await read(twin.key))!.status).toBe('in_progress')
    expect([await notes(twin), await notes(kept)]).toEqual([[], []])

    // applied again as it stands: nothing of it is out of date
    const again = await pressed(a, 'apply', 'work_item_changes')
    expect(again.applied!.changed).toHaveLength(5)
    expect((await read(moved.key))!.phaseId).toBe(late.id)
  })

  test('#2487: a plan is applied in the moment in which somebody changes two of its items together: neither waits for the other for good', async () => {
    const [early, late] = [await phase('First steps'), await phase('Last steps')]
    const [first, second] = [await made('Made first'), await made('Made second')]
    const moves = (i: WorkItem, to: { id: string; name: string }) => ({ item: label(i), version: i.version, reason: 'Because.', phase: to })
    // phase by phase, the newer item comes first
    const a = await answered(P.editor, changesCard([moves(second, early), moves(first, late)]))
    const together = () => w.call(P.owner, 'PATCH', at(`/spec-projects/${projectId}/work-items/bulk`), { items: [first, second].map((i) => ({ key: i.key, version: i.version })), set: { priority: 'high' } })
    const begun: Array<Promise<{ status: number }>> = []
    await w.t.admin.begin(async (held) => {
      await held`select 1 from work_items where id = ${second.id} for update`
      for (const go of [() => press(a, 'apply'), together]) {
        begun.push(go())
        await waitingFor(begun.length)
      }
    })
    // whoever came second is told that the items changed
    expect((await Promise.all(begun)).map((r) => r.status)).toEqual([200, 409])
    expect([(await read(second.key))!.phaseId, (await read(first.key))!.phaseId]).toEqual([early.id, late.id])
    expect(w.lines.filter((l) => l.includes('deadlock'))).toEqual([])
  })

  test('#2231: the phases that a plan brings are made with it, in their order, and go again with it; one that is there by then is the one', async () => {
    const [one1, two, three] = [await made('Take in'), await made('Give back'), await made('Write to people')]
    const card = (names: string[]) => names.map((name) => ({ id: Bun.randomUUIDv7(), name }))
    const plan = card(['Somebody can use it', 'Messages', 'For later'])
    const put = (i: WorkItem, n: number) => ({ item: label(i), version: i.version, phase: plan[n]!, reason: 'It comes then.' })
    const a = await answered(P.editor, { ...changesCard([put(one1, 0), put(two, 0), put(three, 1), put(await made('A game'), 2)]), newPhases: plan })
    const there = await phase('For later')
    await pressed(a, 'apply', 'work_item_changes')
    const order = ((await w.t.admin`select name from spec_project_phases where project_id = ${projectId} order by position`) as Array<{ name: string }>).map((p) => p.name)
    expect(order.slice(-3)).toEqual(['For later', 'Somebody can use it', 'Messages'])
    const first = (await phaseNamed('Somebody can use it'))!.id
    expect([(await read(one1.key))!.phaseId, (await read(two.key))!.phaseId]).toEqual([first, first])
    expect(first).not.toBe(plan[0]!.id)

    // somebody plans one of them: it stays, and the empty one goes
    const own = await made('Mine', { phaseId: (await phaseNamed('Messages'))!.id })
    expect((await pressed(a, 'take-back', 'work_item_changes')).takenBack).toMatchObject({ gone: 4, stays: [] })
    expect([(await read(one1.key))!.phaseId, (await phaseNamed('Somebody can use it'))?.id ?? null, (await phaseNamed('For later'))!.id]).toEqual([null, null, there.id])
    expect((await phaseNamed('Messages'))!.id).toBe((await read(own.key))!.phaseId!)
    await pressed(a, 'apply', 'work_item_changes')
    expect((await read(three.key))!.phaseId).toBe((await phaseNamed('Messages'))!.id)
  })

  test('WLK-6: lines are added behind those that stand there now, once; taken back they go, unless somebody wrote there since', async () => {
    const line = (...addDoneWhen: string[]) => (i: WorkItem) => ({ item: label(i), version: i.version, addDoneWhen, reason: 'It says too little.' })
    const doneWhen = async (i: WorkItem) => (await read(i.key))!.description.acceptance
    const items = { has: await made('Has two', { description: { acceptance: ['One.', 'Two.'] } }), none: await made('Has none'), known: await made('Knows it', { description: { acceptance: ['Three.'] } }) }
    const a = await answered(P.editor, changesCard([line('Three.', 'Four.')(items.has), line('Three.')(items.none), line('Three.')(items.known)]))
    // somebody writes more, and one of the same lines, before the person presses
    await change(P.owner, items.has.key, { description: { acceptance: ['One.', 'Two, as we agreed.', 'three'] } })
    const done = await pressed(a, 'apply', 'work_item_changes')
    expect(done.applied!.changed!.map((c) => c.key)).toEqual([items.has.key, items.none.key, items.known.key])
    expect([await doneWhen(items.has), await doneWhen(items.none), await doneWhen(items.known)]).toEqual([['One.', 'Two, as we agreed.', 'three', 'Four.'], ['Three.'], ['Three.']])
    // the history has the person who pressed
    const by = (await w.t.admin`select actor_user_id as actor, source from work_item_events where item_id = ${items.none.id} and field = 'acceptance'`) as Array<Record<string, string>>
    expect(by).toEqual([{ actor: P.editor.userId, source: 'person' }])

    const back = await pressed(a, 'take-back', 'work_item_changes')
    expect(back.takenBack).toMatchObject({ stays: [] })
    expect([await doneWhen(items.has), await doneWhen(items.none), await doneWhen(items.known)]).toEqual([['One.', 'Two, as we agreed.', 'three'], [], ['Three.']])

    // applied again, and somebody writes one more below: that item keeps all of it
    await pressed(a, 'apply', 'work_item_changes')
    await change(P.owner, items.none.key, { description: { acceptance: ['Three.', 'And mine.'] } })
    const second = await pressed(a, 'take-back', 'work_item_changes')
    expect(second.takenBack!.stays.map((s) => s.name)).toEqual([items.none.key])
    expect([await doneWhen(items.has), await doneWhen(items.none)]).toEqual([['One.', 'Two, as we agreed.', 'three'], ['Three.', 'And mine.']])
  })

  test('WLK-6: lines for an item that was canceled or that is full by now change nothing, and the answer names it', async () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `Line ${i}.`)
    const [free, canceled, full] = [await made('Free'), await made('Canceled since'), await made('Full since')]
    const add = (i: WorkItem) => ({ item: label(i), version: i.version, addDoneWhen: ['One.', 'Two.'], reason: 'It says nothing yet.' })
    const [one, two] = [await answered(P.editor, changesCard([add(free), add(canceled)])), await answered(P.editor, changesCard([add(free), add(full)]))]
    expect((await w.call(P.owner, 'POST', at(`/work-items/${canceled.key}/cancel`), { version: canceled.version })).status).toBe(200)
    await change(P.owner, full.key, { description: { acceptance: lines(99) } })
    expect(errorOf(await press(one, 'apply'))).toEqual([409, 'conflict', 'item_canceled'])
    expect(errorOf(await press(two, 'apply'))).toEqual([409, 'conflict', 'done_when_full'])
    expect((await read(free.key))!.description.acceptance).toEqual([])
  })

  test('what somebody set since stays; a change of something else does not matter; a deleted item and a deleted phase', async () => {
    const [from, to, third] = [await phase('From here'), await phase('To there'), await phase('Third')]
    const items = { again: await made('Moved again', { phaseId: from.id }), title: await made('Renamed since', { phaseId: from.id }), restored: await made('Restored since'), gone: await made('Deleted since', { phaseId: from.id }) }
    const orphan = await phase('Deleted since')
    const homeless = await made('Its phase is gone', { phaseId: orphan.id })
    const a = await answered(
      P.editor,
      changesCard([
        ...[items.again, items.title, items.gone, homeless].map((i) => ({ item: label(i), version: i.version, phase: to, reason: 'Later.' })),
        { item: label(items.restored), version: items.restored.version, cancel: true as const, reason: 'Nobody needs it.' },
      ]),
    )
    await pressed(a, 'apply', 'work_item_changes')
    await change(P.owner, items.again.key, { phaseId: third.id })
    await change(P.owner, items.title.key, { title: 'Another name' })
    expect((await w.call(P.owner, 'POST', at(`/work-items/${items.restored.key}/restore`), {})).status).toBe(200)
    await w.call(P.owner, 'DELETE', at(`/work-items/${items.gone.key}`))
    await w.t.admin`delete from spec_project_phases where id = ${orphan.id}`

    const back = await pressed(a, 'take-back', 'work_item_changes')
    expect(back.takenBack!.gone).toBe(1)
    expect(back.takenBack!.stays.map((s) => s.name).sort()).toEqual([items.again.key, items.restored.key, homeless.key].sort())
    expect(await read(items.title.key)).toMatchObject({ phaseId: from.id, title: 'Another name' })
    expect((await read(items.again.key))!.phaseId).toBe(third.id)
    expect((await read(homeless.key))!.phaseId).toBe(to.id)
  })
})

// ── test cases ────────────────────────────────────────────────────────────

describe('the test cases of a card', () => {
  const steps = [{ action: 'Open the page', expected: 'It is there' }]
  test('drafts that nobody touched go; one that is active, commented or edited stays', async () => {
    const titles = ['Untouched', 'Activated', 'Commented', 'Edited']
    const a = await answered(P.editor, { kind: 'test_cases', summary: 'Draft them', specId: null, specTitle: null, cases: titles.map((title) => ({ title, steps, criteria: [] })) })
    const cases = (await pressed(a, 'apply', 'test_cases')).applied!.testCases!
    const path = (i: number) => at(`/test-cases/${cases[i]!.id}`)
    expect((await w.call(P.owner, 'PATCH', path(1), { version: 1, status: 'active' })).status).toBe(200)
    expect((await w.call(P.owner, 'POST', `${path(2)}/comments`, { body: 'Good' })).status).toBe(201)
    expect((await w.call(P.owner, 'PATCH', path(3), { version: 1, title: 'Edited since' })).status).toBe(200)
    const back = await pressed(a, 'take-back', 'test_cases')
    expect(back.takenBack).toMatchObject({ gone: 1, stays: [1, 2, 3].map((i) => ({ id: cases[i]!.id, name: `TC-${cases[i]!.number}` })) })
    expect((await w.call(P.owner, 'GET', path(0))).status).toBe(404)
    expect((await w.call(P.owner, 'GET', path(3))).status).toBe(200)
  })
})
