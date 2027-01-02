/** An agent that answers questions about tables: what its model is told, how it hears what a query came to, and how often it may put one right. */
import { describe, expect, test } from 'bun:test'
import { QUERY_RULES } from '@nexgile/agent-spec/asked'
import type { AgentPackage, BusinessObject } from '@nexgile/agent-spec/schema'
import type { ActionResult, Json, ModelRequest } from '../../contracts/index.ts'
import type { FoundColumn } from '@nexgile/agent-spec/own-tables'
import { createContentChecks, MemoryHiddenValues, parseContentPolicy } from '../../content-checks/index.ts'
import type { GivenTable } from '../../own-tables/index.ts'
import { figureMap } from '../../testing/figures.ts'
import { chatWorkflowId, withChats } from '@nexgile/agent-spec/chats'
import { MAX_TOOL_TEXT } from '../data-text.ts'
import { answerText } from '../asked-step.ts'
import { type AgentStepRequest, agentRequests, type CaseFiles, runAgentStep } from '../index.ts'
import type { AnswerReader } from '../live-answer.ts'
import { JudgingModel } from './judging.ts'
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

/** Fifty more things than a model can be told in full. */
function withManyThings(pkg: AgentPackage): string[] {
  const { order } = pkg.objects as Record<string, BusinessObject>
  const names = Array.from({ length: 50 }, (_, at) => `thing-${at}`)
  for (const id of names) pkg.objects[id] = { ...order!, id, title: `Things of kind ${id}`, description: 'Something else.', questions: { ...order!.questions!, also: [] }, fields: Object.fromEntries(Array.from({ length: 30 }, (_, at) => [`part_${at}`, { type: 'string', title: `Part ${at}`, agents_may: ['show'] }])), key: ['part_0'] } as BusinessObject
  ;(pkg.reads['ask-figures']!.call as { question: string[] }).question.push(...names)
  return names
}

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
  test('tells the vendor how much is the same for every question, where the words of one choose the rest', async () => {
    const pkg = figures()
    const askedFor = async (text: string): Promise<{ same: string; rest: string }> => {
      const model = new PlayedModel([says('Hello.')])
      await runOnce(model, new PlayedGateway({}), request(text, { pkg }))
      const [{ instructions, shared = instructions.length }] = model.requests as [ModelRequest]
      return { same: instructions.slice(0, shared), rest: instructions.slice(shared) }
    }
    // all tables of a small map in full, and nothing but what a question adds behind them
    const [plain, year] = [await askedFor('How many complaints?'), await askedFor('Turnover in fiscal year 2026?')]
    expect(year.same).toBe(plain.same)
    expect(plain.same).toContain('## complaint: ')
    expect(plain.same).toContain('Links, the only ways to JOIN')
    expect(year.rest).toStartWith('\n\n')
    expect(year.rest).toContain('ask them from when to when it goes')

    // of a large one the question chooses the tables, so what is the same ends before them
    withManyThings(pkg)
    const [one, other] = [await askedFor('How did turnover (orders) change?'), await askedFor('What about thing-7?')]
    expect(other.same).toBe(one.same)
    expect(one.same).toContain('# Questions about tables')
    expect(one.same).not.toContain('\n## order: Orders')
    expect(one.rest).toContain('## order: Orders')
  })
  test('when the business year begins, by the word of the map, and where it does not say that, to ask the person who speaks of one (#2215)', async () => {
    const toldOf = async (text: string, words: object = {}): Promise<string> => {
      const pkg = figures()
      Object.assign(pkg.words, words)
      const model = new PlayedModel([says('Hello.')])
      await runOnce(model, new PlayedGateway({}), request(text, { pkg }))
      return model.requests[0]!.instructions
    }
    const year = { id: 'year', title: 'Fiscal year', description: 'The twelve months by which we count.', business_year: { begins_in: 10, called_after: 'end' }, state: 'approved', source: { kind: 'person', ref: 'The head of finance' }, owner: 'role:finance-head', valid: { from: '2027-01-01', until: null } }
    const SAID = '"Fiscal year": the business year of the company goes from the first of October to the end of September.'
    // for every question, so that what the model has read before is the same
    for (const text of ['How many complaints?', 'Turnover in fiscal year 2026?']) expect(await toldOf(text, { year })).toContain(SAID)
    for (const own of [{ state: 'draft' }, { valid: { from: '2027-01-01', until: '2027-05-31' } }]) expect(await toldOf('Turnover in fiscal year 2026?', { year: { ...year, ...own } })).not.toContain(SAID)
    expect(await toldOf('Turnover in fiscal year 2026?')).toContain('The map does not say when the business year of the company begins. When the person speaks of a business, fiscal or financial year, ask them from when to when it goes')
    expect(await toldOf('How many complaints?')).not.toContain('business year')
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
    const names = withManyThings(pkg)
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

describe('the tables in the files of the person', () => {
  const column = (name: string, values: string[]): FoundColumn => ({ name, heading: name, letter: 'A', type: 'text', hasGaps: false, unit: null, values })
  const table = (values: string[]): GivenTable => ({ place: { caseId: 'case-1', file: 'file-1', sheet: 1 }, fileName: 'cards.csv', sheet: null, ofSheets: 1, columns: [column('card', values)], unique: [], count: 1, notes: [], csv: '' })
  const ofFiles = (values: string[]) => {
    const pkg = figures()
    ;(pkg.reads['ask-figures']!.call as { given_tables?: true }).given_tables = true
    const heard: unknown[] = []
    const files: CaseFiles = { read: async () => null, rows: async () => null, givenTables: async (question) => (heard.push(question), { tables: [table(values)], without: [] }) }
    return { asked: request('Which cards?', { pkg }), files, heard }
  }
  const checks = (card: 'hide' | 'refuse') => createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => parseContentPolicy({ places: { from_outside: { card } } }) })

  test('stand beside the message as data, and are looked up for the person who asks', async () => {
    const { asked, files, heard } = ofFiles(['red', 'blue'])
    const model = new PlayedModel([says('Hello.')])
    await runAgentStep(asked, services(model, new PlayedGateway({}), { files }))
    expect(model.requests[0]!.messages.at(-1)!.text).toMatch(/<data-([0-9a-f]{16}) source="the tables in the files that the person has added">\n## cards: cards\.csv\n[^]*blue[^]*\n<\/data-\1>/)
    expect(model.requests[0]!.instructions).not.toContain('cards.csv')
    expect(heard).toEqual([{ areaId: 'finance', caseId: 'case-1', personId: 'mia', timeZone: expect.any(String) }])
  })

  test('go through the checks of the content: a value that the area hides is hidden, and one that it refuses never gets to a model', async () => {
    const { asked, files } = ofFiles(['4111 1111 1111 1111'])
    const model = new PlayedModel([says('Hello.')])
    const hidden = services(model, new PlayedGateway({}), { files, content: checks('hide') })
    expect((await runAgentStep(asked, hidden)).kind).toBe('done')
    expect(model.requests[0]!.messages.at(-1)!.text).toMatch(/\[card 1 [a-z]{5}\]/)
    // four digits alone stand now and then in the number of an event
    expect(JSON.stringify([model.requests, [...hidden.record.events.values()]])).not.toMatch(/4111 ?1111/)
    expect([...hidden.record.events.values()]).toContainEqual(expect.objectContaining({ type: 'content.checked', place: 'from_outside', found: [expect.objectContaining({ kind: 'card', rule: 'hide' })] }))
    const none = new PlayedModel([says('Hello.')])
    expect(await runAgentStep(asked, services(none, new PlayedGateway({}), { files, content: checks('refuse') })))
      .toMatchObject({ kind: 'failed', code: 'content_refused', message: expect.stringMatching(/^The rules of the area do not let the tables in the files of the person in: \d card numbers?\.$/), use: { modelCalls: 0 } })
    expect(none.requests).toEqual([])
  })

  test('are not looked for where no tool asks about them', async () => {
    const { files, heard } = ofFiles(['red'])
    const model = new PlayedModel([says('Hello.')])
    await runAgentStep(request('Which cards?'), services(model, new PlayedGateway({}), { files }))
    expect(heard).toEqual([])
    expect(JSON.stringify(model.requests)).not.toContain('cards.csv')
  })
})

describe('what a query came to', () => {
  test('is told in sentences and lines, marked as data, and the notes stand apart from it', async () => {
    const model = new PlayedModel([says('', ask('select 1')), says('Turnover was 30 EUR. [source 1]')])
    const facts = ['Turnover of all 2 lines together: 30.00 EUR.']
    const { result } = await runOnce(model, new PlayedGateway({ 'ask-figures': () => ({ ...answer([['2027-01', '10.00'], ['2027-02', '20.00']], { facts }), notes: ['The company has a number of its own for this.'] }) as ActionResult }), request('turnover'))
    const text = lastOf(model.requests[1]!)
    expect(text).toMatch(/^<data-\w+ source="read ask-figures">\nTurnover of all 2 lines together: 30\.00 EUR\.\n2 lines\. Each has: \["month","Turnover \(EUR\)"\]\n\["2027-01","10\.00"\]\n\["2027-02","20\.00"\]\n<\/data-\w+>\nAbout this answer, and to be taken into account:\n<(data-\w+) source="notes on the answer">\n- The company has a number of its own for this\.\n<\/\1>/)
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

describe('a figure that nobody has looked up', () => {
  const told = 'Last week (24 to 30 May 2027) we turned over 14,395.73 EUR.'
  /** The second question of a conversation, after an answer with a figure. */
  const second = (text: string, pkg?: AgentPackage): AgentStepRequest => {
    const asked = request(text, pkg && { pkg })
    return { ...asked, chat: { ...asked.chat!, history: [{ by: 'person', text: 'What did we turn over last week?', sentAt: '2027-06-01T08:58:00Z' }, { by: 'agent', text: told }] } }
  }
  /** The answer from before has its place in the messages. */
  const plays = (script: Array<ReturnType<typeof says>>) => new PlayedModel([says(told), ...script])
  const gateway = () => new PlayedGateway({ 'ask-figures': () => answer([['2027-05', '129.10']]) })

  test('does not get out: the agent hears that it has to ask, and the person gets the figure of the tables', async () => {
    const [model, system] = [plays([says('Yesterday we turned over 2,730.83 EUR.'), says('', ask("SELECT turnover FROM order WHERE during('yesterday')")), says('Yesterday we turned over 129.10 EUR.')]), gateway()]
    const { result } = await runOnce(model, system, second('And yesterday?'))
    expect(lastOf(model.requests[1]!)).toBe(
      'Nothing that you have read says 2,730.83 EUR, and you have asked no table for this answer. Ask with ask-figures first, for the rows and the days that are meant now, and take each figure from what comes back. When the tables do not hold it, say so without a figure.',
    )
    expect(system.requests.length).toBe(1)
    expect(result).toMatchObject({ kind: 'done', output: { text: 'Yesterday we turned over 129.10 EUR.' } })
  })
  test('does not get out because a rule for queries has the same number in an example', async () => {
    expect(QUERY_RULES).toContain('an order in 90 days')
    const model = plays([says('It was 90 EUR.'), says('I cannot answer this from these tables.')])
    const { result } = await runOnce(model, gateway(), second('And yesterday?'))
    expect(result).toMatchObject({ kind: 'done', output: { text: 'I cannot answer this from these tables.' } })
  })
  test('is named by the figure alone, however often it is written, and a figure that it invents again does not count as read', async () => {
    const model = plays([says('It was 5 EUR.'), says('It was really 5 EUR, not 6 EUR.'), says('It was 5 EUR.')])
    const { result } = await runOnce(model, gateway(), second('And yesterday?'))
    expect(lastOf(model.requests[2]!)).toStartWith('Nothing that you have read says 5 EUR or 6 EUR, and')
    expect(result).toMatchObject({ kind: 'failed', code: 'answer_invalid' })
  })
  test.each([
    ['a figure from before', 'It was 14.395,73 € for the week. Do you want yesterday alone?'],
    ['a question back', 'Do you mean:\n1. net turnover\n2. gross turnover?'],
    ['no answer', 'I cannot answer this from these tables: they hold the days until 31 May 2027.'],
    ['a figure of the person', 'You say 777 EUR. Shall I look it up?'],
  ])('goes out as it is: %s', async (_what, text) => {
    const model = plays([says(text)])
    const { result } = await runOnce(model, gateway(), second('Was it 777 EUR yesterday?'))
    expect(result).toMatchObject({ kind: 'done', output: { text } })
    expect(model.requests.length).toBe(1)
  })
  test('a query that was refused is no answer of the tables', async () => {
    const model = plays([says('', ask('select turn from order')), says('It was 5 EUR.'), says('I cannot answer this from these tables.')])
    const { result } = await runOnce(model, new PlayedGateway({ 'ask-figures': refused }), second('And yesterday?'))
    expect(result).toMatchObject({ kind: 'done', output: { text: 'I cannot answer this from these tables.' } })
  })
  test('what is worked out from the lines of an answer goes out', async () => {
    const model = plays([says('', ask("SELECT turnover FROM order WHERE during('yesterday')")), says('It was 129.10 EUR, about 0.9 % of last week.')])
    expect((await runOnce(model, gateway(), second('And yesterday?'))).result.kind).toBe('done')
  })
  test('is never read by the person while it is written, and what is written behind a query is', async () => {
    const shown: string[] = []
    const reader = { enough: new AbortController().signal, begins: () => Promise.resolve(), tell: () => Promise.resolve(), show: ({ text }: { text: string }) => (shown.push(text), Promise.resolve()) } as unknown as AnswerReader
    const model = new JudgingModel([says(told), says('It was 2,730.83 EUR yesterday.'), says('', ask("SELECT turnover FROM order WHERE during('yesterday')")), says('It was 129.10 EUR yesterday.')], {})
    const { kind } = await runAgentStep({ ...second('And yesterday?'), reader }, services(model, gateway()))
    expect(kind).toBe('done')
    expect(shown.filter((one) => one.includes('2,7'))).toEqual([])
    expect(shown.some((one) => one.includes('129.10'))).toBe(true)
  })
})
