/** The fake model as the one that writes the wiki of a repository (infra/dev/made-up-wiki.ts), over HTTP as platform-api asks it. */
import { afterAll, expect, test } from 'bun:test'
import { startStackFakeLlm } from '../fake-llm.ts'
import { FAKE_LLM_REPLY } from '../fake-llm-config.ts'
import { WIKI_FAKE_MODEL } from '../made-up-wiki.ts'

const server = await startStackFakeLlm({ port: 0 })
afterAll(() => server.close())

const ask = async (model: string, instructions: string, message: string) => {
  const body = { model, stream: true, stream_options: { include_usage: true }, messages: [{ role: 'system', content: instructions }, { role: 'user', content: message }] }
  const response = await fetch(`${server.baseUrl}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const parts = [...(await response.text()).matchAll(/^data: (\{.*\})$/gm)].map(([, json]) => JSON.parse(json!) as { choices?: Array<{ delta?: { content?: string } }>; usage?: { prompt_tokens: number } | null })
  return { text: parts.map((part) => part.choices?.[0]?.delta?.content ?? '').join(''), read: parts.findLast((part) => part.usage)?.usage?.prompt_tokens }
}
const PAGE = 'You write one page of the wiki of a repository.'
const FILE = '<file path="src/pay.ts">\n18: export function charge(order: Order) {\n19:   return provider.take(order.total)\n</file>'

test('it writes a page from the files of the question, with the lines that show each sentence, and counts what it read', async () => {
  const { text, read } = await ask(WIKI_FAKE_MODEL, PAGE, FILE)
  expect(text).toContain('[[src/pay.ts:18]]')
  expect(text).toContain('- `charge` is defined here. [[src/pay.ts:18-19]]')
  expect(read).toBeGreaterThan(20)
})

test('files without a word give nothing to say, and any other question or model gets the fixed reply', async () => {
  expect((await ask(WIKI_FAKE_MODEL, PAGE, '<file path="empty.txt">\n1: \n</file>')).text).toBe('NOTHING')
  expect((await ask(WIKI_FAKE_MODEL, 'You are a helpful assistant.', 'Hello')).text).toBe(FAKE_LLM_REPLY)
  expect((await ask('fake-model', PAGE, FILE)).text).toBe(FAKE_LLM_REPLY)
})
