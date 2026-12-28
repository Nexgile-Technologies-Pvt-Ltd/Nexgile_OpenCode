/**
 * How long a workflow needs to read and to change what it keeps between its runs (MEM-4), and how long the page of an operator needs:
 *
 *   TEST_DATABASE_URL=postgres://… bun run scripts/measure-kept-values.ts [entries of the long list]
 *
 * It fills a long list, and a number for each of 99,000 customers. It prints the time of 1,000 steps of each kind, one after the other, and of 50 calls for the page.
 */
import { StoredKeptValues, type KeptDeed, type OneKept } from '@nexgile/agent-runtime/kept-values'
import { addTestRun } from '@nexgile/agent-runtime/store/testing'
import { addPerson, call } from '../src/__tests__/callers.ts'
import { activeLetters, keep } from '../src/__tests__/letters.ts'
import { createInstallation, withFeatures } from '../src/__tests__/test-program.ts'

const STEPS = 1_000
const CUSTOMERS = 98_000
const DAY_MS = 86_400_000
const million = Number(process.argv[2] ?? 1_000_000)
const quantile = (times: readonly number[], share: number): number => times.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(times.length * share) - 1)] ?? 0
const say = (what: string, times: readonly number[]): void => console.log(`${what}: half in ${quantile(times, 0.5).toFixed(1)} ms, 99 of 100 in ${quantile(times, 0.99).toFixed(1)} ms`)

const t = await createInstallation(withFeatures('memory'))
try {
  const program = await t.start({ parts: () => [] })
  const ann = await addPerson(program, 'Ann', { finance: ['operator'] })
  await activeLetters(program)
  await Promise.all(Array.from({ length: 10 }, async (_, worker) => {
    for (let n = worker; n < 1_000; n += 10) await keep(program, 'letters-of-customer', n, { key: `C-${n}` })
  }))
  await keep(program, 'seen', ['the first one'])
  // made in the database, because a million steps would need an hour
  await t.owner`insert into kept_entries (area_id, value_id, digest, until)
    select area_id, id, md5(n::text), now() + interval '30 days' from kept_values, generate_series(1, ${million - STEPS * 2}::int) as n where name = 'seen'`
  await t.owner`update kept_values set entries = ${million - STEPS * 2} where name = 'seen'`
  await t.owner`insert into kept_values (area_id, id, package, workflow, name, key, value, changed_at, until)
    select 'finance', 'made-' || n, 'letters', 'one-letter', 'letters-of-customer', 'M-' || n, '1', now() - interval '1 day', now() + interval '30 days' from generate_series(1, ${CUSTOMERS}::int) as n`
  await t.owner`analyze kept_entries, kept_values`

  const { store, clock, settings } = program.runtime
  const runId = await addTestRun(store, 'finance')
  const [{ case_id: caseId }] = await t.owner`select case_id from runs where id = ${runId}` as unknown as [{ case_id: string }]
  const kept = new StoredKeptValues({ store, clock, content: program.runtime.content, keys: settings.encryptionKeys })
  const place = { scope: { areaId: 'finance', caseId, runId, releaseDigest: 'none' }, package: 'letters', startedAt: clock.now().toISOString() }
  let count = 0
  const steps = async (what: string, workflow: string, oneOf: (n: number) => OneKept, deedOf: (n: number) => Pick<KeptDeed, 'way' | 'value'>) => {
    const times: number[] = []
    for (let n = 0; n < STEPS; n++) {
      const from = performance.now()
      const result = await kept.change({ ...place, workflow }, oneOf(n), { ...deedOf(n), keepMs: DAY_MS, requestKey: `step-${++count}`, observationIds: [], personalReads: [] })
      times.push(performance.now() - from)
      if ('refused' in result) throw new Error(result.says)
    }
    say(what, times)
  }
  const number = (n: number): OneKept => ({ name: 'letters-of-customer', is: { schema: { type: 'integer' }, begin: 0, keep: '365d' }, key: `C-${n}` })
  const seen = (): OneKept => ({ name: 'seen', is: { entries: { type: 'string', maxLength: 200 }, keep: '90d' }, key: null })
  await steps('look at a number', 'one-letter', number, () => ({ way: 'look', value: true }))
  await steps('add to a number', 'one-letter', number, () => ({ way: 'add', value: 1 }))
  await steps('begin a number for a new customer', 'one-letter', (n) => ({ ...number(n), key: `new ${n}` }), () => ({ way: 'add', value: 1 }))
  const long = `of ${million.toLocaleString('en')} entries`
  await steps(`look into a long list ${long}`, 'letters-of-a-day', seen, (n) => ({ way: 'look', value: `new ${n}` }))
  await steps(`put into a long list ${long}`, 'letters-of-a-day', seen, (n) => ({ way: 'put', value: `new ${n}` }))

  for (const [what, query] of [['the first page of 100,000 values', ''], ['the number of one customer', '?search=C-77']] as const) {
    const times: number[] = []
    for (let n = 0; n < 50; n++) {
      const from = performance.now()
      const { status } = await call(program, ann, 'GET', `/api/v1/areas/finance/kept${query}`)
      times.push(performance.now() - from)
      if (status !== 200) throw new Error(`The page answers ${status}`)
    }
    say(what, times)
  }
} finally {
  await t.drop()
}
process.exit(0)
