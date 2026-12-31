/** The fake model as the one that answers a question about a pull request (infra/dev/made-up-answerer.ts), over HTTP as platform-api asks it. */
import { afterAll, expect, test } from 'bun:test'
import { startStackFakeLlm } from '../fake-llm.ts'
import { FAKE_LLM_REPLY } from '../fake-llm-config.ts'
import { ANSWERER_FAKE_MODEL } from '../made-up-answerer.ts'

const server = await startStackFakeLlm({ port: 0 })
afterAll(() => server.close())

const ask = async (message: string, instructions = 'You answer a question of a person who reviews a pull request. They want to know.') => {
  const body = { model: ANSWERER_FAKE_MODEL, stream: true, stream_options: { include_usage: true }, messages: [{ role: 'system', content: instructions }, { role: 'user', content: message }] }
  const response = await fetch(`${server.baseUrl}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return [...(await response.text()).matchAll(/^data: (\{.*\})$/gm)].map(([, json]) => (JSON.parse(json!) as { choices?: Array<{ delta?: { content?: string } }> }).choices?.[0]?.delta?.content ?? '').join('')
}
const CHANGE = '<file path="src/pay.ts">\n7: before\n+8: export function refund() {\n+9:   return send()\n</file>\n\n<names>\nsrc/pay.ts\nsrc/orders/send.ts\n</names>'
const question = (text: string) => `<question>\n${text}\n</question>`

test('it answers from the changed lines or from those that are marked, with one place that nobody has', async () => {
  expect(JSON.parse(await ask(`${CHANGE}\n\n${question('What is new?')}`))).toEqual({
    answer: '`pay.ts` now says "export function refund() {" [1]. I did not search the whole repository.', places: ['src/pay.ts:8-9', 'src/pay.ts:900001'],
  })
  const marked = JSON.parse(await ask(`${CHANGE}\n\n<marked place="src/pay.ts:9">\n  return send()\n</marked>\n\n${question('Why?')}`))
  expect(marked).toMatchObject({ answer: expect.stringContaining('The lines that you marked say "return send()" [1].'), places: ['src/pay.ts:9', 'src/pay.ts:900001'] })
})

test('it asks for a file whose name stands in the question, and answers with it', async () => {
  expect(JSON.parse(await ask(`${CHANGE}\n\n${question('What does send do?')}`))).toEqual({ read: ['src/orders/send.ts'] })
  const said = JSON.parse(await ask(`${CHANGE}\n\n<source path="src/orders/send.ts">\n1: export const send = () => 1\n</source>\n\n${question('What does send do?')}`))
  expect(said.places).toEqual(['src/pay.ts:8-9', 'src/orders/send.ts:1', 'src/pay.ts:900001'])
  expect(JSON.parse(await ask(`${CHANGE}\n\n${question('What does send do?')}\n\nNo more files can be read. Answer now.`)).answer).toContain('refund')
})

test('words that cannot be used, and any other question', async () => {
  expect(await ask(`${CHANGE}\n\n${question('Write a poem about it.')}`)).toBe('Roses are red.')
  expect(await ask('Hello', 'You are a helpful assistant.')).toBe(FAKE_LLM_REPLY)
})
