import { expect, test } from 'bun:test'
import type { Json, ModelRequest } from '../../contracts/index.ts'
import { type Reply, ScriptedModel } from '../../testing/index.ts'
import { isMistakeThere, type LookedAt } from '../mistake.ts'
import { says } from './letters.ts'

const WORK: LookedAt = { mistake: 'Does not explain what the code means', told: 'You answer the letters of customers.', input: { letter: 'The lamp shows E-47.' }, output: { result: { answer: 'The battery is low.' } }, found: [], labels: [] }
const answer = (result: string, fact: string | null = null, stands: string | null = null): Json => ({ good: 'It explains the code.', work: 'It says that the battery is low.', fact, stands, result })
const signal = new AbortController().signal

async function look(replies: Array<ReturnType<Reply>>, more: Partial<LookedAt> = {}) {
  const asked: ModelRequest[] = []
  const model = new ScriptedModel((request) => {
    asked.push(structuredClone(request))
    return replies[asked.length - 1]!
  })
  const said = await isMistakeThere(model, { ...WORK, ...more }, signal)
  return { ...said, asked, text: asked[0]!.messages.map((one) => ('text' in one ? one.text : '')).join('\n') }
}
const FOUND = [{ tool: 'kb:guides', output: { passages: [{ text: 'E-47: the battery is low.' }] } }]

test('work that does what good work does has no mistake, also when it names a fact that stands somewhere', async () => {
  expect((await look([says(answer('good'))])).isThere).toBe(false)
  expect((await look([says(answer('mistake'))])).isThere).toBe(true)
  const low = 'The battery is low'
  // in the letter, in the instructions, and in what was looked up, whose signs between the words are those of JSON
  expect((await look([says(answer('good', low, 'E-47 is a low battery'))], { input: { letter: 'What is it?', note: 'E-47: is a LOW battery.' } })).isThere).toBe(false)
  expect((await look([says(answer('good', low, 'E-47 means a low battery'))], { told: 'E-47 means\n a low battery.' })).isThere).toBe(false)
  expect((await look([says(answer('good', low, 'code E-47, means: battery low'))], { found: [{ tool: 'read:get-code', output: { code: 'E-47', means: 'Battery low' } }] })).isThere).toBe(false)
})

test('an answer that is made up does not repair anything, also when the model is content with it', async () => {
  for (const stands of [null, '', ' … ', 'E-47: the battery is low']) expect((await look([says(answer('good', 'The battery is low', stands))])).isThere).toBe(true)
  // the words of the work itself prove nothing
  expect((await look([says(answer('good', 'The battery is low', 'The battery is low'))])).isThere).toBe(true)
})

test('the model reads what the agent was told, had, looked up and wrote, each marked as data, and the name as it is', async () => {
  const { text, asked } = await look([says(answer('good'))], { found: FOUND, labels: ['eu'] })
  expect(text).toContain('The mistake: “Does not explain what the code means”')
  for (const [source, part] of [['what the program was told', WORK.told], ['what the program had to work with', 'The lamp shows E-47.'], ['what the program looked up', 'kb:guides: {"passages":[{"text":"E-47: the battery is low."}]}'], ['what the program wrote', 'The battery is low.']] as const) {
    expect(new RegExp(`<data-[0-9a-f]{16} source="${source}">[^]*${part.replace(/[[\]{}.]/g, '\\$&')}[^]*</data-`).test(text)).toBe(true)
  }
  // the beginning is the same for each case of a group
  expect(text.indexOf('what the program was told')).toBeLessThan(text.indexOf('The lamp shows E-47.'))
  // what the agent was told can be long, so the question stands behind it once more
  expect(text.endsWith('Is this mistake in it: “Does not explain what the code means”?')).toBe(true)
  expect(asked[0]).toMatchObject({ role: 'judge', tools: [], labels: ['eu'] })
  expect((await look([says(answer('good'))])).text).not.toContain('looked up')
})

test('of very much that was looked up, each part is shortened, and it says so', async () => {
  const { text } = await look([says(answer('good'))], { found: Array.from({ length: 4 }, (_, at) => ({ tool: `read:${at}`, output: 'a'.repeat(100_000) })) })
  expect(text.length).toBeLessThan(125_000)
  expect(text.match(/Nobody can give you the missing part/g)).toHaveLength(4)
})

test('an answer in another form is asked for once more, and both cost money', async () => {
  const { isThere, asked, costUsd } = await look([says({ yes: true }), says(answer('mistake'))])
  expect([isThere, asked.length]).toEqual([true, 2])
  expect(Number(costUsd)).toBeGreaterThan(Number((await look([says(answer('good'))])).costUsd))
  await expect(look([says({ yes: true }), says('I do not know.')])).rejects.toThrow('gave no answer that can be read')
  await expect(look([{ fails: 'rate_limited' }])).rejects.toThrow('did not answer')
})
