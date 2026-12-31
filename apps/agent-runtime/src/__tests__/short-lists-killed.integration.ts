/**
 * 50 letters whose writer reads a long list in the short form and answers in it (STP-4), while the program is killed again and again. Each letter goes out
 * once with what stands in the list, and the record says once what the model was sent and what came back.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { writeShort } from '@nexgile/agent-spec/short-table'
import { type Asked, dataIn, type ScriptAnswer } from '../package-tests/__tests__/scripted-model.ts'
import { KilledLetters, LETTERS } from './killed-letters.ts'
import { ORDER, sourcedLetters } from './sourced-letters.ts'

setDefaultTimeout(240_000)
const RULES = { rules: Array.from({ length: 20 }, (_, i) => ({ title: `Rule ${i}, "a" and b`, text: `What counts for case ${i}:\nask first.` })) }
const TEXT = 'Rule 7, "a" and b: What counts for case 7:\nask first.'
const files = sourcedLetters(null)
files['agents/writer.yaml'] = `${files['agents/writer.yaml']!.replace(/^output: .*$/m, 'output: { type: object, properties: { text: { type: string, maxLength: 4000 }, used: { type: array, maxItems: 20, items: { type: object, properties: { title: { type: string }, at: { type: integer } }, required: [title, at] } } }, required: [text, used] }')}lists: { as: itself, answer: table }\n`

/** Takes the rule out of the list that it was given, so what goes out shows that it was read right. */
function writes({ answers }: Asked): ScriptAnswer {
  if (answers.length === 0) return { calls: [{ tool: 'get-order', input: { number: '4711' } }, { tool: 'find-rules', input: {} }] }
  const { rules } = dataIn(answers[1]!) as unknown as typeof RULES
  return { says: writeShort({ text: `${rules[7]!.title}: ${rules[7]!.text}`, used: [{ title: rules[7]!.title, at: 7 }, { title: rules[8]!.title, at: 8 }] }) }
}

const letters = new KilledLetters()
beforeAll(() =>
  letters.open({ area: '    features: [flows]\n', finds: false, files, writes, knows: { '/orders/4711': ORDER, '/rules': RULES }, input: { to: 'Ada Example', address: 'Example Street 1, 24103 Kiel' } }),
)
afterAll(() => letters.close())

test('50 letters, and the program is killed at random: each goes out once and right, and its list stands once in the record', async () => {
  const program = await letters.killedAgain((i) => `This is letter ${i}.`, Number(process.env.KILLED_SEED ?? 2172))
  expect(letters.given.map(({ number }) => number).sort()).toEqual(Array.from({ length: LETTERS }, (_, i) => `L-${i}`).sort())
  for (const { body } of letters.given) expect(body.text).toBe(TEXT)
  expect([...letters.ends.values()]).toEqual(Array.from({ length: LETTERS }, () => 'done'))
  // the model never got the list in another form
  const withList = letters.heard.filter((one) => one.includes('What counts for case 7'))
  expect(withList.length).toBeGreaterThanOrEqual(LETTERS)
  for (const one of withList) expect(one).toContain('rules[20]{title,text}:')

  const told = (await letters.t.owner`
    select run_id as run, string_agg(type || ' ' || coalesce(details ->> 'isRead', details -> 'lists' -> 0 ->> 'form'), ', ' order by number) as told from run_events where type like 'lists.%' group by run_id`) as Array<{ run: string; told: string }>
  expect(told).toHaveLength(LETTERS)
  for (const one of told) expect(one.told).toBe('lists.sent table, lists.read true')
  await letters.stop(program)
})
