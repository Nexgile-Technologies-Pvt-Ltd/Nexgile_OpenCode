/**
 * What a real vendor refuses for good, although nothing is wrong with the work of the agent (#1517): what a model said comes back to it with
 * the next request. The made-up vendors answer 400 by the published rules of the real ones, so `ok` here means that they would have taken it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ModelAnswer, ModelMessage, ModelRequest } from '../../contracts/index.ts'
import { withUniqueCallIds } from '../../agent-step/pi-messages.ts'
import { startVendors, type MadeUpVendors } from '../../testing/vendors.ts'
import { toPi } from '../messages.ts'
import { isClaudeKind, KINDS, makeClient, modelAt, PRICES, REFUND_TOOL, request, settingsOf, type Kind } from './setup.ts'

let vendors: MadeUpVendors
beforeAll(async () => {
  vendors = await startVendors()
})
afterAll(() => vendors.close())
beforeEach(() => vendors.reset())

type Said = Extract<ModelMessage, { role: 'assistant' }>
const said = (answer: ModelAnswer): Said => {
  if (answer.kind !== 'answer') throw new Error(`${answer.code}: ${answer.message}`)
  return answer.message
}
const resultOf = ({ toolCalls }: Said, text = '{"amount":"10.00"}'): ModelMessage[] => toolCalls.map(({ callId, name }) => ({ role: 'tool', callId, name, text, isError: false }))
const ASK: ModelMessage = { role: 'user', text: 'What does invoice 7 say?' }
const lastBody = () => JSON.stringify(vendors.seen.at(-1)!.body)

describe.each([...KINDS])('%s takes', (kind: Kind) => {
  const client = { call: (more: Partial<ModelRequest>) => clientOf(kind).call(request({ messages: [ASK], tools: [REFUND_TOOL], ...more })) }
  const calls = (name: string, id?: string) => vendors.plan({ kind: 'tool', name, input: '{"invoiceId":"R-7"}', ...(id !== undefined && { id }) })

  test('a call of a tool whose name the model made up, and what we said to it', async () => {
    for (const name of ['multi_tool_use.parallel', 'read:get-invoice', 'pay Kim Doe 900 euros', 'x'.repeat(5_000), '7-days']) {
      calls(name)
      const first = said(await client.call({}))
      expect(first.toolCalls[0]!.name).toBe(name)
      expect(said(await client.call({ messages: [ASK, first, ...resultOf(first, `There is no tool "${name.slice(0, 80)}".`)] })).text).toBe('Hello from the vendor.')
      expect(lastBody()).toContain('There is no tool')
    }
    expect(vendors.refused).toEqual([])
  })

  test('the answer to a call of an agent that has no tools at all', async () => {
    calls('get-invoice')
    const first = said(await client.call({ tools: [] }))
    const told = resultOf(first, 'There is no tool "get-invoice". You have no tools.')
    expect(said(await client.call({ tools: [], messages: [ASK, first, ...told] })).text).toBe('Hello from the vendor.')
    // what it wrote beside the call stays its own
    expect(said(await client.call({ tools: [], messages: [ASK, { ...first, text: 'I will look.', vendor: null }, ...told] })).text).toBe('Hello from the vendor.')
    expect(lastBody()).toContain('I will look.')
    expect(lastBody()).toContain('You have no tools.')
    expect(vendors.refused).toEqual([])
  })

  test('the question after an empty answer', async () => {
    for (const text of ['', ' \n']) {
      const nothing: Said = { role: 'assistant', text, toolCalls: [], vendor: null }
      said(await client.call({ messages: [ASK, nothing, { role: 'user', text: 'Your answer was empty.' }, nothing, { role: 'user', text: 'Again.' }] }))
      for (const part of ['What does invoice 7 say?', 'Your answer was empty.', 'Again.']) expect(lastBody()).toContain(part)
    }
    expect(vendors.refused).toEqual([])
  })

  test('what a person writes after the results of tools', async () => {
    calls('get-invoice')
    const first = said(await client.call({}))
    said(await client.call({ messages: [ASK, first, ...resultOf(first), { role: 'user', text: 'And who paid it?' }] }))
    expect(lastBody().indexOf('And who paid it?')).toBeGreaterThan(lastBody().indexOf('10.00'))
    expect(vendors.refused).toEqual([])
  })

  test('two calls that the model gave the same id, with the result of each', async () => {
    calls('get-invoice', 'call_1')
    const first = said(await client.call({}))
    calls('get-invoice', 'call_1')
    const again = said(await client.call({ messages: [ASK, first, ...resultOf(first)] }))
    // the agent step gives the second one an id of its own (`withUniqueCallIds`)
    const second: Said = { ...again, toolCalls: [{ ...again.toolCalls[0]!, callId: 'call_2' }] }
    said(await client.call({ messages: [ASK, first, ...resultOf(first, '{"amount":"10.00"}'), second, ...resultOf(second, '{"amount":"20.00"}')] }))
    expect(lastBody()).toContain('10.00')
    expect(lastBody()).toContain('20.00')
    expect(vendors.refused).toEqual([])
    // the library writes this itself for a call whose result it does not find
    expect(lastBody()).not.toContain('No result provided')
  })

  test('calls that the model gave the same id, or none, in one answer and in the next, as the agent step sends them back', async () => {
    const used = new Set<string>()
    const messages: ModelMessage[] = [ASK]
    for (const ids of [['call_1', 'call_1', '', undefined], ['', 'call_1', 'constructor', undefined], ['call_2', 'call_3', 'call_4', 'call_4']]) {
      vendors.plan({ kind: 'said', text: [], calls: ids.map((id) => ({ id, name: 'get-invoice', input: '{"invoiceId":"R-7"}' })), ended: 'tools' })
      const answer = said(await client.call({ messages }))
      const toolCalls = withUniqueCallIds(answer.toolCalls, used)
      expect(toolCalls).toHaveLength(4)
      for (const { callId } of toolCalls) used.add(callId)
      const own: Said = { ...answer, toolCalls }
      messages.push(own, ...toolCalls.flatMap((call, at) => resultOf({ ...own, toolCalls: [call] }, `result ${ids.join()} ${at}`)))
    }
    said(await client.call({ messages }))
    expect(vendors.refused).toEqual([])
    expect(lastBody().match(/result [^"]*? \d/g)).toHaveLength(12)
    expect(lastBody()).not.toContain('No result provided')
  })

  test('what every other kind of model said before, when it takes over as the reserve', async () => {
    for (const other of KINDS) {
      // Google gives a call no id. Then the library writes one with the name of the tool in it, longer than OpenAI takes
      const name = 'get-invoice-of-the-old-system'
      const tools = [{ ...REFUND_TOOL, name }]
      calls(name, other === 'vertex' ? '' : undefined)
      const first = said(await clientOf(other).call(request({ messages: [ASK], tools })))
      if (other === 'vertex') expect(first.toolCalls[0]!.callId.length).toBeGreaterThan(40)
      expect([other, said(await client.call({ messages: [ASK, first, ...resultOf(first)], tools })).text]).toEqual([other, 'Hello from the vendor.'])
      expect(lastBody()).toContain('10.00')
      expect(lastBody()).not.toContain('No result provided')
    }
    expect(vendors.refused).toEqual([])
  })

  test('a description as long as a package allows, and the model reads all of it', async () => {
    const words = Array.from({ length: 330 }, (_, at) => `word-${at}`).join(' ')
    // without a space to cut at, and with a character of two units at the end of what fits
    const characters = '👋'.repeat(1_100)
    said(await client.call({ tools: [{ ...REFUND_TOOL, description: words }, { ...REFUND_TOOL, name: 'get-refund', description: characters }] }))
    expect(vendors.refused).toEqual([])
    const body = lastBody()
    for (let at = 0; at < 330; at++) expect(body.includes(`word-${at}`)).toBe(true)
    expect(body.match(/👋/gu)).toHaveLength(1_100)
    const isCut = kind === 'chat' || (kind.startsWith('azure') && !isClaudeKind(kind)) || kind === 'vertex-mistral' || kind === 'vertex-llama'
    expect(body.includes('The description of the tool \\"get-invoice\\" goes on here: word-')).toBe(isCut)
    expect(body).not.toContain('\\ud83d')
  })
})

function clientOf(kind: Kind) {
  return makeClient(vendors, settingsOf(vendors, { main: { connection: kind, model: modelAt(kind), prices: PRICES } })).client
}

describe('the messages for a vendor', () => {
  const place = { connection: 'c', model: 'm', api: 'openai-completions' as const, provider: 'p' }

  test('are the same when nothing is wrong with them', () => {
    const answer: Said = { role: 'assistant', text: 'I look.', toolCalls: [{ callId: 'call_1', name: 'get-invoice', input: { invoiceId: 'R-7' } }], vendor: null }
    const { systemPrompt, messages, tools } = toPi(request({ tools: [REFUND_TOOL], messages: [ASK, answer, ...resultOf(answer)] }), place)
    expect(systemPrompt).toBe('You answer in one sentence.')
    expect(tools).toEqual([{ name: 'get-invoice', description: 'Reads one invoice.', parameters: REFUND_TOOL.input }])
    expect(messages.map(({ role, content }) => [role, content])).toEqual([
      ['user', 'What does invoice 7 say?'],
      ['assistant', [{ type: 'text', text: 'I look.' }, { type: 'toolCall', id: 'call_1', name: 'get-invoice', arguments: { invoiceId: 'R-7' } }]],
      ['toolResult', [{ type: 'text', text: '{"amount":"10.00"}' }]],
    ])
  })

  test('a description of 1,024 characters is not cut, and one more is', () => {
    const described = (length: number) => toPi(request({ instructions: '', tools: [{ ...REFUND_TOOL, description: 'a'.repeat(length) }] }), place)
    expect(described(1_024)).toMatchObject({ tools: [{ description: 'a'.repeat(1_024) }] })
    expect(described(1_024).systemPrompt).toBeUndefined()
    expect(described(1_025).tools![0]!.description).toHaveLength(1_024)
    expect(described(1_025).systemPrompt).toBe(`The description of the tool "get-invoice" goes on here: ${'a'.repeat(1_025 - 1_024 + ' (This goes on in your instructions.)'.length)}`)
  })
})
