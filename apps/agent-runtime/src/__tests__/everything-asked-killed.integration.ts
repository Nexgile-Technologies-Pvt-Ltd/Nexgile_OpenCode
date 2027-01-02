/**
 * 50 letters that ask for two things, of which the answer leaves one out (docs/agents/sources-of-answers.md#what-was-asked), while the program is killed again
 * and again: in the middle of the question about it, while a person is asked, and while the agent writes once more because that person has sent it back. Each
 * answer is held once, the person is asked once, and each letter goes out once, with everything in it.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { asksForAsks, asksFor } from '@nexgile/agent-runtime/testing'
import { KilledLetters, LETTERS } from './killed-letters.ts'
import { ORDER, RULES, sourcedLetters } from './sourced-letters.ts'

setDefaultTimeout(600_000)
const SHORT = 'Dear customer,\n\nyour order 4711 is lost.\n\nYour service'
const WHOLE = SHORT.replace('lost.', 'lost. The invoice goes to your new address.')
const letters = new KilledLetters()
beforeAll(() =>
  letters.open({
    area: '    features: [answer_sources]\n',
    // no name is hidden here, so no process looks for names
    finds: false,
    files: sourcedLetters('{ every_sentence: false, every_question: true }'),
    writes: (asked) => {
      if (asksForAsks(asked.system)) return { says: asksFor(asked.asked[0]!, { 'Where is my': [['where the order is', '4711']], 'Please send': [['send the invoice to the new address', 'The invoice']] }) }
      if (asked.answers.length === 0) return { calls: [{ tool: 'get-order', input: { number: '4711' } }] }
      return { says: { text: asked.asked.some((one) => one.includes('your answer says nothing about it')) ? WHOLE : SHORT } }
    },
    knows: { '/orders/4711': ORDER, '/rules': RULES },
    says: { answer: 'again' },
    input: { to: 'Ada Example', address: 'Example Street 1, 24103 Kiel' },
  }),
)
afterAll(() => letters.close())

test('50 letters, and the program is killed at random: each goes out once and whole, and one person was asked once', async () => {
  const program = await letters.killedAgain((i) => `Where is my order 4711? Please send the invoice to my new address. This is letter ${i}.`, Number(process.env.KILLED_SEED ?? 2215))
  expect(letters.given.map(({ number }) => number).sort()).toEqual(Array.from({ length: LETTERS }, (_, i) => `L-${i}`).sort())
  for (const { body } of letters.given) expect(body.text).toBe(WHOLE)
  expect([...letters.ends.values()]).toEqual(Array.from({ length: LETTERS }, () => 'done'))
  const events = (await letters.t.owner`
    select run_id as run, string_agg(details ->> 'became' || ' ' || coalesce((details -> 'asks' ->> 'answered') || '/' || (details -> 'asks' ->> 'asked'), 'nobody knows'), ', ' order by number) as told
    from run_events where type = 'sentences.checked' group by run_id`) as Array<{ run: string; told: string }>
  expect(events).toHaveLength(LETTERS)
  for (const { told } of events) expect(told).toBe('asks 1/2, again 1/2, enough 2/2')
  const questions = (await letters.t.owner`select count(*)::int as times, min(state) as state from questions group by run_id`) as Array<{ times: number; state: string }>
  expect(questions.map(({ times, state }) => `${times} ${state}`)).toEqual(Array.from({ length: LETTERS }, () => '1 answered'))
  await letters.stop(program)
})
