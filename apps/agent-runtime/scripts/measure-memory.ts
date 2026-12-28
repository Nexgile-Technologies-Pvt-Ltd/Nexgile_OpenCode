/**
 * How long an agent needs to search in what it remembers of one customer, when its area remembers a million things (MEM-1), and how long
 * the page of an operator needs for a search in all of them:
 *
 *   TEST_DATABASE_URL=postgres://… bun run scripts/measure-memory.ts [entries of the area]
 *
 * Each customer has 200 entries, the most that a memory holds, and each entry has a vector of 768 numbers, so a million need 4 GB for as long as it runs.
 * It prints the time of 500 searches one after the other, each about another customer and in other words. The model for meanings is made up and answers
 * at once: what a real one needs for the question comes on top.
 */
import { MemorySearch, StoredAgentMemory } from '@nexgile/agent-runtime/agent-memory'
import { QuestionVectors, type VectorModel } from '@nexgile/agent-runtime/search'
import { addTestRun } from '@nexgile/agent-runtime/store/testing'
import { addPerson, call } from '../src/__tests__/callers.ts'
import { createInstallation, withFeatures } from '../src/__tests__/test-program.ts'

const OF_ONE = 200
const SEARCHES = 500
const SIZE = 768
/** So many different vectors there are: which one an entry has says nothing about how long it takes to compare it. */
const VECTORS = 2_000
const customers = Math.ceil(Number(process.argv[2] ?? 1_000_000) / OF_ONE)
const WORDS = ['wants', 'letters', 'paper', 'mornings', 'calls', 'invoice', 'monthly', 'pays', 'card', 'late', 'harbour', 'discount', 'never', 'phone', 'email', 'monday', 'language', 'delivery', 'gate', 'contract']
const quantile = (times: readonly number[], share: number): number => times.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(times.length * share) - 1)] ?? 0
const say = (what: string, times: readonly number[]): void => console.log(`${what}: half in ${quantile(times, 0.5).toFixed(1)} ms, 95 of 100 in ${quantile(times, 0.95).toFixed(1)} ms, 99 of 100 in ${quantile(times, 0.99).toFixed(1)} ms`)
const vector = (): Float32Array => {
  const numbers = Float32Array.from({ length: SIZE }, () => Math.random() - 0.5)
  const length = Math.hypot(...numbers)
  return numbers.map((one) => one / length)
}

const model: VectorModel = {
  name: 'made-up/768', called: ['made-up'], isHere: true, labels: [], least: 0.1, scale: null, atOnce: 1, sideBySide: 1,
  question: async () => vector(), passages: async () => { throw new Error('Nothing is read here') },
}
const t = await createInstallation(withFeatures('memory'))
try {
  const program = await t.start({ parts: () => [] })
  const ann = await addPerson(program, 'Ann', { finance: ['operator'] })
  const { store, clock, settings, content } = program.runtime
  // made in the database, because a million calls would need an hour. Its own trigger writes the lines about each entry
  await t.owner`create table made_vectors (n int primary key, embedding real[] not null)`
  await t.owner`insert into made_vectors select (r->>'n')::int, (r->>'embedding')::real[] from jsonb_array_elements(${JSON.stringify(Array.from({ length: VECTORS }, (_, n) => ({ n, embedding: `{${vector().join(',')}}` })))}::text::jsonb) as r`
  await t.owner`insert into agent_memories (area_id, id, package, agent, field, subject, last_number) select 'finance', 'memory-' || c, 'refund', 'helper', 'customer_id', 'C-' || c, ${OF_ONE} from generate_series(1, ${customers}::int) as c`
  const word = `(${JSON.stringify(WORDS).replaceAll('"', "'").replace('[', 'array[')})`
  const parts = 4
  await Promise.all(Array.from({ length: parts }, async (_, part) => {
    const mine = `c % ${parts} = ${part}`
    await t.owner.unsafe(`insert into agent_memory_entries (area_id, memory_id, number, version, text, person, reason, written_at, until)
      select 'finance', 'memory-' || c, n, 1, (select string_agg(${word}[1 + (hashtext(c || '.' || n || '.' || w) & 65535) % ${WORDS.length}], ' ') from generate_series(1, 8) as w) || ' ' || n, 'ann', 'For a test', now() - interval '1 day', now() + interval '90 days'
      from generate_series(1, ${customers}) as c, generate_series(1, ${OF_ONE}) as n where ${mine}`)
    await t.owner.unsafe(`insert into agent_memory_search (area_id, memory_id, number, version, words, model, embedding)
      select 'finance', e.memory_id, e.number, 1, array_to_tsvector(string_to_array(e.text, ' ') || array[':finance']), '${model.name}', v.embedding
      from generate_series(1, ${customers}) as c join agent_memory_entries e on e.area_id = 'finance' and e.memory_id = 'memory-' || c join made_vectors v on v.n = (c * 31 + e.number * 7) % ${VECTORS} where ${mine}`)
  }))
  await t.owner`update agent_memory_state set read_by = ${model.name}`
  await t.owner`vacuum analyze agent_memories, agent_memory_entries, agent_memory_state, agent_memory_search`
  const [size] = await t.owner`select (select count(*)::int from agent_memory_state) as entries, pg_size_pretty(pg_total_relation_size('agent_memory_search')) as bytes` as unknown as [{ entries: number; bytes: string }]
  console.log(`${size.entries.toLocaleString('en')} entries of ${customers.toLocaleString('en')} customers, ${size.bytes} for the search`)

  const runId = await addTestRun(store, 'finance')
  const [{ case_id: caseId }] = await t.owner`select case_id from runs where id = ${runId}` as unknown as [{ case_id: string }]
  const search = new MemorySearch({ store, clock, modelOf: () => model, isOn: () => true, hasPgvector: async () => false, questions: new QuestionVectors({ clock, forVendor: async (_area, text) => text }) })
  const memory = new StoredAgentMemory({ store, clock, content, keys: settings.encryptionKeys, search })
  const place = (customer: number) => ({ scope: { areaId: 'finance', caseId, runId, releaseDigest: 'none' }, package: 'refund', agent: 'helper', about: { field: 'customer_id', value: `C-${customer}` } })
  const times: number[] = []
  for (let n = 0; n < SEARCHES; n++) {
    const words = [n, n * 3 + 1, n * 7 + 2].map((at) => WORDS[at % WORDS.length]).join(' ')
    const from = performance.now()
    const found = await memory.recall(place(1 + ((n * 7_919) % customers)), `${words} ${n}`)
    times.push(performance.now() - from)
    if (found.all !== OF_ONE || found.how?.without !== null) throw new Error(`Search ${n} was another one: ${JSON.stringify(found).slice(0, 300)}`)
  }
  say(`an agent searches by words and meaning in the ${OF_ONE} entries of one customer`, times)

  for (const [what, query] of [['an operator opens the first page', ''], ['an operator looks for one customer', '?search=C-77'], ['an operator looks for three words in all entries', '-found?search=harbour%20discount%20gate']] as const) {
    const took: number[] = []
    for (let n = 0; n < 50; n++) {
      const from = performance.now()
      const { status, body } = await call(program, ann, 'GET', `/api/v1/areas/finance/memory${query}`)
      took.push(performance.now() - from)
      if (status !== 200) throw new Error(`The page answers ${status} ${JSON.stringify(body)}`)
    }
    say(what, took)
  }
} finally {
  await t.drop()
}
process.exit(0)
