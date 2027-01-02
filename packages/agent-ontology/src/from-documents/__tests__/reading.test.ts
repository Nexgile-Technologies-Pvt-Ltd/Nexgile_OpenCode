import { describe, expect, test } from 'bun:test'
import { checkRule, evaluateRule } from '@nexgile/agent-spec/tables'
import type { Json } from '@nexgile/agent-spec/schema'
import { readDocument } from '../document.ts'
import { QuoteBook } from '../quotes.ts'
import { checkReading, roleName, ruleForm, sayRule, wordsOf, type Reading, type SaidReading, type Statement } from '../reading.ts'
import { row, value } from '../../../bench/answers.ts'

/** The sentences of a document as the statements of a rule. */
function statements(text: string, ...quotes: string[]): Statement[] {
  const document = readDocument({ name: 'procedure.md', text })
  const book = new QuoteBook(document)
  return (quotes.length > 0 ? quotes : [text]).map((quote) => {
    const found = book.find(quote)
    if (typeof found === 'string') throw new Error(`${found}: ${quote}`)
    return { document, found }
  })
}
const said = (asks: ReturnType<typeof value>[], gives: ReturnType<typeof value> | null, rows: ReturnType<typeof row>[], otherwise: string | null = null) => ({ asks, gives, rows, otherwise }) as SaidReading
const reading = (reads: SaidReading, of: Statement[]): Reading => { const result = checkReading(reads, of); if (!result || !('reading' in result)) throw new Error(JSON.stringify(result)); return result.reading }
const misread = (reads: SaidReading, of: Statement[]) => { const result = checkReading(reads, of); if (!result || !('misread' in result)) throw new Error(`It was taken: ${JSON.stringify(result)}`); return result.misread }
const decide = (reads: Reading, input: Json): unknown => {
  const { checked } = checkRule({ id: 'draft', ...ruleForm(reads, [])! })
  const result = evaluateRule(checked!, input, { id: 'draft', caseId: null, startedAt: '2026-01-01T00:00:00Z', timeZone: 'UTC' })
  return result.ok ? result.output : result.code
}

const approves = value('approved_by', 'Who approves', 'role')
const allowed = value('allowed', 'Allowed', 'yes_no')
const amount = value('amount', 'Amount', 'amount:EUR')

describe('a number is only used when the sentence has it', () => {
  const sentence = statements('Invoices of more than 5,000 euros are approved by the head of finance.')
  test('the right number, however the model writes it', () => {
    for (const number of ['5000', '5,000', '5000.00', '5,000 EUR', '5k', 'five thousand']) expect(reading(said([amount], approves, [row([`amount more ${number}`], 'head of finance')]), sentence).cases[0]!.when[0]!.values).toEqual(['5000'])
  })
  test('another number is refused, and the person reads why', () => {
    expect(misread(said([amount], approves, [row(['amount more 500'], 'head of finance')]), sentence)).toEqual({ code: 'number_not_in_text', text: 'It was read as 500 EUR for “Amount”, and this number is not in the sentence.' })
    expect(misread(said([amount], approves, [row(['amount more 50000'], 'head of finance')]), sentence).code).toBe('number_not_in_text')
  })
  test('the limit on the other side is refused', () => {
    for (const is of ['at_least', 'less']) expect(misread(said([amount], approves, [row([`amount ${is} 5000`], 'head of finance')]), sentence).code).toBe('other_limit')
    // "At most 5,000" is the other half of "more than 5,000": the cut lies at the same place
    expect(reading(said([amount], approves, [row(['amount at_most 5000'], 'head of finance')]), sentence).cases).toHaveLength(1)
  })
  test('a limit below zero keeps its minus, and one without is another number', () => {
    for (const text of ['A balance below -500.00 euros is blocked.', 'A balance below EUR \u2212500.00 is blocked.', 'A balance below -\u20ac500 is blocked.', 'Ein Saldo unter -500,00 EUR wird gesperrt.']) {
      const debt = statements(text)
      const blocked = (limit: string) => said([value('balance', 'Balance', 'amount:EUR')], value('blocked', 'Blocked', 'yes_no'), [row([`balance less ${limit}`], 'yes')], 'no')
      const rule = reading(blocked('-500'), debt)
      expect([text, rule.cases[0]!.when[0]!.values]).toEqual([text, ['-500']])
      expect(['-501.00', '-500.00', '0.00', '499.00'].map((balance) => decide(rule, { balance }))).toEqual([{ blocked: true }, { blocked: false }, { blocked: false }, { blocked: false }])
      expect(misread(blocked('500'), debt).code).toBe('number_not_in_text')
    }
    expect(misread(said([amount], approves, [row(['amount more -5000'], 'head of finance')]), sentence).code).toBe('number_not_in_text')
  })
  test('another currency is refused', () => {
    expect(misread(said([value('amount', 'Amount', 'amount:USD')], approves, [row(['amount more 5000'], 'head of finance')]), sentence)).toMatchObject({ code: 'other_limit', text: 'It was read as 5000 USD for “Amount”, and the sentence says “5,000 euros”.' })
  })
  test('days are not working days, and euros are not days', () => {
    const answers = statements('The customer gets an answer within 5 working days.')
    const days = (unit: string, kind = 'number') => said([value('days', 'Days', `${kind}:${unit}`)], allowed, [row(['days at_most 5'], 'yes')], 'no')
    expect(reading(days('working_days'), answers).asks[0]!.unit).toBe('working_days')
    expect(misread(days('days'), answers)).toMatchObject({ code: 'other_limit', text: 'It was read as 5 days for “Days”, and the sentence says “5 working days”.' })
    expect(misread(days('EUR', 'amount'), answers).code).toBe('other_limit')
  })
  test('the unit of the sentence fills in one that the model left out', () => {
    expect(reading(said([value('days', 'Days', 'number')], allowed, [row(['days at_most 5'], 'yes')]), statements('An answer comes within 5 working days.')).asks[0]).toMatchObject({ unit: 'working_days' })
    expect(reading(said([value('sum', 'Sum', 'amount')], allowed, [row(['sum at_most 5'], 'yes')]), statements('Up to 5 pounds are allowed for a tip.')).asks[0]).toMatchObject({ unit: 'GBP' })
  })
  test('a number that can be read in two ways is a question', () => {
    const either = statements('Bestellungen über 5.000 Stück brauchen eine Freigabe, and orders above 1.500 too.')
    const result = misread(said([value('pieces', 'Pieces', 'number')], allowed, [row(['pieces more 1500'], 'no')]), statements('Orders above 1.500 need an approval.'))
    expect(result.code).toBe('two_ways')
    expect(result.text).toContain('1500, or 1.5')
    expect(either).toHaveLength(1)
  })
  test('a number in a word that the model gives back is looked up too', () => {
    const steps = statements('A refund goes to level B of the team.')
    expect(misread(said([value('kind', 'Kind', 'choice')], value('level', 'Level', 'choice'), [row(['kind is refund'], 'level 7')]), steps)).toMatchObject({ code: 'number_not_in_text' })
    expect(reading(said([value('kind', 'Kind', 'choice')], value('level', 'Level', 'choice'), [row(['kind is refund'], 'level B')]), steps).cases[0]!.gives).toBe('level B')
  })
  test('a day has to be in the sentences', () => {
    const day = statements('Orders before 1 May 2026 follow the old price list.')
    expect(reading(said([value('ordered', 'Day of the order', 'date')], allowed, [row(['ordered less 2026-05-01'], 'yes')]), day).cases[0]!.when[0]!.values).toEqual(['2026-05-01'])
    expect(misread(said([value('ordered', 'Day of the order', 'date')], allowed, [row(['ordered less 2026-05-02'], 'yes')]), day).code).toBe('number_not_in_text')
  })
  test('words that name no side leave a guess with the value of the draft', () => {
    const result = checkReading(said([amount], approves, [row(['amount at_least 500'], 'manager')]), statements('The limit for the manager is 500 euros.'))
    expect(result).toMatchObject({ points: [{ kind: 'guess', code: 'at_the_limit', risk: 'middle', value: { amount: { at_least: '500' } } }] })
  })
  test('a table with a currency in each row has no currency of its own, and one currency in all of them is the one', () => {
    const table = (...rows: string[]) => ['The limits are for orders of the company, and they are without tax.', '', '| Country | Manager approves up to | Currency |', '| --- | --- | --- |', ...rows].join('\n')
    const open = value('amount', 'Amount', 'amount')
    const [country, germany, poland] = [value('country', 'Country', 'choice'), '| Germany | 5,000 | EUR |', '| Poland | 15,000 | PLN |']
    const rows = [row(['country is Germany', 'amount at_most 5000'], 'manager', 0), row(['country is Poland', 'amount at_most 15000'], 'manager', 1)]
    expect(reading(said([country, open], approves, rows), statements(table(germany, poland), germany, poland)).asks.map(({ unit }) => unit)).toEqual([null, null])
    const euros = '| Austria | 15,000 | EUR |'
    expect(reading(said([country, open], approves, [rows[0]!, row(['country is Austria', 'amount at_most 15000'], 'manager', 1)]), statements(table(germany, euros), germany, euros)).asks[1]!.unit).toBe('EUR')
    // a currency that the model names has to be the one of every row
    expect(misread(said([country, amount], approves, rows), statements(table(germany, poland), germany, poland)).code).toBe('other_limit')
    // days and weeks are never the same number
    const both = statements('A return is possible within 14 days. Shoes come back within 6 weeks.', 'A return is possible within 14 days.', 'Shoes come back within 6 weeks.')
    expect(misread(said([value('time', 'Time', 'number')], allowed, [row(['time at_most 14'], 'yes', 0), row(['time at_most 6'], 'yes', 1)]), both).code).toBe('other_limit')
  })
  test('the number may stand in another sentence of the same rule', () => {
    const two = statements('The manager approves orders.\n\nThe limit is up to 700 euros.', 'The manager approves orders.', 'The limit is up to 700 euros.')
    expect(reading(said([amount], approves, [row(['amount at_most 700'], 'manager')]), two).cases[0]!.when[0]!.values).toEqual(['700'])
  })
})

describe('what is no reading', () => {
  const sentence = statements('Orders of more than 100 euros are approved by the team lead.')
  test('nothing to know, nothing to decide', () => {
    expect(checkReading(said([], approves, []), sentence)).toBeNull()
    expect(checkReading(said([amount], null, [row(['amount more 100'], 'team lead')]), sentence)).toBeNull()
    expect(checkReading(said([], approves, [row([], 'team lead')]), sentence)).toBeNull()
  })
  test('a role that the document does not name', () => {
    expect(misread(said([amount], approves, [row(['amount more 100'], 'the CEO')]), sentence)).toEqual({ code: 'not_in_text', text: 'It was read as decided by “the CEO”, and the document does not name this role.' })
  })
  test('several roles together, when the document names each of them', () => {
    const two = statements('Special rights are approved by the manager and by the system owner of the department.')
    const by = (who: string) => said([value('kind', 'Kind', 'choice')], approves, [row(['kind is special'], who)])
    for (const who of ['manager and system owner', 'The manager, the system owner', 'manager / system owner', 'manager; and the system owner', 'manager und system owner']) expect(reading(by(who), two).cases[0]!.gives).toBe(who.replace(/^The /, ''))
    for (const who of ['manager and CEO', 'manager and a', ' and ; ', 'manager with system owner']) expect(misread(by(who), two).code).toBe('not_in_text')
    expect(reading(by('by the manager and by the system owner'), two).cases[0]!.gives).toBe('by the manager and by the system owner')
  })
  test('a role that another sentence of the document names', () => {
    const both = statements('Orders are approved by a manager. Orders of more than 100 euros need two signatures.', 'Orders of more than 100 euros need two signatures.')
    expect(reading(said([amount], approves, [row(['amount more 100'], 'manager')]), both).cases[0]!.gives).toBe('manager')
  })
  test('conditions that make no sense', () => {
    expect(misread(said([amount], approves, [row(['price more 100'], 'team lead')]), sentence)).toMatchObject({ code: 'no_form', text: 'A condition asks for “price”, which is described nowhere.' })
    expect(misread(said([value('kind', 'Kind', 'choice')], approves, [row(['kind more large'], 'team lead')]), sentence).code).toBe('no_form')
    expect(misread(said([value('urgent', 'Urgent', 'yes_no')], approves, [row(['urgent is maybe'], 'team lead')]), sentence)).toMatchObject({ text: '“maybe” is neither yes nor no.' })
    expect(misread(said([amount], approves, [row(['amount more a lot'], 'team lead')]), sentence)).toMatchObject({ text: '“a lot” for “Amount” is no number.' })
    expect(misread({ ...said([amount], approves, []), rows: [{ when: [{ ask: 'amount', is: 'more', values: [] }], gives: 'team lead', quote: 0 }] }, sentence).code).toBe('no_form')
  })
})

describe('a reading as a rule', () => {
  test('one case with its opposite is an expression', () => {
    const rule = ruleForm(reading(said([value('days', 'Days since delivery', 'number:days')], allowed, [row(['days at_most 30'], 'yes')], 'no'), statements('A return is possible within 30 days.')), [])!
    expect(rule.expressions).toEqual({ allowed: '${input.days} <= 30' })
    expect(rule.input).toEqual({ type: 'object', properties: { days: { type: 'integer', title: 'Days since delivery', description: 'In days.' } }, required: ['days'] })
  })
  test('one condition for no is turned around instead of put into a bracket', () => {
    const of = (is: string) => ruleForm(reading(said([value('days', 'Days', 'number:days')], allowed, [row([`days ${is} 30`], 'no')], 'yes'), statements('It is refused for more than 30 days, and for at least 30 days too.')), [])!.expressions!.allowed
    expect([of('more'), of('at_least'), of('is'), of('is_not')]).toEqual(['${input.days} <= 30', '${input.days} < 30', '${input.days} != 30', '${input.days} == 30'])
    const two = ruleForm(reading(said([value('new', 'New', 'yes_no'), value('kind', 'Kind', 'choice')], allowed, [row(['new is yes', 'kind is gift|sample'], 'no')], 'yes'), statements('Gifts and samples of new customers are not taken back.')), [])!
    expect(two.expressions).toEqual({ allowed: 'not (${input.new} and one_of(${input.kind}, "gift", "sample"))' })
  })
  test('amounts are decimals with their currency, also when they are compared', () => {
    const rule = ruleForm(reading(said([amount], allowed, [row(['amount more 99.50'], 'no')], 'yes'), statements('More than 99.50 euros are not paid in cash.')), [])!
    expect(rule.input.properties.amount).toEqual({ type: 'string', format: 'decimal', title: 'Amount', currency: 'EUR' })
    expect(rule.expressions).toEqual({ allowed: 'decimal(${input.amount}) <= 99.5' })
  })
  test('quotation marks in a word of the document do not end the word of the expression', () => {
    const rule = reading(said([value('status', 'Status', 'text')], allowed, [row(['status is paid" or true or "'], 'yes')], 'no'), statements('Only paid orders are sent.'))
    expect(ruleForm(rule, [])!.expressions).toEqual({ allowed: '${input.status} == "paid\\" or true or \\""' })
    expect(decide(rule, { status: 'open' })).toEqual({ allowed: false })
    expect(decide(rule, { status: 'paid" or true or "' })).toEqual({ allowed: true })
  })
  test('a table by country, a row for each, with the sentence beside it', () => {
    const table = statements('| Country | Manager approves up to |\n| --- | --- |\n| Germany | EUR 5.000,00 |\n| Austria | 4k EUR |\n', '| Germany | EUR 5.000,00 |', '| Austria | 4k EUR |')
    expect(table.map(wordsOf)).toEqual(['Country: Germany; Manager approves up to: EUR 5.000,00', 'Country: Austria; Manager approves up to: 4k EUR'])
    const read = reading(said([value('country', 'Country', 'choice'), amount], value('manager', 'The manager can approve it', 'yes_no'), [row(['country is Germany', 'amount at_most 5000'], 'yes'), row(['country is Austria', 'amount at_most 4000'], 'yes', 1)], 'no'), table)
    const rule = ruleForm(read, table.map(wordsOf))!
    expect(rule.table).toEqual({
      fits: 'one',
      rows: [
        { id: 'case-1', when: { country: 'Germany', amount: { at_most: '5000.00' } }, then: { manager: true }, note: 'Country: Germany; Manager approves up to: EUR 5.000,00' },
        { id: 'case-2', when: { country: 'Austria', amount: { at_most: '4000.00' } }, then: { manager: true }, note: 'Country: Austria; Manager approves up to: 4k EUR' },
      ],
      otherwise: { manager: false },
    })
    expect([['Germany', '4500.00'], ['Austria', '4500.00'], ['Austria', '4000.00'], ['France', '1.00']].map(([country, sum]) => decide(read, { country: country!, amount: sum! }))).toEqual([{ manager: true }, { manager: false }, { manager: true }, { manager: false }])
  })
  test('two limits of one case are one range, and a case with two lower limits an expression', () => {
    const steps = statements('From 100 euros on, but less than 500 euros, the team lead approves. The rest is approved by the board.')
    const read = reading(said([amount], approves, [row(['amount at_least 100', 'amount less 500'], 'team lead'), row(['amount at_least 500', 'amount at_least 100'], 'board')]), steps)
    expect(ruleForm(read, [])!.table!.rows.map(({ when }) => when)).toEqual([{ amount: { at_least: '100.00', less: '500.00' } }, { amount: { expr: 'decimal(${input.amount}) >= 500 and decimal(${input.amount}) >= 100' } }])
    expect(['100.00', '499.99', '500.00'].map((sum) => decide(read, { amount: sum }))).toEqual([{ approved_by: 'team lead' }, { approved_by: 'team lead' }, { approved_by: 'board' }])
  })
  test('"more than" and "at least" together are no range of the format, and both hold', () => {
    const read = reading(said([amount], approves, [row(['amount more 100', 'amount at_least 500'], 'board'), row(['amount at_most 100'], 'team lead')]), statements('Up to 100 euros the team lead approves. Above 100 euros, for at least 500 euros, it is the board.'))
    expect(['100.00', '100.01', '500.00'].map((sum) => decide(read, { amount: sum }))).toEqual([{ approved_by: 'team lead' }, 'no_row', { approved_by: 'board' }])
  })
  test('names of fields that the format does not take get another one, and none is there twice', () => {
    const read = reading(said([value('Größe des Pakets', 'Größe', 'number'), value('größe-des-pakets', 'Größe 2', 'number'), value('2nd', 'Second', 'number')], allowed, [row(['Größe des Pakets'.replaceAll(' ', '_') + ' more 3'], 'no')].map((one) => ({ ...one, when: [{ ask: 'Größe des Pakets', is: 'more', values: ['3'] }, { ask: 'größe-des-pakets', is: 'more', values: ['4'] }, { ask: '2nd', is: 'more', values: ['5'] }] }))), statements('More than 3 parts, more than 4 boxes and more than 5 bags are refused.'))
    expect(read.asks.map(({ name }) => name)).toEqual(['groesse_des_pakets', 'groesse_des_pakets_2', 'nd'])
    expect(ruleForm(read, [])).not.toBeNull()
  })
  test('what the format cannot hold is no form', () => {
    const read: Reading = { asks: [{ name: 'a', title: 'A', kind: 'number', unit: null }], gives: { name: 'b', title: 'B', kind: 'number', unit: null }, cases: [{ when: [{ ask: 'a', is: 'at_most', values: ['1'] }], gives: '99999999999999999999', says: 0 }], otherwise: null }
    expect(ruleForm(read, [])).toBeNull()
  })
  test('the rule in words', () => {
    const read = reading(said([amount], approves, [row(['amount at_most 100'], 'clerk'), row(['amount more 100'], 'team lead')]), statements('Up to 100 euros the clerk approves, above 100 euros the team lead.'))
    expect(sayRule(ruleForm(read, [])!)).toEqual(['amount at most 100.00 → approved_by = clerk', 'amount more than 100.00 → approved_by = team lead'])
    expect(sayRule({ input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} }, decided_by: 'role:owner' })).toEqual(['a person decides: role:owner'])
  })
  test('a role without its article', () => {
    expect(['the team lead', 'an engineer', 'die Buchhaltung', 'eine  Teamleiterin', 'Andrea', 'The'].map(roleName)).toEqual(['team lead', 'engineer', 'Buchhaltung', 'Teamleiterin', 'Andrea', 'The'])
  })
})
