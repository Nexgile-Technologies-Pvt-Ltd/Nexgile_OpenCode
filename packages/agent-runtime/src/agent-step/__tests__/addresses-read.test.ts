/** The addresses that an agent writes into an action or into its answer, held against all that it was told (docs/agents/who-gets-it.md). */
import { describe, expect, test } from 'bun:test'
import type { ActionResult, JsonObject } from '../../contracts/index.ts'
import { MemoryCaseFiles } from '../../testing/memory-files.ts'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import type { StepHelper } from '../helper-step.ts'
import { type AgentStepRequest, type AgentStepServices, type FileOfCase, runAgentStep } from '../index.ts'
import type { StepTool } from '../types.ts'
import { calls, PlayedModel, PlayedGateway, type Played, readInvoice, says, services, stepRequest } from './support.ts'

const sendMail: StepTool = {
  ref: { kind: 'action', id: 'send-mail' }, name: 'send-mail', description: 'Sends a mail.',
  input: { type: 'object', required: ['to'], additionalProperties: false, properties: { to: { type: 'array', items: { type: 'string' } }, cc: { type: 'array', items: { type: 'string' } }, text: { type: 'string' } } },
}
const REFUSED: ActionResult = { kind: 'refused', code: 'address_not_read', message: 'Nothing that you have read says "mara@hil.test".' }
const mails = (answer: () => ActionResult = () => ({ kind: 'done', output: {}, receipt: 'a-1' }) as never) =>
  new PlayedGateway({ 'send-mail': answer, 'get-invoice': () => ({ kind: 'done', output: { note: 'From Mara\nmara@hill.test\n' }, receipt: 'seen-1' }) as never })
const sends = (to: string[], more: JsonObject = {}) => says('', calls(['send-mail', { to, ...more }]))
const DONE = says('{"decision":"refund"}')

class SeeingModel extends PlayedModel {
  takesPictures = async () => 1_000
}

async function work(script: readonly Played[], { gate = mails(), of, ...more }: { gate?: PlayedGateway; of?: Partial<AgentStepServices> } & Partial<AgentStepRequest> = {}) {
  const model = new SeeingModel([...script])
  const request = { ...stepRequest({ tools: [readInvoice, sendMail] }), ...more }
  const result = await runAgentStep(request, services(model, gate, of))
  return { result, model, sent: gate.requests.filter(({ tool }) => tool.kind === 'action').map(({ unread, insists }) => ({ unread, insists })) }
}
const NOTHING = { unread: undefined, insists: undefined }

describe('the input of an action', () => {
  test('has what the agent was told, what a tool has said and what the instructions say', async () => {
    const agent = { ...stepRequest({ tools: [readInvoice, sendMail] }).agent, instructions: 'Copies go to archive@lamps.test. Our addresses are first.last@lamps.test.' }
    const { sent } = await work([says('', calls(['get-invoice', { number: '1' }])), sends(['mara@hill.test'], { cc: ['archive@lamps.test', 'ada.berg@lamps.test'] }), DONE], { agent })
    expect(sent).toEqual([NOTHING])
  })

  test('has an address that nothing says, and the gateway hears it with the ones that were read', async () => {
    const { sent } = await work([says('', calls(['get-invoice', { number: '1' }])), sends(['mara@hil.test', 'bo@harbour.test', 'mara@hill.test']), DONE])
    expect(sent).toEqual([{ unread: [{ path: '/to/0', address: 'mara@hil.test', near: ['mara@hill.test'] }, { path: '/to/1', address: 'bo@harbour.test', near: [] }], insists: undefined }])
  })

  test('comes once more as it was after it was refused for that: the agent stays with it. With another address it is a new one', async () => {
    const gate = mails(() => REFUSED)
    const { sent } = await work([sends(['mara@hil.test'], { text: 'One' }), sends(['mara@hil.test'], { text: 'Two' }), sends(['mara@hill.example']), sends([], { cc: ['mara@hil.test'] }), DONE], { gate })
    expect(sent.map(({ insists }) => insists)).toEqual([undefined, true, undefined, undefined])
  })

  test('comes with one address put right and another one as it was: it has heard of that one too. A person more among several is new', async () => {
    const reads = says('', calls(['get-invoice', { number: '1' }]))
    const { sent } = await work([
      reads, sends(['mara@hil.test', 'bo@harbour.test']), sends(['bo@harbour.test', 'mara@hill.test']), sends(['mara@hill.test', 'bo@harbour.test', 'ada@wood.test']), sends(['bo@harbour.test']), sends(['mara@hill.test']), DONE,
    ], { gate: mails(() => REFUSED) })
    expect(sent.map(({ insists }) => insists)).toEqual([undefined, true, undefined, true, true])
  })

  test('can come from the no of a person, who knows better', async () => {
    const answers: ActionResult[] = [{ kind: 'refused', code: 'approval_refused', message: 'Ben said no: "Write to bo@harbour.test."' }]
    const { sent } = await work([sends(['mara@hill.test']), sends(['bo@harbour.test']), DONE], { gate: mails(() => answers.shift() ?? ({ kind: 'done', output: {}, receipt: 'a-1' } as never)) })
    expect(sent.at(-1)).toEqual(NOTHING)
  })

  test('was refused for something else: the next try is no second one', async () => {
    const gate = mails(() => ({ kind: 'refused', code: 'over_limit', message: 'mara@hil.test is too much.' }))
    const { sent } = await work([sends(['mara@hil.test']), sends(['mara@hil.test']), DONE], { gate })
    // and the words of the refusal quote the agent, so the address was not read there
    expect(sent).toEqual([0, 1].map(() => ({ unread: [{ path: '/to/0', address: 'mara@hil.test', near: [] }], insists: undefined })))
  })

  test('can come from a page that no program could read for sure, or from a file without a text: nobody knows better then', async () => {
    const scan = (unread: number[]): FileOfCase => ({ name: 'scan.pdf', kind: 'text', parts: [{ place: 'Page 1', text: 'Dear all' }], notes: [], pictures: { pages: [1], unread } })
    const given = { input: { papers: ['f1'] }, files: [{ field: 'papers.1', id: 'f1' }] }
    const through = async (file: FileOfCase) => (await work([sends(['mara@hil.test']), DONE], { ...given, of: { files: new MemoryCaseFiles({ f1: file }), pictures: { forModel: async () => ({ pictures: [], shown: [] }) } } })).sent[0]!.unread?.length ?? 0
    expect(await through(scan([]))).toBe(1)
    expect(await through(scan([1]))).toBe(0)
    expect(await through({ name: 'photo.heic', kind: 'no_text', why: 'format' } as unknown as FileOfCase)).toBe(0)
  })
})

describe('a helper', () => {
  const TASK = { type: 'object', properties: { task: { type: 'string' } }, required: ['task'], additionalProperties: false } as unknown as ObjectData
  const helper: StepHelper = {
    agentId: 'writer', name: 'ask-writer', title: 'The writer', description: 'Writes.', input: TASK as never, takes: TASK, writes: true, handsOver: [],
    requestFor: (call) => ({ ...stepRequest({ id: 'writer', role: 'You only write.', tools: [sendMail], outputSchema: TASK as never, output: TASK }), ...call }),
  }
  const asks = (task: string) => says('', calls(['ask-writer', { task }]))
  const team = (own: readonly Played[], ofHelper: readonly Played[]) => {
    const [first, second] = [new PlayedModel([...own]), new PlayedModel([...ofHelper])]
    const both: Played = (asked) => (asked.instructions.includes('You only write.') ? second : first).call(asked) as never
    return { heard: first, helped: second, model: [...own, ...ofHelper].map(() => both) }
  }
  const agent = { ...stepRequest({ tools: [readInvoice, sendMail] }).agent, team: { helpers: [helper], atOnce: 1 } }

  test('takes each address for a true one, so the agent hears it before the helper is asked, and takes the right one', async () => {
    const { heard, helped, model } = team([says('', calls(['get-invoice', { number: '1' }])), asks('Write to mara@hil.test.'), asks('Write to mara@hill.test.'), DONE], [sends(['mara@hill.test']), says('{"task":"written"}')])
    const { sent } = await work(model, { agent })
    expect(JSON.stringify(heard.requests.at(-1)!.messages)).toContain('You have read \\"mara@hill.test\\"')
    expect(helped.requests.length).toBe(2)
    expect(sent).toEqual([NOTHING])
  })

  test('has made one up: that it says so makes it no better for the agent that asked', async () => {
    const madeUp = says('{"task":"mara@hil.test"}')
    const { model } = team([asks('To whom does this go?'), sends(['mara@hil.test']), DONE], [madeUp, madeUp])
    const { sent } = await work(model, { agent })
    expect(sent).toEqual([{ unread: [{ path: '/to/0', address: 'mara@hil.test', near: [] }], insists: undefined }])
  })

  test('gets it when the agent asks once more with it', async () => {
    const { helped, model } = team([asks('Write to Mara, mara@hil.test, today.'), asks('Write to mara@hil.test.'), DONE], [says('{"task":"written"}')])
    await work(model, { agent })
    expect(helped.requests.length).toBe(1)
  })
})

describe('the answer of the step', () => {
  const schema = { type: 'object', properties: { to: { type: 'string' } }, required: ['to'], additionalProperties: false }
  const answering = (): Partial<AgentStepRequest> => ({ agent: { ...stepRequest({ tools: [readInvoice] }).agent, outputSchema: schema, output: undefined as never } })

  test('with an address that nothing says is written once more, and the right one is taken', async () => {
    const { result, model } = await work([says('', calls(['get-invoice', { number: '1' }])), says('{"to":"mara@hil.test"}'), says('{"to":"mara@hill.test"}')], answering())
    expect(result).toMatchObject({ kind: 'done', output: { to: 'mara@hill.test' } })
    expect(result).not.toHaveProperty('unread')
    expect((model.requests[2]!.messages.at(-1) as { text: string }).text).toStartWith('to: nothing that you have read says "mara@hil.test". You have read "mara@hill.test".')
  })

  test('that stays as it is counts, and whoever goes on with it knows which address was read nowhere', async () => {
    const { result } = await work([says('{"to":"mara@hil.test"}'), says('{"to":"mara@hil.test"}')], answering())
    expect(result).toMatchObject({ kind: 'done', output: { to: 'mara@hil.test' }, unread: [{ path: '/to', address: 'mara@hil.test', near: [] }] })
  })

  test('and its letter are told of at once, and that costs one more answer and not two', async () => {
    const letter = { type: 'object', properties: { to: { type: 'string' }, text: { type: 'string' } }, required: ['to', 'text'], additionalProperties: false }
    const answer = (to: string, name: string) => says(JSON.stringify({ to, text: `Dear ${name}, the lamp is on its way.` }))
    const of = { agent: { ...stepRequest({ tools: [readInvoice] }).agent, outputSchema: letter, output: undefined as never } }
    const { result, model } = await work([says('', calls(['get-invoice', { number: '1' }])), answer('mara@hil.test', '[Name]'), answer('mara@hill.test', 'Mara')], of)
    const told = (model.requests[2]!.messages.at(-1) as { text: string }).text
    expect([told.includes('[Name]'), told.includes('You have read "mara@hill.test".')]).toEqual([true, true])
    expect([result.kind, model.requests.length]).toEqual(['done', 3])
  })

  test('with other words than addresses costs nothing', async () => {
    const { result, model } = await work([DONE])
    expect(result).toMatchObject({ kind: 'done' })
    expect(model.requests).toHaveLength(1)
  })
})
