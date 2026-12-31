/** What people do about what the nightly look has found, on PostgreSQL (REM-3, #2167): join, choose one, delete, keep, and all of one kind together. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { listAreaEvents, type MemoryFindingKind, noteMemoryUse, putLegalHold, setMemoryEntry } from '../../store/index.ts'
import { deleteOnward, MemoryDesk, type Repair, type ShownFinding } from '../index.ts'
import { writeEntry } from '../memory.ts'
import { DAY_MS, type HealthWorld, healthWorld, OLGA, OPERATOR } from './health-world.ts'

let one: HealthWorld
beforeAll(async () => void (one = await healthWorld()))
afterAll(() => one?.drop())
beforeEach(() => one.empty())

const PROGRAM = { package: '', agent: '', field: '@customer' }
const [INVOICES, BILLS] = ['Wants invoices as PDF by email, never on paper.', 'Please send the bills only electronically, the customer does not want them in the post.']
const signal = new AbortController().signal
async function night() {
  await one.health().look('finance', signal)
  one.w.clock.at = ((await one.owner`select next_at from agent_memory_looks`)[0] as { next_at: Date }).next_at.getTime() + 1000
  expect(await one.health().look('finance', signal)).toBe('done')
}
const list = (what: MemoryFindingKind, viewer = OPERATOR, over = {}) => one.repairs(over).list('finance', { what, after: null, limit: 50 }, viewer)
const first = async (what: MemoryFindingKind): Promise<ShownFinding> => (await list(what))[0]!
const repair = (finding: ShownFinding, does: Repair, viewer = OPERATOR, over = {}) => one.repairs(over).repair('finance', finding.id, does, OLGA, viewer)
const texts = async () => ((await one.owner`select e.text from agent_memory_state s join agent_memory_entries e using (area_id, memory_id, number, version) order by e.text`) as Array<{ text: string }>).map(({ text }) => text)
const events = async (type: string) => (await one.inFinance((tx) => listAreaEvents(tx))).filter((event) => event.type === type)
const stateOf = async (text: string) => (await one.owner`select s.* from agent_memory_state s join agent_memory_entries e using (area_id, memory_id, number, version) where e.text = ${text}`)[0] as Record<string, unknown>

describe('two that say the same', () => {
  test('one press leaves the one of the program, which every agent reads, with what was said by hand about the other one', async () => {
    const own = await one.fill({}, [INVOICES])
    const other = await one.fill(PROGRAM, [BILLS])
    await one.inFinance(async (tx) => {
      await setMemoryEntry(tx, { memory: own.id, number: 1 }, { kind: 'preference', importance: 'high' })
      await setMemoryEntry(tx, { memory: other.id, number: 1 }, { fades: 'year' })
      await noteMemoryUse(tx, own.id, [1], one.w.clock.now())
    })
    await night()
    const finding = await first('same')
    expect(finding).toMatchObject({ byModel: true, stays: { memory: other.id, number: 1 } })
    expect(finding.likeness).toBeGreaterThan(0.82)
    const before = (await events('memory.entry_deleted')).length
    expect(await repair(finding, { does: 'join', stays: finding.stays! })).toBe('done')
    expect(await texts()).toEqual([BILLS])
    expect(await stateOf(BILLS)).toMatchObject({ kind: 'preference', kind_by: 'person', importance: 'high', fades: 'year' })
    expect((await stateOf(BILLS)).used_at).not.toBeNull()
    const [event, ...more] = (await events('memory.entry_deleted')).slice(0, -before || undefined)
    expect(more).toEqual([])
    expect(event).toMatchObject({ actor: OLGA, details: { memory: own.id, package: 'refunds', agent: 'helper', entry: '1.1', found: 'same', stays: `${other.id}/1.1` } })
    expect(JSON.stringify(event)).not.toContain('invoices')
    // pressed once more, or by somebody else with the page from before
    expect(await repair(finding, { does: 'join', stays: finding.stays! })).toBe('gone')
    expect(await list('same')).toEqual([])
  })

  test('the person can say that the other one stays, and nothing else than one of the two', async () => {
    const own = await one.fill({}, [INVOICES])
    await one.fill(PROGRAM, [BILLS])
    await night()
    const finding = await first('same')
    expect(await repair(finding, { does: 'join', stays: { memory: own.id, number: 7 } })).toBe('wrong')
    expect(await repair(finding, { does: 'delete' })).toBe('wrong')
    expect(await repair(finding, { does: 'choose', stays: { memory: own.id, number: 1 } })).toBe('wrong')
    expect(await texts()).toHaveLength(2)
    expect(await repair(finding, { does: 'join', stays: { memory: own.id, number: 1 } })).toBe('done')
    expect(await texts()).toEqual([INVOICES])
  })

  test('of two in one memory what a person has written stays, then the one that is kept longer', async () => {
    await one.fill({}, ['Invoices by email.', 'invoices by email', 'INVOICES BY EMAIL'], (at) => ({ until: new Date(one.w.clock.at + [300, 500, 400][at]! * DAY_MS) }))
    await night()
    const stays = (await list('same')).map(({ entries, stays }) => [entries.map(({ number }) => number), stays!.number])
    expect(stays.sort()).toEqual([[[1, 2], 2], [[1, 3], 3], [[2, 3], 2]])
    // three that say the same: with one of them gone, only the pair of the others is left
    const pair = (await list('same')).find(({ entries }) => entries[0]!.number === 1 && entries[1]!.number === 2)!
    expect(await repair(pair, { does: 'join', stays: pair.stays! })).toBe('done')
    expect((await list('same')).map(({ entries }) => entries.map(({ number }) => number))).toEqual([[2, 3]])
  })

  test('one that has to stay for a legal case stays, and with two of them nobody can join them', async () => {
    const own = await one.fill({}, [INVOICES])
    const other = await one.fill(PROGRAM, [BILLS])
    const hold = (target: string) => one.inFinance((tx) => putLegalHold(tx, { id: `hold-${target}`, kind: 'memory', target, reason: 'Case 7', person: 'olga', at: one.w.clock.now() }))
    await one.inFinance((tx) => setMemoryEntry(tx, { memory: own.id, number: 1 }, { importance: 'high' }))
    await hold(own.id)
    await night()
    const finding = await first('same')
    expect(finding).toMatchObject({ stays: { memory: own.id, number: 1 } })
    expect(await repair(finding, { does: 'join', stays: { memory: other.id, number: 1 } })).toBe('held')
    // nothing of it has stayed: neither what would have been joined nor the record of it
    expect(await events('memory.entry_deleted')).toHaveLength(0 + (await events('memory.entry_deleted')).filter(({ details }) => (details as { memory?: string }).memory !== own.id).length)
    expect((await one.owner`select importance from agent_memory_state where memory_id = ${other.id}`)[0]).toEqual({ importance: null })
    await hold(other.id)
    expect((await first('same')).stays).toBeNull()
    expect(await repair(finding, { does: 'join', stays: { memory: own.id, number: 1 } })).toBe('held')
    expect(await texts()).toHaveLength(2)
    expect(await repair(finding, { does: 'keep' })).toBe('done')
    expect(await list('same')).toEqual([])
  })

  test('pressed by two people at once: one does it, and the other hears that it is over', async () => {
    await one.fill({}, [INVOICES])
    await one.fill(PROGRAM, [BILLS])
    await night()
    const finding = await first('same')
    const [a, b] = finding.entries.map(({ id, number }) => ({ memory: id, number })) as [{ memory: string; number: number }, { memory: string; number: number }]
    const deeds = await Promise.all([repair(finding, { does: 'join', stays: a }), repair(finding, { does: 'join', stays: b }), repair(finding, { does: 'keep' })])
    expect(deeds.sort()).toEqual(['done', 'gone', 'gone'])
    expect((await texts()).length).toBeGreaterThan(0)
  })
})

describe('two that contradict each other', () => {
  test('the person says which one is right, and nobody says it for them', async () => {
    await one.fill({}, ['The payment term is 30 days.', 'The payment term is 45 days.'])
    await night()
    const finding = await first('against')
    expect(finding).toMatchObject({ byModel: false, stays: null, entries: [{ text: 'The payment term is 30 days.' }, { text: 'The payment term is 45 days.' }] })
    const right = { memory: finding.entries[1]!.id, number: 2 }
    expect(await repair(finding, { does: 'join', stays: right })).toBe('wrong')
    expect(await repair(finding, { does: 'choose', stays: right })).toBe('done')
    expect(await texts()).toEqual(['The payment term is 45 days.'])
    expect((await events('memory.entry_deleted'))[0]).toMatchObject({ details: { entry: '1.1', found: 'against', stays: `${right.memory}/2.1` } })
  })

  test('both can stay, and the record says who has said so', async () => {
    const { id } = await one.fill({}, ['The payment term is 30 days.', 'The payment term is 45 days.'])
    await night()
    expect(await repair(await first('against'), { does: 'keep' })).toBe('done')
    expect(await texts()).toHaveLength(2)
    expect((await events('memory.finding_kept'))[0]).toMatchObject({ actor: OLGA, details: { memory: id, entry: '1.1', found: 'against', other: `${id}/2.1` } })
  })

  test('somebody has corrected one of them meanwhile: the finding is over, and nothing goes', async () => {
    const { id } = await one.fill({}, ['The payment term is 30 days.', 'The payment term is 45 days.'])
    await night()
    const finding = await first('against')
    await one.inFinance((tx) => writeEntry(tx, id, { text: 'The payment term is 45 days since May.', by: { person: 'pete', reason: 'r' }, at: one.w.clock.now(), until: new Date(one.w.clock.at + DAY_MS) }, { number: 1, version: 1 }))
    expect(await repair(finding, { does: 'choose', stays: { memory: id, number: 1 } })).toBe('gone')
    expect(await texts()).toHaveLength(2)
  })
})

describe('one entry', () => {
  test('is deleted or stays, and cannot be joined', async () => {
    const { id } = await one.fill({ package: 'offers', agent: 'writer' }, ['Order 88120 arrived two days late.', 'Order 88341 arrived on time.'])
    await night()
    const [a, b] = (await list('no_source')).sort((x, y) => x.entries[0]!.number - y.entries[0]!.number) as [ShownFinding, ShownFinding]
    expect(await repair(a, { does: 'join', stays: { memory: id, number: 1 } })).toBe('wrong')
    expect(await repair(a, { does: 'delete' })).toBe('done')
    expect(await repair(b, { does: 'keep' })).toBe('done')
    expect(await texts()).toEqual(['Order 88341 arrived on time.'])
    expect(await list('no_source')).toEqual([])
    expect((await events('memory.entry_deleted'))[0]).toMatchObject({ details: { memory: id, entry: '1.1', found: 'no_source' } })
    expect((await events('memory.entry_deleted'))[0]!.details).not.toHaveProperty('stays')
  })

  test('all of one kind go together, without what has to stay, what somebody has kept, and what an agent has read by now', async () => {
    const { id } = await one.fill({}, ['a one', 'b two', 'c three', 'd four'])
    const held = await one.fill({ subject: 'C-2' }, ['e five'])
    await one.inFinance((tx) => putLegalHold(tx, { id: 'hold-1', kind: 'memory', target: held.id, reason: 'Case 7', person: 'olga', at: one.w.clock.now() }))
    one.w.clock.at += 200 * DAY_MS
    await night()
    const old = await list('old')
    expect(old).toHaveLength(5)
    expect(await repair(old.find(({ entries }) => entries[0]!.number === 2)!, { does: 'keep' })).toBe('done')
    await one.inFinance((tx) => noteMemoryUse(tx, id, [3], one.w.clock.now()))
    expect(await one.repairs().deleteAll('finance', 'old', 'Nobody needs them.', OLGA, OPERATOR)).toMatchObject({ entries: 2 })
    await deleteOnward({ store: one.w.t.store, clock: one.w.clock }, 'finance')
    expect(await texts()).toEqual(['b two', 'c three', 'e five'])
    expect((await events('memory.deleted_together'))[0]).toMatchObject({ actor: OLGA, details: { what: 'found', entries: 2, reason: 'Nobody needs them.' } })
    expect(await one.repairs().deleteAll('finance', 'left', 'r', OLGA, OPERATOR)).toBeNull()
  })
})

describe('entries of a kind that not everybody may see', () => {
  const rules = { ofKind: { agreement: { words: [], importance: null, fades: null, agents: null, programs: null, roles: ['operator'] } } }
  const AUDITOR = { roles: ['auditor'] }

  test('are in no number and in no list of the others, and the others do nothing to them', async () => {
    await one.fill({ package: 'offers', agent: 'writer' }, ['The payment term is 30 days.', 'The payment term is 45 days.', 'Buys mostly garden tools.'], (at) => (at === 1 ? { kind: 'agreement' } : {}))
    await night()
    expect((await one.repairs({ rules }).now('finance', OPERATOR)).open).toMatchObject({ against: 1, no_source: 3 })
    expect((await one.repairs({ rules }).now('finance', AUDITOR)).open).toMatchObject({ against: 0, no_source: 2 })
    expect((await one.repairs({ rules }).now('finance')).open).toMatchObject({ against: 0, no_source: 2 })
    expect(await list('against', AUDITOR, { rules })).toEqual([])
    expect((await list('no_source', AUDITOR, { rules })).map(({ entries }) => entries[0]!.text)).not.toContain('The payment term is 45 days.')
    const [pair] = await list('against', OPERATOR, { rules })
    expect(await repair(pair!, { does: 'keep' }, AUDITOR, { rules })).toBe('gone')
    expect(await one.repairs({ rules }).deleteAll('finance', 'no_source', 'r', OLGA, AUDITOR)).toMatchObject({ entries: 2 })
    await deleteOnward({ store: one.w.t.store, clock: one.w.clock }, 'finance')
    expect(await texts()).toEqual(['The payment term is 45 days.'])
  })
})

test('a page of the list goes on where the one before has ended, and each finding is on one of them', async () => {
  await one.fill({ package: 'offers', agent: 'writer' }, Array.from({ length: 23 }, (_, at) => `Entry ${at + 1}`))
  await night()
  const seen: string[] = []
  for (let after: { at: Date; id: string } | null = null; ; ) {
    const page: ShownFinding[] = await one.repairs().list('finance', { what: 'no_source', after, limit: 10 }, OPERATOR)
    seen.push(...page.slice(0, 10).map(({ entries }) => entries[0]!.text))
    if (page.length <= 10) break
    after = { at: page[9]!.foundAt, id: page[9]!.id }
  }
  expect(seen).toHaveLength(23)
  expect(new Set(seen).size).toBe(23)
})

test('an entry that is corrected or deleted on its own page takes its findings along', async () => {
  const { id } = await one.fill({}, ['The payment term is 30 days.', 'The payment term is 45 days.'])
  await night()
  const desk = new MemoryDesk({ store: one.w.t.store, clock: one.w.clock, keys: one.w.keys, content: { check: async ({ value }) => ({ verdict: 'pass', value }) as never, reveal: (() => {}) as never } })
  expect(await desk.delete('finance', id, { number: 1, version: 1 }, 'Not his.', OLGA, OPERATOR)).toBe('done')
  expect((await one.owner`select count(*)::int as n from agent_memory_findings`)[0]).toEqual({ n: 0 })
})
