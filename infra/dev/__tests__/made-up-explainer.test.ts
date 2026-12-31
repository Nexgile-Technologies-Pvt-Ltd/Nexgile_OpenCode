/** The fake model as the one that explains a pull request (infra/dev/made-up-explainer.ts), over HTTP as platform-api asks it. */
import { afterAll, expect, test } from 'bun:test'
import { startStackFakeLlm } from '../fake-llm.ts'
import { FAKE_LLM_REPLY } from '../fake-llm-config.ts'
import { EXPLAINER_FAKE_MODEL } from '../made-up-explainer.ts'

const server = await startStackFakeLlm({ port: 0 })
afterAll(() => server.close())

const ask = async (model: string, instructions: string, message: string) => {
  const body = { model, stream: true, stream_options: { include_usage: true }, messages: [{ role: 'system', content: instructions }, { role: 'user', content: message }] }
  const response = await fetch(`${server.baseUrl}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return [...(await response.text()).matchAll(/^data: (\{.*\})$/gm)].map(([, json]) => (JSON.parse(json!) as { choices?: Array<{ delta?: { content?: string } }> }).choices?.[0]?.delta?.content ?? '').join('')
}
const EXPLAIN = 'You explain a pull request to the person who reviews it.'
const QUESTION = '<title>Refunds</title>\n\n<file path="src/pay.ts">\n7: before\n+8: export function refund() {\n+9:   return send()\n</file>\n\n<file path="test/pay.test.ts">\n-3: old()\n</file>'

test('it answers from the changed lines, with one sentence whose lines nobody has', async () => {
  const said = JSON.parse(await ask(EXPLAINER_FAKE_MODEL, EXPLAIN, QUESTION))
  expect(said.what).toEqual([
    { text: 'The change is called "Refunds": `pay.ts` now defines `refund`.', lines: ['src/pay.ts:8-9'] },
    { text: '`pay.test.ts` no longer says "old()".', lines: ['test/pay.test.ts:old 3'] },
    { text: 'This sentence names lines that nobody has.', lines: ['src/pay.ts:900001-900002'] },
  ])
  expect(said.order.map((g: { files: string[] }) => g.files)).toEqual([['src/'], ['test/']])
  expect(said.risks).toHaveLength(1)
  expect(said.untested).toEqual([])
})

test('any other question or model gets the fixed reply', async () => {
  expect(await ask(EXPLAINER_FAKE_MODEL, 'You are a helpful assistant.', 'Hello')).toBe(FAKE_LLM_REPLY)
  expect(await ask('fake-model', EXPLAIN, QUESTION)).toBe(FAKE_LLM_REPLY)
})
