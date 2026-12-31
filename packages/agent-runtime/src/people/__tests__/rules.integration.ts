import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import type { RunEvent } from '../../contracts/index.ts'
import { StoredRunRecord } from '../../record/index.ts'
import { addRuleFinds, getRelease, getRun, listFoundByRules, listTroubles } from '../../store/index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { RULE_TROUBLE, tellOfNotLetIn, tellsOfRules } from '../rules.ts'

/** What the rules found is told where it is written down: once, and with the event or not at all (GRD-4). */
let t: TestStore
let record: StoredRunRecord
let release: string
let digest: string
const START = new Date('2026-12-31T08:00:00Z')
const clock = { at: START, now: () => clock.at, advance: (ms: number) => void (clock.at = new Date(clock.at.getTime() + ms)) }
const KEYS = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }
beforeAll(async () => {
  t = await createTestStore()
  release = await addTestRelease(t.store, 'finance')
  digest = (await t.store.inArea('finance', (tx) => getRelease(tx, release)))!.digest
  record = new StoredRunRecord({ store: t.store, clock, keys: KEYS, tell: tellsOfRules })
}, 60_000)
afterAll(() => t?.drop())

type Checked = Extract<RunEvent, { type: 'content.checked' }>
const said = (says: 'note' | 'warn' | 'ask' | 'refuse', severity: 'low' | 'medium' | 'high' | 'critical', question: string | null = 'promises-return', name = 'Promises a return'): NonNullable<Checked['checks']>[number] =>
  ({ check: name, says, reason: 'It promises.', judged: { question, rule: 'The text promises a return.', sets: ['fca'], severity, sentence: 'You cannot lose with it.', words: null, path: '' } }) as never
const checked = (checks: Checked['checks']): RunEvent => ({ type: 'content.checked', v: 1, step: null, requestKey: null, place: 'input', verdict: 'pass', found: [], marks: [], gaps: [], raisesApproval: false, checks }) as RunEvent
const runOf = (): Promise<string> => addTestRun(t.store, 'finance', { releaseId: release, at: clock.now() })
const write = async (run: string, key: string, event: RunEvent): Promise<void> => void (await record.append({ scope: { areaId: 'finance', runId: run, releaseDigest: digest, caseId: (await t.store.inArea('finance', (tx) => getRun(tx, run)))!.caseId }, eventKey: key, actor: { kind: 'system' } as never, event }))
const found = (more: object = {}) => t.store.inArea('finance', (tx) => listFoundByRules(tx, { from: new Date(0), to: clock.now(), ...more }))
const problems = (more: object = {}) => t.store.inArea('finance', (tx) => listTroubles(tx, more))

describe('what the rules of an area found', () => {
  test('stands with its run once, however often the same event is written, and never with a word of the text', async () => {
    const run = await runOf()
    for (let time = 0; time < 3; time++) await write(run, 'one', checked([said('warn', 'high')]))
    expect(await found()).toEqual([{ what: 'rule', rule: 'promises-return', severity: 'high', follows: 'warn', times: 1, runs: 1, notLetIn: 0, firstAt: START, lastAt: START, lastRun: run }])
    const [problem] = await problems()
    expect(problem).toMatchObject({ code: RULE_TROUBLE, about: { what: 'rule', rule: 'promises-return' }, severity: 'high', times: 1 })
    expect(problem!.message).toBe('A text in a run is against the rule "Promises a return". It went on. Look at the text there, and at the rule when it is wrong.')
    expect(JSON.stringify([await found(), problem])).not.toContain('cannot lose')
  })

  test('is counted for each rule, with the worst severity and the strictest word, and each problem is one line for its rule', async () => {
    clock.advance(60_000)
    const run = await runOf()
    await write(run, 'one', checked([said('note', 'low'), said('refuse', 'critical', null, 'No discount above 10 percent')]))
    clock.advance(60_000)
    await write(run, 'two', checked([said('ask', 'medium')]))
    const [first, second, ...rest] = await found()
    expect(rest).toEqual([])
    expect(first).toMatchObject({ rule: 'No discount above 10 percent', severity: 'critical', follows: 'refuse', times: 1, runs: 1, lastRun: run })
    expect(second).toMatchObject({ rule: 'promises-return', severity: 'high', follows: 'ask', times: 3, runs: 2, lastRun: run })
    // what is only noted is in the list, and is no problem
    expect((await problems()).map(({ about, times, severity }) => [about.rule, times, severity])).toEqual([['promises-return', 2, 'high'], ['No discount above 10 percent', 1, 'critical']])
    expect((await problems({ by: 'severity' })).map(({ about }) => about.rule)).toEqual(['No discount above 10 percent', 'promises-return'])
    expect((await problems({ severities: ['critical', 'low'] })).map(({ about }) => about.rule)).toEqual(['No discount above 10 percent'])
  })

  test('can be asked for by severity, by package, and by the most first', async () => {
    expect((await found({ severities: ['critical'] })).map(({ rule }) => rule)).toEqual(['No discount above 10 percent'])
    expect((await found({ by: 'most' })).map(({ rule }) => rule)).toEqual(['promises-return', 'No discount above 10 percent'])
    expect((await found({ by: 'newest' })).map(({ rule }) => rule)).toEqual(['promises-return', 'No discount above 10 percent'])
    expect(await found({ package: 'another' })).toEqual([])
    expect(await found({ to: new Date(START.getTime() - 1) })).toEqual([])
    expect(await t.store.inArea('sales', (tx) => listFoundByRules(tx, { from: new Date(0), to: clock.now() }))).toEqual([])
  })

  test('counts a text that was not let in without a run, five minutes together, and tells it on the page Problems', async () => {
    const note = { verdict: 'refuse' as const, found: [], marks: [], raisesApproval: false, checks: [said('refuse', 'critical', 'asks-card-data', 'Asks for a card number in a message')] }
    const refuse = (at: object) => t.store.inArea('finance', (tx) => tellOfNotLetIn(tx, at as never, note as never, clock.now()))
    await refuse({ start: 'refund', package: 'refunds' })
    await refuse({ start: 'refund', package: 'refunds' })
    await refuse({ agent: 'clerk', package: null })
    clock.advance(6 * 60_000)
    await refuse({ start: 'refund', package: 'refunds' })
    expect((await found()).find(({ rule }) => rule === 'asks-card-data')).toMatchObject({ times: 4, runs: 0, notLetIn: 4, lastRun: null, follows: 'refuse' })
    expect((await found({ agent: 'clerk' })).map(({ rule, notLetIn }) => [rule, notLetIn])).toEqual([['asks-card-data', 1]])
    const problem = (await problems()).find(({ about }) => about.rule === 'asks-card-data')!
    expect([problem.times, problem.message]).toEqual([4, 'A text sent to the start "refund" is against the rule "Asks for a card number in a message". It did not go on. Look at the text there, and at the rule when it is wrong.'])
  })

  test('of a test, a try and a text in which nothing was found nobody is told', async () => {
    const before = [await found(), await problems()]
    const run = await runOf()
    const owner = new SQL(t.ownerUrl, { max: 1 })
    await owner`update runs set is_test = true where id = ${run}`
    await owner.close()
    await t.store.inArea('finance', (tx) => addRuleFinds(tx, { run }, [{ what: 'rule', rule: 'names-price', severity: 'high', follows: 'warn', count: 1 }], clock.now()))
    await write(await runOf(), 'one', checked([]))
    expect([await found(), await problems()]).toEqual(before)
  })
})
