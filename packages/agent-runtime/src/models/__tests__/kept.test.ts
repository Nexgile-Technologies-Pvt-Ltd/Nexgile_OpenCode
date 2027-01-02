/**
 * What a vendor keeps of a question, and what the next one costs therefore. The requests are those that the client sends. Whether a real vendor keeps them is
 * worked out here by the rules that the vendors write down (`../kept.ts` names the pages): it keeps what ends at a mark, and it looks at the marks of the next
 * question, and at the twenty places before each of them, for the longest beginning that it has kept.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ModelMessage, ModelRequest } from '../../contracts/index.ts'
import { type MadeUpVendors, type SeenRequest, startVendors } from '../../testing/vendors.ts'
import { takesBreakpoints } from '../kept.ts'
import type { WritingConnection } from '../settings.ts'
import { makeClient, modelAt, PRICES, REFUND_TOOL, request, settingsOf } from './setup.ts'

let vendors: MadeUpVendors
beforeAll(async () => {
  vendors = await startVendors()
})
afterAll(() => vendors.close())
beforeEach(() => vendors.reset())

type Loose = Record<string, unknown>
interface Piece { text: string; isMarked: boolean }

/** The request as the vendor reads it: the tools, the instructions and the messages, in pieces that can have a mark at their end. */
function piecesOf(body: Loose): Piece[] {
  const listOf = (value: unknown): Loose[] => (typeof value === 'string' ? [{ type: 'text', text: value }] : Array.isArray(value) ? (value as Loose[]) : [])
  const pieces: Piece[] = []
  const add = (parts: readonly Loose[], role = ''): void => {
    for (const { cache_control: control, prompt_cache_breakpoint: breakpoint, cachePoint, ...part } of parts) {
      if (cachePoint === undefined) pieces.push({ text: `${role}${JSON.stringify(part)}`, isMarked: control !== undefined || breakpoint !== undefined })
      else pieces.at(-1)!.isMarked = true
    }
  }
  add(listOf(body.tools ?? (body.toolConfig as Loose | undefined)?.tools))
  add(listOf(body.system))
  for (const { role, content, ...rest } of listOf(body.messages ?? body.input)) add([...listOf(content), ...(Object.keys(rest).length > 0 && content === undefined ? [rest] : [])], `${String(role)}:`)
  // OpenAI keeps the end of the newest message without a mark
  if (body.input !== undefined || JSON.stringify(body).includes('prompt_cache_breakpoint')) pieces.at(-1)!.isMarked = true
  return pieces
}

/** How much of each request the vendor had kept from those before it, and how much there was, in signs. */
function readAgain(seen: readonly SeenRequest[]): Array<{ kept: number; all: number }> {
  const known = new Set<string>()
  return seen.map(({ body }) => {
    const pieces = piecesOf(body)
    const until = pieces.map((_, index) => pieces.slice(0, index + 1).map(({ text }) => text).join('\n'))
    const marks = pieces.flatMap(({ isMarked }, index) => (isMarked ? [index] : []))
    const found = marks.flatMap((mark) => until.slice(Math.max(0, mark - 20), mark + 1).filter((one) => known.has(one)))
    for (const mark of marks) known.add(until[mark]!)
    return { kept: Math.max(0, ...found.map(({ length }) => length)), all: until.at(-1)!.length }
  })
}
const shareOf = ({ kept, all }: { kept: number; all: number }): number => kept / all

/** The ways to a model that has such marks, and one of its models. */
const WAYS: Record<string, { connection: string; model: string }> = {
  'Claude at Anthropic': { connection: 'anthropic', model: 'claude-sonnet-5-6' },
  'Claude on Azure': { connection: 'azure-claude', model: 'claude-sonnet-5-6' },
  'Claude on Google Vertex': { connection: 'vertex-claude', model: modelAt('vertex-claude', 'claude-sonnet-5-6') },
  'Claude on Amazon Bedrock': { connection: 'bedrock', model: 'eu.anthropic.claude-sonnet-5-6-20261001-v1:0' },
  'GPT on Azure': { connection: 'azure', model: 'gpt-6' },
  'GPT on Azure, as a chat': { connection: 'azure-chat', model: 'gpt-6' },
}
const sent = () => vendors.seen.filter(({ path }) => !path.startsWith('/token'))
async function send(way: { connection: string; model: string }, requests: ReadonlyArray<Partial<ModelRequest>>): Promise<void> {
  const { client } = makeClient(vendors, settingsOf(vendors, { main: { ...way, prices: PRICES } }))
  for (const one of requests) expect(await client.call(request(one))).toMatchObject({ kind: 'answer' })
  expect(vendors.refused).toEqual([])
}

const ALWAYS = `You work on refunds.\n\n${'A rule that holds for every question. '.repeat(200)}`
const person = (text: string): ModelMessage => ({ role: 'user', text })
const agent = (text: string): ModelMessage => ({ role: 'assistant', text, toolCalls: [], vendor: null })

describe.each(Object.entries(WAYS))('%s', (_, way) => {
  test('keeps what every question to the agent begins with, also when the words of the question choose the rest of the instructions', async () => {
    const asked = ['the returns of May', 'the sales in Austria'].map((words) => ({ instructions: `${ALWAYS}\n\nAn example about ${words}.`, shared: ALWAYS.length, messages: [person(`Show me ${words}.`)], tools: [REFUND_TOOL] }))
    await send(way, asked)
    const [first, second] = readAgain(sent())
    expect(first!.kept).toBe(0)
    expect(second!.kept).toBeGreaterThan(ALWAYS.length)
    // the vendor gets the same instructions, word for word
    for (const [index, { body }] of sent().entries()) {
      const said = piecesOf(body).map(({ text }) => text).filter((text) => /A rule that holds|An example about/.test(text)).map((text) => (JSON.parse(text.slice(text.indexOf('{'))) as { text: string }).text)
      expect(said.join('')).toBe(asked[index]!.instructions)
    }
  })

  test('keeps the whole question before, also when its answer had thirty calls at once', async () => {
    const calls = Array.from({ length: 30 }, (_, index) => ({ callId: `call_${index}`, name: REFUND_TOOL.name, input: { invoiceId: `INV-${index}` } }))
    const begun = { instructions: ALWAYS, tools: [REFUND_TOOL], messages: [person(`Look at these invoices. ${'And at this letter. '.repeat(200)}`)] }
    const after: ModelMessage[] = [{ role: 'assistant', text: '', toolCalls: calls, vendor: null }, ...calls.map(({ callId, name }): ModelMessage => ({ role: 'tool', callId, name, text: `The invoice of ${callId}.`, isError: false }))]
    await send(way, [begun, { ...begun, messages: [...begun.messages, ...after] }])
    const [first, second] = readAgain(sent())
    expect(second!.kept).toBe(first!.all)
  })

  test('keeps a conversation but for its last message, also when something stands beside the newest one alone', async () => {
    const open = `\n\nThe sheet that is open beside it: ${'12 | 13 | 14\n'.repeat(20)}`
    const said = Array.from({ length: 6 }, (_, index) => `Message ${index}. ${'With some words of a person. '.repeat(30)}`)
    const turns = said.map((text, index) => ({ instructions: ALWAYS, messages: [...said.slice(0, index).flatMap((one) => [person(one), agent(`An answer to ${one}`)]), person(`${text}${open}`)] }))
    await send(way, turns)
    const read = readAgain(sent())
    // the next question holds all but the sheets, and of the one before nothing behind the message before it
    for (const [index, one] of read.entries()) if (index > 1) expect(one.kept).toBeGreaterThan(read[index - 1]!.kept)
    expect(shareOf(read.at(-1)!)).toBeGreaterThan(0.7)
  })
})

test('no other vendor hears of a mark, and no older model of these', async () => {
  const marks = /cache_control|cachePoint|prompt_cache_breakpoint/
  const others = { chat: 'gpt-6', responses: 'gpt-6', azure: 'gpt-5.6', 'azure-chat': 'gpt-4.1', bedrock: 'amazon.nova-pro-v1:0', vertex: 'gemini-3-pro', 'vertex-mistral': modelAt('vertex-mistral'), 'vertex-llama': modelAt('vertex-llama') }
  for (const [connection, model] of Object.entries(others)) await send({ connection, model }, [{ instructions: `${ALWAYS}\n\nMore.`, shared: ALWAYS.length, messages: [person('One'), agent('Two'), person('Three')] }])
  expect(sent().filter(({ body }) => marks.test(JSON.stringify(body))).map(({ path }) => path)).toEqual([])
  expect(sent()).toHaveLength(Object.keys(others).length)
})

test('the mark of OpenAI goes only to OpenAI itself and to Azure, and only to a model that knows it', () => {
  const at = (address: string, more: object = {}) => ({ kind: 'openai-compatible', address, api: 'chat', key: 'none', ...more }) as unknown as WritingConnection
  const openai = at('https://api.openai.com/v1')
  const azure = { kind: 'azure-openai', address: 'https://acme.openai.azure.com/openai/v1' } as unknown as WritingConnection
  const taken = (connection: WritingConnection, models: string[]) => models.filter((model) => takesBreakpoints(connection, { model }))
  const all = ['gpt-4.1', 'gpt-5', 'gpt-5.5', 'gpt-5.6', 'gpt-5.6-mini', 'gpt-5.10', 'gpt-6', 'gpt-6-2026-11-01', 'gpt-oss-120b', 'o5', 'ft:gpt-5.6:acme::1', 'chat-latest']
  expect(taken(openai, all)).toEqual(['gpt-5.6', 'gpt-5.6-mini', 'gpt-5.10', 'gpt-6', 'gpt-6-2026-11-01'])
  // GPT-5.6 refuses it there on reserved machines, and nothing says which ones they are
  expect(taken(azure, all)).toEqual(['gpt-6', 'gpt-6-2026-11-01'])
  expect(takesBreakpoints(azure, { model: 'our-writer', knownAs: 'gpt-6' })).toBe(true)
  expect(takesBreakpoints(azure, { model: 'gpt-6', knownAs: 'gpt-4.1' })).toBe(false)
  for (const address of ['https://openrouter.ai/api/v1', 'https://llm.acme.example/v1']) expect(taken(at(address, { maker: 'openai' }), all)).toEqual([])
})
