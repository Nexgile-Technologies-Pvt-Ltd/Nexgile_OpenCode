/**
 * 50 letters that say what was done and what somebody will do (docs/agents/sources-of-answers.md#what-was-done), while the program is killed again and again:
 * in the middle of the question about it, while a person is asked, and before the letter goes. Each answer is held once against the same list, and nobody
 * reads a promise that nobody keeps.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { asksForDeeds, asksForSources, deedsFor, verdictsFor } from '@nexgile/agent-runtime/testing'
import { KilledLetters, LETTERS } from './killed-letters.ts'
import { ORDER, RULES, sourcedLetters } from './sourced-letters.ts'

setDefaultTimeout(600_000)
const LETTER = 'Dear customer,\n\nwe have sent this to Example Street 1. A colleague will call you tomorrow.\n\nYour service'
const letters = new KilledLetters()
beforeAll(() =>
  letters.open({
    area: '    features: [answer_sources]\n',
    // no name is hidden here, so no process looks for names
    finds: false,
    files: sourcedLetters('{ every_sentence: false, what_was_done: true }'),
    writes: (asked) => {
      if (asksForSources(asked.system)) return { says: verdictsFor(asked.asked[0]!, { '': null }) }
      if (asksForDeeds(asked.system)) return { says: deedsFor(asked.asked[0]!, { 'we have sent': ['did', 'Send it'], 'A colleague will': ['will', null] }) }
      return asked.answers.length === 0 ? { calls: [{ tool: 'get-order', input: { number: '4711' } }] } : { says: { text: LETTER } }
    },
    knows: { '/orders/4711': ORDER, '/rules': RULES },
    says: { answer: 'without' },
    input: { to: 'Ada Example', address: 'Example Street 1, 24103 Kiel' },
  }),
)
afterAll(() => letters.close())

test('50 letters, and the program is killed at random: each goes out once, without the call that nobody makes, and one person was asked once', async () => {
  const program = await letters.killedAgain((i) => `My order 4711 did not come. This is letter ${i}.`, Number(process.env.KILLED_SEED ?? 2211))
  expect(letters.given.map(({ number }) => number).sort()).toEqual(Array.from({ length: LETTERS }, (_, i) => `L-${i}`).sort())
  for (const { body } of letters.given) expect(body.text).toBe(LETTER.replace(' A colleague will call you tomorrow.', ''))
  expect([...letters.ends.values()]).toEqual(Array.from({ length: LETTERS }, () => 'done'))
  const events = (await letters.t.owner`
    select run_id as run, string_agg(details ->> 'became' || ' ' || (details ->> 'held') || '/' || (details ->> 'claims') || ' ' || coalesce((details -> 'deeds' ->> 'held') || '/' || (details -> 'deeds' ->> 'said'), 'nobody knows'), ', ' order by number) as told
    from run_events where type = 'sentences.checked' group by run_id`) as Array<{ run: string; told: string }>
  expect(events).toHaveLength(LETTERS)
  for (const { told } of events) expect(told).toBe('asks 1/2 1/2, taken_out 1/1 1/1')
  const questions = (await letters.t.owner`select count(*)::int as times, min(state) as state from questions group by run_id`) as Array<{ times: number; state: string }>
  expect(questions.map(({ times, state }) => `${times} ${state}`)).toEqual(Array.from({ length: LETTERS }, () => '1 answered'))
  await letters.stop(program)
})
