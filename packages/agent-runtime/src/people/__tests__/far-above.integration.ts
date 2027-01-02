/** Whoever is asked sees when a request is far above the ones that got their yes before: the 12,000 euros after two hundred refunds of forty. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { type ApprovalRequest, type ShownBefore, undoKey } from '../../contracts/index.ts'
import { addApproval, type FarAbove, farAbove, getApproval, LEAST_BEFORE, listDecisions, listInbox, type NewApproval } from '../../store/index.ts'
import { addTestRun } from '../../store/testing/index.ts'
import { randomFrom } from '../../testing/random.ts'
import { HOUR, peopleWorld, refundRequest, type PeopleWorld } from './world.ts'

const DAY = 24 * HOUR
let w: PeopleWorld
beforeAll(async () => {
  w = await peopleWorld()
})
afterAll(() => w?.drop())

let number = 0
/** Each test has a rule of its own, so that it has its own past. */
let rule = ''
beforeEach(() => {
  rule = `action:refund-${++number}`
})

const eur = (value: string) => ({ value, currency: 'EUR' })
const letters = (people: number): ShownBefore => ({ parts: [{ text: 'Your lamp is on its way.' }], people })
const rows = (records: number): ShownBefore => ({ parts: [{ title: 'Price list' }], records })

interface Asked {
  id: string
  runId: string
}
/** `run`: what is different with the run, as the table has it. */
async function asked(change: Partial<ApprovalRequest>, run: { workflow?: string; package?: string; is_test?: boolean } = {}): Promise<Asked> {
  const runId = await w.newRun()
  for (const [column, value] of Object.entries(run)) await w.sql`update runs set ${w.sql(column)} = ${value} where id = ${runId}`
  return { id: (await w.approvals.ask(refundRequest(w, runId, { askedBy: rule, excluded: [], ...change }))).approvalId, runId }
}
const say = async (a: Asked, answer: 'yes' | 'no', person = 'ada') =>
  expect(await w.approvals.decide({ areaId: 'finance', approvalId: a.id, person, answer, reason: answer === 'no' ? 'Not this one.' : null })).toMatchObject({ kind: 'taken' })
/** So many before it, each with its yes. */
async function before(changes: ReadonlyArray<Partial<ApprovalRequest>>, run: Parameters<typeof asked>[1] = {}): Promise<void> {
  for (const change of changes) {
    const a = await asked(change, run)
    await say(a, 'yes', change.people?.role === 'role:support' ? 'sam' : 'ada')
    w.clock.forward(1000)
  }
}
const amounts = (...values: string[]): Array<Partial<ApprovalRequest>> => values.map((value) => ({ amount: eur(value) }))
const times = (count: number, value: string): string[] => Array.from({ length: count }, () => value)
const seen = async ({ id }: Asked): Promise<readonly FarAbove[] | undefined> => await w.t.store.inArea('finance', async (tx) => (await getApproval(tx, id))?.farAbove)
const seenOf = async (change: Partial<ApprovalRequest>, run: Parameters<typeof asked>[1] = {}) => await seen(await asked(change, run))
const since = (): string => new Date(w.clock.at).toISOString().replace('.000Z', 'Z')

test('an amount far above all that got their yes before says so, with the highest, the one in the middle and the day of the first', async () => {
  const first = since()
  await before(amounts('40.00', '900.00', '48.00', '30.00', '52.50', '48.00', '12.00', '48.00', '61.00'))
  // nine are too few to say what is usual
  expect(await seenOf({ amount: eur('12000.00') })).toEqual([])
  await before(amounts('49.00'))
  const far = await asked({ amount: eur('12000.00') })
  const said: FarAbove[] = [{ what: 'amount', before: LEAST_BEFORE, highest: '900.00', half: '48.00', since: first }]
  expect(await seen(far)).toEqual(said)
  // it stays as it was when somebody was asked: with its own yes, and with one that is higher after it
  await say(far, 'yes')
  const [decision] = await w.t.store.inArea('finance', async (tx) => await listDecisions(tx, far.id))
  expect(decision!.saw).toContain('The amount is far above the 10 before it that got a yes')
  await before(amounts('13000.00'))
  expect(await seen(far)).toEqual(said)
  // the next of 12,000 is not above all others any more
  expect(await seenOf({ amount: eur('12000.00') })).toEqual([])
})

test('a little higher than all before says nothing: a note that comes every week is read by nobody', async () => {
  await before(amounts(...times(LEAST_BEFORE, '600.00')))
  expect(await seenOf({ amount: eur('600.00') })).toEqual([])
  expect(await seenOf({ amount: eur('899.99') })).toEqual([])
  expect(await seenOf({ amount: eur('900.00') })).toMatchObject([{ what: 'amount', highest: '600.00' }])
  // ten times what is usual is far too, where one was high before
  await before(amounts(...times(LEAST_BEFORE + 1, '10'), '1000'))
  expect(await seenOf({ amount: eur('1000') })).toEqual([])
  expect(await seenOf({ amount: eur('1000.01') })).toMatchObject([{ what: 'amount', highest: '1000', half: '10' }])
})

test('only what is like it counts: the same rule, role and workflow, real work with real work, of the last 90 days, and what got its yes', async () => {
  const none = async () => expect(await seenOf({ amount: eur('12000.00') })).toEqual([])
  const ten = amounts(...times(LEAST_BEFORE, '40.00'))
  await before(ten, { workflow: 'another' })
  await before(ten, { is_test: true })
  await before(ten, { package: 'another' })
  await none()
  await before(ten.map((change) => ({ ...change, effect: 'reversible' as const })))
  await before(ten.map((change) => ({ ...change, people: { ...refundRequest(w, '').people, role: 'role:support' } })))
  await before(ten.map((change) => ({ ...change, askedBy: 'content-check' })))
  await none()
  // a no, and what nobody has decided yet, says nothing about what is usual
  for (const change of ten) await say(await asked(change), 'no')
  for (const change of ten) await asked(change)
  await none()
  await before(ten)
  expect(await seenOf({ amount: eur('12000.00') }, { is_test: true })).toMatchObject([{ what: 'amount' }])
  w.clock.forward(89 * DAY)
  expect(await seenOf({ amount: eur('12000.00') })).toMatchObject([{ what: 'amount', before: LEAST_BEFORE }])
  w.clock.forward(DAY)
  await none()
}, 120_000)

test('the first one in a currency says so, and amounts of two currencies are never compared', async () => {
  await before(amounts(...times(LEAST_BEFORE - 1, '40.00')))
  await before([{ amount: { value: '9000', currency: 'USD' } }])
  const chf = { amount: { value: '12000.00', currency: 'CHF' } }
  const a = await asked(chf)
  expect(await seen(a)).toMatchObject([{ what: 'currency', before: LEAST_BEFORE, highest: 'EUR, USD', half: null }])
  // nine in euros are too few, whatever there is in dollars
  expect(await seenOf({ amount: eur('12000.00') })).toEqual([])
  await say(a, 'yes')
  expect(await seenOf(chf)).toEqual([])
  expect(await seenOf({ amount: null })).toEqual([])
})

test('so does a letter that goes to many more people, and a change of many more records', async () => {
  await before([3, 1, 2, 4, 12, 1, 1, 2, 3, 2].map((people) => ({ amount: null, shows: letters(people) })))
  await before([1, 1, 1, 1, 1, 1, 1, 1, 1, 1].map((records) => ({ amount: eur('5.00'), shows: rows(records) })))
  expect(await seenOf({ amount: null, shows: letters(4000) })).toMatchObject([{ what: 'people', before: 10, highest: '12', half: '2' }])
  expect(await seenOf({ amount: eur('5.00'), shows: rows(1) })).toEqual([])
  expect(await seenOf({ amount: eur('50.00'), shows: rows(900) })).toMatchObject([{ what: 'amount', highest: '5.00' }, { what: 'records', highest: '1' }])
  expect(await seenOf({ amount: null })).toEqual([])
})

test('what another area has said yes to is nothing that is usual here', async () => {
  await before(amounts(...times(LEAST_BEFORE, '40.00')))
  const runId = await w.newRun('sales')
  const { approvalId } = await w.approvals.ask(refundRequest(w, runId, { scope: { areaId: 'sales', runId, caseId: 'case-1', releaseDigest: 'a'.repeat(64) }, askedBy: rule, excluded: [], amount: eur('12000.00') }))
  expect(await w.t.store.inArea('sales', async (tx) => (await getApproval(tx, approvalId))?.farAbove)).toEqual([])
})

test('amounts of zero, and amounts with many digits', async () => {
  await before(amounts(...times(LEAST_BEFORE, '0')))
  expect(await seenOf({ amount: eur('0.00') })).toEqual([])
  expect(await seenOf({ amount: eur('0.01') })).toMatchObject([{ highest: '0', half: '0' }])
  // where most are nothing, ten times what is usual is nothing too
  await before(amounts('12345678901234567890.123456'))
  expect(await seenOf({ amount: eur('12345678901234567890.123457') })).toEqual([])
  expect(await seenOf({ amount: eur('98765432109876543210.123456') })).toMatchObject([{ highest: '12345678901234567890.123456' }])
})

test('what takes an action back and what tries a draft say nothing, and the list has a mark for those that do', async () => {
  await before(amounts(...times(LEAST_BEFORE, '40.00')))
  expect(await seenOf({ amount: eur('12000.00'), requestKey: undoKey('refund/1') })).toEqual([])
  const [usual, far] = [await asked({ amount: eur('41.00') }), await asked({ amount: eur('12000.00') })]
  const list = await w.t.store.inArea('finance', (tx) => listInbox(tx, { personId: 'ada', who: ['role:finance-lead', 'finance-lead'], limit: 200 }))
  expect([usual, far].map(({ id }) => list.find((one) => one.id === id)?.isFarAbove)).toEqual([false, true])
})

test('two thousand before it are not more work than a thousand', async () => {
  const runId = await w.newRun()
  const a = await asked({ amount: eur('40.00') })
  await w.sql`update approvals set state = 'given', next_at = null, ended_at = created_at where id = ${a.id}`
  await w.sql.unsafe(`insert into approvals select (jsonb_populate_record(p, jsonb_build_object('id', 'many-' || n, 'run_id', '${runId}', 'request_key', 'many/' || n, 'digest', 'many-' || n, 'amount', (n % 50)::text, 'created_at', p.created_at - n * interval '1 minute'))).*
    from approvals p cross join generate_series(1, 2000) n where p.id = '${a.id}'`)
  const began = performance.now()
  expect(await seenOf({ amount: eur('12000.00') })).toMatchObject([{ before: 1000, highest: '49', half: '25' }])
  expect(performance.now() - began).toBeLessThan(2000)
})

test('whatever was there before, it says the same as a plain look at all of them', async () => {
  const random = randomFrom(20270102)
  const start = w.clock.at
  const workflows = ['refund', 'return']
  const runs = await Promise.all(workflows.map(async (workflow) => ({ workflow, id: await addTestRun(w.t.store, 'finance', { workflow }) })))
  const rules = [1, 2].map((n) => `random-${n}`)
  type Before = NewApproval & { isYes: boolean; workflow: string }
  const made = (n: number, at: number): Before => {
    const run = random.pick(runs)
    const size = () => random.pick([1, 2, 5, 40, 900])
    return {
      id: `random-${n}`, runId: run.id, workflow: run.workflow, requestKey: `random/${n}`, digest: `random-${n}`, rule: random.pick(rules), title: 'One of many', effect: random.pick(['final', 'final', 'compensated'] as const), role: random.pick(['role:a', 'role:b']), standIn: null,
      amount: random.below(4) === 0 ? null : { value: `${size()}.${random.pick(['00', '50'])}`, currency: random.pick(['EUR', 'EUR', 'EUR', 'USD']) }, people: random.below(2) === 0 ? null : size(), records: random.below(2) === 0 ? null : size(),
      request: { inline: {} }, peopleNeeded: 1, notBy: [], ownAllowed: null, wantedBy: [], retries: 0, isYes: random.below(4) > 0,
      askedAt: new Date(at), remindAt: new Date(at), deadlineAt: new Date(at), remindStandInAt: null, endsAt: new Date(at), lastStep: null, standInAskedAt: null,
    }
  }
  // over 120 days, so that a fourth of them is too old
  const rowsOf = Array.from({ length: 900 }, (_, n) => made(n, start - Math.floor((n / 900) * 120 * DAY) - 1))
  await w.t.store.inArea('finance', async (tx) => {
    for (const { isYes: _yes, workflow: _workflow, ...row } of rowsOf) await addApproval(tx, row)
  })
  for (const { id, isYes } of rowsOf) await w.sql`update approvals set state = ${isYes ? 'given' : 'refused'}, next_at = null, ended_at = created_at where id = ${id}`

  const plain = (one: Before): FarAbove[] => {
    const alike = rowsOf.filter((row) => row.isYes && row.rule === one.rule && row.role === one.role && row.effect === one.effect && row.workflow === one.workflow && start - row.askedAt.getTime() < 90 * DAY)
    const first = (of: readonly Before[]): string => `${new Date(Math.min(...of.map(({ askedAt }) => askedAt.getTime()))).toISOString().slice(0, 19)}Z`
    const told: FarAbove[] = []
    const look = (what: 'amount' | 'people' | 'records', now: string | null, of: readonly Before[], textOf: (row: Before) => string): void => {
      const sizes = of.map(textOf).sort((a, b) => Number(a) - Number(b))
      if (now === null || sizes.length < LEAST_BEFORE) return
      const [highest, half] = [sizes.at(-1)!, sizes[Math.ceil(sizes.length / 2) - 1]!]
      if (Number(now) > Number(highest) && (Number(now) >= 1.5 * Number(highest) || Number(now) >= 10 * Number(half))) told.push({ what, before: sizes.length, highest, half, since: first(of) })
    }
    look('amount', one.amount?.value ?? null, alike.filter(({ amount }) => amount !== null && amount.currency === one.amount?.currency), ({ amount }) => amount!.value)
    const withMoney = alike.filter(({ amount }) => amount !== null)
    if (one.amount && withMoney.length >= LEAST_BEFORE && withMoney.every(({ amount }) => amount!.currency !== one.amount!.currency)) told.push({ what: 'currency', before: withMoney.length, highest: [...new Set(withMoney.map(({ amount }) => amount!.currency))].sort().join(', '), half: null, since: first(withMoney) })
    look('people', one.people === null || one.people === undefined ? null : String(one.people), alike.filter(({ people }) => people !== null), ({ people }) => String(people))
    look('records', one.records === null || one.records === undefined ? null : String(one.records), alike.filter(({ records }) => records !== null), ({ records }) => String(records))
    return told
  }
  const seenKinds = new Set<string>()
  await w.t.store.inArea('finance', async (tx) => {
    for (let n = 0; n < 300; n++) {
      const one = made(10_000 + n, start)
      const [amount, people, records] = [one.amount && { value: random.pick([one.amount.value, '901.00', '1350.50', '20000.00']), currency: random.pick([one.amount.currency, one.amount.currency, 'CHF']) }, one.people ?? null, one.records ?? null].map((value) => (typeof value === 'number' ? random.pick([value, 950, 4000]) : value)) as [NewApproval['amount'], number | null, number | null]
      const asked = { ...one, amount, people, records }
      const said = await farAbove(tx, { ...asked, at: asked.askedAt, people, records })
      expect({ n, said }).toEqual({ n, said: plain(asked) })
      for (const { what } of said) seenKinds.add(what)
    }
  })
  expect([...seenKinds].sort()).toEqual(['amount', 'currency', 'people', 'records'])
}, 120_000)
