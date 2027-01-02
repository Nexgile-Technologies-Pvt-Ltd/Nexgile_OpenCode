/**
 * What somebody sees when there is more of it than one question to the database gives (#2215): the one that they ask about is never missing, and where the rest is not shown, the page says so.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { addStart } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { askApproval, openRun, unknownResult } from './inbox-things.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(60_000)
let t: TestInstallation
let program: Program
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start({ parts: () => [] }, t.settings(withFeatures('settings', 'connections')))
})
afterAll(() => t?.drop())

const MANY = 210
const AREA = '/api/v1/areas/finance'
const ask = async (caller: TestCaller, method: 'GET' | 'POST', path: string, body?: unknown) => {
  const answer = await call(program, caller, method, `${AREA}${path}`, body)
  expect([path, answer.status < 300, answer.body.error]).toEqual([path, true, undefined])
  return answer.body
}
const times = async <T>(count: number, work: (n: number) => Promise<T>): Promise<T[]> => {
  const all: T[] = []
  for (let n = 0; n < count; n += 10) all.push(...(await Promise.all(Array.from({ length: Math.min(10, count - n) }, (_, more) => work(n + more)))))
  return all
}

test('of very many small approvals that are alike, the one that is open is among those that are decided together, and the page says that there are more', async () => {
  const [role, mia] = ['clerk-of-many', await addPerson(program, 'Mia', { finance: ['approver', 'clerk-of-many'] })]
  const small = async (hours: number) => askApproval(program, { run: await openRun(program), role, hours, amount: { value: '20.00', currency: 'EUR' }, together: 'Small ones are alike.' })
  await times(MANY, () => small(5))
  const last = await small(40)
  const first = await ask(mia, 'GET', `/approvals/${last}/alike`)
  expect(first).toMatchObject({ reason: 'Small ones are alike.', more: true })
  expect([first.approvals.length, first.approvals[0].id]).toEqual([50, last])
  const ids = first.approvals.map(({ id }: { id: string }) => id)
  const { results } = await ask(mia, 'POST', '/approvals/decide-together', { approvals: ids, answer: 'yes' })
  expect([...new Set(results.map(({ outcome }: { outcome: string }) => outcome))]).toEqual(['taken'])
  // the next ones stand there now, until the last ones
  await t.owner`update approvals set state = 'over', ended_at = now(), next_at = null where role = ${role} and state = 'open' and id not in (select id from approvals where role = ${role} and state = 'open' order by id limit 3)`
  const [{ id: next }] = await t.owner<Array<{ id: string }>>`select id from approvals where role = ${role} and state = 'open' order by id desc limit 1`
  const rest = await ask(mia, 'GET', `/approvals/${next}/alike`)
  expect([rest.approvals.length, rest.more]).toEqual([3, false])
})

test('each of very many results that nobody knows says to which case it belongs', async () => {
  const olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  await times(MANY, async (n) => unknownResult(program, { run: await openRun(program, { caseKey: `INV-lost-${n}` }) }))
  const { results, total } = await ask(olga, 'GET', '/unknown-results')
  const cases = new Set(results.map(({ caseKey }: { caseKey: string | null }) => caseKey))
  expect([results.length, total, cases.size, cases.has(null)]).toEqual([200, MANY, 200, false])
  expect((await ask(olga, 'GET', '/inbox/count')).unknown).toBe(MANY)
  // what does not fit with what was said before comes first, and nothing counts twice
  const [{ id }] = await t.owner<Array<{ id: string }>>`select id from action_attempts where state = 'unknown' order by claimed_at desc limit 1`
  await t.owner`update action_attempts set contradiction = ${JSON.stringify({ kind: 'happened_after_all', at: new Date().toISOString() })}::text::jsonb where id = ${id}`
  const now = await ask(olga, 'GET', '/unknown-results')
  expect([now.results[0].id, now.results.length, now.total]).toEqual([id, 200, MANY])
})

test('somebody with very many runs hears of a stop that holds the oldest of them, and of one that holds its workflow', async () => {
  const [olga, emma] = [await addPerson(program, 'Olga', { finance: ['operator'] }), await addPerson(program, 'Emma', { finance: ['employee'] })]
  const start = async () => {
    const runId = await openRun(program)
    await program.runtime.store.inArea('finance', (tx) => addStart(tx, { runId, triggerId: null, forPerson: emma.id, accessKey: null, content: null, at: new Date(), waits: false }))
    return runId
  }
  const oldest = await start()
  await t.owner`update runs set created_at = created_at - interval '1 day', workflow = 'of-the-oldest' where id = ${oldest}`
  const other = await openRun(program)
  await times(MANY, start)
  for (const [covers, id] of [['run', oldest], ['run', other], ['workflow', 'of-the-oldest'], ['workflow', 'of-nobody'], ['tool', 'book-refund']]) await ask(olga, 'POST', '/stops', { covers, id, form: 'pause', reason: 'For a test' })
  const { stops } = await ask(emma, 'GET', '/stops')
  expect(stops.map(({ covers, id }: { covers: string; id: string }) => [covers, id])).toEqual([['run', oldest], ['workflow', 'of-the-oldest']])
})

test('a secret says the name of the key that renewed it, also when very many keys were made since', async () => {
  const [ada, pipeline] = [await addPerson(program, 'Ada', { finance: ['administrator'] }), await addKey(program, 'finance', 'administrator', { name: 'The pipeline' })]
  await ask(pipeline, 'POST', '/secrets', { name: 'of-the-pipeline', title: 'Of the pipeline', value: 'a-value-of-a-test', reason: 'For a test' })
  const { secrets } = await ask(ada, 'GET', '/secrets')
  expect(JSON.stringify(secrets)).toContain('The pipeline')
  await t.owner`insert into access_keys select (jsonb_populate_record(k, jsonb_build_object('id', 'key-many-' || n, 'key_hash', md5(n::text) || md5(n::text), 'created_at', k.created_at + interval '1 minute'))).* from access_keys k, generate_series(1, 600) n where k.id = ${pipeline.id}`
  expect(JSON.stringify((await ask(ada, 'GET', '/secrets')).secrets)).toContain('The pipeline')
})
