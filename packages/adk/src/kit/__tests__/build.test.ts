/**
 * The business map, agents, skills, policies and the head of a package in code, and the files that `build` makes of them. What is built is
 * read again by the reader of the format and checked by the check of the format (packages/agent-spec), not by a double.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import { action, agent, agentPackage, build, decimal, DescriptionError, fields, link, list, money, object, oneOf, optional, person, policy, read, role, rule, skill, testCase, text, type BuildProblem, type Built, type ActionEntry, type Contents } from '@nexgile/adk'

const ENTRY = { state: 'approved', source: { kind: 'service', ref: 'ledgerly' }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null } } as const
const HEAD = { name: 'refund', version: '1.0.0', title: 'Refund a customer', description: 'A customer asks for money back.', owner: role('finance-head') } as const

const invoice = object('invoice', { key: ['id'], fields: { id: 'text', customerId: 'text', total: decimal({ currencyField: 'currency' }), currency: oneOf('EUR', 'USD'), status: oneOf('open', 'paid'), refunded: decimal({ currencyField: 'currency' }) }, ...ENTRY })
const getInvoice = read('get-invoice', {
  object: invoice, connection: 'ledgerly', call: { method: 'GET', path: '/invoices/{invoiceId}' },
  input: { invoiceId: 'text' }, output: { id: 'text', currency: oneOf('EUR', 'USD'), status: oneOf('open', 'paid'), refunded: decimal({ currencyField: 'currency' }) }, ...ENTRY,
})
const bookRefund = action('book-refund', {
  object: invoice, connection: 'ledgerly',
  call: ({ input }) => ({ method: 'POST', path: '/refunds', body: { invoiceId: input.invoiceId, amount: input.amount, currency: 'EUR' } }),
  input: { invoiceId: 'text', amount: decimal({ currency: 'EUR', minimum: '0.01' }) },
  output: { id: 'text' },
  effect: 'final',
  key: ({ run, input }) => [run.caseId, input.invoiceId], keySentAs: { header: 'Idempotency-Key' },
  check: { read: getInvoice, expect: ({ input, output }) => output.currency.is('EUR').and(output.refunded.asDecimal().is(input.amount.asDecimal())) },
  limit: { sumOf: 'amount', max: money('5000.00', 'EUR'), per: 'day', for: 'area' },
  approval: { when: ({ input }) => input.amount.above('500'), by: role('finance-lead'), deadline: '48h', standIn: role('finance-head') },
  ...ENTRY,
})
const CONNECTIONS = { ledgerly: { kind: 'http', access: 'itself' } } as const

const text_ = (built: Built, path: string) => new TextDecoder().decode(built.files.get(path))
function built(contents: Contents, more: object = {}): Built {
  const result = build(agentPackage({ ...HEAD, connections: CONNECTIONS, contents, ...more }))
  if (!result.ok) throw new Error(result.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return result
}
function problems(contents: Contents, more: object = {}): BuildProblem[] {
  const result = build(agentPackage({ ...HEAD, connections: CONNECTIONS, contents, ...more } as never))
  if (result.ok) throw new Error('This was built, and it should not have been.')
  return result.problems
}
const messages = (contents: Contents, more: object = {}) => problems(contents, more).map(({ message }) => message)

describe('build', () => {
  test('an action brings the read and the object that it uses, although nothing else names them', () => {
    const result = built([bookRefund])
    expect([...result.files.keys()]).toEqual(['agent-package.yaml', 'connections.yaml', 'ontology/actions/book-refund.yaml', 'ontology/objects/invoice.yaml', 'ontology/reads/get-invoice.yaml'])
    expect(text_(result, 'ontology/actions/book-refund.yaml')).toBe(
      [
        'id: book-refund', 'title: Book refund', 'object: invoice', 'connection: ledgerly',
        'call:', '  method: POST', '  path: /refunds', '  body:', '    invoiceId: ${input.invoiceId}', '    amount: ${input.amount}', '    currency: EUR',
        'input:', '  type: object', '  properties:', '    invoiceId: { type: string }', '    amount: { type: string, format: decimal, minimum: "0.01", currency: EUR }', '  required: [invoiceId, amount]',
        'output:', '  type: object', '  properties:', '    id: { type: string }', '  required: [id]',
        'effect: final', 'undo: null', 'key: ["${run.caseId}", "${input.invoiceId}"]', 'key_sent_as: { header: Idempotency-Key }',
        'check:', '  read: get-invoice', '  expect: ${output.currency} == "EUR" and decimal(${output.refunded}) == decimal(${input.amount})',
        'limit:', '  sum_of: ${input.amount}', '  currency: EUR', '  max: "5000.00"', '  per: day', '  for: area',
        'approval:', '  when: ${input.amount} > 500', '  by: role:finance-lead', '  deadline: 48h', '  stand_in: role:finance-head',
        'state: approved', 'source: { kind: service, ref: ledgerly }', 'owner: role:finance-head', 'valid: { from: 2026-01-01, until: null }', '',
      ].join('\n'),
    )
  })

  test('the format reads what was built, and its check finds nothing wrong in the expressions and the names', () => {
    const reader = agent('reader', { role: 'You read.', instructions: 'Read the invoice.', model: 'main', mode: 'read', tools: [getInvoice], output: { status: 'text' }, budget: { money: money('0.10', 'EUR') }, maxModelCalls: 3 })
    const result = built([bookRefund, reader, policy('reader', 'permit (principal == Agent::"reader", action == Action::"get-invoice", resource);\n')], { models: { main: {} } })
    const read_ = readPackage(result.files)
    expect(read_.ok).toBe(true)
    if (!read_.ok) return
    expect(read_.package.model).toEqual(result.package as never)
    const codes = checkPackage(result.files).findings.filter(({ severity }) => severity === 'error').map(({ code, file }) => `${code} ${file}`)
    expect(codes).toEqual([])
  })

  test('the same description gives the same bytes, also when it is built twice and in another order', () => {
    const one = built([bookRefund, getInvoice, invoice])
    // what a file exports beside its entries is no part of the package: a number, a helper, a group of settings
    const two = built([invoice, { getInvoice, bookRefund, aNumber: 5, aText: 'x', aHelper: () => 5, aGroup: { nested: 'x' } }, [[bookRefund]]])
    expect([...two.files.keys()]).toEqual([...one.files.keys()])
    for (const [path, bytes] of one.files) expect(Buffer.from(two.files.get(path)!).equals(Buffer.from(bytes))).toBe(true)
    const again = built([bookRefund, getInvoice, invoice])
    for (const [path, bytes] of one.files) expect(Buffer.from(again.files.get(path)!).equals(Buffer.from(bytes))).toBe(true)
  })

  test('connections and models stand in the order of their names, whatever the order of the code', () => {
    const result = built([invoice], { connections: { zeta: { kind: 'http', access: 'itself' }, 'alpha-2': { kind: 'sql', access: 'person' }, alpha: { kind: 'mcp', access: 'person' } }, models: { small: {}, main: { reserve: 'small' } } })
    expect(text_(result, 'connections.yaml')).toBe('connections:\n  alpha: { kind: mcp, access: person }\n  alpha-2: { kind: sql, access: person }\n  zeta: { kind: http, access: itself }\n')
    expect(text_(result, 'models.yaml')).toBe('models:\n  main: { reserve: small }\n  small: {}\n')
  })

  test('no file holds a path of the machine, a time or a line of the code', () => {
    const all = [...built([bookRefund]).files.values()].map((bytes) => new TextDecoder().decode(bytes)).join('\n')
    expect(all).not.toContain(import.meta.dir)
    expect(all).not.toContain('build.test')
    expect(all).not.toMatch(/20\d\d-\d\d-\d\dT/)
  })

  test('each file knows the line of the code that wrote it', () => {
    const result = built([bookRefund])
    const here = (path: string, inside?: string[]) => result.sourceOf(path, inside)
    expect(here('ontology/actions/book-refund.yaml')?.file).toBe(import.meta.path)
    expect(here('ontology/actions/book-refund.yaml', ['approval', 'when'])?.line).toBe(here('ontology/actions/book-refund.yaml')!.line)
    const lines = ['ontology/objects/invoice.yaml', 'ontology/reads/get-invoice.yaml', 'ontology/actions/book-refund.yaml'].map((path) => here(path)!.line)
    expect(lines).toEqual([...lines].sort((a, b) => a - b))
    expect(new Set(lines).size).toBe(3)
    // the head, the connections and the models come from the line of agentPackage()
    for (const path of ['agent-package.yaml', 'connections.yaml']) expect(here(path)?.file).toBe(import.meta.path)
    expect(here('agent-package.yaml')!.line).toBeGreaterThan(lines.at(-1)!)
    expect(here('workflows/nowhere.yaml')).toBeNull()
    expect(here('ontology/actions/nope.yaml')).toBeNull()
  })

  test('two entries with one id are named with both lines, and an entry that is used twice is one entry', () => {
    const other = read('get-invoice', { connection: 'ledgerly', call: { method: 'GET', path: '/other' }, input: {}, output: 'text', ...ENTRY })
    const [problem, ...more] = problems([getInvoice, other])
    expect(more).toEqual([])
    expect(problem).toMatchObject({ file: 'ontology/reads/get-invoice.yaml', code: 'code' })
    expect(problem!.message).toMatch(/^Two entries have the id "get-invoice": a read at .*build\.test\.ts:\d+ and one at .*build\.test\.ts:\d+\. An id is there once for each kind\. Give one of them another id, or use the same value in both places\.$/)
    expect(problem!.source?.file).toBe(import.meta.path)
    // found through the action too, whatever comes first
    for (const contents of [[other, bookRefund], [bookRefund, other]]) expect(messages(contents)).toEqual([expect.stringContaining('which action "book-refund" uses in "check.read"')])
    // the same id for another kind is another file
    const sameName = object('get-invoice', { key: ['id'], fields: { id: 'text' }, ...ENTRY })
    expect([...built([getInvoice, sameName]).files.keys()]).toContain('ontology/objects/get-invoice.yaml')
    expect([...built([bookRefund, bookRefund, getInvoice, [getInvoice]]).files.keys()]).toHaveLength(5)
  })

  test('what has to stand there as it was sent is written down, and what may differ', () => {
    const made = (id: string, check: object) => action(id, { object: invoice, connection: 'ledgerly', call: { method: 'POST', path: '/x' }, input: { id: 'text', word: 'text' }, key: ['${input.id}'], keySentAs: 'none', effect: 'final', check: { read: getInvoice, with: { invoiceId: '${input.id}' }, expect: 'true', ...check } as never, limit: { max: 'none', reason: 'A test.' }, approval: { when: 'never', reason: 'A test.' }, ...ENTRY })
    expect(text_(built([made('by-text', { same: { word: '${output.status}' }, mayDiffer: { id: 'It numbers anew.' } })]), 'ontology/actions/by-text.yaml')).toContain('  same:\n    word: ${output.status}\n  may_differ: { id: It numbers anew. }\n')
    expect(text_(built([made('by-function', { same: ({ output }: { output: { status: unknown } }) => ({ word: output.status }) })]), 'ontology/actions/by-function.yaml')).toContain('  same:\n    word: ${output.status}\n')
    expect(messages([made('word', { same: 'word' })])).toEqual([expect.stringContaining('"check.same" names fields of the input, and beside each what the read shows of it')])
  })

  test('what happens when somebody has changed it since is written down, and a wrong one says what to write', () => {
    const since = (id: string, changedSince: unknown) => action(id, { object: invoice, connection: 'ledgerly', call: { method: 'POST', path: '/x' }, input: { id: 'text' }, key: ['${input.id}'], keySentAs: 'none', effect: 'final', check: { read: getInvoice, with: { invoiceId: '${input.id}' }, expect: 'true', changedSince: changedSince as never }, limit: { max: 'none', reason: 'A test.' }, approval: { when: 'never', reason: 'A test.' }, ...ENTRY })
    expect(text_(built([since('sets', { then: 'do_it', reason: 'The stock changes all day.' })]), 'ontology/actions/sets.yaml')).toContain('changed_since: { then: do_it, reason: The stock changes all day. }')
    expect(text_(built([since('asks', { then: 'ask' })]), 'ontology/actions/asks.yaml')).toContain('changed_since: { then: ask }')
    expect(messages([since('word', 'ask')])).toEqual([`The action "word": "check.changedSince" says what happens when it would change back what a person has changed: { then: 'ask' }, or { then: 'do_it', reason: 'The stock changes all day.' }.`])
    expect(messages([since('other', { then: 'ask', role: 'x' })])).toEqual([expect.stringContaining('"check.changedSince" has no field "role". Its fields are: then, reason.')])
    expect(messages([since('none', {})])).toEqual([expect.stringContaining('"then"')])
  })

  test('two files that name each other work with a function, and say what to write without one', () => {
    const entries: { open?: ActionEntry; close?: ActionEntry } = {}
    const base = { object: invoice, connection: 'ledgerly', call: { method: 'POST', path: '/x' }, input: { id: 'text' }, key: ['${input.id}'], keySentAs: 'none', check: { read: getInvoice, with: { invoiceId: '${input.id}' }, expect: 'true' }, limit: { max: 'none', reason: 'A test.' }, approval: { when: 'never', reason: 'A test.' }, ...ENTRY } as const
    entries.open = action('open', { ...base, effect: 'reversible', undo: () => entries.close! })
    entries.close = action('close', { ...base, effect: 'reversible', undo: () => entries.open! })
    const result = built([entries.open])
    expect(text_(result, 'ontology/actions/open.yaml')).toContain('undo: close')
    expect(text_(result, 'ontology/actions/close.yaml')).toContain('undo: open')

    const early = action('early', { ...base, effect: 'reversible', undo: undefined as never })
    expect(messages([early])).toEqual(['The action "early": An action with "effect: \'reversible\'" names in "undo" the action that takes it back, and here it is undefined. Write "effect: \'final\'" when nothing does. When two files import each other, the one that is loaded first does not have the values of the other one yet. Give a function instead of the value: "undo: () => cancelRefund".'])
    const noObject = action('no-object', { ...base, effect: 'final', object: undefined as never })
    expect(messages([noObject])).toEqual(['The action "no-object": "object" names an entry of the package, and this is undefined. When two files import each other, the one that is loaded first does not have the values of the other one yet. Give a function instead of the value: "undo: () => cancelRefund".'])
    const lost = action('lost', { ...base, effect: 'reversible', undo: (() => undefined) as never })
    expect(messages([lost])).toEqual(['The action "lost": "undo" names an entry of the package, and this is undefined. When two files import each other, the one that is loaded first does not have the values of the other one yet. Give a function instead of the value: "undo: () => cancelRefund".'])
    const missing = read('missing', { object: undefined as never, connection: 'x', call: { method: 'GET', path: '/x' }, input: {}, output: 'text', ...ENTRY })
    expect(built([missing]).package.reads.missing).not.toHaveProperty('object')
  })

  test('what is no entry says what it is', () => {
    const base = { connection: 'ledgerly', call: { method: 'GET', path: '/x' }, input: {}, output: 'text', ...ENTRY } as const
    expect(messages([read('a', { ...base, object: 'invoice' as never })])).toEqual(['The read "a": "object" names an entry of the package, and this is the text "invoice". Give the value that object(), read(), rule(), action(), agent() or workflow() gave back, not its id.'])
    expect(messages([read('a', { ...base, object: {} as never })])).toEqual(['The read "a": "object" names an entry of the package, and this is an object that no function of the kit made.'])
    expect(messages([read('a', { ...base, object: getInvoice as never })])).toEqual(['The read "a": "object" needs an object, and "get-invoice" is a read.'])
    expect(messages([read('a', { ...base, object: (() => { throw new Error('boom') }) as never })])).toEqual(['The read "a": "object" is a function that should give an entry, and it failed: boom'])
    expect(problems([() => 5 as never])).toMatchObject([{ file: '', path: ['contents'], message: '"contents[0]" names an entry of the package, and this is a number.' }])
  })

  test('what build is given has to be a package', () => {
    expect(() => build({} as never)).toThrow(DescriptionError)
    expect(() => build(undefined as never)).toThrow('build() takes what agentPackage() gave.')
    expect(() => build(bookRefund as never)).toThrow('A project exports it as its default')
    expect(() => agentPackage(undefined as never)).toThrow('agentPackage() takes an object with the head of the package')
  })

  test('a head with a missing or an unknown field, and a package that holds nothing', () => {
    expect(problems([], { owner: undefined })).toMatchObject([{ file: 'agent-package.yaml', code: 'code', message: '"owner" is missing. Every one of them has to be said, also when the answer is "none".' }])
    expect(messages([invoice], { licence: 'x' })).toEqual(['A package has no field "licence". Its fields are: name, version, title, description, owner, contentRules, keepFiles, connections, models, contents.'])
    expect(messages([invoice], { connections: { ledgerly: { kind: 'http', access: 'itself', url: 'https://ledgerly.test' } } })).toEqual(['The connection "ledgerly" has no field "url". Its fields are: kind, app, base, bases, label, testDocuments, sites, title, description, access.'])
    expect(messages([invoice], { models: { main: { tested_with: 'x' } } })).toEqual(['The model "main" has no field "tested_with". Write "testedWith".'])
    expect(messages([])).toEqual(['This package holds nothing yet. Add an agent in agents/, a workflow in workflows/ or an entry of the business map in ontology/.'])
    expect(problems([invoice], { version: '1.0' })).toMatchObject([{ file: 'agent-package.yaml', path: ['version'], code: 'wrong_value', source: { file: import.meta.path } }])
    expect(problems([invoice], { name: 'Refund Package' })).toMatchObject([{ file: 'agent-package.yaml', path: ['name'] }])
  })

  test('content rules are written with the words of the format, and a wrong field is named', () => {
    const rules = { ordersWait: true, own: [{ then: 'hide', pattern: 'K-[0-9]{6}', name: 'Customer number' }], data: [{ kinds: ['name'], then: 'hide' }] } as const
    const { content_rules: written } = built([invoice], { contentRules: rules }).package.manifest
    expect(JSON.stringify(written)).toBe('{"data":[{"kinds":["name"],"then":"hide"}],"own":[{"name":"Customer number","pattern":"K-[0-9]{6}","then":"hide"}],"orders_wait":true}')
    expect(built([invoice]).package.manifest).not.toHaveProperty('content_rules')
    const wrong = (contentRules: unknown) => messages([invoice], { contentRules })
    expect(wrong('names')).toEqual(["\"contentRules\" holds what the content checks do more for this package: { data: [{ kinds: ['name'], then: 'hide' }] }."])
    expect(wrong({ data: { kinds: ['name'] } })).toEqual(['"contentRules.data" is a list of rules.'])
    expect(wrong({ harm: ['hate'] })).toEqual(['"contentRules.harm[0]" is a rule with "kinds", "level", "places", "then".'])
    expect(wrong({ orders_wait: true })[0]).toContain('Write "ordersWait"')
    expect(wrong({ hidden_as: {} })[0]).toContain('Write "hiddenAs"')
    expect(wrong({ hiddenAs: 'moved' })[0]).toStartWith('"contentRules.hiddenAs" says what is left to read of a hidden date or link')
    expect(wrong({ hiddenAs: { days: 'moved' } })[0]).toContain('"contentRules.hiddenAs" has no field "days"')
    expect(wrong({ topics: [{ name: 'Law', about: 'How a lawsuit would end.', than: 'refuse' }] })[0]).toContain('"contentRules.topics[0]" has no field "than"')
    expect(problems([invoice], { contentRules: { data: [{ kinds: ['name'], then: 'let_through' }] } })).toMatchObject([{ file: 'agent-package.yaml', path: ['content_rules', 'data', 0, 'then'], code: 'wrong_value' }])
    expect(problems([invoice], { contentRules: {} })).toMatchObject([{ file: 'agent-package.yaml', path: ['content_rules'] }])
  })

  test('what the agents speak about, and texts without sense, in the order of the format', () => {
    const rules = { sense: {}, onlyTopics: { then: 'say', topics: [{ examples: ['Where is it?'], about: 'Where a parcel is', name: 'Parcels' }] } } as const
    const { content_rules: written } = built([invoice], { contentRules: rules }).package.manifest
    expect(JSON.stringify(written)).toBe('{"only_topics":{"topics":[{"name":"Parcels","about":"Where a parcel is","examples":["Where is it?"]}],"then":"say"},"sense":{}}')
    const wrong = (contentRules: unknown) => messages([invoice], { contentRules })
    expect(wrong({ onlyTopics: ['Parcels'] })[0]).toStartWith('"contentRules.onlyTopics" holds what the agents speak about')
    expect(wrong({ onlyTopics: { topics: ['Parcels'] } })).toEqual(['"contentRules.onlyTopics.topics[0]" is a topic with "name", "about" and "examples".'])
    expect(wrong({ onlyTopics: { topics: [{ name: 'Parcels', abuot: 'x' }] } })[0]).toContain('"contentRules.onlyTopics.topics[0]" has no field "abuot"')
    expect(wrong({ sense: true })[0]).toStartWith('"contentRules.sense" says what becomes of a text without sense')
    expect(wrong({ sense: { level: '0.8' } })[0]).toContain('"contentRules.sense" has no field "level"')
    expect(problems([invoice], { contentRules: { sense: { least: '0.2' } } })).toMatchObject([{ file: 'agent-package.yaml', path: ['content_rules', 'sense', 'least'] }])
  })

  test('the models and the connections are written with the words of the format', () => {
    const result = built([invoice], { models: { main: { description: 'Reads.', testedWith: 'a-model-1', reserve: 'reserve' }, reserve: {} }, connections: { ledgerly: { kind: 'http', title: 'Ledgerly', description: 'Finance.', access: 'itself' }, crm: { kind: 'mcp', access: 'person' } } })
    expect(result.package.models).toEqual({ models: { main: { description: 'Reads.', tested_with: 'a-model-1', reserve: 'reserve' }, reserve: {} } })
    expect(result.package.connections).toEqual({ connections: { ledgerly: { kind: 'http', title: 'Ledgerly', description: 'Finance.', access: 'itself' }, crm: { kind: 'mcp', access: 'person' } } })
    expect([...built([invoice], { connections: undefined }).files.keys()]).toEqual(['agent-package.yaml', 'ontology/objects/invoice.yaml'])
  })

  test('a problem of the format points at the line of the code that wrote the entry', () => {
    const wrong = object('Invoice Number', { key: ['nope' as never], fields: { id: text({ minLength: 9, maxLength: 3 }) }, ...ENTRY, owner: 'finance' as never, valid: { from: '2026-02-30', until: null } })
    const found = problems([wrong])
    expect(found.map(({ path }) => path.join('.'))).toEqual(expect.arrayContaining(['', 'id', 'key.0', 'fields.id.minLength', 'owner', 'valid.from']))
    for (const problem of found) {
      expect(problem.file).toBe('ontology/objects/Invoice Number.yaml')
      expect(problem.source).toMatchObject({ file: import.meta.path })
      expect(problem.code).not.toBe('code')
    }
    expect(found.find(({ path }) => path[0] === 'valid')!.message).toBe('There is no day 2026-02-30 in the calendar.')
  })

  test('a value that is not there is said in one sentence, with the line of the code, and never as an error of the language', () => {
    const base = { key: ['id'], fields: { id: 'text' }, ...ENTRY } as const
    const table = { input: { a: 'text' }, output: { b: 'text' }, ...ENTRY } as const
    const wrong: [entry: Contents, more: object, says: string][] = [
      [object('a', { ...base, key: null as never }), {}, 'The object "a": "key" is missing. '],
      [object('a', { ...base, fields: null as never }), {}, 'The object "a": "fields" is missing. '],
      [object('a', { ...base, source: 'ledgerly' as never }), {}, 'The object "a": "source" is an object with these fields: kind, ref, place, quote, digest, readAt, foundBy. This is the text "ledgerly".'],
      [object('a', { ...base, source: { kind: 'code', ref: 'x', qoute: 'y' } as never }), {}, 'The object "a": "source" has no field "qoute". Did you mean "quote"? '],
      [object('a', { ...base, source: [{ kind: 'code', ref: 'x' }, { kind: 'code', ref: 'x', read_at: 'y' }] as never }), {}, 'The object "a": "source" has no field "read_at". Write "readAt".'],
      [rule('r', { ...table, table: {} as never }), {}, 'The rule "r": "rows" of a table is a list of rows: '],
      [rule('r', { ...table, table: { rows: null } as never }), {}, 'The rule "r": "rows" of a table is a list of rows: '],
      [rule('r', { ...table, table: { rows: [undefined] } as never }), {}, 'The rule "r": A row is an object with these fields: id, when, then, note. This is undefined.'],
      [rule('r', { ...table, table: { rows: [{ id: 'x', when: { a: { expr: 'true', note: 'x' } }, then: { b: 'x' } }] } as never }), {}, 'The rule "r": A cell with "expr" has no field "note". '],
      [read('t', { connection: 'ledgerly', call: { table: 'x', columns: { b: 'B' }, where: [{ column: 'A', is: 'equals', vlaue: 1 }], limit: 1 } as never, input: {}, output: { b: 'text' }, ...ENTRY }), {}, 'The read "t": call.where[0] has no field "vlaue". Did you mean "value"? '],
      [link('l', { from: undefined, to: undefined, many: 'from', ...ENTRY } as never), {}, 'The link "l": "from", "to" are missing. '],
      [link('l', { from: 'invoice', to: 'invoice', many: 'from', ...ENTRY } as never), {}, 'The link "l": The side "from" of a link is an object with these fields: object, thing, fields, keyRule. This is the text "invoice".'],
      [invoice, { connections: null }, '"connections" holds the business systems by name: '],
      [invoice, { connections: { crm: undefined } }, 'The connection "crm" is an object with these fields: kind, app, base, bases, label, testDocuments, sites, title, description, access. This is undefined.'],
      [invoice, { models: ['main'] }, '"models" holds the models by their role: '],
      [invoice, { models: { main: null } }, 'The model "main" is an object with these fields: description, testedWith, reserve. This is null.'],
    ]
    for (const [entry, more, says] of wrong) {
      const [first] = problems(entry, more)
      expect(first).toMatchObject({ code: 'code', source: { file: import.meta.path } })
      expect(first!.message.slice(0, says.length)).toBe(says)
    }
  })

  test('what no sentence of the kit knows has the line of its entry too, and an error of the project stays its own', () => {
    // a list that is none: the kit goes through it
    const [strange] = problems(object('strange', { key: 5 as never, fields: { id: 'text' }, ...ENTRY }))
    expect(strange).toMatchObject({ file: 'ontology/objects/strange.yaml', code: 'code', source: { file: import.meta.path } })
    expect(strange!.message).toStartWith('The object "strange": one of its fields has a value that cannot stand there. ')
    const ofTheProject = action('own', { object: invoice, connection: 'ledgerly', call: () => { throw new TypeError('a mistake of the project') }, input: {}, effect: 'final', key: ['a'], keySentAs: 'none', check: { read: getInvoice, with: { invoiceId: 'a' }, expect: 'true' }, limit: { max: 'none', reason: 'x' }, approval: { when: 'never', reason: 'x' }, ...ENTRY })
    expect(() => build(agentPackage({ ...HEAD, connections: CONNECTIONS, contents: ofTheProject }))).toThrow('a mistake of the project')
  })

  test('a role, a person and an amount are texts: a name that is not there is said where it is used', () => {
    const gone = undefined as unknown as string
    for (const given of [gone, null, '', 7, 'Finance Lead', '-lead', 'a'.repeat(65)]) expect(() => role(given as string)).toThrow(/ cannot be a role\. The name of a role has at most 64 small letters/)
    expect(() => role(gone)).toThrow('undefined cannot be a role.')
    expect(() => role('Finance Lead')).toThrow('the text "Finance Lead" cannot be a role.')
    expect(role('a'.repeat(64))).toBe(`role:${'a'.repeat(64)}`)
    for (const given of [gone, null, '', '  ', 7]) expect(() => person(given as string)).toThrow(/ cannot be a person\. Write the name with which this person signs in/)
    expect(() => money(500 as never, 'EUR')).toThrow("An amount of money is two texts, so that no digit is lost: money('5000.00', 'EUR'). Here the amount is the number 500.")
    expect(() => money('500', gone as never)).toThrow('Here the currency is undefined.')
  })

  test('500 entries are built in a moment, each in its own file', () => {
    const many = Array.from({ length: 500 }, (_, index) => object(`thing-${index}`, { key: ['id'], fields: { id: 'text', [`field${index}`]: optional(decimal()) }, ...ENTRY }))
    const start = performance.now()
    const result = built(many)
    expect(result.files.size).toBe(502)
    expect(performance.now() - start).toBeLessThan(5000)
  })

  test('texts in Arabic and Chinese, an emoji and a line end with a carriage return come back as they were written', () => {
    const body = '# رسائل\r\n\r\n客户写信 🧾\r\n'
    const letters = skill('letters', { description: 'كيف يكتب العملاء', body })
    const thing = object('thing', { title: '发票 🧾', description: 'Line one\nLine two', key: ['id'], fields: { id: text({ title: 'رقم' }) }, ...ENTRY })
    const result = built([thing, letters, policy('all', 'permit (principal, action, resource);\r\n')])
    const read_ = readPackage(result.files)
    expect(read_.ok).toBe(true)
    if (!read_.ok) return
    expect(read_.package.model.objects.thing).toMatchObject({ title: '发票 🧾', description: 'Line one\nLine two', fields: { id: { title: 'رقم' } } })
    expect(read_.package.model.skills.letters).toEqual({ name: 'letters', description: 'كيف يكتب العملاء', body: body.replaceAll('\r\n', '\n') })
    // a file of the package has line ends of one kind, whatever the editor of the project writes
    for (const bytes of result.files.values()) expect(new TextDecoder().decode(bytes)).not.toContain('\r')
    expect(text_(result, 'policies/all.cedar')).toBe('permit (principal, action, resource);\n')
  })
})

describe('an object', () => {
  test('columns, personal fields and fields that only change are written into the field', () => {
    const customer = object('customer', {
      table: 'crm.KNA1', key: ['id'],
      fields: { id: 'text', name: text({ maxLength: 200 }), seen: 'date-time', address: { city: 'text' }, tags: list('text') },
      columns: { id: 'KUNNR', name: 'NAME1' }, personal: ['name', 'address'], ignoreChanges: ['seen'],
      ...ENTRY, source: [{ kind: 'database', ref: 'crm', place: 'KNA1', readAt: '2027-01-31T14:30:00Z', digest: `sha256:${'a'.repeat(64)}`, foundBy: { method: 'match', share: 97 } }, { kind: 'person', ref: 'Mia', quote: 'KUNNR is the customer.', foundBy: { method: 'model', model: 'a-model-1', prompt: 'v3' } }],
      approved: { by: person('mia@acme.test'), at: '2027-02-01T08:00:00Z', digest: `sha256:${'b'.repeat(64)}`, tested: true, note: 'Looked at it.' },
    })
    expect(built([customer]).package.objects.customer).toEqual({
      id: 'customer', title: 'Customer', table: 'crm.KNA1', key: ['id'],
      fields: {
        id: { type: 'string', column: 'KUNNR' }, name: { type: 'string', maxLength: 200, column: 'NAME1', personal: true }, seen: { type: 'string', format: 'date-time', ignore_changes: true },
        address: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'], personal: true }, tags: { type: 'array', items: { type: 'string' } },
      },
      state: 'approved',
      source: [{ kind: 'database', ref: 'crm', place: 'KNA1', read_at: '2027-01-31T14:30:00Z', digest: `sha256:${'a'.repeat(64)}`, found_by: { method: 'match', share: 97 } }, { kind: 'person', ref: 'Mia', quote: 'KUNNR is the customer.', found_by: { method: 'model', model: 'a-model-1', prompt: 'v3' } }],
      owner: 'role:finance-head', valid: { from: '2026-01-01', until: null },
      approved: { by: 'person:mia@acme.test', at: '2027-02-01T08:00:00Z', digest: `sha256:${'b'.repeat(64)}`, tested: true, note: 'Looked at it.' },
    } as never)
  })
  test('"personal" and "ignoreChanges" by name write a "false" too: it says that somebody looked', () => {
    const result = built([object('customer', { key: ['id'], fields: { id: 'text', name: 'text', seen: 'date-time' }, personal: { id: false, name: true }, ignoreChanges: { seen: true, name: false, id: undefined }, ...ENTRY })])
    expect(result.package.objects.customer!.fields).toEqual({ id: { type: 'string', personal: false }, name: { type: 'string', personal: true, ignore_changes: false }, seen: { type: 'string', format: 'date-time', ignore_changes: true } } as never)
    expect(messages([object('a', { key: ['id'], fields: { id: 'text' }, personal: { name: true } as never, ...ENTRY })])).toEqual(['The object "a": "personal" names the field "name", and "fields" has no such field. Its fields are: id.'])
  })
  test('an input and an output with a title, a description or null for the whole, in every entry that has them', () => {
    const one = fields({ invoiceId: 'text' }, { title: 'One invoice', description: 'By its number.' })
    const whole = { type: 'object', title: 'One invoice', description: 'By its number.', properties: { invoiceId: { type: 'string' } }, required: ['invoiceId'] }
    const answer = fields({ refundId: 'text', amount: decimal({ currency: 'EUR' }) }, { nullable: true })
    const answered = { type: 'object', nullable: true, properties: { refundId: { type: 'string' }, amount: { type: 'string', format: 'decimal', currency: 'EUR' } }, required: ['refundId', 'amount'] }
    const look = read('look', { connection: 'ledgerly', call: ({ input }) => ({ method: 'POST', path: '/search', body: { id: input.invoiceId } }), input: one, output: answer, ...ENTRY })
    const decide = rule('decide', { input: one, output: fields({ allowed: 'boolean' }, { title: 'The verdict' }), expressions: { allowed: ({ input }) => input.invoiceId.isNot('') }, ...ENTRY })
    const book = action('book', {
      object: invoice, connection: 'ledgerly', call: { method: 'POST', path: '/refunds' }, input: fields({ invoiceId: 'text', amount: decimal({ currency: 'EUR' }) }, { title: 'A refund' }), output: answer,
      effect: 'final', key: ({ input }) => [input.invoiceId], keySentAs: 'none', check: { read: look, expect: ({ output }) => output.refundId.isNot('') },
      limit: { sumOf: 'amount', max: money('5.00', 'EUR'), per: 'day', for: 'area' }, approval: { when: ({ input }) => input.amount.above('1.00'), by: role('a'), deadline: '1h', standIn: role('b') }, ...ENTRY,
    })
    const helper = agent('helper', { role: 'You help.', instructions: 'Help.', model: 'main', mode: 'act', tools: [look, decide, book], input: one, output: answer, budget: { money: money('0.10', 'EUR') }, maxModelCalls: 2 })
    const result = built([helper], { models: { main: {} } })
    expect(result.package.reads.look).toMatchObject({ input: whole, output: answered, call: { body: { id: '${input.invoiceId}' } } })
    expect(result.package.rules.decide).toMatchObject({ input: whole, output: { type: 'object', title: 'The verdict', properties: { allowed: { type: 'boolean' } }, required: ['allowed'] }, expressions: { allowed: '${input.invoiceId} != ""' } })
    expect(result.package.actions.book).toMatchObject({ input: { type: 'object', title: 'A refund', required: ['invoiceId', 'amount'] }, output: answered, key: ['${input.invoiceId}'], limit: { sum_of: '${input.amount}' }, approval: { when: '${input.amount} > 1.00' }, check: { expect: '${output.refundId} != ""' } })
    expect(result.package.agents.helper).toMatchObject({ input: whole, output: answered })
    // the fields are known as before: a name that is not there is refused, by the types and when the package is built
    // @ts-expect-error the input has no such field
    const wrong = rule('wrong', { input: one, output: { allowed: 'boolean' }, expressions: { allowed: ({ input }) => input.nope.is('') }, ...ENTRY })
    expect(messages([wrong])).toEqual(['The rule "wrong": There is no field "nope" in the input of the rule "wrong". Its fields are: invoiceId.'])
    expect(messages([action('a', { object: invoice, connection: 'ledgerly', call: { method: 'POST', path: '/x' }, input: one, effect: 'final', key: ['k'], keySentAs: 'none', check: { read: look, expect: 'true' }, limit: { sumOf: 'amount' as never, max: money('5.00', 'EUR'), per: 'day', for: 'area' }, approval: { when: 'never', reason: 'None.' }, ...ENTRY })]))
      .toEqual(['The action "a": "limit.sumOf" names the field "amount", and the input has no such field. Its fields are: invoiceId.'])
    // one field alone is no input
    expect(messages([rule('r', { input: text() as never, output: { allowed: 'boolean' }, decidedBy: role('a'), ...ENTRY })])).toEqual(["The rule \"r\": The fields of an input or an output are an object of fields: { invoiceId: 'text' }, or fields({ invoiceId: 'text' }, { title: 'One invoice' }). This is one field of the kind text."])
  })
  test('a name that is no field, a missing field and a field of the format are said in one sentence each', () => {
    const base = { key: ['id'], fields: { id: 'text' }, ...ENTRY } as const
    expect(messages([object('a', { ...base, personal: ['name' as never] })])).toEqual(['The object "a": "personal" names the field "name", and "fields" has no such field. Its fields are: id.'])
    expect(messages([object('a', { ...base, columns: { nope: 'X' } as never })])).toEqual(['The object "a": "columns" names the field "nope", and "fields" has no such field. Its fields are: id.'])
    expect(messages([object('a', { ...base, key: undefined as never })])).toEqual(['The object "a": "key" is missing. Every one of them has to be said, also when the answer is "none".'])
    expect(messages([object('a', { ...base, state: undefined as never, owner: undefined as never })])).toEqual(['The object "a": "state", "owner" are missing. Every one of them has to be said, also when the answer is "none".'])
    expect(messages([object('a', { ...base, ignore_changes: ['id'] } as never)])).toEqual(['The object "a": An object has no field "ignore_changes". Write "ignoreChanges".'])
    expect(messages([object('a', { ...base, Table: 'x' } as never)])).toEqual(['The object "a": An object has no field "Table". Write "table".'])
    expect(messages([object('a', undefined as never)])).toEqual(['The object "a": The second argument is an object with the fields of the entry.'])
    expect(messages([object('a', { ...base, fields: { id: 'number' as never } })])).toEqual(["The object \"a\": id: 'number' is no kind of field. Write 'integer' for a whole number, or 'decimal' for an amount. The words are: 'text', 'integer', 'decimal', 'boolean', 'date', 'date-time', 'time', 'email', 'uri', 'file', 'openapi', 'iban', 'bic', 'routing-number', 'vat-id', 'gtin'."])
    expect(() => object(5 as never, base)).toThrow('The first argument is the id of the entry, a text such as "book-refund". This is number.')
  })
})

describe('a link', () => {
  const customer = object('customer', { key: ['id'], fields: { id: 'text', kind: 'integer' }, ...ENTRY })
  test('both sides bring their objects, and the condition is written', () => {
    const result = built([link('invoice-customer', { title: 'Who pays', from: { object: invoice, fields: ['customerId'] }, to: { object: () => customer, fields: ['id'] }, many: 'from', when: { field: 'status', equals: 'paid' }, ...ENTRY, state: 'draft' })])
    expect(result.package.links['invoice-customer']).toEqual({ id: 'invoice-customer', title: 'Who pays', from: { object: 'invoice', fields: ['customerId'] }, to: { object: 'customer', fields: ['id'] }, many: 'from', when: { field: 'status', equals: 'paid' }, state: 'draft', source: { kind: 'service', ref: 'ledgerly' }, owner: 'role:finance-head', valid: { from: '2026-01-01', until: null } })
    expect([...result.files.keys()]).toEqual(['agent-package.yaml', 'connections.yaml', 'ontology/links/invoice-customer.yaml', 'ontology/objects/customer.yaml', 'ontology/objects/invoice.yaml'])
  })
  test('a side without its object, and a side with a field too many', () => {
    expect(messages([link('a', { from: { fields: ['id'] } as never, to: { object: customer, fields: ['id'] }, many: 'none', ...ENTRY })])).toEqual([expect.stringContaining('The link "a": "from.object" names an entry of the package, and this is undefined. When two files import each other')])
    expect(messages([link('a', { from: { object: invoice, fields: ['id'], many: true } as never, to: { object: customer, fields: ['id'] }, many: 'none', ...ENTRY })])).toEqual(['The link "a": The side "from" of a link has no field "many". Its fields are: object, thing, fields, keyRule.'])
    expect(problems([link('a', { from: { object: invoice, fields: ['id', 'customerId'] }, to: { object: customer, fields: ['id'] }, many: 'none', ...ENTRY })])).toMatchObject([{ path: ['to', 'fields'], message: 'Both sides need the same number of fields. "from" has 2, "to" has 1.' }])
  })
})

describe('a read', () => {
  const base = { connection: 'db', input: { invoiceId: 'text', question: optional('text') }, output: list({ id: 'text' }), ...ENTRY } as const
  const callOf = (call: Parameters<typeof read>[1]['call']) => (built([read('r', { ...base, call: call as never })]).package.reads.r as { call: unknown }).call

  test('every way to read is written in the words of the format', () => {
    expect(callOf(({ input }) => ({ method: 'POST', path: '/search', query: { q: input.question, page: 1, exact: true }, headers: { Accept: 'application/json' }, body: { ids: [input.invoiceId] } }))).toEqual({ method: 'POST', path: '/search', query: { q: '${input.question}', page: '1', exact: 'true' }, headers: { Accept: 'application/json' }, body: { ids: ['${input.invoiceId}'] } })
    expect(messages([read('r', { ...base, call: (() => ({ method: 'GET', path: '/x', isError: () => 'x' })) as never })])).toEqual(["The read \"r\": call.isError needs a condition of the case, such as input.amount.above('500')."])
    expect(callOf(({ input, output }) => ({ method: 'GET', path: '/invoices/{invoiceId}', query: { q: `about ${input.question}` }, isError: output.error.isNot('') }))).toEqual({ method: 'GET', path: '/invoices/{invoiceId}', query: { q: 'about ${input.question}' }, is_error: '${output.error} != ""' })
    expect(callOf({ tool: 'find_invoice', digest: `sha256:${'c'.repeat(64)}` })).toEqual({ tool: 'find_invoice', digest: `sha256:${'c'.repeat(64)}` })
    expect(callOf({ function: 'findInvoice', version: '3' })).toEqual({ function: 'findInvoice', version: '3' })
    expect(callOf(({ input }) => ({ table: 'finance.invoices', columns: { id: 'ID' }, where: [{ column: 'ID', is: 'equals', value: input.invoiceId }, { column: 'STATUS', is: 'one_of', value: ['open', 'paid'] }, { column: 'GONE', is: 'is_empty' }], person: { column: 'OWNER' }, order: [{ column: 'ID', direction: 'down' }], limit: 50, behind: '10m' }))).toEqual({
      table: 'finance.invoices', columns: { id: 'ID' }, where: [{ column: 'ID', is: 'equals', value: '${input.invoiceId}' }, { column: 'STATUS', is: 'one_of', value: ['open', 'paid'] }, { column: 'GONE', is: 'is_empty' }], person: { column: 'OWNER' }, order: [{ column: 'ID', direction: 'down' }], limit: 50, behind: '10m',
    })
    expect(callOf({ query: 'select ID as id from invoices where ID = :invoiceId and OWNER = :for_person', person: 'in_query', limit: 10, behind: '1h' })).toEqual({ query: 'select ID as id from invoices where ID = :invoiceId and OWNER = :for_person', person: 'in_query', limit: 10, behind: '1h' })
    expect(callOf(({ input }) => ({ search: input.question, limit: 5 }))).toEqual({ search: '${input.question}', limit: 5 })
    expect(callOf({ search: 'refunds for ${input.invoiceId}', limit: 5 })).toEqual({ search: 'refunds for ${input.invoiceId}', limit: 5 })
  })
  test('a call that is none, a field that the call does not have, and a field of the input that is not there', () => {
    expect(messages([read('r', { ...base, call: 'GET /x' as never })])).toEqual(["The read \"r\": \"call\" says how the system is read: { method: 'GET', path: '/invoices/{invoiceId}' }, or a function that gets the input and gives that."])
    expect(messages([read('r', { ...base, call: { method: 'GET', path: '/x', is_error: 'true' } as never })])).toEqual(['The read "r": A call with "method" has no field "is_error". Write "isError".'])
    expect(messages([read('r', { ...base, call: { tool: 'x', digest: 'sha256:x', version: 1 } as never })])).toEqual(['The read "r": A call with "tool" has no field "version". Its fields are: tool, digest.'])
    expect(messages([read('r', { ...base, call: (({ input }: { input: { nope: unknown } }) => ({ method: 'GET', path: '/x', query: { a: input.nope } })) as never })])).toEqual(['The read "r": There is no field "nope" in the input of the read "r". Its fields are: invoiceId, question.'])
    expect(problems([read('r', { ...base, call: { method: 'GET', path: 'invoices' as never } })])).toMatchObject([{ path: ['call', 'path'], message: 'A path begins with "/". For example "/invoices".' }])
    expect(problems([read('r', { ...base, call: { way: 'x' } as never })])[0]).toMatchObject({ file: 'ontology/reads/r.yaml', source: { file: import.meta.path } })
    expect(problems([read('r', { ...base, call: { way: 'x' } as never })])[0]!.path[0]).toBe('call')
  })
  test('the output can be one value, and a read without an object has none', () => {
    const one = built([read('count', { connection: 'db', call: { function: 'count', version: '1' }, input: {}, output: 'integer', ...ENTRY })]).package.reads.count
    expect(one).toMatchObject({ input: { type: 'object', properties: {} }, output: { type: 'integer' } })
    expect(one).not.toHaveProperty('object')
  })
})

describe('a rule', () => {
  const shape = { input: { amount: decimal({ currency: 'EUR' }), status: oneOf('open', 'paid'), country: 'text', count: 'integer' }, output: { allowed: 'boolean', reason: optional('text') }, ...ENTRY } as const
  const ruleOf = (more: object) => built([rule('r', { ...shape, ...more } as never)]).package.rules.r as Record<string, unknown>

  test('expressions are functions of the input, or texts of the format', () => {
    expect(ruleOf({ expressions: { allowed: ({ input }: { input: never }) => (input as { amount: { atMost(v: string): unknown } }).amount.atMost('500'), reason: "'fine'" } }).expressions).toEqual({ allowed: '${input.amount} <= 500', reason: "'fine'" })
    const typed = rule('typed', { ...shape, expressions: { allowed: ({ input }) => input.status.is('paid').and(input.amount.atMost('5000'), input.count.below(3)), reason: ({ input }) => input.country.lower() } })
    expect((built([typed]).package.rules.typed as { expressions: unknown }).expressions).toEqual({ allowed: '${input.status} == "paid" and ${input.amount} <= 5000 and ${input.count} < 3', reason: 'lower(${input.country})' })
  })
  test('a table with values, lists, ranges and expressions of its own', () => {
    const table = rule('t', {
      ...shape,
      table: {
        fits: 'first',
        rows: [
          { id: 'not-paid', when: { status: 'open' }, then: { allowed: false, reason: 'The invoice is not paid.' }, note: 'Asked finance.' },
          { id: 'abroad', when: { country: ['US', 'GB'], count: 3 }, then: { allowed: false } },
          { id: 'large', when: { amount: { more: '500.00', atMost: '5000.00' } }, then: { allowed: true, reason: 'With a second person.' } },
          { id: 'ends', when: { amount: { atLeast: '0.01', less: '1' } }, then: { allowed: true } },
          { id: 'odd', when: { amount: { expr: ({ input }) => input.amount.above(input.count).and(input.country.is('DE')) }, country: { expr: "len(${input.country}) == 2" } }, then: { allowed: true } },
        ],
        otherwise: { allowed: false, reason: 'Nothing fits.' },
      },
    })
    expect((built([table]).package.rules.t as { table: unknown }).table).toEqual({
      fits: 'first',
      rows: [
        { id: 'not-paid', when: { status: 'open' }, then: { allowed: false, reason: 'The invoice is not paid.' }, note: 'Asked finance.' },
        { id: 'abroad', when: { country: ['US', 'GB'], count: 3 }, then: { allowed: false } },
        { id: 'large', when: { amount: { more: '500.00', at_most: '5000.00' } }, then: { allowed: true, reason: 'With a second person.' } },
        { id: 'ends', when: { amount: { at_least: '0.01', less: '1' } }, then: { allowed: true } },
        { id: 'odd', when: { amount: { expr: '${input.amount} > ${input.count} and ${input.country} == "DE"' }, country: { expr: 'len(${input.country}) == 2' } }, then: { allowed: true } },
      ],
      otherwise: { allowed: false, reason: 'Nothing fits.' },
    })
  })
  test('a person decides', () => {
    expect(ruleOf({ description: 'Goodwill above the usual amount.', decidedBy: role('finance-head') })).toMatchObject({ decided_by: 'role:finance-head', description: 'Goodwill above the usual amount.' })
  })
  test('no way, two ways, a row without a result, a range with a wrong word and a sign of JavaScript', () => {
    expect(problems([rule('r', shape)])[0]!.message).toBe('A rule is decided in exactly one way: "expressions", "table" or "decided_by". None is there.')
    expect(problems([rule('r', { ...shape, decidedBy: role('x'), expressions: { allowed: 'true' } })])[0]!.message).toContain('Here are "expressions" and "decided_by".')
    expect(messages([rule('r', { ...shape, table: { rows: [{ id: 'a', when: {} } as never] } })])).toEqual(['The rule "r": "then" is missing. Every one of them has to be said, also when the answer is "none".'])
    expect(messages([rule('r', { ...shape, table: { rows: [{ id: 'a', when: { amount: { at_least: '1' } as never }, then: {} }] } })])).toEqual(['The rule "r": A range has no field "at_least". Write "atLeast".'])
    expect(messages([rule('r', { ...shape, table: { rows: [], fit: 'one' } as never })])).toEqual(['The rule "r": A table has no field "fit". Did you mean "fits"? Its fields are: fits, order, rows, otherwise, variants.'])
    const sign = problems([rule('r', { ...shape, expressions: { allowed: (({ input }: { input: { amount: number } }) => input.amount > 500) as never } })])
    expect(sign).toMatchObject([{ file: 'ontology/rules/r.yaml', code: 'code', source: { file: import.meta.path } }])
    expect(sign[0]!.message).toStartWith('The rule "r": A sign of JavaScript (such as >, <, +, - or ==) does not work on a value of the case.')
    expect(messages([rule('r', { ...shape, table: { rows: [{ id: 'a', when: {}, then: { allowed: 0.5 as never } }] } })])).toEqual(["The rule \"r\": table.rows[0].then.allowed: a number with a point is written as a text in quotes, so that no digit is lost: '0.5'."])
  })
})

describe('an action', () => {
  const base = {
    object: invoice, connection: 'ledgerly', call: { method: 'POST', path: '/refunds' }, input: { invoiceId: 'text', amount: decimal({ currency: 'EUR' }), count: 'integer' },
    effect: 'final', key: ['${input.invoiceId}'], keySentAs: 'none', check: { read: getInvoice, expect: '${output.status} == "paid"' },
    limit: { max: 'none', reason: 'A test.' }, approval: { when: 'never', reason: 'A test.' }, ...ENTRY,
  } as const
  const actionOf = (more: object) => built([action('a', { ...base, ...more } as never)]).package.actions.a as Record<string, unknown>

  test('`if (input.amount > 500)` inside `when` is an error that explains it, with the line of the function, and never a value that is always true', () => {
    const when = ({ input }: { input: { amount: number } }) => {
      if (input.amount > 500) return 'always'
      return 'never'
    }
    const wrong = action('a', { ...base, approval: { when: when as never, by: role('a'), deadline: '48h', standIn: role('b') } })
    const [problem, ...more] = problems([wrong])
    expect(more).toEqual([])
    expect(problem!.message).toBe(
      'The action "a": A sign of JavaScript (such as >, <, +, - or ==) does not work on a value of the case. This function is called once, when the package is built, and the value is not known then. ' +
        "Write it with the methods: input.amount.above('500'), input.country.is('DE'), a.plus(b). Join conditions with .and(...) and .or(...), and turn one around with .not().",
    )
    expect(problem).toMatchObject({ file: 'ontology/actions/a.yaml', code: 'code', source: { file: import.meta.path } })
    // the line of the "if", not the line of action(): it is the frame of the function itself
    const line = problem!.source!.line
    const lines = readFileSync(import.meta.path, 'utf8').split('\n')
    expect(lines[line - 1]!.trim()).toBe("if (input.amount > 500) return 'always'")
  })
  test('"if" with a method, "&&" and "!" inside `when` are found too', () => {
    const when = (fn: unknown) => messages([action('a', { ...base, approval: { when: fn as never, by: role('a'), deadline: '48h', standIn: role('b') } })])[0]!
    expect(when(({ input }: { input: { amount: { above(v: string): unknown }; count: { above(v: number): unknown } } }) => { if (input.amount.above('500')) return input.count.above(1); return 'never' })).toStartWith('The action "a": "${input.amount} > 500" was looked at here and is not part of the result. JavaScript decides "if", "&&", "||", "!" and "? :" at once')
    expect(when(({ input }: { input: { amount: { above(v: string): unknown }; count: { above(v: number): unknown } } }) => input.amount.above('500') && input.count.above(1))).toStartWith('The action "a": "${input.amount} > 500" was looked at here and is not part of the result.')
    expect(when(({ input }: { input: { amount: { above(v: string): unknown } } }) => !input.amount.above('500'))).toStartWith('The action "a": approval.when got false of JavaScript and not a condition of the case.')
    expect(when(() => true)).toStartWith('The action "a": approval.when got true of JavaScript')
    expect(when(() => undefined)).toBe("The action \"a\": approval.when needs a condition of the case, such as input.amount.above('500').")
  })
  test('every kind of limit', () => {
    expect(actionOf({ limit: { sumOf: 'amount', max: money('5000.00', 'EUR'), per: 'day', for: 'agent' } }).limit).toEqual({ sum_of: '${input.amount}', currency: 'EUR', max: '5000.00', per: 'day', for: 'agent' })
    expect(actionOf({ limit: { sumOf: '${input.amount}', max: money('1', 'USD'), per: 'case', for: 'person' } }).limit).toEqual({ sum_of: '${input.amount}', currency: 'USD', max: '1', per: 'case', for: 'person' })
    const typed = action('a', { ...base, limit: [{ sumOf: ({ input }) => input.amount.times(input.count), max: money('100.00', 'EUR'), per: 'week', for: 'workflow' }, { countOf: 'actions', max: 20, per: 'hour', for: 'area' }] })
    expect((built([typed]).package.actions.a as { limit: unknown }).limit).toEqual([{ sum_of: '${input.amount} * ${input.count}', currency: 'EUR', max: '100.00', per: 'week', for: 'workflow' }, { count_of: 'actions', max: 20, per: 'hour', for: 'area' }])
    expect(actionOf({ limit: { max: 'none', reason: 'It only closes a ticket.' } }).limit).toEqual({ max: 'none', reason: 'It only closes a ticket.' })
  })
  test('a limit that names no field of the input, has no currency, or misses who has it', () => {
    const limit = (value: unknown) => messages([action('a', { ...base, limit: value as never })])
    expect(limit({ sumOf: 'total', max: money('1', 'EUR'), per: 'day', for: 'area' })).toEqual(['The action "a": "limit.sumOf" names the field "total", and the input has no such field. Its fields are: invoiceId, amount, count.'])
    expect(limit({ sumOf: 'amount', max: '5000.00', per: 'day', for: 'area' })).toEqual(["The action \"a\": \"limit.max\" is an amount with its currency: money('5000.00', 'EUR')."])
    expect(limit({ sumOf: 'amount', max: money('1', 'EUR'), per: 'day' })).toEqual(['The action "a": "for" is missing. Every one of them has to be said, also when the answer is "none".'])
    expect(limit([{ sumOf: 'amount', max: money('1', 'EUR'), per: 'day', for: 'area' }, { sum_of: 'x' }])).toEqual(['The action "a": A limit has no field "sum_of". Write "sumOf".'])
    expect(limit('none')).toEqual(["The action \"a\": \"limit\" says how much this action may do: { sumOf: 'amount', max: money('5000.00', 'EUR'), per: 'day', for: 'area' }. Without a limit write { max: 'none', reason: '…' }."])
    expect(problems([action('a', { ...base, limit: { max: 'none' } as never })])).toMatchObject([{ path: ['limit', 'reason'], code: 'missing' }])
    expect(problems([action('a', { ...base, limit: { sumOf: 'amount', max: money('0' as never, 'eur' as never), per: 'day', for: 'area' } })]).map(({ path }) => path.join('.'))).toEqual(['limit.currency', 'limit.max'])
  })
  test('every field of an approval', () => {
    const approval = { when: 'always', by: role('finance-lead'), people: 2, deadline: '48h', standIn: role('finance-head'), giveUp: '5d', own: { reason: 'Small shop.' }, together: { maxAmount: money('50.00', 'EUR'), reason: 'Many small ones.' } } as const
    expect(actionOf({ approval }).approval).toEqual({ when: 'always', by: 'role:finance-lead', people: 2, deadline: '48h', stand_in: 'role:finance-head', give_up: '5d', own: { reason: 'Small shop.' }, together: { max_amount: { amount: '50.00', currency: 'EUR' }, reason: 'Many small ones.' } })
    const own = { reason: 'Everybody orders for themselves.', only: true } as const
    expect(actionOf({ approval: { when: 'always', by: role('a'), deadline: '1h', standIn: role('b'), own } }).approval).toEqual({ when: 'always', by: 'role:a', deadline: '1h', stand_in: 'role:b', own })
    expect(actionOf({ approval: { when: "decimal(${input.amount}) > 500", by: role('a'), deadline: '1h', standIn: role('b') } }).approval).toEqual({ when: 'decimal(${input.amount}) > 500', by: 'role:a', deadline: '1h', stand_in: 'role:b' })
    expect(messages([action('a', { ...base, approval: { when: 'always', by: role('a'), deadline: '48h' } as never })])).toEqual(['The action "a": "standIn" is missing. Every one of them has to be said, also when the answer is "none".'])
    expect(messages([action('a', { ...base, approval: { when: 'always', by: role('a'), deadline: '48h', stand_in: role('b') } as never })])).toEqual(['The action "a": An approval has no field "stand_in". Write "standIn".'])
    expect(messages([action('a', { ...base, approval: { when: 'never', reason: 'x', by: role('a') } as never })])).toEqual(['The action "a": An approval that is never needed has no field "by". Its fields are: when, reason.'])
    expect(messages([action('a', { ...base, approval: 'never' as never })])[0]).toContain("Without an approval write { when: 'never', reason: '…' }.")
    expect(problems([action('a', { ...base, approval: { when: 'always', by: role('a'), deadline: '48h', standIn: role('a') } })])).toMatchObject([{ path: ['approval', 'stand_in'], message: 'The stand-in has to be another role than the one in "by".' }])
  })
  test('an approval that asks about another place than before', () => {
    const people = { by: role('a'), deadline: '1h', standIn: role('b') } as const
    const asBefore = { to: ({ input }: { input: { count: unknown } }) => [input.count], for: ({ input }: { input: { invoiceId: unknown } }) => [input.invoiceId], within: '366d' }
    expect(actionOf({ approval: { when: ({ input }: { input: { amount: { above(v: string): unknown } } }) => input.amount.above('500'), ...people, asBefore } }).approval).toEqual({
      when: '${input.amount} > 500', by: 'role:a', deadline: '1h', stand_in: 'role:b', as_before: { to: ['${input.count}'], for: ['${input.invoiceId}'], within: '366d' },
    })
    expect(actionOf({ approval: { when: 'always', ...people, asBefore: { to: 'anywhere', reason: 'It is a fair.' } } }).approval).toMatchObject({ as_before: { to: 'anywhere', reason: 'It is a fair.' } })
    const wrong = (place: unknown) => messages([action('a', { ...base, approval: { when: 'always', ...people, asBefore: place } as never })])
    expect(wrong(true)[0]).toContain("When it may go anywhere, write { to: 'anywhere', reason: '…' }.")
    expect(wrong({ to: 'anywhere', within: '30d' })).toEqual(['The action "a": "approval.asBefore" that lets it go anywhere has no field "within". Its fields are: to, reason.'])
    expect(wrong({ to: asBefore.to, within: '30d' })).toEqual(['The action "a": "for" is missing. Every one of them has to be said, also when the answer is "none".'])
    expect(wrong({ ...asBefore, whose: 'x' })[0]).toStartWith('The action "a": "approval.asBefore" has no field "whose".')
    expect(wrong({ ...asBefore, to: 'x' })).toEqual(['The action "a": "approval.asBefore.to" is a list of what says where it goes: ({ input }) => [input.iban].'])
  })
  test('the key, how it is sent, the check with its input, and what it depends on', () => {
    const typed = action('a', {
      ...base, output: { id: 'text' }, keySentAs: { field: 'correlation_id' }, dependsOn: ['status', 'customer.country'],
      key: ({ run, input }) => [run.caseId, input.invoiceId, input.count, `x-${input.amount}`],
      check: { read: getInvoice, with: ({ input }) => ({ invoiceId: input.invoiceId }), expect: ({ output, input }) => output.status.is('paid').and(output.id.is(input.invoiceId)), times: ({ output }) => output.id.length(), late: '10m' },
    })
    expect(built([typed]).package.actions.a).toMatchObject({
      key: ['${run.caseId}', '${input.invoiceId}', '${input.count}', 'x-${input.amount}'], key_sent_as: { field: 'correlation_id' }, depends_on: ['status', 'customer.country'],
      check: { read: 'get-invoice', with: { invoiceId: '${input.invoiceId}' }, expect: '${output.status} == "paid" and ${output.id} == ${input.invoiceId}', times: 'len(${output.id})', late: '10m' }, output: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    })
    expect(actionOf({ check: { read: getInvoice, with: { invoiceId: 'inv-1' }, expect: 'true', times: '1' } }).check).toEqual({ read: 'get-invoice', with: { invoiceId: 'inv-1' }, expect: 'true', times: '1' })
    expect(messages([action('a', { ...base, key: 'x' as never })])).toEqual(['The action "a": "key" is a list of what makes this order the same as another one: ({ run, input }) => [run.caseId, input.invoiceId].'])
    expect(messages([action('a', { ...base, key: (() => 'x') as never })])).toEqual(['The action "a": "key" is a list of what makes this order the same as another one: ({ run, input }) => [run.caseId, input.invoiceId].'])
    expect(messages([action('a', { ...base, key: (({ input }: { input: { amount: { times(v: string): unknown } } }) => [input.amount.times('2')]) as never })])[0]).toContain('Nothing is calculated inside a text')
    expect(messages([action('a', { ...base, check: { read: getInvoice, expect: (({ output }: { output: { nope: unknown } }) => output.nope) as never } })])).toEqual(['The action "a": There is no field "nope" in the output of the read "get-invoice". Its fields are: id, currency, status, refunded.'])
    expect(messages([action('a', { ...base, check: { read: getInvoice } as never })])).toEqual(['The action "a": "expect" is missing. Every one of them has to be said, also when the answer is "none".'])
    expect(messages([action('a', { ...base, check: { expect: 'true' } as never })])).toEqual([expect.stringContaining('The action "a": "check.read" names an entry of the package, and this is undefined.')])
    expect(messages([action('a', { ...base, check: { read: invoice as never, expect: 'true' } })])).toEqual(['The action "a": "check.read" needs a read, and "invoice" is an object.'])
  })
  test('an action that can be taken back names the action that does it, and a final one names none', () => {
    const cancel = action('cancel', { ...base })
    expect(actionOf({ effect: 'reversible', undo: cancel })).toMatchObject({ effect: 'reversible', undo: 'cancel' })
    expect(actionOf({ effect: 'compensated', undo: () => cancel })).toMatchObject({ effect: 'compensated', undo: 'cancel' })
    expect(actionOf({ effect: 'final' })).toMatchObject({ effect: 'final', undo: null })
    expect(actionOf({ effect: 'final', undo: null })).toMatchObject({ undo: null })
    expect(messages([action('a', { ...base, effect: 'compensated', undo: null } as never)])).toEqual(['The action "a": An action with "effect: \'compensated\'" names in "undo" the action that makes up for it, and here it is null. Write "effect: \'final\'" when nothing does.'])
    expect(problems([action('a', { ...base, effect: 'final', undo: cancel } as never)])).toMatchObject([{ path: ['undo'] }])
  })
  test('an action without one of its rules is refused with the names of all that are missing', () => {
    const { limit: _limit, approval: _approval, check: _check, key: _key, keySentAs: _sent, ...without } = base
    expect(messages([action('a', without as never)])).toEqual(['The action "a": "key", "keySentAs", "check", "limit", "approval" are missing. Every one of them has to be said, also when the answer is "none".'])
    expect(messages([action('a', { ...base, key_sent_as: 'none' } as never)])).toEqual(['The action "a": An action has no field "key_sent_as". Write "keySentAs".'])
  })
  test('every way to call', () => {
    expect(actionOf({ call: ({ input }: { input: { invoiceId: unknown; amount: unknown } }) => ({ method: 'PUT', path: '/invoices/{invoiceId}', query: { dry: 'false' }, headers: { 'X-Source': 'agent' }, body: { amount: input.amount }, isError: '${output.error} != ""' }) }).call).toEqual({ method: 'PUT', path: '/invoices/{invoiceId}', query: { dry: 'false' }, headers: { 'X-Source': 'agent' }, body: { amount: '${input.amount}' }, is_error: '${output.error} != ""' })
    expect(actionOf({ call: { tool: 'close_ticket', digest: `sha256:${'d'.repeat(64)}` } }).call).toEqual({ tool: 'close_ticket', digest: `sha256:${'d'.repeat(64)}` })
    expect(actionOf({ call: { function: 'closeTicket', version: '2' } }).call).toEqual({ function: 'closeTicket', version: '2' })
    expect(actionOf({ call: ({ input }: { input: { invoiceId: unknown; count: unknown } }) => ({ table: 'incident', change: 'update', record: input.invoiceId, values: { state: 6, note: `Closed ${input.invoiceId}`, count: input.count } }) }).call).toEqual({ table: 'incident', change: 'update', record: '${input.invoiceId}', values: { state: 6, note: 'Closed ${input.invoiceId}', count: '${input.count}' } })
    expect(actionOf({ call: { table: 'incident', change: 'create', values: { short_description: 'x' } } }).call).toEqual({ table: 'incident', change: 'create', values: { short_description: 'x' } })
  })
})

describe('an agent', () => {
  const letters = skill('letters', { description: 'How customers write.', body: '# Letters\n' })
  const allowed = rule('allowed', { input: { a: 'text' }, output: { ok: 'boolean' }, decidedBy: role('x'), ...ENTRY })
  const base = { role: 'You read.', instructions: 'Read it.', model: 'main', mode: 'read', tools: [], output: { answer: 'text' }, budget: { money: money('0.20', 'EUR') }, maxModelCalls: 8 } as const

  test('every field is written with the words of the format, and the tools by their kind', () => {
    const full = agent('helper', { ...base, title: 'The helper', description: 'Helps.', mode: 'act', tools: [getInvoice, () => bookRefund, allowed], knows: [invoice, allowed], skills: [letters], input: { letter: 'text' }, budget: { money: money('0.20', 'EUR'), tokens: 20000 }, maxAnswerTokens: 1000, maxToolCalls: 5, timeout: '5m' })
    const result = built([full], { models: { main: {} } })
    expect(result.package.agents.helper).toEqual({
      id: 'helper', title: 'The helper', description: 'Helps.', role: 'You read.', instructions: 'Read it.', model: 'main', mode: 'act',
      tools: ['read:get-invoice', 'action:book-refund', 'rule:allowed'], knows: ['object:invoice', 'rule:allowed'], skills: ['letters'],
      input: { type: 'object', properties: { letter: { type: 'string' } }, required: ['letter'] }, output: { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'] },
      budget: { money: { amount: '0.20', currency: 'EUR' }, tokens: 20000 }, max_model_calls: 8, max_answer_tokens: 1000, max_tool_calls: 5, timeout: '5m',
    })
    expect([...result.files.keys()]).toEqual(expect.arrayContaining(['skills/letters/SKILL.md', 'ontology/rules/allowed.yaml', 'ontology/actions/book-refund.yaml']))
    expect(text_(result, 'skills/letters/SKILL.md')).toBe('---\nname: letters\ndescription: How customers write.\n---\n\n# Letters\n')
  })
  test('an agent that can only look gets no action, in the types and in plain JavaScript', () => {
    // @ts-expect-error an action in the tools of an agent with mode "read"
    const wrong = agent('a', { ...base, tools: [bookRefund] })
    expect(messages([wrong])).toEqual(['The agent "a": This agent can only look ("mode: \'read\'"), and "book-refund" in its tools is an action. Write "mode: \'act\'", or take the action out.'])
  })
  test('a tool that is an object, a list that is none, a budget without money and a field of the format', () => {
    expect(messages([agent('a', { ...base, tools: [invoice as never] })])).toEqual(['The agent "a": "tools[0]" needs a read or a rule or an action, and "invoice" is an object.'])
    expect(messages([agent('a', { ...base, knows: [getInvoice as never] })])).toEqual(['The agent "a": "knows[0]" needs an object or a rule, and "get-invoice" is a read.'])
    expect(messages([agent('a', { ...base, tools: getInvoice as never })])).toEqual(['The agent "a": "tools" is a list of entries: [listInvoices, bookRefund].'])
    expect(messages([agent('a', { ...base, budget: '0.20' as never })])).toEqual(["The agent \"a\": \"budget\" says what one step may cost: { money: money('0.20', 'EUR') }."])
    expect(messages([agent('a', { ...base, max_model_calls: 3 } as never)])).toEqual(['The agent "a": An agent has no field "max_model_calls". Write "maxModelCalls".'])
    expect(messages([agent('a', { ...base, maxModelCalls: undefined as never, output: undefined as never })])).toEqual(['The agent "a": "output", "maxModelCalls" are missing. Every one of them has to be said, also when the answer is "none".'])
    expect(problems([agent('a', { ...base, maxModelCalls: 0, timeout: '5 minutes' as never })]).map(({ path }) => path.join('.'))).toEqual(['max_model_calls', 'timeout'])
    expect(problems([agent('a', { ...base, tools: [getInvoice, getInvoice] })])).toMatchObject([{ path: ['tools', 1], message: '"read:get-invoice" stands here twice.' }])
  })
  test('a team is written with the ids of its helpers, and they are in the package because the agent asks them', () => {
    const reader = agent('reader', { ...base, tools: [getInvoice], input: { letter: 'text' } })
    const clerk = agent('clerk', { ...base, mode: 'act', tools: [bookRefund], input: { letter: 'text' } })
    const lead = agent('lead', { ...base, mode: 'act', team: { helpers: [reader, { agent: clerk, handsOver: [invoice] }, { agent: () => other }], tools: [getInvoice, () => bookRefund], atOnce: 2 } })
    const other = agent('other', { ...base, input: { letter: 'text' } })
    const { agents } = built([lead], { models: { main: {} } }).package
    expect(agents.lead!.team).toEqual({ helpers: [{ agent: 'reader' }, { agent: 'clerk', hands_over: ['invoice'] }, { agent: 'other' }], tools: ['read:get-invoice', 'action:book-refund'], at_once: 2 })
    expect(Object.keys(agents).sort()).toEqual(['clerk', 'lead', 'other', 'reader'])
    expect(built([agent('alone', { ...base, team: { helpers: [reader] } })], { models: { main: {} } }).package.agents.alone!.team).toEqual({ helpers: [{ agent: 'reader' }] })
  })
  test('a team that says something wrong', () => {
    const reader = agent('reader', { ...base, input: { letter: 'text' } })
    const team = (value: unknown, more = {}) => messages([agent('a', { ...base, ...more, team: value as never })])
    expect(team([reader])).toEqual(['The agent "a": "team" says which agents this one can ask: { helpers: [reader, { agent: clerk, handsOver: [customer] }], tools: [getCustomer, writeNote] }.'])
    expect(team({ helpers: [getInvoice] })).toEqual(['The agent "a": "team.helpers[0]" needs an agent, and "get-invoice" is a read.'])
    expect(team({ helpers: ['reader'] })).toEqual(['The agent "a": "team.helpers[0]" is an agent, or { agent: clerk, handsOver: [customer] }.'])
    expect(team({ helpers: [{ agent: reader, hands_over: [invoice] }] })).toEqual(['The agent "a": "team.helpers[0]" has no field "hands_over". Write "handsOver".'])
    expect(team({ helpers: [{ agent: reader, handsOver: [getInvoice] }] })).toEqual(['The agent "a": "team.helpers[0].handsOver[0]" needs an object, and "get-invoice" is a read.'])
    expect(team({ helpers: [reader], tools: [bookRefund] })).toEqual(['The agent "a": This agent can only look ("mode: \'read\'"), and it lets its helpers do "book-refund". Write "mode: \'act\'", or take the action out.'])
    expect(problems([agent('a', { ...base, team: { helpers: [reader, reader], atOnce: 0 } })]).map(({ path }) => path.join('.'))).toEqual(['team.helpers.1.agent', 'team.at_once'])
  })
  test('an agent and a test say what is remembered', () => {
    const memory = { about: 'customerId', what: 'How the customer wants letters.', keep: '180d' } as const
    const reader = agent('reader', { ...base, input: { customerId: 'text' }, memory })
    const remembers = testCase('remembers', { agent: reader, memory: [{ agent: reader, about: 'C-1', text: 'Wants letters on paper.' }], input: { customerId: 'C-1' }, expect: { state: 'done' } })
    const { agents, tests } = built([reader, remembers], { models: { main: {} } }).package
    expect(agents.reader!.memory).toEqual(memory)
    expect(tests.remembers!.memory).toEqual([{ agent: 'reader', about: 'C-1', text: 'Wants letters on paper.' }])
    // @ts-expect-error: the input has no such field
    const wrong = agent('a', { ...base, input: { letter: 'text' }, memory: { ...memory, about: 'customerId' } })
    const checked = checkPackage(readPackage(built([wrong], { models: { main: {} } }).files)).findings
    expect(checked).toContainEqual(expect.objectContaining({ code: 'MEMORY_WITHOUT_SUBJECT', file: 'agents/a.yaml', path: ['memory', 'about'] }))
    expect(messages([agent('a', { ...base, memory: { ...memory, for: '180d' } as never })])).toEqual(['The agent "a": "memory" has no field "for". Its fields are: about, what, keep, propose.'])
    expect(messages([agent('a', { ...base, memory: 'everything' as never })])[0]).toStartWith('The agent "a": "memory" says what the agent keeps for the next case:')
  })
  test('a skill and a policy say what they need', () => {
    expect(messages([skill('s', { description: 'x' } as never)])).toEqual(['The skill "s": "body" is missing. Every one of them has to be said, also when the answer is "none".'])
    expect(messages([skill('s', { description: 'x', body: 'y', title: 'z' } as never)])).toEqual(['The skill "s": A skill has no field "title". Its fields are: description, body, files, license, compatibility, metadata, allowedTools.'])
    expect(messages([invoice, policy('p', 5 as never)])).toEqual(['The policy "p": The second argument of policy() is the text of the policy, in Cedar.'])
    expect(problems([invoice, policy('p', '   ')])).toMatchObject([{ file: 'policies/p.cedar', message: 'This file is empty.' }])
  })
})
