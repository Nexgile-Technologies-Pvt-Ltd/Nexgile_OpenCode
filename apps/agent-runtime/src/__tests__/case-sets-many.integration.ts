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

test(`${CASES + DOUBLES} runs become ${CASES} tests, and nobody real stands in any of them`, async () => {
  const letters: LetterOf[] = Array.from({ length: CASES + DOUBLES }, (_, at) => {
    const about = at < CASES ? at : (at - CASES) * 3
    return letterOf(about, at, about % 4 === 1)
  })
  const runs: string[] = []
  // as many at a time as people work, and not 300 at the same moment
  for (let at = 0; at < letters.length; at += 50) runs.push(...(await answered(program, people.olga, letters.slice(at, at + 50).map(({ letter }) => letter))))
  const real = [...new Set(letters.flatMap((one) => one.real))]

  const began = performance.now()
  const { id } = await ask(people.olga, 'POST', '/case-sets', { id: crypto.randomUUID(), name: 'After the new form', runs })
  await until('the set is made', async () => (await ask(people.olga, 'GET', `/case-sets/${id}`)).set.state === 'draft', 180_000)
  const seconds = (performance.now() - began) / 1_000
  const { set } = await ask(people.olga, 'GET', `/case-sets/${id}`)
  expect(set.counts).toEqual({ waits: 0, made: CASES, double: DOUBLES, cannot: 0, left_out: 0 })
  expect(seconds).toBeLessThan(180)

  for (const [caller, step] of [[people.olga, 'ask'], [omar, 'agree']] as const) {
    const { look, set: { revision } } = await ask(caller, 'GET', `/case-sets/${id}`)
    for (const one of look.tests) await ask(caller, 'POST', `/case-sets/${id}/tests/${one}/open`, {})
    await ask(caller, 'POST', `/case-sets/${id}/${step}`, { revision })
  }
  await until('Studio has it', async () => {
    await program.runtime.studio!.giveCases().catch(() => {})
    return (await ask(people.olga, 'GET', `/case-sets/${id}`)).set.state === 'sent'
  }, 60_000)
  const rows = studio.caseSets.flatMap((part) => part.rows)
  expect(new Set(rows.map((one) => one.id)).size).toBe(CASES)
  expect(rows).toHaveLength(CASES)

  // the search: with and without the spaces between the digits, and whatever the case of the letters
  const flat = (text: string): string => text.toLowerCase().replaceAll(/[\s\u202f\u00a0-]+/g, '')
  const places: Array<[string, string]> = [
    ['Studio', JSON.stringify(studio.seen.filter(({ url }) => url.endsWith('/case-sets')).map(({ body }) => body))],
    ['the set', JSON.stringify([...(await t.owner`select to_jsonb(s)::text as text from case_sets s union all select to_jsonb(r)::text from case_set_runs r union all select to_jsonb(e)::text from area_events e`)])],
    ['the log', JSON.stringify(t.lines)],
  ]
  for (const [place, text] of places) {
    const without = flat(text)
    expect([place, text.length > 1_000, real.filter((one) => text.includes(one) || without.includes(flat(one)))]).toEqual([place, true, []])
  }
  console.log(`${runs.length} runs, ${CASES} tests, ${DOUBLES} doubles, ${seconds.toFixed(1)} seconds, ${letters.flatMap((one) => one.real).length} marked values, ${studio.caseSets.length} parts`)
})
