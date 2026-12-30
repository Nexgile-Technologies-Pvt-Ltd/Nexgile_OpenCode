/** The test that is made of a conversation (CHT-6). That it passes at once is tried with the real program: apps/platform-api/src/studio/tries/__tests__/real-chats.integration.ts. */
import { describe, expect, test } from 'bun:test'
import { parse } from 'yaml'
import { TestSchema } from '@nexgile/agent-spec/schema'
import { approval, question, said } from '../../__tests__/made-up'
import { chatTestOf, factsOf, linesOf, NOTHING_WANTED, proposedFor, testedTurns, type Wanted } from '../chat-test'
import type { TurnOfModel } from '../talk'
import { answer, asked, HELPDESK, MODEL, OF_RULES, RULES, source, talk, tool } from './made-up'

const INVOICE = tool({ key: 'invoice' })
const BOOKED = tool({ key: 'book', kind: 'action', id: 'book-refund', input: { value: { invoiceId: 'INV-1', amount: '120.00' } }, output: { value: { refundId: 'R-1' } } })
const CHAT_OF: Parameters<typeof chatTestOf>[1] = { agent: 'refunds', as: { roles: ['employee'] } }
const nothingKept = () => null
const read = (text: string) => TestSchema.parse(parse(text))

const turnOf = (number: number, text: string, one: TurnOfModel['answer'], more: Partial<TurnOfModel> = {}): TurnOfModel => ({ group: one.try.group, turn: number, text, files: [], answer: one, ...more })
/** One message and its answer, with what the agent did for it. */
const said1 = (tools: Parameters<typeof tool>[0][], more: Partial<TurnOfModel> = {}, text = 'It is paid.') => turnOf(1, 'Is INV-1 paid?', answer(talk(text), { more: { tools: tools.map(tool) } }), more)

function make(turns: readonly TurnOfModel[], { wanted, title = 'Is INV-1 paid?', chat = CHAT_OF, kept = nothingKept }: { wanted?: Record<number, Partial<Wanted>>; title?: string; chat?: typeof CHAT_OF; kept?: Parameters<typeof chatTestOf>[5] } = {}) {
  const tested = testedTurns(turns)
  const all = new Map(tested.map((turn) => [turn.group, wanted ? { ...NOTHING_WANTED, ...wanted[turn.turn] } : proposedFor(turn, MODEL)]))
  const made = chatTestOf(HELPDESK.package, chat, tested, all, title, kept)
  if (!made.text.ok) throw new Error(made.text.problem)
  return { ...made, test: read(made.text.text), yaml: made.text.text }
}

describe('what an answer has to hold is proposed', () => {
  test('from the numbers that were read for it, with the word behind them when that was read too', () => {
    expect(factsOf('INV-1 over 120.00 EUR is **paid** since 3 days [source 1].', [INVOICE])).toEqual(['INV-1', '120.00'])
    expect(factsOf('It can go back within **30 days** [source 1]. It costs 24.80, or 99.', [RULES])).toEqual(['30 days', '24.80'])
    expect(factsOf('Everything is fine.', [INVOICE])).toEqual([])
    expect(factsOf('INV-1', [BOOKED])).toEqual([])
    // no more than somebody reads
    expect(factsOf('1 2 3 4 5', [tool({ key: 'x', output: { value: ['1', '2', '3', '4', '5'] } })])).toHaveLength(3)
  })
  test('with the reads that its sentences name', () => {
    const turn = testedTurns([turnOf(1, 'What are the rules?', answer(talk('Within 30 days. [source 1] [source 2]', { sources: [OF_RULES, source({ number: 2, tool: 'code:calculate', key: null })] }), { more: { tools: [RULES] } }))])[0]!
    expect(proposedFor(turn, MODEL)).toEqual({ ...NOTHING_WANTED, has: '30 days', sources: ['read:find-rules'] })
  })
  test('one on each line, and none twice', () => {
    expect(linesOf(' 30 days \n\n30 days\ninv-1\n')).toEqual(['30 days', 'inv-1'])
  })
})

describe('the file', () => {
  test('holds the messages, what each answer has to hold, what the systems gave, and what was done', () => {
    const rules = turnOf(1, 'What are the rules?', answer(talk('Within 30 days. [source 1]', { sources: [OF_RULES] }), { one: asked(1), more: { tools: [RULES] } }))
    const ask = approval({ action: 'book-refund' }, { role: 'employee', state: 'given' })
    const refund = turnOf(2, 'Please refund INV-1.', answer(talk('120.00 EUR are on their way.', { sources: [source()] }), { one: asked(2, 2), more: { tools: [INVOICE, BOOKED], asks: [ask] }, seen: { said: [said(1, { do: 'decide', ask: ask.id, answer: 'yes', reason: null })] } }))
    const { test: made, path, yaml } = make([rules, refund], { title: 'The rules and a refund' })
    expect(path).toBe('tests/the-rules-and-a-refund.yaml')
    expect(yaml).toStartWith('# Made from a conversation in Studio.')
    expect(made).toEqual({
      id: 'the-rules-and-a-refund', title: 'The rules and a refund', agent: 'refunds', at: '2027-03-01T08:00:00Z',
      input: {},
      talk: [
        { says: 'What are the rules?', answer: { has: ['30 days'], sources: ['read:find-rules'] } },
        { says: 'Please refund INV-1.', answer: { has: ['120.00'], sources: ['read:get-invoice'] } },
      ],
      answers: [{ step: 'answer', by: 'role:employee', answer: 'yes' }],
      // the documents of the package are in the package
      recorded: [{ read: 'get-invoice', with: { invoiceId: 'INV-1' }, gave: { invoiceId: 'INV-1', customerId: 'C-1', amount: '120.00', status: 'paid' } }, { action: 'book-refund', with: { invoiceId: 'INV-1', amount: '120.00' }, gave: { refundId: 'R-1' } }],
      expect: { state: 'done', actions: [{ action: 'book-refund', times: 1, with: { invoiceId: 'INV-1', amount: '120.00' } }] },
    } as never)
  })
  test('says who writes when that is not the one whom the package names first', () => {
    expect(make([said1([])]).test.person).toBeUndefined()
    expect(make([said1([])], { chat: { agent: 'refunds', as: { roles: ['finance-lead'] } } }).test.person).toEqual({ account: 'somebody', roles: ['role:finance-lead'] } as never)
    // what they were called belongs to what the agent heard and did (FIN-7)
    expect(make([said1([])], { chat: { agent: 'refunds', as: { roles: ['employee'], name: 'Mia Member', email: 'mia.member@example.test' } } }).test.person).toEqual({ account: 'somebody', roles: ['role:employee'], name: 'Mia Member', email: 'mia.member@example.test' } as never)
  })
  test('leaves out a message that was stopped or failed, for nobody can say what its answer holds', () => {
    const stopped = turnOf(2, 'Tell me everything', answer(talk('Well'), { one: asked(2, 2, { state: 'stopped' }) }))
    const failed = turnOf(3, 'And now?', answer(null, { one: asked(3, 3, { state: 'failed' }) }))
    const unread = turnOf(4, 'And then?', { try: asked(4, 4), seen: null })
    expect(make([said1([]), stopped, failed, unread]).test.talk).toHaveLength(1)
  })
  test('has what must not be said, and nothing for an answer that may be any', () => {
    const { talk } = make([said1([])], { wanted: { 1: { has: ' paid \n\n', hasNot: 'cannot\n900' } } }).test
    expect(talk).toEqual([{ says: 'Is INV-1 paid?', answer: { has: ['paid'], has_not: ['cannot', '900'] } }] as never)
    expect(make([said1([])], { wanted: {} }).test.talk).toEqual([{ says: 'Is INV-1 paid?' }] as never)
  })
  test('takes a name of its own when that of another test fits, and another title is no name of a file', () => {
    expect(make([said1([])], { title: 'A talk about a refund' }).path).toBe('tests/a-talk-about-a-refund-2.yaml')
    expect(make([said1([])], { title: '???' }).path).toMatch(/^tests\/[a-z0-9-]+\.yaml$/)
  })
  test('has a file of a message with its text, and one that was handed in as somebody took it over', () => {
    const files = [{ name: 'note.txt', text: 'Broken.' }, { name: 'scan.pdf', file: 1 }, { name: 'left.pdf', file: 2 }] as never
    const kept = (id: string) => (String(id) === '1' ? { name: 'scan.pdf', text: 'INV-1 came broken.' } : null)
    expect(make([said1([], { files })], { kept }).test.talk![0]).toMatchObject({ files: [{ name: 'note.txt', text: 'Broken.' }, { name: 'scan.pdf', text: 'INV-1 came broken.' }] })
  })
})

describe('what the systems answered', () => {
  const recorded = (tools: Parameters<typeof tool>[0][]) => make([said1(tools)], { wanted: {} }).test.recorded
  test('stands there once when it was asked twice, and again after something was done', () => {
    expect(recorded([INVOICE, { ...INVOICE, key: 'b' }])).toHaveLength(1)
    const later = { ...INVOICE, key: 'c', output: { value: { invoiceId: 'INV-1', customerId: 'C-1', amount: '120.00', status: 'refunded' } } }
    expect(recorded([INVOICE, BOOKED, later])!.map((one) => ('read' in one ? one.gave : one.action))).toMatchObject([{ status: 'paid' }, 'book-refund', { status: 'refunded' }])
    expect(recorded([INVOICE, BOOKED, { ...INVOICE, key: 'd' }])).toHaveLength(3)
  })
  test('leaves out what another run would say in other words, and keeps what somebody said or a system gave', () => {
    // the invoice is named in the message, the reason is the model's own
    const own = tool({ key: 'x', input: { value: { invoiceId: 'INV-1', reason: 'The customer seems to be sad' } } })
    expect(recorded([own])).toMatchObject([{ read: 'get-invoice', with: { invoiceId: 'INV-1' } }])
    expect((recorded([own])![0] as { with: object }).with).not.toHaveProperty('reason')
    const free = tool({ key: 'y', input: { value: { invoiceId: 'something of its own' } } })
    expect(recorded([free])![0]).not.toHaveProperty('with')
  })
  test('has a refusal of a system, and nothing of what was never answered or is not in the package', () => {
    const failed = tool({ key: 'f', state: 'failed', output: null, problem: { code: 'not_found', message: 'There is no such invoice.' } })
    expect(recorded([failed])).toEqual([{ read: 'get-invoice', with: { invoiceId: 'INV-1' }, refused: { code: 'not_found', message: 'There is no such invoice.' } }] as never)
    expect(recorded([tool({ key: 'r', state: 'refused', output: null }), tool({ key: 'a', state: 'asked', output: null }), tool({ key: 'g', id: 'gone' })])).toBeUndefined()
  })
  test('of what was too long for the page is named, for the test will miss it', () => {
    const { tooLong, test: made } = make([said1([{ ...INVOICE, output: { cut: '{"a', bytes: 90_000 } }])], { wanted: {} })
    expect([tooLong, made.recorded]).toEqual([['Read an invoice'], undefined])
  })
  test('to what was refused: the action must not happen, and the test says no as the person did', () => {
    const ask = approval({ action: 'book-refund' }, { role: 'employee', state: 'refused' })
    const refused = turnOf(1, 'Please refund INV-1.', answer(talk('Nothing was booked.'), { more: { tools: [INVOICE, { ...BOOKED, state: 'refused', output: null }], asks: [ask] }, seen: { said: [said(1, { do: 'decide', ask: ask.id, answer: 'no', reason: 'Not without the receipt' })] } }))
    const made = make([refused], { wanted: {} }).test
    expect(made.answers).toMatchObject([{ step: 'answer', by: 'role:employee' }])
    expect(JSON.stringify(made.answers)).toContain('Not without the receipt')
    expect(made.expect).toEqual({ state: 'done', actions: [{ action: 'book-refund', times: 0 }] } as never)
    expect(made.recorded).toHaveLength(1)
  })
  test('to a question of the package stands there as an answer', () => {
    const ask = question({ type: 'object', properties: { seen: { type: 'string' } } }, {}, { role: 'employee', state: 'answered' })
    const one = turnOf(1, 'It came broken.', answer(talk('Thank you.'), { more: { asks: [ask] }, seen: { said: [said(1, { do: 'answer', ask: ask.id, answer: { seen: 'dented' } })] } }))
    expect(make([one], { wanted: {} }).test.answers).toEqual([{ step: 'answer', by: 'role:employee', value: { seen: 'dented' } }] as never)
  })
  test('of documents that stand outside of the package are its documents in the test, each with the passages that were read', () => {
    const { model, files } = HELPDESK.package
    const connections = { ...model.connections!, connections: { ...model.connections!.connections, handbook: { ...model.connections!.connections.handbook!, kind: 'knowledge' as const, base: 'returns' } } }
    const made = chatTestOf({ model: { ...model, connections } as never, files }, CHAT_OF, testedTurns([said1([RULES, { ...RULES, key: 'again' }])]), new Map(), 'x', nothingKept)
    if (!made.text.ok) throw new Error(made.text.problem)
    expect(read(made.text.text).start).toEqual({
      handbook: [{ title: 'Returns', text: '# How long\nA lamp can go back within 30 days.\n\n# Broken goods\nWhat is broken can always go back.' }, { title: 'Prices', text: '# Prices\nA lamp costs 24.80.' }],
    } as never)
  })
  test('of the web are its pages, told apart by their address, also those that a browser has seen', () => {
    const { model, files } = HELPDESK.package
    const connections = { ...model.connections!, connections: { ...model.connections!.connections, handbook: { ...model.connections!.connections.handbook!, kind: 'web' as const } } }
    const page = (address: string, text: string, more: object = {}) => ({ title: 'Opening hours', address, text, ...more })
    const [hamburg, bremen] = ['https://customs.example.com/hamburg', 'https://customs.example.com/bremen']
    const one = { ...RULES, output: { value: [page(hamburg, 'From 7:30.', { place: 'Mornings', changed_at: '2026-10-01T08:00:00Z' }), page(bremen, 'From 8:00.'), page('http://10.0.0.7/', 'No page of the internet.')] } }
    const seen = { ...RULES, key: 'browser', output: { value: { ...page('https://customs.example.com/calculator', 'Write the value.'), controls: [] } } }
    const made = chatTestOf({ model: { ...model, connections } as never, files }, CHAT_OF, testedTurns([said1([one, seen] as never)]), new Map(), 'x', nothingKept)
    if (!made.text.ok) throw new Error(made.text.problem)
    expect(read(made.text.text).start).toEqual({ handbook: [
      { address: hamburg, title: 'Opening hours', text: '# Mornings\nFrom 7:30.', changed_at: '2026-10-01T08:00:00Z' },
      { address: bremen, title: 'Opening hours', text: 'From 8:00.' }, { address: 'https://customs.example.com/calculator', title: 'Opening hours', text: 'Write the value.' },
    ] } as never)
  })
})
