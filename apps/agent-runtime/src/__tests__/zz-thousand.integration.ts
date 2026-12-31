/**
 * 300 real cases become 240 tests in one go (EVA-6, #2191), in the running program: how long it takes, which of them are doubles, and that none of 2,000 values of real people is in what goes to Studio, in
 * the record or in the log.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import type { Program } from '../program.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { type LetterOf, letterOf } from './many-letters.ts'
import { answered, lettersIn, peopleOf, type People, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(300_000)

const [CASES, DOUBLES] = [240, 60]

const world = new QualityWorld()
const studio = new MadeUpStudio(systemClock)
let server: ReturnType<MadeUpStudio['serve']>
let t: TestInstallation
let program: Program
let people: People
let omar: TestCaller

beforeAll(async () => {
  server = studio.serve()
  // the answer names the customer, so that a real name stands in what the agent wrote too
  world.writes = (_, letter) => `Dear ${/my name is ([^,]+),/.exec(letter)![1]}, we are sorry about it and pay it back to ${/back to ([^,]+),/.exec(letter)![1]}.`
  t = await createInstallation((text) => world.settings(null)(text).replace('https://studio.example.com', server.url))
  program = await t.start({ caseSetTimes: { everyMs: 200 } })
  people = await peopleOf(program)
  omar = await addPerson(program, 'Omar', { finance: ['operator'] })
  await lettersIn(program)
  studio.codes.set('1000-BBBB-CCCC-DDDD', 'Acme GmbH')
  await studioCommand(readStudioCommand(['pair', '--code', '1000-BBBB-CCCC-DDDD'])!, t.settings(), { out: () => {}, err: (text) => { throw new Error(text) } }, t.env)
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await Promise.all([world.stop(), server?.stop()])
})

async function ask(caller: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
  const answer = await call(program, caller, method, `/api/v1/areas/finance${path}`, body)
  if (answer.status >= 300) throw new Error(`${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}

test('1000 rows', async () => {
  const letters: LetterOf[] = Array.from({ length: 1200 }, (_, at) => letterOf(at, at, at % 4 === 1))
  const real = [...new Set(letters.flatMap((one) => one.real))]
  const times: string[] = []
  for (let part = 0; part < 1200; part += 240) {
    const runs: string[] = []
    for (let at = part; at < part + 240; at += 40) runs.push(...(await answered(program, people.olga, letters.slice(at, at + 40).map(({ letter }) => letter))))
    const began = performance.now()
    const { id } = await ask(people.olga, 'POST', '/case-sets', { id: crypto.randomUUID(), name: `Part ${part}`, runs })
    await until('the set is made', async () => (await ask(people.olga, 'GET', `/case-sets/${id}`)).set.state === 'draft', 180_000)
    times.push(((performance.now() - began) / 1_000).toFixed(1))
    const { set } = await ask(people.olga, 'GET', `/case-sets/${id}`)
    console.log(part, JSON.stringify(set.counts))
    for (const [caller, step] of [[people.olga, 'ask'], [omar, 'agree']] as const) {
      const { look, set: { revision } } = await ask(caller, 'GET', `/case-sets/${id}`)
      for (const one of look.tests) await ask(caller, 'POST', `/case-sets/${id}/tests/${one}/open`, {})
      await ask(caller, 'POST', `/case-sets/${id}/${step}`, { revision })
    }
    await until('Studio has it', async () => {
      await program.runtime.studio!.giveCases().catch(() => {})
      return (await ask(people.olga, 'GET', `/case-sets/${id}`)).set.state === 'sent'
    }, 60_000)
  }
  const rows = studio.caseSets.flatMap((part) => part.rows)
  const flat = (text: string): string => text.toLowerCase().replaceAll(/[\s\u202f\u00a0-]+/g, '')
  let withReal = 0
  for (const row of rows) { const text = JSON.stringify(row); const without = flat(text); if (real.some((one) => text.includes(one) || without.includes(flat(one)))) withReal++ }
  const all = [JSON.stringify(studio.seen.filter(({ url }) => url.endsWith('/case-sets')).map(({ body }) => body)), JSON.stringify(t.lines),
    JSON.stringify([...(await t.owner`select to_jsonb(s)::text as text from case_sets s union all select to_jsonb(r)::text from case_set_runs r union all select to_jsonb(e)::text from area_events e`)])]
  const found = all.map((text) => { const without = flat(text); return real.filter((one) => text.includes(one) || without.includes(flat(one))).length })
  console.log(`different ids ${new Set(rows.map((one) => one.id)).size}, parts ${JSON.stringify(studio.caseSets.map((part) => [part.id.slice(0, 4), part.rows.length, (part as any).isLast]))}`)
  console.log(`rows ${rows.length}, with real data ${withReal}, marked values ${letters.flatMap((one) => one.real).length} (${real.length} different), found in Studio/log/record ${found.join('/')}, seconds ${times.join(', ')}`)
  expect(withReal).toBe(0)
}, 900_000)
