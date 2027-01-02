import { describe, expect, test } from 'bun:test'
import { wordsOf } from '@nexgile/agent-spec/files'
import type { Agent, AgentPackage } from '@nexgile/agent-spec/schema'
import { p, wordFile } from '@nexgile/file-readers/testing/word-file'
import { packageWith } from '../../interpreter/__tests__/made-up.ts'
import { agentProblem, type AgentRequestInput, agentRequests } from '../index.ts'
import { DEFAULTS, inDollars, toolNames } from '../from-package.ts'
import { FOURTEEN } from '../../knowledge-bases/group/__tests__/fourteen-bases.ts'
import type { OtherHelper } from '../other-helper.ts'
import { buildInstructions } from '../prompt.ts'

const rates: Record<string, string> = { EUR: '1.10' }
const { requestFor } = agentRequests({ dollarsFor: (currency) => rates[currency] ?? null })

/** The example package with another agent. A copy, because a package that was read is frozen. */
function changed(change: Record<string, unknown> = {}, more: (pkg: AgentPackage) => void = () => {}): AgentPackage {
  const pkg = structuredClone(packageWith())
  Object.assign(pkg.agents['letter-reader']!, change)
  more(pkg)
  return pkg
}

const input = (pkg: AgentPackage, more: Partial<AgentRequestInput> = {}): AgentRequestInput => ({
  pkg,
  agentId: 'letter-reader',
  key: 'read-letter',
  scope: { areaId: 'finance', runId: 'run-1', caseId: 'case-1', releaseDigest: 'sha256:made-up' },
  workflowId: 'refund',
  forPerson: null,
  input: { invoiceId: 'R-1', letter: 'I want my money back.' },
  observationIds: ['seen-1'],
  startedAt: '2027-03-01T09:00:00Z',
  ...more,
})
const instructionsOf = (pkg: AgentPackage, more?: Partial<AgentRequestInput>): string => {
  const request = requestFor(input(pkg, more))
  return buildInstructions({ ...request.agent, ...request, skillTool: 'read-skill' }).text
}

describe('a tool that works for the person of the run (FIN-7)', () => {
  const tellsPerson = 'It is done for the person for whom you work. The system hears by itself who that is, so never ask for it.'
  const readWith = (more: (read: AgentPackage['reads'][string]) => void): AgentPackage => changed({}, ({ reads }) => more(reads['get-invoice']!))
  const toolOf = (pkg: AgentPackage) => requestFor(input(pkg)).agent.tools[0]!

  test('the model does not see a field that is the person, and hears that nobody has to be asked for it', () => {
    const pkg = readWith((read) => Object.assign(read.input.properties, { askedBy: { type: 'string', from_person: 'email' } }) && read.input.required!.push('askedBy'))
    expect(toolOf(pkg).input).toEqual({ type: 'object', properties: { invoiceId: { type: 'string', minLength: 1, maxLength: 40 } }, required: ['invoiceId'], additionalProperties: false })
    expect(toolOf(pkg).description).toBe(`Read an invoice. It only reads. ${tellsPerson}`)
    expect(JSON.stringify(requestFor(input(pkg)).agent.tools)).not.toContain('askedBy')
  })

  test('it hears the same when the call names the person, and nothing of it without', () => {
    const named = readWith((read) => void Object.assign(read.call, { headers: { 'x-asked-by': '${run.person.email}' } }))
    expect(toolOf(named).description).toEndWith(tellsPerson)
    expect(toolOf(changed()).description).toBe('Read an invoice. It only reads.')
  })

  test('an action whose text waits for a person is written with dates: until somebody says yes, "tomorrow" is another day', () => {
    const withAction = (approval: object, input?: object) => changed({ mode: 'act', tools: ['action:book-refund'] }, ({ actions }) => void Object.assign(actions['book-refund']!, { approval, ...(input && { input }) }))
    const text = { type: 'object', properties: { invoiceId: { type: 'string' }, lines: { type: 'array', items: { type: 'object', properties: { note: { type: 'string' } } } } }, required: ['invoiceId'] }
    const asks = { when: 'always', by: 'role:finance-lead', deadline: '24h' }
    const dates = 'A person may have to say yes first, which can take days. In its text, write each day with its date, and not “tomorrow” or “next week”.'
    expect(toolOf(withAction(asks, text)).description).toEndWith(` It changes something in a business system. ${dates}`)
    expect(toolOf(withAction({ ...asks, when: "decimal(${input.amount}) > 500" }, text)).description).toEndWith(dates)
    // nobody is asked, or there is no text in it
    const figures = { type: 'object', properties: { invoiceId: { type: 'string' }, amount: { type: 'string', format: 'decimal' }, kind: { type: 'string', enum: ['whole', 'part'] } }, required: ['invoiceId'] }
    for (const pkg of [withAction({ when: 'never', reason: 'A letter is only an answer.' }, text), withAction(asks, figures)]) expect(toolOf(pkg).description).toEndWith('It changes something in a business system.')
  })

  test('a template that a program fills can say who has asked, and its place stays free when nobody is known', () => {
    const pkg = changed({ write_files: { templates: [{ template: 'letter.docx', name: 'Letter', with: { who: '${run.person.name}' } }] } }, (one) => void (one.templates = { 'letter.docx': wordsOf(wordFile({ body: p('Dear {{who}},') })) }))
    const given = (person?: AgentRequestInput['person']) => requestFor(input(pkg, person && { person })).agent.writes!.templates[0]!.given
    expect(given({ id: 'mia', name: 'Mia Member', email: null })).toMatchObject({ data: { who: 'Mia Member' } })
    expect(given()).toMatchObject({ data: {} })
    expect(JSON.stringify(given())).not.toContain('null')
  })
})

describe('several knowledge bases as one (KNW-8)', () => {
  const question = { type: 'object', properties: { question: { type: 'string', title: 'What somebody wants to know', minLength: 1, maxLength: 500 } }, required: ['question'], additionalProperties: false }
  /** What a model reads of the tools, with one tool for each of these. */
  const wordsOfTools = (tools: ReadonlyArray<{ id: string; title: string; description: string }>): number => {
    const pkg = changed({ tools: tools.map(({ id }) => `read:${id}`) }, ({ reads, connections }) => {
      for (const { id, ...said } of tools) {
        reads[id] = { ...structuredClone(reads['get-invoice']!), ...said, id, connection: id, call: { search: '${input.question}' }, input: structuredClone(question) } as (typeof reads)[string]
        connections!.connections[id] = { kind: 'knowledge', base: id, title: said.title, access: 'itself' } as (typeof connections & {})['connections'][string]
      }
    })
    const given = requestFor(input(pkg)).agent.tools
    expect(given.map(({ name }) => name)).toEqual(tools.map(({ id }) => id))
    return given.reduce((sum, { name, description, input: fields }) => sum + `${name} ${description} ${JSON.stringify(fields)}`.length, 0)
  }
  const each = FOURTEEN.map(({ id, title, about }) => ({ id, title, description: about }))

  test('one tool over fourteen bases takes a fifth at the most of what a tool for each of them takes, and less than the tools of two', () => {
    const asOne = wordsOfTools([{ id: 'search-company', title: 'Search in the rules of the company', description: 'Travel, leave, pay, computers, purchasing, data protection, safety, customers, prices and the press. One question at a time, in a few plain words.' }])
    console.log('[tools] letters for a model: one tool over 14 bases', asOne, '- a tool for each of them', wordsOfTools(each), '- for two of them', wordsOfTools(each.slice(0, 2)))
    expect(asOne * 5).toBeLessThanOrEqual(wordsOfTools(each))
    expect(asOne).toBeLessThanOrEqual(wordsOfTools(each.slice(0, 2)))
  })
})

describe('the request of the example package', () => {
  test('holds the tools, the limits and the shape of the answer as the file says them', () => {
    const { agent, ...request } = requestFor(input(packageWith()))
    expect(request).toMatchObject({ key: 'read-letter', workflowId: 'refund', forPerson: null, observationIds: ['seen-1'], hasDecisions: false, withheld: [], documents: [] })
    expect(agent.tools).toEqual([
      {
        ref: { kind: 'read', id: 'get-invoice' },
        name: 'get-invoice',
        description: 'Read an invoice. It only reads.',
        input: { type: 'object', properties: { invoiceId: { type: 'string', minLength: 1, maxLength: 40 } }, required: ['invoiceId'], additionalProperties: false },
        title: 'Read an invoice',
        place: 'Ledgerly, the finance system',
      },
    ])
    expect(agent.limits).toEqual({ costUsd: '0.22', tokens: null, modelCalls: 8, toolCalls: 5, activeMs: 300_000 })
    expect(agent).toMatchObject({ id: 'letter-reader', model: 'main', maxOutputTokens: DEFAULTS.answerTokens, rules: [] })
    expect(agent.outputSchema).toMatchObject({ type: 'object', required: ['amount', 'reason'], additionalProperties: false })
  })

  test('the sentences of its answer need a source by its own word, by that of the step, and by the rules of the area whatever those two say (SAF-5)', () => {
    const rule = { least: '0.9', below: 'person' } as const
    const of = (own?: object, more: Partial<AgentRequestInput> = {}) => requestFor(input(changed(own && { sources: own }), more)).agent.sources
    expect(of()).toBeUndefined()
    expect(of({ every_sentence: false })).toBeUndefined()
    expect(of({ every_sentence: true })).toEqual({ least: '0.8', below: 'person', model: 'main' })
    expect(of({ every_sentence: true }, { sources: { every_sentence: false } })).toBeUndefined()
    // the rule alone, with the model of the agent
    for (const own of [undefined, { every_sentence: false }]) expect(of(own, { sourcesRule: rule })).toEqual({ ...rule, model: 'main' })
    expect(of({ every_sentence: true }, { sources: { every_sentence: false, model: 'small' }, sourcesRule: rule })).toEqual({ ...rule, model: 'small' })
    // the higher share, and never its `say_so` where the rule wants more
    expect(of({ every_sentence: true, least: '0.95', below: 'try_again', model: 'small' }, { sourcesRule: rule })).toEqual({ least: '0.95', below: 'try_again', model: 'small' })
    expect(of({ every_sentence: true, below: 'say_so' }, { sourcesRule: rule })).toEqual({ ...rule, model: 'main' })
    expect(of({ every_sentence: true, below: 'say_so' }, { sourcesRule: { least: '0.5', below: 'say_so' } })).toEqual({ least: '0.8', below: 'say_so', model: 'main' })
    expect(of(undefined, { sourcesRule: null })).toBeUndefined()
  })

  test('says whether something can have been decided by documents before', () => {
    const pkg = packageWith()
    const { call: _, object: __, ...read } = pkg.reads['get-invoice']!
    const withSearch = (use: 'decide' | 'explain') => ({ ...pkg, reads: { ...pkg.reads, 'find-rules': { ...read, id: 'find-rules', call: { search: '${input.invoiceId}', limit: 5 }, use } as never } })
    expect([withSearch('decide'), withSearch('explain')].map((one) => requestFor(input(one)).hasDecisions)).toEqual([true, false])
  })

  test('tells the approved object, the know-how and the name of the tool, and nothing about their owners and sources', () => {
    const text = instructionsOf(packageWith())
    expect(text).toContain('## Invoice (invoice)')
    expect(text).toContain('What a customer has to pay, or has paid.')
    expect(text).toContain('- refund-letters: How customers write about refunds.')
    expect(text).toContain('- read:get-invoice is the tool "get-invoice".')
    for (const inside of ['role:finance-head', 'ledgerly', 'approved', '20 euros off']) expect(text).not.toContain(inside)
  })

  test('has the tool that opens files when one of its tools or helpers can give one, and only then (CNX-5)', () => {
    const opens = (change: Record<string, unknown>, more?: (pkg: AgentPackage) => void) => requestFor(input(changed(change, more))).agent.opensFiles
    const letters = { type: 'array', items: { type: 'object', properties: { subject: { type: 'string' }, files: { type: 'array', items: { type: 'string', format: 'file' } } } } } as const
    expect(opens({})).toBeUndefined()
    const [tool] = changed().agents['letter-reader']!.tools
    const [kind, id] = tool!.split(':') as [string, string]
    expect(kind).toBe('read')
    expect(opens({}, (pkg) => void (pkg.reads[id]!.output = structuredClone(letters)))).toBe(true)
    // a read that this agent does not have
    expect(opens({ tools: [] }, (pkg) => void (pkg.reads[id]!.output = structuredClone(letters)))).toBeUndefined()
    const helped = (output: unknown) => (pkg: AgentPackage) => void (pkg.agents['clerk'] = { ...structuredClone(pkg.agents['letter-reader']!), id: 'clerk', tools: [], output, team: undefined } as Agent)
    const team = { helpers: [{ agent: 'clerk' }] }
    expect(opens({ tools: [], team }, helped({ type: 'object', properties: { found: { type: 'string', format: 'file' } } }))).toBe(true)
    expect(opens({ tools: [], team }, helped({ type: 'object', properties: { found: { type: 'string' } } }))).toBeUndefined()
  })

  test('is the same each time', () => {
    expect(JSON.stringify(requestFor(input(packageWith())))).toBe(JSON.stringify(requestFor(input(packageWith()))))
  })
})

describe('what is not in use', () => {
  test('on a day on which it does not hold is named with the reason, and its content is not told', () => {
    const pkg = changed({ knows: ['object:invoice', 'rule:refund-allowed'] })
    const text = instructionsOf(pkg, { startedAt: '2026-12-31T22:59:59Z' })
    expect(text).toContain('- The rule "When a refund is allowed" (refund-allowed): It holds from 2027-01-01 on, and it is 2026-12-31.')
    expect(text).not.toContain('at_most')
    expect(text).not.toContain('# Business objects')
  })

  test('an amount that its source keeps in cents is told with it, because a read gives the cents', () => {
    const told = (more: object) => instructionsOf(changed({ knows: ['object:invoice'] }, ({ objects }) => { objects.invoice!.fields.freight = { type: 'string', format: 'decimal', currency: 'EUR', ...more } as never }))
    expect(told({ kept_in: 'hundredths', description: 'What the way costs.' })).toContain('What the way costs. Its source keeps it in hundredths, and a read gives it like that.')
    expect(told({ kept_in: 'minor_units' })).toContain('Its source keeps it in the smallest coin of its currency, and a read gives it like that.')
    expect(told({ kept_in: 'hundredths' })).not.toContain('kept_in')
    expect(told({})).not.toContain('Its source keeps it')
  })

  test('an exchange rate is told with both formulas, because a system writes it one way or the other', () => {
    const told = (more: object) => instructionsOf(changed({ knows: ['object:invoice'] }, ({ objects }) => { Object.assign(objects.invoice!.fields, { waers: { type: 'string' }, kursf: { type: 'string', format: 'decimal', ...more } }) }))
    const both = 'an amount in the currency that waers names * kursf is in EUR, and an amount in EUR / kursf is in the currency that waers names. Where both are the same currency it is 1, also when 0 or nothing stands here.'
    expect(told({ rate: { from: 'waers', to: 'EUR' }, description: 'Of the day of the invoice.' })).toContain(`Of the day of the invoice. The exchange rate of this row: ${both}`)
    expect(told({})).not.toContain('exchange rate')
  })

  test('the day is the one in the time zone of the workflow', () => {
    // 23:00 in UTC is midnight in Berlin
    expect(requestFor(input(packageWith(), { startedAt: '2026-12-31T23:00:00Z' })).withheld).toEqual([])
  })

  test.each([['draft', 'Nobody has approved it yet.'], ['outdated', 'Its source has changed since it was approved.']] as const)('%s: neither told nor asked', (state, why) => {
    const pkg = changed({ knows: ['rule:refund-allowed'], tools: ['rule:refund-allowed'] }, ({ rules }) => (rules['refund-allowed']!.state = state))
    const request = requestFor(input(pkg))
    expect(request.withheld).toEqual([{ kind: 'rule', id: 'refund-allowed', title: 'When a refund is allowed', why }])
    expect(request.knowledge).toEqual([])
    expect(request.agent.rules[0]!.closed).toBe(why)
  })

  test('a rule in use is told with its table', () => {
    const text = instructionsOf(changed({ knows: ['rule:refund-allowed'] }))
    expect(text).toContain('# Business rules that hold')
    expect(text).toContain('"at_most": "5000.00"')
    expect(text).not.toContain('# Not in use')
  })
})

describe('the files that an agent writes', () => {
  const LETTER = wordsOf(wordFile({ body: p('{{day}}, to {{who}} about {{invoice}}') + p('{{free letter}}') + p('{{free ending}}') }))
  const withLetter = (write_files: Agent['write_files'], more: (pkg: AgentPackage) => void = () => {}): AgentPackage => changed({ write_files }, (pkg) => {
    pkg.templates = { 'letter.docx': LETTER }
    more(pkg)
  })
  const FILES: Agent['write_files'] = { kinds: ['md'], templates: [{ template: 'letter.docx', name: 'Letter ${input.invoiceId}', with: { who: 'Example GmbH', invoice: '${input.invoiceId}', day: '${run.startedAt}' }, as: 'pdf' }], language: 'de' }

  test('a program fills a template from the input of the case, and the free places that nobody names are left for the agent', () => {
    const { agent } = requestFor(input(withLetter(FILES), { input: { invoiceId: 'R-1', letter: 'x' }, startedAt: '2027-02-28T23:30:00Z' }))
    expect(agent.writes).toEqual({
      kinds: ['md'], language: 'de',
      templates: [{
        id: 'letter.docx', kind: 'docx', words: LETTER, as: 'pdf', free: ['letter', 'ending'],
        given: { name: 'Letter R-1', data: { who: 'Example GmbH', invoice: 'R-1', day: '2027-02-28T23:30:00Z' }, type: { kind: 'object', fields: { who: { type: expect.objectContaining({ kind: 'text' }) }, invoice: { type: { kind: 'text', most: 40 } }, day: { type: { kind: 'time' } }, letter: { type: { kind: 'text' } }, ending: { type: { kind: 'text' } } } } },
      }],
    })
    expect(instructionsOf(withLetter(FILES))).not.toContain('Writing files')
    expect(requestFor(input(packageWith())).agent.writes).toBeUndefined()
  })

  test('a free place that the package fills is not for the agent, and without "as" the file stays what the template is', () => {
    const [template] = requestFor(input(withLetter({ templates: [{ template: 'letter.docx', name: 'Letter', with: { who: 'a', invoice: 'b', ending: '${input.letter}' } }] }))).agent.writes!.templates
    expect(template).toMatchObject({ as: 'docx', free: ['letter'], given: { data: { ending: 'I want my money back.' } } })
  })

  test('what is missing in a case is no end of the step: the template says why it cannot be filled', () => {
    const pkg = withLetter({ templates: [{ template: 'letter.docx', name: 'Letter ${input.invoiceId}', with: { who: 'to ${input.invoiceId}' } }] })
    const given = (value: Record<string, string>) => requestFor(input(pkg, { input: value })).agent.writes!.templates[0]!.given
    expect(given({ letter: 'x' })).toMatch(/^Its name cannot be written: .*input\.invoiceId/)
    expect(given({ invoiceId: 'R-1', letter: 'x' })).toMatchObject({ name: 'Letter R-1', data: { who: 'to R-1' } })
    const values = withLetter({ templates: [{ template: 'letter.docx', name: 'Letter', with: { who: 'to ${input.invoiceId}' } }] })
    expect(requestFor(input(values, { input: { letter: 'x' } })).agent.writes!.templates[0]!.given).toMatch(/^What a program puts in cannot be read: .*input\.invoiceId/)
  })

  test('the agent hears that a letter says nothing but thanks, and a helper that it asks all the same hears only what it is asked', () => {
    const pkg = changed({ team: { helpers: [{ agent: 'other' }] } }, ({ agents }) => void (agents.other = { ...agents['letter-reader']!, id: 'other', team: undefined as never }))
    const asked = requestFor(input(pkg, { onlyThanks: true }))
    expect([asked.onlyThanks, asked.agent.team!.helpers[0]!.requestFor!({ key: 'a', input: { invoiceId: 'R-9', letter: 'x' }, observationIds: [] }).onlyThanks]).toEqual([true, undefined])
    expect(requestFor(input(pkg))).not.toHaveProperty('onlyThanks')
  })

  test('and that the same letter came before, what it does not tell its helper either', () => {
    const pkg = changed({ team: { helpers: [{ agent: 'other' }] } }, ({ agents }) => void (agents.other = { ...agents['letter-reader']!, id: 'other', team: undefined as never }))
    const sameLetter = { at: '2027-03-01T09:02:00.000Z', state: 'done' as const, endedAt: null, did: [] }
    const asked = requestFor(input(pkg, { sameLetter }))
    expect([asked.sameLetter, asked.agent.team!.helpers[0]!.requestFor!({ key: 'a', input: { invoiceId: 'R-9', letter: 'x' }, observationIds: [] }).sameLetter]).toEqual([sameLetter, undefined])
    expect(requestFor(input(pkg))).not.toHaveProperty('sameLetter')
  })

  test('a try is one for a helper too, and a release without the template cannot run', () => {
    const pkg = withLetter({ kinds: ['md'] }, ({ agents }) => {
      agents.other = { ...agents['letter-reader']!, id: 'other', write_files: FILES }
      agents['letter-reader']!.team = { helpers: [{ agent: 'other' }] }
    })
    const asked = requestFor(input(pkg, { isTrial: true }))
    const helper = asked.agent.team!.helpers[0]!.requestFor!({ key: 'a', input: { invoiceId: 'R-9' }, observationIds: [] })
    expect([asked.isTrial, helper.isTrial, helper.agent.writes!.templates[0]!.given]).toMatchObject([true, true, { name: 'Letter R-9' }])
    expect(requestFor(input(pkg))).not.toHaveProperty('isTrial')
    expect(agentProblem(withLetter(FILES, (one) => void (one.templates = {})), 'letter-reader')).toBe('agents/letter-reader.yaml: the release has no template "letter.docx".')
  })
})

describe('the names of the tools', () => {
  test('are the ids, with the kind in front only when two have the same id', () => {
    expect([...toolNames(['read:refund', 'action:refund', 'rule:limit'])]).toEqual([['rule:limit', 'limit'], ['read:refund', 'read-refund'], ['action:refund', 'action-refund']])
  })

  test('are never the same, and never too long for a provider', () => {
    const long = 'a'.repeat(64)
    const names = [...toolNames(['read:x', 'action:x', 'rule:read-x', `read:${long}`, `action:${long}`, `rule:${long}`, `rule:read-${'a'.repeat(59)}`]).values()]
    expect(new Set(names).size).toBe(7)
    expect(Math.max(...names.map((name) => name.length))).toBe(64)
  })

  test('begin with a letter, also when the id does not: Google takes no other name', () => {
    expect([...toolNames(['read:3-way-match', 'action:7-days', 'rule:limit', 'rule:read-3-way-match', 'agent:4-eyes'])]).toEqual([
      ['rule:limit', 'limit'], ['rule:read-3-way-match', 'read-3-way-match'], ['read:3-way-match', 'read-3-way-match-2'], ['action:7-days', 'action-7-days'], ['agent:4-eyes', 'agent-4-eyes'],
    ])
  })

  test('are explained only where the texts of the agent use the other form', () => {
    const names = (instructions: string) => requestFor(input(changed({ instructions, tools: ['read:get-invoice', 'read:get-refund'] }))).agent.writtenNames
    expect(names('Look at the invoice.')).toEqual([])
    expect(names('Use read:get-invoice-lines and (read:get-refund).')).toEqual([{ written: 'read:get-refund', name: 'get-refund' }])
  })
})

describe('the limits', () => {
  test('without a word in the file are those that its descriptions name', () => {
    const pkg = changed()
    const agent = pkg.agents['letter-reader']!
    delete agent.timeout
    delete agent.max_tool_calls
    expect(requestFor(input(pkg)).agent.limits).toMatchObject({ toolCalls: 50, activeMs: 600_000, tokens: null })
    const long = changed({ max_answer_tokens: 20_000, budget: { money: { amount: '3.00', currency: 'USD' }, tokens: 9_000 } })
    expect(requestFor(input(long)).agent).toMatchObject({ maxOutputTokens: 20_000, limits: { costUsd: '3.00', tokens: 9_000 } })
  })

  test('in a currency whose worth nobody wrote down stop the step before its first call, and say what to do', () => {
    const { blocked } = requestFor(input(changed({ budget: { money: { amount: '3.00', currency: 'CHF' } } }))).agent.limits
    expect(blocked).toEqual({ code: 'price_unknown', message: expect.stringContaining('models.exchangeRates.CHF') })
  })

  test.each([
    ['0.20', '1.10', '0.22'],
    ['0.000001', '1.123456789', '0.000001123'],
    ['0.10', '0.0091', '0.00091'],
    ['1000000', '1.10', '999999.00'],
    ['999999999999999999.999999', '999999.999999999', '999999.00'],
    ['5', '0', '0.00'],
  ])('%s at %s is %s dollars, never more than exact', (amount, rate, dollars) => {
    expect(inDollars(amount, rate)).toBe(dollars)
  })
})

describe('an agent that cannot run', () => {
  const rule = (table: unknown) => ({ rules }: AgentPackage) => Object.assign(rules['refund-allowed']!, { table })
  test.each<[string, AgentPackage, string]>([
    ['it is not there', changed({}, ({ agents }) => delete agents['letter-reader']), 'The release has no agent "letter-reader".'],
    ['a tool is not there', changed({ tools: ['read:nowhere'] }), 'agents/letter-reader.yaml: the release has no read "nowhere".'],
    ['what it knows is not there', changed({ knows: ['object:nowhere'] }), 'the release has no object "nowhere"'],
    ['a skill is not there', changed({ skills: ['nowhere'] }), 'the release has no skill "nowhere"'],
    ['it only reads and has an action', changed({ tools: ['action:book-refund'] }), '"action:book-refund" changes something'],
    ['its rule has mistakes', changed({ tools: ['rule:refund-allowed'] }, rule({ rows: [{ id: 'a', when: { amount: { more: 'a lot' } }, then: {} }] })), 'ontology/rules/refund-allowed.yaml: this rule has mistakes'],
    ['a name of a prototype is no entry', changed({ tools: ['read:constructor'] }), 'the release has no read "constructor"'],
  ])('%s', (_what, pkg, message) => {
    expect(agentProblem(pkg, 'letter-reader')).toContain(message)
    expect(() => requestFor(input(pkg))).toThrow(message)
  })

  /** The letter reader asks another agent. */
  const asks = (helper: Partial<Agent>, id = 'helper') =>
    changed({ team: { helpers: [{ agent: id }] } }, ({ agents }) => {
      agents.helper = { ...agents['letter-reader']!, id: 'helper', ...helper }
      delete agents.helper.team
      if (helper.team) agents.helper.team = helper.team
    })
  /** The letter reader asks the first one, that one the next one, and so on. The last one is there only when it is "d". */
  const teamOf = (...ids: string[]) =>
    changed({ team: { helpers: [{ agent: ids[0]! }] } }, ({ agents }) => {
      const { team: _, ...base } = agents['letter-reader']!
      for (const [at, id] of ids.entries()) if (id !== 'c' || ids.length > 2) agents[id] = { ...base, id, ...(ids[at + 1] !== undefined && { team: { helpers: [{ agent: ids[at + 1]! }] } }) }
    })
  test.each<[string, AgentPackage, string]>([
    ['its helper is not there', asks({}, 'nobody'), 'The release has no agent "nobody".'],
    ['its helper cannot run', asks({ tools: ['read:nowhere'] }), 'agents/helper.yaml: the release has no read "nowhere".'],
    ['it asks itself', asks({}, 'letter-reader'), 'agents/letter-reader.yaml: an agent cannot be its own helper.'],
    ['its helper asks it', asks({ team: { helpers: [{ agent: 'letter-reader' }] } }), 'agents/helper.yaml: the helper "letter-reader" would ask itself in a circle.'],
    ['its team has four levels', teamOf('b', 'c', 'd'), "agents/letter-reader.yaml: its team has more than 3 levels."],
    ['a helper of its helper is not there', teamOf('b', 'c'), 'The release has no agent "c".'],
    ['its helper takes nothing', asks({ input: undefined }), 'agents/helper.yaml: a helper needs an "input"'],
  ])('with a team: %s', (_what, pkg, message) => {
    expect(agentProblem(pkg, 'letter-reader')).toContain(message)
    expect(() => requestFor(input(pkg))).toThrow(message)
  })

  test('a helper that the texts of the agent call "agent:<id>" is explained like a tool', () => {
    const { agent } = requestFor(input(changed({ instructions: 'Ask agent:get-invoice first, and never agent:get-invoices.', tools: ['read:get-invoice'], team: { helpers: [{ agent: 'get-invoice' }] } }, ({ agents }) => {
      agents['get-invoice'] = { ...agents['letter-reader']!, id: 'get-invoice', team: undefined }
    })))
    expect(agent.writtenNames).toEqual([{ written: 'agent:get-invoice', name: agent.team!.helpers[0]!.name }])
    expect(agent.team!.helpers[0]!.name).not.toBe('get-invoice')
  })

  test('a helper is offered with what its own file says, under a name that no tool has', () => {
    const { team } = requestFor(input(changed({ team: { helpers: [{ agent: 'get-invoice', hands_over: ['invoice'] }, { agent: 'other' }], at_once: 2 } }, ({ agents }) => {
      const { team: _, ...base } = agents['letter-reader']!
      agents['get-invoice'] = { ...base, id: 'get-invoice', title: 'Reads one invoice', description: 'Says what stands in it', tools: ['read:get-invoice'] }
      agents.other = { ...base, id: 'other', title: 'Other', mode: 'act', tools: ['action:book-refund'] }
    }))).agent
    expect(team!.atOnce).toBe(2)
    const [invoice, other] = team!.helpers
    expect(invoice).toMatchObject({ agentId: 'get-invoice', name: 'agent-get-invoice', writes: false, handsOver: ['invoice'] })
    expect(invoice!.description).toBe('Reads one invoice. Says what stands in it. This is a helper: another agent, which knows only what you give it. It changes nothing.')
    expect(invoice!.input).toMatchObject({ type: 'object', required: ['invoiceId', 'letter'] })
    expect(other).toMatchObject({ name: 'other', writes: true, handsOver: [] })
    expect(other!.requestFor!({ key: 'read/other/1', input: { a: 1 }, observationIds: ['x'] })).toMatchObject({ key: 'read/other/1', input: { a: 1 }, observationIds: ['x'], agent: { id: 'other' } })
    expect(requestFor(input(packageWith())).agent.team).toBeUndefined()
  })

  test('a helper of its helper stands below that one, and what one of them can change its team can change', () => {
    const { helpers } = requestFor(input(changed({ team: { helpers: [{ agent: 'b' }, { agent: 'reads' }] } }, ({ agents }) => {
      const { team: _, ...base } = agents['letter-reader']!
      agents.b = { ...base, id: 'b', mode: 'act', tools: [], team: { helpers: [{ agent: 'c' }] } }
      agents.c = { ...base, id: 'c', mode: 'act', tools: ['action:book-refund'] }
      agents.reads = { ...base, id: 'reads', team: { helpers: [{ agent: 'd' }] } }
      agents.d = { ...base, id: 'd' }
    }))).agent.team!
    expect(helpers.map(({ writes }) => writes)).toEqual([true, false])
    const [b] = helpers.map((helper) => helper.requestFor!({ key: 'read/b/1', input: {}, observationIds: [] }))
    const [c] = b!.agent.team!.helpers
    expect(c).toMatchObject({ agentId: 'c', name: 'c', writes: true })
    // what the work is about says the input of the first of them, at every level
    expect(c!.requestFor!({ key: 'read/b/1/c/1', input: { a: 1 }, observationIds: [] })).toMatchObject({ input: { a: 1 }, about: input(packageWith()).input })
  })

  test('an agent of another package is offered by its own id, with what this package expects of it and nothing of its release', () => {
    const expects = { input: { type: 'object', properties: { customerId: { type: 'string', maxLength: 40 } }, required: ['customerId'] }, output: { type: 'object', properties: { file: { type: 'string', format: 'file', types: ['pdf'], maxBytes: 1000 } } } } as unknown as OtherHelper['expects']
    const other = { agent: 'credit-expert', package: 'credit-check', release: '^3.2' }
    const { agent } = requestFor(input(changed({ instructions: 'Ask agent:credit-check/credit-expert.', team: { helpers: [{ ...other, expects }, { ...other, agent: 'clerk', expects: { ...expects, changes: true } }, { ...other, package: 'legal', agent: 'clerk', expects }] } })))
    const [expert, clerk, legal] = agent.team!.helpers
    expect(expert).toMatchObject({ agentId: 'credit-check/credit-expert', name: 'credit-expert', title: 'credit-expert', writes: false, handsOver: [], input: { type: 'object', required: ['customerId'] }, other: { ...other, expects } })
    expect(expert!.description).toBe('The agent "credit-expert" of "credit-check". This is a helper: an agent of another team, with rules and rights of its own, which knows only what you give it. It changes nothing.')
    expect(clerk).toMatchObject({ agentId: 'credit-check/clerk', name: 'agent-clerk', writes: true })
    expect(clerk!.description).toContain('It can change something in a business system.')
    expect(legal).toMatchObject({ agentId: 'legal/clerk', name: 'agent-clerk-2', writes: false })
    expect(agent).toMatchObject({ opensFiles: true, writtenNames: [{ written: 'agent:credit-check/credit-expert', name: 'credit-expert' }] })
  })

  test('temperature, top-p and the labels of its models come from its file, and a helper needs the labels of whoever asks it too', () => {
    const { agent } = requestFor(input(changed({ temperature: '0.20', top_p: '1', model_labels: ['eu'], team: { helpers: [{ agent: 'other' }, { agent: 'plain' }] } }, ({ agents }) => {
      const { team: _, temperature: _temperature, top_p: _top, model_labels: _labels, ...base } = agents['letter-reader']!
      agents.other = { ...base, id: 'other', model_labels: ['no-training', 'eu'], temperature: '1.5' }
      agents.plain = { ...base, id: 'plain' }
    })))
    expect(agent).toMatchObject({ temperature: 0.2, topP: 1, modelLabels: ['eu'] })
    const [other, plain] = agent.team!.helpers.map((helper) => helper.requestFor!({ key: 'a', input: {}, observationIds: [] }).agent)
    expect(other).toMatchObject({ temperature: 1.5, modelLabels: ['eu', 'no-training'] })
    expect(other).not.toHaveProperty('topP')
    expect(plain).toMatchObject({ modelLabels: ['eu'] })
    expect(plain).not.toHaveProperty('temperature')
    // where the file says nothing, nothing is asked for
    for (const name of ['temperature', 'topP', 'modelLabels']) expect(requestFor(input(packageWith())).agent).not.toHaveProperty(name)
  })

  test('the example has no problem', () => {
    expect(agentProblem(packageWith(), 'letter-reader')).toBeNull()
  })
})
