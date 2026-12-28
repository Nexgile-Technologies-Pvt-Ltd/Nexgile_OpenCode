/** An agent that answers questions about tables: what its model is told, how it hears what a query came to, and how often it may put one right. */
import { describe, expect, test } from 'bun:test'
import { QUERY_RULES } from '@nexgile/agent-spec/asked'
import type { AgentPackage, BusinessObject } from '@nexgile/agent-spec/schema'
import type { ActionResult, Json, ModelRequest } from '../../contracts/index.ts'
import { figureMap } from '../../testing/figures.ts'
import { chatWorkflowId, withChats } from '@nexgile/agent-spec/chats'
import { MAX_TOOL_TEXT } from '../data-text.ts'
import { answerText } from '../asked-step.ts'
import { type AgentStepRequest, agentRequests, runAgentStep } from '../index.ts'
import { calls, nothingKept, PlayedGateway, PlayedModel, ProcessStopped, runOnce, says, services, TestContext } from './support.ts'

/** The package with its conversations. A copy, because a package that was read is frozen. */
const figures = (): AgentPackage => structuredClone(withChats(figureMap()))
const { requestFor } = agentRequests({ dollarsFor: () => '1' })
const request = (text: string, { pkg = figures(), history = [] }: { pkg?: AgentPackage; history?: string[] } = {}): AgentStepRequest => ({
  ...requestFor({ pkg, agentId: 'figures', key: 'answer', scope: { areaId: 'finance', runId: 'run-1', caseId: 'case-1', releaseDigest: 'sha256:made-up' }, workflowId: chatWorkflowId('figures'), forPerson: 'mia', input: {}, observationIds: [], startedAt: '2027-06-01T09:00:00Z' }),
  chat: { history: history.map((one) => ({ by: 'person' as const, text: one, sentAt: '2027-06-01T08:59:00Z' })), sources: [], text, sentAt: '2027-06-01T09:00:00Z' },
})
const answer = (rows: Array<Array<string | null>>, more: object = {}): ActionResult => ({ kind: 'done', output: { columns: [{ title: 'month', kind: 'month' }, { title: 'Turnover', kind: 'number', unit: 'EUR', number: 'turnover', how: 'sum' }], rows, ...more }, receipt: 'obs-1' })
const refused = (): ActionResult => ({ kind: 'refused', code: 'bad_query', message: 'The query cannot be asked. order has no column "turn".' })
const ask = (query: string) => calls(['ask-figures', { query }])
const lastOf = ({ messages }: ModelRequest) => messages.at(-1)!.text

describe('what the model of such an agent is told', () => {
  test('the rules of a query, the tables of its tool and that the person sees the lines', async () => {
    const model = new PlayedModel([says('Hello.')])
    await runOnce(model, new PlayedGateway({}), request('How did turnover change?'))
    const [{ instructions, tools }] = model.requests as [ModelRequest]
    expect(instructions).toContain('# Questions about tables\n\nThis is for the tool "ask-figures".')
    expect(instructions).toContain(QUERY_RULES)
    expect(instructions).toContain('## order: Orders')
    expect(instructions).toContain('do not write the table again')
    expect(instructions).not.toContain('bank_account')
    expect(tools).toMatchObject([{ name: 'ask-figures', input: { properties: { query: { type: 'string', description: 'One SELECT over the names of the tables, as your instructions say it.' } } } }])
  })
  test('the same for every person and every question of a small map', async () => {
    const heard = new Set<string>()
    for (const text of ['How did turnover change?', 'How many complaints?']) {
      const model = new PlayedModel([says('Hello.')])
      await runOnce(model, new PlayedGateway({}), request(text))
      heard.add(model.requests[0]!.instructions)
    }
    expect(heard.size).toBe(1)
  })
  test('an entry that is not in use is not told, and with none of them the model knows that it can ask nothing', async () => {
    const pkg = figures()
    for (const [id, { valid }] of Object.entries(pkg.objects)) if (id !== 'customer') valid.until = '2027-05-31'
    const model = new PlayedModel([says('Hello.')])
    await runOnce(model, new PlayedGateway({}), request('turnover', { pkg }))
    expect(model.requests[0]!.instructions).toContain('## customer: Customers')
    expect(model.requests[0]!.instructions).not.toContain('turnover (in EUR)')
    pkg.objects.customer!.valid.until = '2027-05-31'
    await runOnce(model, new PlayedGateway({}), request('turnover', { pkg }))
    expect(model.requests[1]!.instructions).toContain('None of its tables is in use now, so it answers nothing.')
  })
  test('of a large map the tables that fit, and a tool that tells of the others', async () => {
    const pkg = figures()
    const { order } = pkg.objects as Record<string, BusinessObject>
    const names = Array.from({ length: 50 }, (_, at) => `thing-${at}`)
    for (const id of names) pkg.objects[id] = { ...order!, id, title: `Things of kind ${id}`, description: 'Something else.', questions: { ...order!.questions!, also: [] }, fields: Object.fromEntries(Array.from({ length: 30 }, (_, at) => [`part_${at}`, { type: 'string', title: `Part ${at}`, agents_may: ['show'] }])), key: ['part_0'] } as BusinessObject
    ;(pkg.reads['ask-figures']!.call as { question: string[] }).question.push(...names)
    const model = new PlayedModel([says('', calls(['look-up-tables', { tables: ['thing_7', 'nothing'] }])), says('', calls(['look-up-tables', { tables: ['nothing'] }])), says('It is so.')])
    const gateway = new PlayedGateway({})
    const { result } = await runOnce(model, gateway, request('and without Austria?', { pkg, history: ['How did turnover (orders) change?', 'Thank you'] }))
    const [first, second, third] = model.requests as [ModelRequest, ModelRequest, ModelRequest]
    expect(first.tools.map(({ name }) => name)).toEqual(['ask-figures', 'look-up-tables'])
    expect(first.instructions).toContain('## order: Orders')
    expect(first.instructions).toContain('- thing_7: Things of kind thing-7. Something else.')
    expect(first.instructions).not.toContain('## thing_7')
    expect(lastOf(second)).toStartWith('## thing_7: Things of kind thing-7\n')
    expect(lastOf(second)).toEndWith('There is no table "nothing". The tables are order, order_line, customer, product, invoice, complaint, ' + names.map((name) => name.replace('-', '_')).join(', ') + '.')
    expect((third.messages.at(-1) as { isError: boolean }).isError).toBe(true)
    // nobody outside was asked for it
    expect([gateway.requests.length, result.kind]).toEqual([0, 'done'])
  })
})

describe('what a query came to', () => {
  test('is told in sentences and lines, marked as data, and the notes stand outside of it', async () => {
    const model = new PlayedModel([says('', ask('select 1')), says('Turnover was 30 EUR. [source 1]')])
    const facts = ['Turnover of all 2 lines together: 30.00 EUR.']
    const { result } = await runOnce(model, new PlayedGateway({ 'ask-figures': () => ({ ...answer([['2027-01', '10.00'], ['2027-02', '20.00']], { facts }), notes: ['The company has a number of its own for this.'] }) as ActionResult }), request('turnover'))
    const text = lastOf(model.requests[1]!)
    expect(text).toMatch(/^<data-\w+ source="read ask-figures">\nTurnover of all 2 lines together: 30\.00 EUR\.\n2 lines\. Each has: \["month","Turnover \(EUR\)"\]\n\["2027-01","10\.00"\]\n\["2027-02","20\.00"\]\n<\/data-\w+>\nAbout this answer:\n- The company has a number of its own for this\./)
    expect(result).toMatchObject({ kind: 'done', output: { text: 'Turnover was 30 EUR. [source 1]', sources: [{ number: 1, receipt: 'obs-1', tool: 'read:ask-figures' }] } })
  })
  test('of a thousand lines the model gets the first hundred, and never more than a tool may say', () => {
    const rows = Array.from({ length: 1000 }, (_, at) => [`${at}`, 'x'.repeat(30)])
    const text = answerText({ columns: [{ title: 'a', kind: 'text' }, { title: 'b', kind: 'text' }], rows, more: true } as unknown as Json)
    expect(text).toStartWith('1000 lines, and there are more of them that nobody has read. Each has: ["a","b"]\n["0",')
    expect(text).toEndWith('(900 more lines are left out here. The person sees them.)')
    expect(text.length).toBeLessThan(MAX_TOOL_TEXT)
    expect(answerText({ columns: [{ title: 'a', kind: 'text' }], rows: [] } as unknown as Json)).toBe('No line.')
  })
})

describe('a query that cannot be asked', () => {
  const wrong = (count: number) => Array.from({ length: count }, (_, at) => says('', ask(`select turn from order -- ${at}`)))
  test('may be put right twice, and a third time nothing is asked', async () => {
    const gateway = new PlayedGateway({ 'ask-figures': refused })
    const model = new PlayedModel([...wrong(4), says('I cannot answer this from these tables.')])
    const { result } = await runOnce(model, gateway, request('turnover'))
    expect(gateway.requests.length).toBe(3)
    expect(lastOf(model.requests[1]!)).toBe('Refused (bad_query): The query cannot be asked. order has no column "turn".\nNothing happened.')
    expect(lastOf(model.requests[4]!)).toBe('A query has been put right 2 times, and it could still not be asked, so this one was not sent. Do not ask again. Say in your answer what you could not find out, and why.')
    expect(result.kind).toBe('done')
  })
  test('one that works begins a new count, and wrong ones beside each other are one try', async () => {
    let asked = 0
    const good = new Set([3])
    const gateway = new PlayedGateway({ 'ask-figures': () => (good.has(++asked) ? answer([['2027-01', '1.00']]) : refused()) })
    const model = new PlayedModel([...wrong(4), says('Done.')])
    await runOnce(model, gateway, request('turnover'))
    expect(gateway.requests.length).toBe(4)

    const many = new PlayedGateway({ 'ask-figures': refused })
    const beside = () => says('', calls(['ask-figures', { query: 'a' }], ['ask-figures', { query: 'b' }], ['ask-figures', { query: 'c' }]))
    await runOnce(new PlayedModel([beside(), says('', ask('d')), says('', ask('e')), says('', ask('f')), says('Done.')]), many, request('turnover'))
    expect(many.requests.length).toBe(5)
  })
  test('is counted the same after a stop of the process, at every place', async () => {
    for (let after = 1; after <= 7; after++) {
      const [kept, gateway, model] = [nothingKept(), new PlayedGateway({ 'ask-figures': refused }), new PlayedModel([...wrong(4), says('Done.')])]
      const asked = request('turnover')
      const first = services(model, gateway, { ctx: new TestContext(kept, { after, result: 'kept' }) })
      await expect(runAgentStep(asked, first)).rejects.toBeInstanceOf(ProcessStopped)
      const { kind } = await runAgentStep(asked, services(model, gateway, { ctx: new TestContext(kept) }))
      expect([after, kind, new Set(gateway.requests.map(({ requestKey }) => requestKey)).size]).toEqual([after, 'done', 3])
    }
  })
})
