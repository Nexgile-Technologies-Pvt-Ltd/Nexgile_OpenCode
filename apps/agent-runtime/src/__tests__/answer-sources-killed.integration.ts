/**
 * 50 letters whose sentences are held against their sources while the program is killed again and again (SAF-5): in the middle of the question to the model,
 * while a person is asked, and before the letter goes without the sentence that stands nowhere. Nothing is lost, and nothing happens twice.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { KilledLetters, LETTERS } from './killed-letters.ts'
import { LETTER, ORDER, RULES, sourcedLetters, writesFromSources } from './sourced-letters.ts'

setDefaultTimeout(240_000)
const letters = new KilledLetters()
beforeAll(() =>
  letters.open({
    area: '    features: [answer_sources]\n    content:\n      places: { input: { name: hide }, from_outside: { name: hide }, to_model: { name: hide } }\n',
    files: sourcedLetters(),
    writes: writesFromSources(),
    knows: { '/orders/4711': ORDER, '/rules': RULES },
    says: { answer: 'without' },
    input: { to: 'Ada Example', address: 'Example Street 1, 24103 Kiel' },
  }),
)
afterAll(() => letters.close())

test('50 letters, and the program is killed at random: each goes out once, without the sentence that no source says, and one person was asked once', async () => {
  const program = await letters.killedAgain((i) => `My order 4711 did not come. Please send my money within two days. This is letter ${i}.`, Number(process.env.KILLED_SEED ?? 2037))
  expect(letters.given.map(({ number }) => number).sort()).toEqual(Array.from({ length: LETTERS }, (_, i) => `L-${i}`).sort())
  for (const { body } of letters.given) expect(body.text).toBe(LETTER.replace(' The money is there within two days.', ''))
  expect([...letters.ends.values()]).toEqual(Array.from({ length: LETTERS }, () => 'done'))

  // the record of each run says once what was found and once what the person has decided, and the person was asked once
  const events = (await letters.t.owner`
    select run_id as run, string_agg(details ->> 'became' || ' ' || (details ->> 'held') || '/' || (details ->> 'claims'), ', ' order by number) as told from run_events where type = 'sentences.checked' group by run_id`) as Array<{ run: string; told: string }>
  expect(events).toHaveLength(LETTERS)
  for (const { told } of events) expect(told).toBe('asks 2/3, taken_out 2/2')
  const questions = (await letters.t.owner`select run_id as run, count(*)::int as times, min(state) as state from questions group by run_id`) as Array<{ run: string; times: number; state: string }>
  expect(questions).toHaveLength(LETTERS)
  for (const one of questions) expect([one.times, one.state]).toEqual([1, 'answered'])
  await letters.stop(program)
})
