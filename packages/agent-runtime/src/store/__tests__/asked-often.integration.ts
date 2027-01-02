/** What people are asked, counted for each rule: how often they say yes and no, and what a limit of 50 euros would take away. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { addApproval, addDecision, type AskedRule, askedOften, type NewApproval, putArea } from '../index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../testing/index.ts'
import { randomFrom } from '../../testing/random.ts'

const DAY = 86_400_000
const TO = new Date('2027-01-02T12:00:00Z')
const FROM = new Date(TO.getTime() - 90 * DAY)
let t: TestStore
let owner: SQL
const releases: Record<string, string> = {}
const runs: Record<string, string> = {}
beforeAll(async () => {
  t = await createTestStore({ connections: 4, acquireTimeoutMs: 60_000 })
  owner = new SQL(t.ownerUrl, { max: 2 })
  await t.store.asAdministrator((tx) => putArea(tx, { id: 'random', name: 'Random', timeZone: 'Europe/Berlin', at: TO }))
  await owner`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values ('person-1', 'https://id.example.com', 'person-1', 'ada@acme.test', 'Ada', now(), now())`
  for (const area of ['finance', 'sales', 'random']) {
    releases[area] = await addTestRelease(t.store, area)
    for (const workflow of ['refund', 'return', 'test']) runs[`${area}/${workflow}`] = await addTestRun(t.store, area, { releaseId: releases[area]!, workflow })
    await owner`update runs set is_test = true where id = ${runs[`${area}/test`]!}`
  }
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

type State = 'open' | 'given' | 'used' | 'refused' | 'over' | 'withdrawn'
interface Row {
  rule: string
  workflow: string
  state: State
  value: string | null
  currency: string
  at: Date
  isWanted: boolean
  more?: Partial<NewApproval>
}
let number = 0
async function add(area: string, rows: readonly Row[]): Promise<void> {
  const made = rows.map((row) => ({ ...row, id: `a-${++number}` }))
  await t.store.inArea(area, async (tx) => {
    for (const { id, rule, workflow, value, currency, at, more } of made) {
      await addApproval(tx, {
        id, runId: runs[`${area}/${workflow}`]!, requestKey: id, digest: id, rule, title: 'Pay back', effect: 'final', amount: value === null ? null : { value, currency }, request: { inline: {} }, role: 'role:lead', standIn: null, peopleNeeded: 1,
        notBy: [], ownAllowed: null, wantedBy: [], retries: 0, askedAt: at, remindAt: at, deadlineAt: at, remindStandInAt: null, endsAt: at, lastStep: null, standInAskedAt: null, ...more,
      })
    }
  })
  for (const { id, state, isWanted } of made) {
    if (state !== 'open') await owner`update approvals set state = ${state}, next_at = null, ended_at = created_at, used_by = ${state === 'used' ? 'refund/1' : null} where id = ${id}`
    if (state === 'refused') {
      await t.store.inArea(area, (tx) => addDecision(tx, { id, approvalId: id, person: 'person-1', answer: 'no', reason: 'No', wanted: isWanted ? { amount: '1' } : null, role: 'role:lead', ownReason: null, saw: '', seenDigest: '', asStandIn: false, at: TO }))
    }
  }
}
const row = (value: string | null, state: State = 'used', change: Partial<Row> = {}): Row => ({ rule: 'action:refund', workflow: 'refund', state, value, currency: 'EUR', at: new Date(TO.getTime() - DAY), isWanted: false, ...change })
const read = (area: string) => t.store.inArea(area, (tx) => askedOften(tx, { from: FROM, to: TO }))

test('a rule that asks for each refund: what is below 50 euros, and that nobody has said no to any of those', async () => {
  await add('finance', [
    ...['0', '7.50', '10', '10.01', '48.05', '50.00', '49.99'].map((value) => row(value)), row('50.01', 'refused', { isWanted: true }), row('900.00', 'refused'), row('12000.00', 'given'), row('3', 'over'), row('4', 'withdrawn'), row('5', 'open'),
    row('7', 'used', { currency: 'USD' }), row(null, 'used', { rule: 'content-check' }),
    // none of these is the work of somebody who decides about it
    row('1', 'used', { workflow: 'test' }), row('1', 'used', { more: { role: 'try:tester' } }), row('1', 'used', { more: { requestKey: 'undo:attempt-1' } }), row('1', 'used', { at: new Date(FROM.getTime() - 1) }), row('1', 'used', { at: TO }),
  ])
  const money = (upTo: string, decided: number, no: number) => ({ upTo, decided, no })
  const common = { package: 'refunds', workflow: 'refund', release: expect.any(String) }
  expect(await read('finance')).toEqual({
    counted: 16,
    rules: [
      {
        ...common, rule: 'action:refund', asked: 14, yes: 9, no: 2, wanted: 1, nobody: 1, withdrawn: 1, waiting: 1,
        amounts: [
          { currency: 'EUR', steps: [money('0', 1, 0), money('10', 3, 0), money('20', 4, 0), money('50', 7, 0), money('100', 8, 1), money('1000', 9, 2), money('20000', 10, 2)] },
          { currency: 'USD', steps: [money('10', 1, 0)] },
        ],
      },
      { ...common, rule: 'content-check', asked: 1, yes: 1, no: 0, wanted: 0, nobody: 0, withdrawn: 0, waiting: 0, amounts: [] },
    ],
  })
  expect(await read('sales')).toEqual({ counted: 0, rules: [] })
})

test('whatever was asked, the numbers are those of a plain count', async () => {
  const random = randomFrom(20270102)
  const rows = Array.from({ length: 1500 }, (): Row => ({
    rule: random.pick(['action:refund', 'action:letter', 'content-check']), workflow: random.pick(['refund', 'refund', 'return', 'test']), state: random.pick(['open', 'given', 'used', 'used', 'refused', 'over', 'withdrawn'] as const),
    value: random.below(4) === 0 ? null : random.pick(['0', '0.01', '0.10', '0.11', '1', '1.00', '1.01', '2', '4.99', '5', '5.000001', '9.99', '10', '99.99', '100', '100.01', '999', '12345.67', '20000', '99999999999.99']), currency: random.pick(['EUR', 'EUR', 'CHF']),
    at: new Date(TO.getTime() - random.below(100) * DAY - 1), isWanted: random.below(2) === 0,
  }))
  await add('random', rows)
  const counted = rows.filter(({ at, workflow }) => at >= FROM && workflow !== 'test')
  const grid = [0, ...Array.from({ length: 14 }, (_, n) => [1, 2, 5].map((part) => Number(`${part}e${n - 2}`))).flat()]
  const groups = Map.groupBy(counted, ({ workflow, rule }) => `${workflow} ${rule}`)
  const expected = [...groups].map(([key, of]): Omit<AskedRule, 'release'> => {
    const [workflow, rule] = key.split(' ') as [string, string]
    const count = (...states: State[]) => of.filter(({ state }) => states.includes(state)).length
    const decided = Map.groupBy(of.filter(({ value, state }) => value !== null && ['given', 'used', 'refused'].includes(state)), ({ currency }) => currency)
    const amounts = [...decided].toSorted(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b)).map(([currency, all]) => ({
      currency,
      steps: grid.filter((upTo, at) => all.some(({ value }) => Number(value) <= upTo && Number(value) > (grid[at - 1] ?? -1))).map((upTo) => {
        const below = all.filter(({ value }) => Number(value) <= upTo)
        return { upTo: String(upTo), decided: below.length, no: below.filter(({ state }) => state === 'refused').length }
      }),
    }))
    return { package: 'refunds', workflow, rule, asked: of.length, yes: count('given', 'used'), no: count('refused'), wanted: of.filter(({ state, isWanted }) => state === 'refused' && isWanted).length, nobody: count('over'), withdrawn: count('withdrawn'), waiting: count('open'), amounts }
  })
  const found = await read('random')
  expect(found.counted).toBe(rows.filter(({ at }) => at >= FROM).length)
  expect(found.rules.map(({ release: _release, ...rule }) => rule)).toEqual(expected.toSorted((a, b) => b.asked - a.asked || a.workflow.localeCompare(b.workflow) || a.rule.localeCompare(b.rule)))
}, 120_000)
