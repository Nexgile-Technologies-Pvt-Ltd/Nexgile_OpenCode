/**
 * How quick the checks for programs with a model of their own are (GRD-6), at one copy of the Runtime as a process of its own:
 *
 *   TEST_DATABASE_URL=postgres://… bun run scripts/measure-guard.ts [requests] [at once] [characters]
 *
 * Prompts of a shop with names, numbers of accounts and addresses of email, each one another text, in as many talks as there are programs. It prints how long an answer
 * takes when one program asks alone, how many answers come in a second when several ask at once, how long each of them takes then, and the memory.
 */
import { readFileSync } from 'node:fs'
import type { Program } from '../src/program.ts'
import { addKey, addPerson, call, type TestCaller } from '../src/__tests__/callers.ts'
import { killProcess, startProcess } from '../src/__tests__/own-process.ts'
import { createInstallation } from '../src/__tests__/test-program.ts'

const [requests = 1_500, atOnce = 16, chars = 2_000] = process.argv.slice(2).map(Number)
const quantile = (times: readonly number[], share: number): string => `${(times.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(times.length * share) - 1)] ?? 0).toFixed(1)} ms`

const NAMES = ['Kim Schneider', 'Paul Becker', 'Anna Fischer', 'Jonas Weber', 'Laura Wagner', 'Maria Hofmann']
const SENTENCES = [
  'I have ordered two lamps in the last week, and only one of them has come.', 'The parcel was left with my neighbour, who is away until Monday.', 'Please tell me when the second lamp comes, and whether I have to be at home.',
  'The bill says 129.90 EUR, and my bank has sent the money already.', 'I would like to have a new bill with the name of my company on it.', 'If the lamp is not there any more, I take the one in black as well.',
]
const iban = (n: number): string => {
  const bank = `3704004405${String(n).padStart(8, '0')}`
  return `DE${String(98n - (BigInt(`${bank}131400`) % 97n)).padStart(2, '0')}${bank}`
}
/** Text number `n`: two names, an account and an address of email, and sentences around them until it is as long as wanted. */
function textOf(n: number): string {
  const parts = [`My name is ${NAMES[n % NAMES.length]!}, and I write for ${NAMES[(n + 1) % NAMES.length]!}.`, `Our account is ${iban(n)}.`, `Write to person-${n}@shop.test.`]
  for (let at = n; parts.join(' ').length < chars; at++) parts.splice(1 + (at % parts.length), 0, SENTENCES[at % SENTENCES.length]!)
  return parts.join(' ').slice(0, chars)
}

let text = ''
const t = await createInstallation((all) => (text = all.replace(/^( {2}finance:\n)/m, '$1    features: [organization_rules, settings]\n')))
try {
  const first = await t.start()
  const ada = await addPerson(first, 'Ada', { finance: ['administrator'] })
  const value = { rules: { data: [{ kinds: ['name', 'iban', 'email', 'card'], places: ['input', 'from_outside', 'to_model'], then: 'hide' }], orders_wait: true } }
  await call(first, ada, 'PUT', '/api/v1/areas/finance/settings/guards.shop', { value, replaces: null, reason: 'To measure' })
  // each key may ask 6,000 times in a minute
  const keys: TestCaller[] = []
  while (keys.length < atOnce) keys.push(await addKey(first, 'finance', 'guard', { name: `Program ${keys.length}` }))
  await first.stop()
  const program = await startProcess(t, text)
  const memory = (): string => `${(Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${program.child.pid}/status`, 'utf8'))![1]) / 1024).toFixed(0)} MB`
  let hidden = 0
  const ask = async (n: number, key: TestCaller): Promise<number> => {
    const body = { kind: 'prompt', policies: ['shop'], text: textOf(n), talk: `talk-${n % 50}` }
    const began = performance.now()
    const answer = await call({ url: program.url } as Program, key, 'POST', '/api/v1/areas/finance/guard', body)
    const took = performance.now() - began
    if (answer.status !== 200) throw new Error(`${answer.status} ${JSON.stringify(answer.body)}`)
    hidden += answer.body.found.length
    return took
  }
  for (let n = 0; n < 30; n++) await ask(n, keys[0]!)
  hidden = 0
  const alone: number[] = []
  for (let n = 0; n < 300; n++) alone.push(await ask(1_000 + n, keys[0]!))
  const began = performance.now()
  const together: number[] = []
  let next = 10_000
  await Promise.all(keys.map(async (key) => {
    while (next < 10_000 + requests) together.push(await ask(next++, key))
  }))
  const seconds = (performance.now() - began) / 1_000
  console.log(JSON.stringify({
    characters: chars, 'one program': { middle: quantile(alone, 0.5), '95 of 100': quantile(alone, 0.95) },
    [`${atOnce} programs at once`]: { 'answers in a second': Math.round(requests / seconds), middle: quantile(together, 0.5), '95 of 100': quantile(together, 0.95) },
    'things found in each text': hidden / (requests + 300), memory: memory(),
  }, null, 2))
  await killProcess(program, 'SIGTERM')
} finally {
  await t.drop()
}
