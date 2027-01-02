/** Lists in a short form for the model (STP-4): what goes out, what stays as it was, and an answer that comes in that form. */
import { describe, expect, test } from 'bun:test'
import { readShort } from '@nexgile/agent-spec/short-table'
import { jsonSchemaOf, type Lists, type ObjectData } from '@nexgile/agent-spec/schema'
import { createContentChecks, MemoryHiddenValues, parseContentPolicy } from '../../content-checks/index.ts'
import type { Json, ModelClient, ModelMessage, ModelRequest, RunEvent } from '../../contracts/index.ts'
import { compileSchema, readAnswer } from '../answer.ts'
import { MAX_TOOL_TEXT, markAsData } from '../data-text.ts'
import { type AgentStepServices, runAgentStep, type StepHelper } from '../index.ts'
import { ShortLists } from '../short-lists.ts'
import { calls, KeptRecord, nothingKept, PlayedGateway, PlayedModel, readInvoice, says, services, stepRequest, TestContext } from './support.ts'

const invoices = (count: number) => Array.from({ length: count }, (_, at) => ({ id: `2026-${4401 + at}`, day: '2026-08-03', status: at % 3 === 0 ? 'paid' : 'open', total: `${at + 1}.50`, note: at === 1 ? 'A line\nbreak, a comma and "quotes"' : 'none' }))

const json = (value: Json): string => JSON.stringify(value, null, 2)
const asked = (messages: ModelMessage[], instructions = 'Look at them.'): ModelRequest => ({ areaId: 'finance', releaseDigest: '', role: 'main', instructions, messages, tools: [], maxOutputTokens: 100 })
const ofTool = (source: string, text: string): ModelMessage => ({ role: 'tool', callId: 'c', name: 'n', text: markAsData(source, text), isError: false })
const inside = (text: string): string => /^<data-[0-9a-f]{16} source="[^"]*">\n([\s\S]*)\n<\/data-[0-9a-f]{16}>$/.exec(text)![1]!
const sent = (lists: Lists, ...messages: ModelMessage[]) => new ShortLists(lists).sent(asked(messages))

describe('what goes to the model', () => {
  test('a long list has the names of its fields once, and is the same data', () => {
    const value = { invoices: invoices(214), day: '2026-08-04' }
    const { request, lists } = sent({ as: 'itself' }, ofTool('read list-invoices', json(value)))
    const text = inside(request.messages[0]!.text)
    expect(text.split('\n').slice(0, 2)).toEqual(['invoices[214]{id,day,status,total,note}:', '  2026-4401,2026-08-03,paid,"1.50",none'])
    expect(text.match(/status/g)).toHaveLength(1)
    expect(readShort(text)).toMatchObject({ ok: true, value })
    expect(lists).toMatchObject([{ place: 'tools', source: 'read list-invoices', rows: 214, form: 'table' }])
    expect(lists[0]!.tokens).toBeLessThan(lists[0]!.asJson * 0.65)
  })

  test('the setting is for each place: the others stay JSON', () => {
    const input: ModelMessage = { role: 'user', text: `${markAsData('input', json({ rows: invoices(20) }))}\n\n${markAsData('values for terms', json({ rows: invoices(20) }))}` }
    const tool = ofTool('read a', json(invoices(20)))
    const forms = (lists: Lists) => sent(lists, input, tool).lists.map(({ place, form }) => `${place} ${form}`)
    expect(forms({ as: 'itself' })).toEqual(['input table', 'input table', 'tools table'])
    expect(forms({ as: 'table', tools: 'json' })).toEqual(['input table', 'input table'])
    expect(forms({ tools: 'itself' })).toEqual(['tools table'])
    const only = sent({ tools: 'table' }, input, tool).request
    expect(only.messages[0]).toBe(input)
    expect(forms({ as: 'json' })).toEqual([])
  })

  test('by itself: ten entries stay JSON, eleven do not, and entries with other fields stay JSON too', () => {
    const form = (value: Json, lists: Lists = { as: 'itself' }) => sent(lists, ofTool('read a', json(value)))
    expect(form(invoices(10)).lists).toMatchObject([{ rows: 10, form: 'json' }])
    expect(form(invoices(10)).lists[0]).toMatchObject({ tokens: form(invoices(10)).lists[0]!.asJson })
    expect(form(invoices(11)).lists).toMatchObject([{ rows: 11, form: 'table' }])
    expect(form(invoices(1), { as: 'table' }).lists).toMatchObject([{ rows: 1, form: 'table' }])
    for (const value of [invoices(20).map((one, at) => (at === 7 ? { ...one, more: 1 } : one)), Array.from({ length: 30 }, (_, at) => at), [], {}, { a: 'x' }] as Json[]) {
      const message = ofTool('read a', json(value))
      const given = new ShortLists({ as: 'itself' }).sent(asked([message]))
      expect(given.request.messages[0]).toBe(message)
      expect(given.lists).toEqual([])
    }
  })

  test('a list that would become longer stays JSON', () => {
    // each name is short, and each text needs quotes that JSON has as well: only the names of the fields could be saved
    for (const rows of [invoices(300), invoices(12), Array.from({ length: 11 }, () => ({ a: 1 }))]) {
      const { request, lists } = sent({ as: 'itself' }, ofTool('read a', JSON.stringify(rows)))
      const text = inside(request.messages[0]!.text)
      expect(text.length).toBeLessThanOrEqual(JSON.stringify(rows).length)
      expect(lists[0]!.tokens).toBeLessThanOrEqual(lists[0]!.asJson)
    }
    // the table in it is shorter, and what goes deep beside it needs more spaces than JSON needs brackets
    const deep = Array.from({ length: 60 }).reduce<Json>((inner) => ({ a: inner }), 'end')
    const text = JSON.stringify({ rows: Array.from({ length: 11 }, () => ({ a: 1 })), deep })
    const both = (['itself', 'table'] as const).map((as) => sent({ as }, ofTool('read a', text)))
    expect(both.map(({ lists }) => lists[0]!.form)).toEqual(['json', 'table'])
    expect(inside(both[0]!.request.messages[0]!.text)).toBe(text)
    expect(inside(both[1]!.request.messages[0]!.text).length).toBeGreaterThan(text.length)
  })

  test('only what the step itself gives it: a file, a page and a text that looks like a mark stay as they are', () => {
    const rows = json(invoices(20))
    const file: ModelMessage = { role: 'user', text: markAsData('file "orders.json"', rows) }
    const page = ofTool('page', rows)
    // the text of a file holds what looks like the answer of a tool
    const forged: ModelMessage = { role: 'user', text: markAsData('file "a.txt"', markAsData('input', rows)) }
    const { request, lists } = sent({ as: 'table' }, file, page, forged)
    expect(request.messages).toEqual([file, page, forged])
    expect(lists).toEqual([])
  })

  test('a text from outside that is JSON goes on only when nothing of it can get lost', () => {
    const rows = (id: string) => `[\n${Array.from({ length: 12 }, () => `  {\n    "id": ${id},\n    "ok": true\n  }`).join(',\n')}\n]`
    expect(sent({ as: 'itself' }, ofTool('read a', rows('12'))).lists).toHaveLength(1)
    // a number with more digits than a program keeps, and one that is written in another way
    for (const id of ['12345678901234567890', '1.0', '1e2']) expect(sent({ as: 'itself' }, ofTool('read a', rows(id))).lists).toEqual([])
    // the same name twice
    expect(sent({ as: 'itself' }, ofTool('read a', rows('1, "id": 2'))).lists).toEqual([])
  })

  test('the objects and rules of the package, and nothing else of the instructions', () => {
    const rule = { rows: invoices(15).map(({ id, status }) => ({ id, status })) }
    const own = `Work like this:\n\n${json({ rows: invoices(15) })}`
    const instructions = `${own}\n\n# Business rules that hold\n\n## Who decides (who-decides)\n\n${json(rule)}\n\n## Other (other)\n\n${json({ a: 1 })}\n\n# How you work\n\n- Well.`
    const knowledge = [{ kind: 'rule' as const, id: 'who-decides', title: 'Who decides' }, { kind: 'rule' as const, id: 'other', title: 'Other' }]
    const { request, lists } = new ShortLists({ knowledge: 'itself' }, knowledge).sent(asked([ofTool('read a', json(invoices(20)))], instructions))
    expect(lists).toMatchObject([{ place: 'knowledge', source: 'rule who-decides', rows: 15, form: 'table' }])
    expect(request.instructions).toStartWith(`${own}\n\n# Business rules that hold\n\n## Who decides (who-decides)\n\nrows[15]{id,status}:\n  2026-4401,paid\n`)
    expect(request.instructions).toEndWith(`\n  2026-4415,open\n\n## Other (other)\n\n${json({ a: 1 })}\n\n# How you work\n\n- Well.`)
    // what is the same for every question ends at the same words, also when a list in it has become shorter
    const shared = instructions.indexOf('\n\n# How you work')
    const partly = new ShortLists({ knowledge: 'itself' }, knowledge).sent({ ...asked([], instructions), shared }).request
    expect(partly.instructions).toBe(request.instructions)
    expect(partly.instructions.slice(partly.shared)).toBe('\n\n# How you work\n\n- Well.')
  })

  test('a mark has its name from the text in it, and the same request always gives the same text', () => {
    const lists = new ShortLists({ as: 'itself' })
    const request = asked([ofTool('read a', json(invoices(20)))])
    const first = lists.sent(request)
    expect(lists.sent(request)).toEqual(first)
    expect(new ShortLists({ as: 'itself' }).sent(request)).toEqual(first)
    const { text } = first.request.messages[0]!
    expect(text).toBe(markAsData('read a', inside(text)))
  })
})

const listInvoices = { ...readInvoice, ref: { kind: 'read' as const, id: 'list-invoices' }, name: 'list-invoices' }
const text = { type: 'string' } as const
const OUTPUT: ObjectData = {
  type: 'object',
  properties: {
    decisions: { type: 'array', items: { type: 'object', properties: { id: text, total: { type: 'string', format: 'decimal' }, pays: { type: 'boolean' }, why: text }, required: ['id', 'total', 'pays'] } },
    note: text,
  },
  required: ['decisions'],
}
const events = <Type extends RunEvent['type']>(record: KeptRecord, type: Type) => [...record.events.values()].filter((event): event is Extract<RunEvent, { type: Type }> => event.type === type)

async function step(lists: Lists | undefined, model: PlayedModel, output: Json, more: Partial<AgentStepServices> = {}, context = new TestContext(nothingKept())) {
  const gateway = new PlayedGateway({ 'list-invoices': () => ({ kind: 'done', output, receipt: 'obs-1' }) })
  const record = new KeptRecord()
  const request = stepRequest({ tools: [listInvoices], output: OUTPUT, outputSchema: jsonSchemaOf(OUTPUT), ...(lists && { lists }) })
  const result = await runAgentStep(request, { ...services(model, gateway), record, ctx: context, ...more })
  return { result, record, gateway }
}
const DECIDED = { decisions: [{ id: '2026-4401', total: '1.50', pays: true, why: 'It is small.' }, { id: '007', total: '20.00', pays: false }] }
const SHORT = 'decisions[2]{id,total,pays,why}:\n  2026-4401,1.50,true,It is small.\n  007,20.00,false,null'
const look = says('', calls(['list-invoices', { number: 'all' }]))

describe('a step of an agent', () => {
  test('its model reads the short form, and what is kept stays JSON', async () => {
    const model = new PlayedModel([look, says(JSON.stringify(DECIDED))])
    const rows = invoices(40)
    const { result, record } = await step({ as: 'itself' }, model, rows)
    expect(result).toMatchObject({ kind: 'done', output: DECIDED })
    const read = model.requests[1]!.messages.at(-1)!.text
    expect(readShort(inside(read))).toMatchObject({ ok: true, value: rows })
    expect(result.messages.find(({ role }) => role === 'tool')!.text).toBe(markAsData('read list-invoices', json(rows)))
    expect(events(record, 'lists.sent')).toMatchObject([{ step: 'check', lists: [{ place: 'tools', source: 'read list-invoices', setting: 'itself', rows: 40, form: 'table' }], of: 1 }])
    expect(JSON.stringify(events(record, 'lists.sent'))).not.toContain('2026-44')
    // the names of the fields as the model read them, because the record sorts those of a value
    expect(events(record, 'lists.sent')).toMatchObject([{ order: Object.keys(invoices(1)[0]!) }])
  })

  test('the record names a list once, and counts it in every call that has it', async () => {
    const model = new PlayedModel([look, look, says(JSON.stringify(DECIDED))])
    const { record } = await step({ as: 'itself' }, model, invoices(40))
    const [first, second] = events(record, 'lists.sent')
    expect(model.requests).toHaveLength(3)
    expect([first!.lists.length, first!.of, second!.lists.length, second!.of]).toEqual([1, 1, 1, 2])
    expect([second!.tokens, second!.asJson]).toEqual([first!.tokens * 2, first!.asJson * 2])
  })

  test('without the setting, every byte that the model gets is the one of before', async () => {
    const [before, after] = [new PlayedModel([look, says(JSON.stringify(DECIDED))]), new PlayedModel([look, says(JSON.stringify(DECIDED))])]
    const { record } = await step(undefined, before, invoices(40))
    await step({ as: 'json' }, after, invoices(40))
    expect(after.requests).toEqual(before.requests)
    expect(before.requests[0]!.instructions).not.toContain('short form')
    expect(record.types()).not.toContain('lists.sent')
  })

  test('the model hears how to read it, and that tools take JSON', async () => {
    const model = new PlayedModel([look, says(JSON.stringify(DECIDED))])
    await step({ tools: 'itself' }, model, invoices(40))
    expect(model.requests[0]!.instructions).toContain('A list can stand in a short form that is no JSON.')
    expect(model.requests[0]!.instructions).toContain('What you give to a tool is JSON all the same.')
    expect(model.requests[0]!.instructions).toContain('answer with one JSON value that fits this JSON Schema')
  })

  test('what the area hides is hidden in the short form too, also a number, and stays one cell', async () => {
    const rows = invoices(12).map((one, at) => ({ ...one, email: `kim${at}@example.com`, card: 4111111111111111, iban: 'DE89 3704 0044 0532 0130 00' }))
    const content = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => parseContentPolicy({ places: { to_model: { email: 'hide' } } }) })
    const model = new PlayedModel([look, says(JSON.stringify(DECIDED))])
    await step({ as: 'itself' }, model, rows, { content })
    const given = JSON.stringify(model.requests)
    for (const value of ['@example.com', '4111111111111111', '3704']) expect(given).not.toContain(value)
    const read = readShort(inside(model.requests[1]!.messages.at(-1)!.text))
    const back = (read as { value: Array<Record<string, string>> }).value
    expect(back).toHaveLength(12)
    expect(back[3]!.email).toMatch(/^\[email 4 [a-z]{5}\]$/)
    expect(back[3]!.card).toMatch(/^\[card 1 [a-z]{5}\]$/)
    expect(back.map(({ id }) => id)).toEqual(rows.map(({ id }) => id))
  })

  test('what the area lets nobody see holds the call back, as with JSON', async () => {
    const content = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => parseContentPolicy({ places: { to_model: { email: 'refuse' } } }) })
    const model = new PlayedModel([look, says(JSON.stringify(DECIDED))])
    const { result, record } = await step({ as: 'itself' }, model, invoices(12).map((one) => ({ ...one, email: 'kim@example.com' })), { content })
    expect(result).toMatchObject({ kind: 'failed', code: 'content_refused' })
    expect(model.requests).toHaveLength(1)
    expect(events(record, 'lists.sent')).toEqual([])
  })

  test('a long answer of a tool is there whole when its short form is short enough, and is cut when it is not', async () => {
    const whole = async (count: number, lists?: Lists) => {
      const model = new PlayedModel([look, says(JSON.stringify(DECIDED))])
      await step(lists, model, invoices(count))
      return model.requests[1]!.messages.at(-1)!.text
    }
    expect(json(invoices(500)).length).toBeGreaterThan(MAX_TOOL_TEXT)
    expect(await whole(500)).toContain('characters are left out here')
    const short = await whole(500, { as: 'itself' })
    expect(readShort(inside(short))).toMatchObject({ ok: true, value: invoices(500) })
    const long = await whole(2000, { as: 'itself' })
    expect(long).toContain('characters are left out here')
    expect(long.length).toBeLessThan(MAX_TOOL_TEXT + 1000)
  })

  test('so is a long answer of a helper, as the agent that asked wants it', async () => {
    const requestFor = ({ key }: { key: string }) => ({ ...stepRequest({ id: 'clerk', role: 'You find invoices.', tools: [], outputSchema: { type: 'object' } }), key })
    const helper: StepHelper = { agentId: 'clerk', name: 'ask-clerk', description: 'Finds invoices.', input: { type: 'object', properties: {}, additionalProperties: false }, takes: { type: 'object', properties: {} }, writes: false, handsOver: [], requestFor }
    const ofHelper = async (lists?: Lists) => {
      const [lead, clerk] = [new PlayedModel([says('', calls(['ask-clerk', {}])), says(JSON.stringify(DECIDED))]), new PlayedModel([says(JSON.stringify({ rows: invoices(500) }))])]
      const models: ModelClient = { highestCost: () => lead.highestCost(), call: (request, signal) => (request.instructions.includes('You find invoices.') ? clerk : lead).call(request, signal) }
      const request = stepRequest({ tools: [], team: { helpers: [helper], atOnce: 1 }, output: OUTPUT, outputSchema: jsonSchemaOf(OUTPUT), ...(lists && { lists }) })
      expect(await runAgentStep(request, { ...services(lead, new PlayedGateway({})), models })).toMatchObject({ kind: 'done' })
      const { text } = lead.requests[1]!.messages.at(-1)!
      return inside(text.slice(text.indexOf('<data-')))
    }
    expect(await ofHelper()).toContain('characters are left out here')
    expect(readShort(await ofHelper({ as: 'itself' }))).toMatchObject({ ok: true, value: { rows: invoices(500) } })
  })

  test('one that was kept whole and then cannot have its short form is cut before it goes out', () => {
    const value = invoices(500)
    const broken = json(value).replace('"note": "none"', '"note": "\\ud800"')
    const { request } = sent({ as: 'itself' }, ofTool('read a', broken))
    expect(request.messages[0]!.text.length).toBeLessThan(MAX_TOOL_TEXT + 1000)
  })

  test('after a stop of the program the model gets the same, and the record says it once', async () => {
    const kept = nothingKept()
    const model = new PlayedModel([look, says(JSON.stringify(DECIDED))])
    const record = new KeptRecord()
    let lives = 0
    for (let after = 1; after < 30; after++) {
      lives++
      try {
        const { result } = await step({ as: 'itself' }, model, invoices(40), { record }, new TestContext(kept, { after: 1, result: 'kept' }))
        expect(result.kind).toBe('done')
        break
      } catch {
        // the program stopped behind one more step
      }
    }
    expect(lives).toBeGreaterThan(3)
    const read = model.requests.filter(({ messages }) => messages.length > 1).map(({ messages }) => messages.at(-1)!.text)
    expect(new Set(read).size).toBe(1)
    expect(events(record, 'lists.sent')).toHaveLength(1)
  })
})

describe('an answer in the short form', () => {
  const reads = (written: string, form: 'json' | 'table' | 'itself' = 'table') => readAnswer(written, compileSchema(jsonSchemaOf(OUTPUT)), OUTPUT, form)

  test('is read, checked like JSON, and is the same value for whatever comes next', async () => {
    const model = new PlayedModel([says(SHORT)])
    const { result, record } = await step({ answer: 'table' }, model, [])
    expect(result).toMatchObject({ kind: 'done', output: DECIDED })
    expect(events(record, 'lists.read')).toEqual([{ type: 'lists.read', v: 1, step: 'check', setting: 'table', lists: [{ field: 'decisions', rows: 2 }], isRead: true }])
    expect(model.requests[0]!.instructions).toContain('Write it in a short form that is no JSON.')
  })

  test('a fence around it, a mark between tabs, and quotes around every text change nothing', () => {
    expect(reads(`\`\`\`toon\n${SHORT}\n\`\`\``)).toMatchObject({ ok: true, value: DECIDED })
    expect(reads('decisions[1\t]{id\ttotal\tpays}:\n  "1"\t"2.50"\ttrue')).toMatchObject({ ok: true, value: { decisions: [{ id: '1', total: '2.50', pays: true }] } })
    expect(reads(JSON.stringify(DECIDED))).toMatchObject({ ok: true, value: DECIDED })
    expect(reads(JSON.stringify(DECIDED))).not.toHaveProperty('lists')
  })

  test('what a program would take for a number stays the text that the shape asks for', () => {
    expect(reads('decisions[1]{id,total,pays}:\n  0017,480.00,true')).toMatchObject({ ok: true, value: { decisions: [{ id: '0017', total: '480.00', pays: true }] } })
  })

  test.each([
    ['a row is missing', 'decisions[3]{id,total,pays}:\n  a,1.00,true\n  b,2.00,true', 'says that it has 3 rows, and has 2'],
    ['a row too many', 'decisions[1]{id,total,pays}:\n  a,1.00,true\n  b,2.00,true', 'says that it has 1 row, and has 2'],
    ['a value too many', 'decisions[1]{id,total,pays}:\n  a,1,00,true', 'in line 2 the row has 4 values, and the list has 3 fields'],
    ['a field that the shape does not have', 'decisions[1]{id,total,pays,evil}:\n  a,1.00,true,x', 'does not fit the output schema'],
    ['an amount that is none', 'decisions[1]{id,total,pays}:\n  a,much,true', 'does not fit the output schema'],
    ['a text where yes or no belongs', 'decisions[1]{id,total,pays}:\n  a,1.00,perhaps', 'does not fit the output schema'],
    ['a field that has to be there', 'decisions[1]{id,pays}:\n  a,true', 'does not fit the output schema'],
    ['an empty one of these', 'decisions[1]{id,total,pays}:\n  a,null,true', 'does not fit the output schema'],
  ])('%s: refused with its place', (_what, written, why) => {
    const read = reads(written)
    expect(read.ok).toBe(false)
    expect((read as { message: string }).message).toContain(why)
  })

  test('a broken table is asked for again, as broken JSON is, and the second one counts', async () => {
    const model = new PlayedModel([says('decisions[3]{id,total,pays}:\n  a,1.00,true'), says(SHORT)])
    const { result, record } = await step({ answer: 'itself' }, model, [])
    expect(result).toMatchObject({ kind: 'done', output: DECIDED })
    expect(model.requests[1]!.messages.at(-1)!.text).toContain('in line 1 the list "decisions" says that it has 3 rows, and has 1')
    expect(events(record, 'lists.read').map(({ isRead }) => isRead)).toEqual([false, true])
  })

  test('three broken ones end the step, as with JSON', async () => {
    const { result } = await step({ answer: 'table' }, new PlayedModel([says('decisions[3]{id}:\n  a')]), [])
    expect(result).toMatchObject({ kind: 'failed', code: 'answer_invalid' })
  })

  test('an agent that did not ask for it gets it only as JSON', async () => {
    for (const lists of [undefined, { as: 'itself', answer: 'json' }] as const) {
      expect((await step(lists, new PlayedModel([says(SHORT)]), [])).result).toMatchObject({ kind: 'failed', code: 'answer_invalid' })
    }
    expect(reads(SHORT, 'json')).toMatchObject({ ok: false, problem: 'not_json' })
  })

  test('what does not even look like it is told as what it is', () => {
    expect(reads('I cannot do this.')).toMatchObject({ ok: false, problem: 'not_json' })
    expect(reads('{"decisions": [')).toMatchObject({ ok: false, problem: 'not_json' })
    expect(reads('')).toMatchObject({ ok: false, problem: 'empty' })
  })

  test('what the area keeps nowhere is taken out of a table as well: the model can make up the number of a card', async () => {
    const content = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => parseContentPolicy({ notKept: ['card'] }) })
    const { result, record } = await step({ answer: 'table' }, new PlayedModel([says(SHORT.replace('It is small.', 'Paid with 4111 1111 1111 1111'))]), [], { content })
    expect(result.kind).toBe('done')
    expect(JSON.stringify([result, ...record.events.values()])).not.toContain('4111')
  })
})
