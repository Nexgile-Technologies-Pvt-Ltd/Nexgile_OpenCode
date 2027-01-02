/** From a number in the other system back to the run: what PostgreSQL takes out of an action, and when it goes again (0286_action_numbers). */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { addAttempt, destroyCaseKey, endAttempt, findRuns, forgetCase, forgetRuns, markAttemptSent, migrateStore, putArea, searchRuns, type AreaTx, type AttemptRow } from '../index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

let t: TestStore
let owner: SQL
let releaseId: string
const at = new Date('2027-01-01T10:00:00Z')
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  releaseId = await addTestRelease(t.store, 'finance')
}, 120_000)
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

const numbersOf = async (key: readonly string[], output: unknown = null): Promise<string[]> => {
  const rows = (await owner`select n from numbers_of(${JSON.stringify(key)}::text::jsonb, ${output === null ? null : JSON.stringify(output)}::text::jsonb) n`) as Array<{ n: string }>
  return rows.map(({ n }) => n)
}
const toFind = async (text: string): Promise<string> => ((await owner`select number_to_find(${text}) as n`) as [{ n: string }])[0].n

describe('what of an action somebody can have in hand', () => {
  test.each<[string, readonly string[], unknown, string[]]>([
    ['the number of a booking', ['A-1'], { receipt: 'R-A-1' }, ['a-1', 'r-a-1']],
    ['the number that our system and theirs share stands once', ['4711'], { orderNumber: 4711, id: '4711' }, ['4711']],
    ['small numbers, when the field says that it is one', ['x'], { id: 7, invoiceNo: 12, rechnungsnummer: '15', ticket: '8', order_id: 9, orderIds: [21, 22] }, ['12', '15', '21', '22', '7', '8', '9']],
    ['no amounts, days, times and counts', ['EUR', '2026-12', '2026-12-31', '120.50'], { amount: 1200000, amountCents: 99000000, total: '120000', createdAt: 1767300000000, paidOn: '20261231', at: '2026-12-31T10:00:00Z', items: 1234567, page_size: 1000000, price: '1.200,50' }, ['1234567']],
    ['no state, no sentence, no yes', ['refund'], { status: 'booked', message: 'Booked as number 4711 today', ok: true, note: null }, []],
    ['nothing of a person and nothing secret', ['ann.4@contoso.test', '+49'], { email: 'ann.4@contoso.test', phone: '+49301234567', mobilePhones: ['0171555123'], iban: 'DE02120300000000202051', access_token: 'abc123def', eTag: 'W/"123456"', password: 'geheim1' }, ['+49']],
    ['the number of a mail is one', ['<c3f1@mail.contoso.test>'], { messageId: '<d4@mail.contoso.test>' }, ['<c3f1@mail.contoso.test>', '<d4@mail.contoso.test>']],
    ['the address of a record', ['x'], { url: 'https://git.contoso.test/shop/issues/12' }, ['https://git.contoso.test/shop/issues/12']],
    ['one level deeper, also in a list', ['x'], { invoice: { number: 'RE-9', customer: { id: 'C-3' } }, lines: [{ id: 'L-1' }, { id: 'L-2' }] }, ['l-1', 'l-2', 're-9']],
    ['a list of records', ['x'], [{ number: 'INC0012' }, { number: 'INC0013' }], ['inc0012', 'inc0013']],
    ['an answer that is only the number', ['x'], 'SO-88', ['so-88']],
    ['a sentence as the answer', ['x'], 'Done in 3 steps', []],
    ['a key that is a list or a group', ['["A-1","A-2"]', '{"no":"B-3","part":4}', 'sha256:0123abc', '[name 1 kfzqt]', '[x'], null, ['4', 'a-1', 'a-2', 'b-3']],
    ['a key field with a blank', ['INV 2026 17'], { number: 'RE 12' }, ['inv 2026 17']],
    ['names of fields that end like one and are none', ['x'], { paid: 'ok2', valid: 120, amountPaid: 12, prepaid: 3, void: 5, model: 2 }, ['ok2']],
  ])('%s', async (_, key, output, numbers) => {
    expect((await numbersOf(key, output)).sort()).toEqual([...numbers].sort())
  })

  // PostgreSQL plans the first uses in a connection with the value itself, so each of these is the first one of its connection
  test.each<[string, string[]]>([['[iban 1 kfzqt]', []], ['[x', []], ['{"broken', []], ['[EXT] Order 4711', ['[ext] order 4711']], ['["A-1"]', ['a-1']], ['{"no":7}', ['7']]])('a key field that begins with a bracket, asked about first: %s', async (key, numbers) => {
    const fresh = new SQL(t.ownerUrl, { max: 1 })
    try {
      for (const mode of ['auto', 'force_custom_plan', 'force_generic_plan']) {
        await fresh.unsafe(`set plan_cache_mode = ${mode}`)
        expect([mode, ((await fresh`select n from numbers_of(${JSON.stringify([key])}::text::jsonb, null) n`) as Array<{ n: string }>).map(({ n }) => n)]).toEqual([mode, numbers])
      }
    } finally {
      await fresh.close()
    }
  })

  test('of very many the first ones, and the key always', async () => {
    const many = await numbersOf(['A-1'], { lines: Array.from({ length: 3000 }, (_, i) => ({ id: `L-${i}` })), number: 'RE-1' })
    expect(many).toHaveLength(30)
    expect(many.slice(0, 2)).toEqual(['a-1', 're-1'])
    // the order itself before its lines, whatever its field is called
    expect((await numbersOf(['A-1'], { lines: Array.from({ length: 3000 }, (_, i) => ({ id: `L-${i}` })), theOrder: { no: 'SO-9' } })).slice(0, 2)).toEqual(['a-1', 'so-9'])
  })

  test('texts that no number has, and values that break other programs', async () => {
    expect(await numbersOf(['x'], { id: 'x'.repeat(199) + '1', key: 'y'.repeat(200) + '1' })).toEqual([`${'x'.repeat(199)}1`])
    expect(await numbersOf([], { id: '', number: ' ', no: '٤٢', ref: "'; drop table runs; --1" })).toEqual([])
    expect(await numbersOf(['{"broken'], [])).toEqual([])
    expect(await numbersOf(['7'], { constructor: 'A1B', '': 'C2D' })).toEqual(['7', 'c2d', 'a1b'])
  })
})

test('one spelling for what is kept and for what somebody types', async () => {
  for (const [typed, kept] of [['r-a-1 ', 'R-A-1'], ['#4711', '4711'], ['0000004711', '4711'], ['４７１１', '4711'], ['R\u200b-A-1', 'r-a-1'], ['INV\u00a02026  17', 'inv 2026 17'], ['000', '0']] as const) expect(await toFind(typed)).toBe(await toFind(kept))
  // zeros in front belong to a number with other signs in it
  expect(await toFind('0047-11')).toBe('0047-11')
  expect(await toFind('#A-1')).toBe('#a-1')
})

describe('an action', () => {
  const inFinance = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => t.store.inArea('finance', work)
  const find = (text: string, area = 'finance'): Promise<string[]> => t.store.inArea(area, (tx) => searchRuns(tx, { text }))
  const findByMore = async (text: string): Promise<string[]> => (await inFinance((tx) => findRuns(tx, { text, limit: 50 })))
  const keptOf = async (id: string): Promise<string[]> => ((await owner`select number from action_numbers where attempt_id = ${id} order by number`) as Array<{ number: string }>).map(({ number }) => number)
  let count = 0
  /** An action of a run of its own, that was called. */
  async function action(key: string): Promise<{ runId: string; caseId: string; attempt: AttemptRow }> {
    const runId = await addTestRun(t.store, 'finance', { releaseId, at })
    const [{ case_id: caseId }] = (await owner`select case_id from runs where id = ${runId}`) as [{ case_id: string }]
    const id = Bun.randomUUIDv7()
    const digest = `${String(++count).padStart(8, '0')}${'ab12'.repeat(14)}`
    const attempt = await inFinance(async (tx) => {
      await addAttempt(tx, { id, runId, caseId, releaseDigest: 'x', requestKey: 'pay/1', action: 'book-refund', key: digest, keyFields: [key], input: { inline: { orderId: key } }, inputDigest: 'x', keyIsSent: true, at })
      return markAttemptSent(tx, id, { at, answerBy: at, lateMs: 0 })
    })
    return { runId, caseId, attempt: attempt! }
  }
  const done = (attempt: AttemptRow, output: unknown) => inFinance((tx) => endAttempt(tx, attempt, { state: 'done', settledBy: 'answer', output: { inline: output as never }, at, lookAt: null }))

  test('is found by its key as soon as it is taken, and by the number of the system when that has answered', async () => {
    const { runId, attempt } = await action('A-1')
    for (const text of ['A-1', ' a-1', attempt.id, `nxg-${attempt.key.slice(0, 40)}`]) expect([text, await find(text), await findByMore(text)]).toEqual([text, [runId], [runId]])
    expect(await find('R-A-1')).toEqual([])
    await done(attempt, { receipt: 'R-A-1', amount: '120.50' })
    for (const text of ['R-A-1', 'r-a-1', 'A-1', runId]) expect([text, await find(text), await findByMore(text)]).toEqual([text, [runId], [runId]])
    for (const text of ['R-A', '120.50', 'nxg-', attempt.id.slice(0, 20), '%']) expect([text, await find(text)]).toEqual([text, []])
    expect(await find('R-A-1', 'sales')).toEqual([])
    expect(await find(attempt.id, 'sales')).toEqual([])
  })

  test('two actions of two runs at the same record are both found, the newest first', async () => {
    const first = await action('0000004711')
    const second = await action('4711')
    await done(second.attempt, { id: 4711 })
    for (const text of ['4711', '#4711', '04711']) expect(await find(text)).toEqual([second.runId, first.runId])
  })

  test('that failed is found by its key too: somebody asks why nothing came', async () => {
    const { runId, attempt } = await action('A-3')
    await inFinance((tx) => endAttempt(tx, attempt, { state: 'failed', settledBy: 'answer', problem: { code: 'refused', message: 'No.' }, at, lookAt: null }))
    expect(await find('A-3')).toEqual([runId])
  })

  test('its numbers go with its values, whichever way they are deleted, and nothing finds the run by them any more', async () => {
    const [gone, both, other] = [await action('A-41'), await action('A-42'), await action('A-43')]
    for (const { attempt } of [gone, both, other]) await done(attempt, { receipt: `R-${attempt.keyFields[0]}` })
    await owner`update runs set state = 'done', ended_at = ${at} where id in (${gone.runId}, ${both.runId})`
    expect(await keptOf(gone.attempt.id)).toHaveLength(3)
    await inFinance((tx) => forgetCase(tx, gone.caseId))
    await inFinance((tx) => forgetRuns(tx, both.caseId, [both.runId]))
    for (const { attempt } of [gone, both]) {
      expect(await keptOf(attempt.id)).toEqual([])
      expect([await find(attempt.keyFields[0]!), await find(`R-${attempt.keyFields[0]}`), await find(`nxg-${attempt.key.slice(0, 40)}`)]).toEqual([[], [], []])
    }
    // the number of the attempt says nothing of anybody, and its run still stands in the list
    expect(await find(gone.attempt.id)).toEqual([gone.runId])
    expect(await keptOf(other.attempt.id)).toEqual(['a-43', 'nxg-' + other.attempt.key.slice(0, 40), 'r-a-43'])
    // as does the whole row with the record
    await owner`delete from action_attempts where id = ${other.attempt.id}`
    expect(await keptOf(other.attempt.id)).toEqual([])
  })

  test('from before is found too: those that are over by the migration, and an open one at its end', async () => {
    const [over, open, gone] = [await action('B-1'), await action('B-2'), await action('B-3')]
    for (const { attempt } of [over, gone]) await done(attempt, { receipt: `R-${attempt.keyFields[0]}` })
    await owner`update runs set state = 'done', ended_at = ${at} where id = ${gone.runId}`
    await inFinance((tx) => forgetCase(tx, gone.caseId))
    const all = (await owner`select * from action_numbers order by number, attempt_id`) as unknown[]
    await owner`delete from action_numbers`
    const again = readFileSync(`${import.meta.dir}/../../../migrations/0287_numbers_of_actions_before.sql`, 'utf8')
    for (let i = 0; i < 2; i++) await owner.begin((tx) => tx.unsafe(again))
    expect(await keptOf(over.attempt.id)).toEqual(['b-1', `nxg-${over.attempt.key.slice(0, 40)}`, 'r-b-1'])
    expect([await keptOf(open.attempt.id), await keptOf(gone.attempt.id)]).toEqual([[], []])
    await done(open.attempt, { receipt: 'R-B-2' })
    expect(await keptOf(open.attempt.id)).toEqual(['b-2', `nxg-${open.attempt.key.slice(0, 40)}`, 'r-b-2'])
    expect(all.length).toBeGreaterThan(10)
  })

  test('whose key begins with a bracket is taken like every other, and does not stop the update of a database from before', async () => {
    const [hidden, subject] = [await action('[iban 1 kfzqt]'), await action('[EXT] Order 4711')]
    for (const { attempt } of [hidden, subject]) await done(attempt, { receipt: `R-${attempt.id}` })
    const kept = [await keptOf(hidden.attempt.id), await keptOf(subject.attempt.id)]
    expect(kept).toEqual([[`nxg-${hidden.attempt.key.slice(0, 40)}`, `r-${hidden.attempt.id}`], ['[ext] order 4711', `nxg-${subject.attempt.key.slice(0, 40)}`, `r-${subject.attempt.id}`]].map((all) => all.sort()))
    // as it was before the two migrations, with the function of that day
    const first = readFileSync(`${import.meta.dir}/../../../migrations/0286_action_numbers.sql`, 'utf8')
    await owner.unsafe(first.slice(first.indexOf('create function numbers_of'), first.indexOf('create table action_numbers')).replace('create function', 'create or replace function'))
    await owner`delete from action_numbers`
    await owner`delete from schema_migrations where id in (287, 305)`
    expect(await migrateStore({ url: t.ownerUrl, version: 'x' })).toEqual(['0287_numbers_of_actions_before.sql', '0305_keys_in_brackets.sql'])
    expect([await keptOf(hidden.attempt.id), await keptOf(subject.attempt.id)]).toEqual([kept[0]!, kept[1]!.filter((n) => !n.startsWith('['))])
  })
})
