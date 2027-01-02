/** Conditions, limits, approvals and times as a person reads them. */
import { describe, expect, test } from 'bun:test'
import { checkExpression, evaluate, FUNCTION_NAMES, typeOfData, type ExprValues } from '@nexgile/agent-spec/expr'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { randomFrom, type Random } from '@nexgile/agent-spec/testing'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { isReshape, reshapeFact } from '../reshape/words'
import { amountWords, approvalWords, changedSinceWords, COLUMNS, conditionWords, dayWords, durationWords, expressionWords, limitWords, mayDifferWords, numberWords, sameWords, scheduleWords, templateWords, type StepTitles } from '../words'

setupI18n()
const { t } = i18n
const titles = new Map([['decide', 'Is the refund allowed?'], ['invoice', 'Look at the invoice']])

describe('a condition in words', () => {
  const cases: [string, string][] = [
    ['always', 'always'],
    ['${steps.decide.output.allowed}', '“allowed” of “Is the refund allowed?” is yes'],
    ['not ${steps.decide.output.allowed}', '“allowed” of “Is the refund allowed?” is no'],
    ['${steps.unknown.output.state} == "open"', '“state” of “unknown” is “open”'],
    ['decimal(${input.amount}) > 500', '“amount” from the start is more than 500'],
    ['${input.count} >= 3 and ${input.count} <= 5', '“count” from the start is 3 or more and “count” from the start is 5 or less'],
    ['${input.a} == 1 and (${input.b} == 2 or ${input.c} != 3)', '“a” from the start is 1 and (“b” from the start is 2 or “c” from the start is not 3)'],
    ['${input.name} == "R&D <b>"', '“name” from the start is “R&D <b>”'],
    ['one_of(${input.country}, "DE", "AT", "CH")', '“country” from the start is one of “DE”, “AT”, or “CH”'],
    ['ends_with(${run.person.email}, "@example.test")', 'the email address of the person for whom the run works ends with “@example.test”'],
    ['is_missing(${run.person.name}) or ${run.person.id} == ${input.id}', 'the name of the person for whom the run works is missing or the number of the person for whom the run works is “id” from the start'],
    ['is_missing(${input.note})', '“note” from the start is missing'],
    ['not contains(lower(${input.text}), "refund")', 'not (“text” from the start contains “refund”)'],
    ['not is_right_number(${input.account}, "iban")', 'not (“account” from the start is right as an IBAN)'],
    ['is_right_number(${input.article}, "gtin") and ${input.n} > 2', '“article” from the start is right as an article number (GTIN, EAN or UPC) and “n” from the start is more than 2'],
    ['days_between(${steps.invoice.output.date}, today()) < 30', 'the days from “date” of “Look at the invoice” to today is less than 30'],
    ['decimal(${input.amount}) > 12500.50 and ${input.day} >= 2027-01-31', '“amount” from the start is more than 12,500.50 and “day” from the start is Jan 31, 2027 or more'],
    ['(${input.a} + ${input.b}) * 2 > 10 - (4 - 3)', '(“a” from the start + “b” from the start) × 2 is more than 10 − (4 − 3)'],
    ['${input.a} + ${input.b} * 2 > 8 / (4 / 2) - 1', '“a” from the start + “b” from the start × 2 is more than 8 ÷ (4 ÷ 2) − 1'],
    ['${item.price} * 2 > ${output.sum} - 1', '“price” of the item × 2 is more than “sum” of the result − 1'],
    ['-(${item.a} + ${item.b}) < -${item.c}', '−(“a” of the item + “b” of the item) is less than −“c” of the item'],
    ['decimal(${item.a} + ${item.b}) * 2 > 10 - decimal(${item.a} - 1)', '(“a” of the item + “b” of the item) × 2 is more than 10 − (“a” of the item − 1)'],
    ['${item.a} == (${item.b} and ${item.c})', '“a” of the item is (“b” of the item is yes and “c” of the item is yes)'],
    ['contains(${item.list}, 2) != is_missing(${item.note})', '(“list” of the item contains 2) is not (“note” of the item is missing)'],
    ['sum(where(${input.lines}, "amount", ">", 100), "amount") > 500', 'the sum of “amount” in (the items of “lines” from the start where “amount” is more than 100) is more than 500'],
    ['len(where(${input.tags}, "!=", "new")) == 0', 'the length of (the items of “tags” from the start where the item is not “new”) is 0'],
    ['len(where(${input.lines}, "discount")) > 0', 'the length of (the items of “lines” from the start that have “discount”) is more than 0'],
    ['contains(pick(${input.lines}, "customer.country"), "DE")', '(“customer.country” of each item of “lines” from the start) contains “DE”'],
    ['join(${input.tags}, ", ") == "a, b"', '“tags” from the start as one text with “, ” between them is “a, b”'],
    ['max(${input.prices}) > min(${input.total}, 7)', '(the largest of “prices” from the start) is more than (the smallest of “total” from the start and 7)'],
    ['${input.total} - max(${input.a}, max(${input.b}, 2)) > 0', '“total” from the start − (the largest of “a” from the start and (the largest of “b” from the start and 2)) is more than 0'],
    ['sum(${input.prices}) >= sum(first(sort(${input.prices}, "down"), 3))', 'the sum of “prices” from the start is the sum of (the first 3 of (“prices” from the start in order, the largest first)) or more'],
    ['len(unique(${input.lines}, "customer")) == len(unique(${input.tags}))', 'the length of (the first item of “lines” from the start for each “customer”) is the length of (each value of “tags” from the start once)'],
    ['sum(${input.lines}, "amount", 3) > 1', 'sum(${input.lines}, "amount", 3) > 1'],
  ]
  for (const [source, words] of cases) test(source, () => expect(conditionWords(t, source, titles)).toBe(words))
  test('what cannot be read stands there as it is written', () => {
    for (const broken of ['${steps.', 'maybe', '', '${input.a} === 1', '1 + ']) expect(conditionWords(t, broken)).toBe(broken)
  })
})

/** Expressions with brackets around every part, so that what they mean is certain. */
function madeUp(random: Random, isNumber: boolean, depth: number): string {
  const { pick } = random
  const number = () => madeUp(random, true, depth - 1)
  const condition = () => madeUp(random, false, depth - 1)
  const plain = isNumber ? ['${input.a}', '${input.b}', '2'] : ['${input.p}', '${input.q}', '(${input.s} == "x")', 'contains(${input.list}, 2)', 'one_of(${input.a}, 1, 2)', 'starts_with(${input.s}, "x")', 'is_missing(${input.s})']
  if (depth === 0) return pick(plain)
  /** The list, cut and filtered in up to two ways. */
  const lists = (more = 2): string => (more === 0 ? '${input.list}' : pick([
    () => lists(more - 1),
    () => `where(${lists(more - 1)}, "${pick(['==', '!=', '<', '>='])}", ${number()})`,
    () => `sort(${lists(more - 1)}${pick(['', ', "down"'])})`,
    () => `first(${lists(more - 1)}, ${pick(['1', '2'])})`,
    () => `unique(${lists(more - 1)})`,
  ])())
  const ways = isNumber
    ? [() => `(${number()} ${pick(['+', '-', '*', '/'])} ${number()})`, () => `(${number()} ${pick(['+', '-'])} ${number()})`, () => `(-${number()})`, () => `decimal(${number()})`, () => `sum(${lists()})`, () => `len(${lists()})`, () => 'days_between(${input.day}, 2027-02-01)']
    : [() => `(${number()} ${pick(['<', '<=', '==', '!='])} ${number()})`, () => `(${condition()} ${pick(['and', 'or', '==', '!='])} ${condition()})`, () => `(${condition()} ${pick(['and', 'or'])} ${condition()})`, () => `(not ${condition()})`]
  return pick([() => pick(plain), ...ways])()
}

describe('over the rows of a table', () => {
  const columns: StepTitles = { columns: new Map([['region', 'Region'], ['net_amount', 'Net amount'], ['state', 'State'], ['shipped_day', 'Shipped day'], ['promised_day', 'Promised day'], ['not', 'Not']]) }
  const conditions = [
    ['region == "DE"', 'Region is “DE”'],
    ['one_of(region, "DE", "AT") and state != "cancelled"', 'Region is one of “DE” or “AT” and State is not “cancelled”'],
    ['is_missing(shipped_day) or net_amount * 2 > 100', 'Shipped day is missing or Net amount × 2 is more than 100'],
    ['sales_person == ${person.email} or ${row.not} == ${person.id}', 'sales_person is the email address of the person who asks or Not is the person who asks'],
    ['days_between(promised_day, today()) > 14', 'the days from Promised day to today is more than 14'],
  ] as const
  for (const [source, words] of conditions) test(source, () => expect(conditionWords(t, source, columns)).toBe(words))
  const formulas = [
    ['sum(net_amount)', 'the sum of Net amount'],
    ['100 * count(shipped_day <= promised_day) / count()', '100 × (the number of rows where Shipped day is Promised day or less) ÷ the number of rows'],
    ['sum(net_amount, region == "DE") / sum(net_amount)', '(the sum of Net amount where Region is “DE”) ÷ the sum of Net amount'],
    ['average(minutes_between(promised_day, shipped_day)) / 60', 'the average of the minutes from Promised day to Shipped day ÷ 60'],
    ['average(days_between(promised_day, shipped_day))', 'the average of the days from Promised day to Shipped day'],
    ['median(days_between(promised_day, shipped_day))', 'the median of the days from Promised day to Shipped day'],
    ['percentile(days_between(promised_day, shipped_day), 0.9)', 'the value of the days from Promised day to Shipped day that 90% of all stay below'],
    ['percentile(net_amount, 0.995, state == "paid")', 'the value of Net amount that 99.5% of all stay below where State is “paid”'],
    ['max(net_amount) - min(net_amount)', 'the largest Net amount − the smallest Net amount'],
    ['count_different(region)', 'the number of different values of Region'],
    // what is wrong stands there as it is written
    ['sum(net_amount', 'sum(net_amount'],
    ['sum(net_amount, region, state)', 'sum(net_amount, region, state)'],
  ] as const
  for (const [source, words] of formulas) test(source, () => expect(expressionWords(t, source, columns)).toBe(words))
  test('what is not missing says so, and not that it is not missing in brackets', () => expect(conditionWords(t, 'not is_missing(shipped_day)', columns)).toBe('Shipped day is not missing'))
  test('days are before and after where somebody said which columns hold one, and values have their meaning', () => {
    const more: StepTitles = { columns: new Map([['day', 'Day'], ['state', 'State'], ['line.sent', 'Sent of Lines']]), days: new Set(['day', 'line.sent']), means: new Map([['state', new Map([['X', 'cancelled']])]]), isOfTables: true, counted: 'Order' }
    expect(conditionWords(t, 'day < today() or day >= line.sent', more)).toBe('Day is before today or Day is Sent of Lines or after')
    expect(conditionWords(t, 'day <= 2026-12-31 and days_between(day, today()) > 3', more)).toBe('Day is Dec 31, 2026 or before and the days from Day to today is more than 3')
    expect(conditionWords(t, '"X" == state or one_of(state, "A", "X")', more)).toBe('“cancelled” (X) is State or State is one of “A” or “cancelled” (X)')
    expect(expressionWords(t, 'count(state != "X") / count()', more)).toBe('(the number of “Order” where State is not “cancelled” (X)) ÷ the number of “Order”')
    // a name with a table in front is none where there is only one table
    expect(conditionWords(t, 'line.sent > day', columns)).toBe('line.sent > day')
  })
  test('a column whose title nobody knows has its name', () => expect(conditionWords(t, 'region == "DE"', COLUMNS)).toBe('region is “DE”'))
  test('in a workflow a name without a sign is no column', () => expect(conditionWords(t, 'region == "DE"')).toBe('region == "DE"'))
})

test('two conditions with the same words mean the same', () => {
  const input: ObjectData = {
    type: 'object',
    properties: { a: { type: 'integer' }, b: { type: 'integer' }, p: { type: 'boolean' }, q: { type: 'boolean' }, s: { type: 'string' }, day: { type: 'string', format: 'date' }, list: { type: 'array', items: { type: 'integer' } } },
    required: ['a', 'b', 'p', 'q', 's', 'day', 'list'],
  }
  const { below, pick } = randomFrom(1)
  const run = { id: 'run-1', caseId: 'case-1', startedAt: '2027-03-27T23:30:00Z', timeZone: 'Europe/Berlin' }
  const cases = Array.from({ length: 16 }, (): ExprValues => ({ input: { a: below(9) - 4, b: below(9) - 4, p: below(2) === 0, q: below(2) === 0, s: pick(['x', 'xy', 'y', '']), day: pick(['2027-01-01', '2027-03-01']), list: pick([[], [1], [2]]) }, run }))
  const meant = new Map<string, { source: string; gives: unknown[] }>()
  for (let seed = 0; seed < 12_000; seed++) {
    const isNumber = seed % 2 === 0
    const source = madeUp(randomFrom(seed), isNumber, isNumber ? 3 : 2)
    const { expression } = checkExpression(source, { input: typeOfData(input) })
    if (!expression) continue
    const words = isNumber ? expressionWords(t, source) : conditionWords(t, source)
    const gives = cases.map((one): unknown => {
      const result = evaluate(expression, one)
      // the last digits of a division depend on the order
      return !result.ok ? null : typeof result.value === 'string' ? Number(result.value).toFixed(4) : typeof result.value === 'number' ? result.value.toFixed(4) : result.value
    })
    const before = meant.get(words)
    if (before) expect({ words, sources: [before.source, source], gives }).toEqual({ words, sources: [before.source, source], gives: before.gives })
    else meant.set(words, { source, gives })
  }
  expect(meant.size).toBeGreaterThan(2_000)
})

test('the words of a value, and of a text with values in it', () => {
  expect(expressionWords(t, '${steps.invoice.output.rows}', titles)).toBe('“rows” of “Look at the invoice”')
  expect(expressionWords(t, '${steps.invoice.output}', titles)).toBe('the result of “Look at the invoice”')
  expect(templateWords(t, 'Invoice ${input.invoiceId}: ${steps.decide.output.reason}, ${broken', titles)).toBe('Invoice “invoiceId” from the start: “reason” of “Is the refund allowed?”, ${broken')
})

test('a list that is put in order', () => {
  expect(expressionWords(t, 'sort(${input.lines}, "amount", "down")')).toBe('“lines” from the start in the order of “amount”, the largest first')
  expect(expressionWords(t, 'sort(${input.lines}, "amount")')).toBe('“lines” from the start in the order of “amount”')
  expect(expressionWords(t, 'sort(${input.prices})')).toBe('“prices” from the start in order')
})

test('the functions that give data another shape', () => {
  const words: readonly (readonly [string, string])[] = [
    ['merge(${input.lines}, ${input.prices}, "part")', '“lines” from the start and “prices” from the start as one list by “part”, with every item of both'],
    ['merge(${input.lines}, ${input.prices}, "part = number, plant", "both")', '“lines” from the start and “prices” from the start as one list by “part” = “number” and “plant”, with only the items that stand in both'],
    ['merge(sort(${input.lines}), ${input.prices}, "part", "left")', '(“lines” from the start in order) and “prices” from the start as one list by “part”, with every item of the first'],
    ['group(${input.lines}, "plant")', '“lines” from the start in groups by “plant”'],
    ['group_sum(${input.lines}, "plant, currency", "amount")', 'the sums of “amount” in “lines” from the start for each “plant” and “currency”'],
    ['len(chunk(${input.lines}, 100))', 'the length of (“lines” from the start in parts of at most 100)'],
    ['flatten(${input.lists})', 'the lists in “lists” from the start as one list'],
    ['flatten(${input.orders}, "lines")', 'the lists in “lines” of each item of “orders” from the start as one list'],
    ['keys(${input.a})', 'the names of the fields of “a” from the start'],
    ['values(${input.a})', 'what stands in the fields of “a” from the start'],
    ['date_add(${input.day}, 1, "months")', '“day” from the start + 1 month'],
    ['date_add(${input.day}, -2, "days")', '“day” from the start − 2 days'],
    ['date_add(${input.day}, ${input.n}, "working_days", ${input.free})', '“day” from the start + “n” from the start working days, without the holidays in “free” from the start'],
    ['working_days_between(${input.a}, ${input.b}) > 3', '(the working days from “a” from the start to “b” from the start) is more than 3'],
    ['month_end(${input.day})', 'the last day of the month of “day” from the start'],
    ['month_start(today())', 'the first day of the month of today'],
    ['format_date(${input.at}, "dd.MM.yyyy HH:mm", "Europe/Berlin", "de")', '“at” from the start written as “dd.MM.yyyy HH:mm”, in Berlin time, in German'],
    ['format_date(${input.at}, "yyyy", "America/Argentina/Buenos_Aires")', '“at” from the start written as “yyyy”, in Buenos Aires time'],
    ['parse_date(${input.text}, "d MMMM yyyy", "de")', 'the date in “text” from the start, written there as “d MMMM yyyy”, in German'],
    ['hash(${input.text})', 'the SHA-256 of “text” from the start'],
    ['hash(${input.text}, "partner", "base64")', 'the signature of “text” from the start with the key “partner”, as base64'],
    ['base64_encode(${input.text})', '“text” from the start in base64'],
    ['base64_decode(${input.text})', '“text” from the start read from base64'],
    ['url_encode(${input.text})', '“text” from the start written for an address'],
    ['url_decode(${input.text})', '“text” from the start read from an address'],
    ['parse_json(${input.text})', 'what the JSON text “text” from the start holds'],
    ['parse_csv(${input.text}, "part, price: decimal", ";", "de")', 'the rows of the table in “text” from the start with the columns “part, price: decimal”, with “;” between the cells, in German'],
    ['to_csv(${input.lines}, "part, price")', '“lines” from the start as a table in CSV with the columns “part, price”'],
    ['to_short_table(${input.lines})', '“lines” from the start in the short form for a model'],
    ['parse_short_table(${input.text})', 'what the text “text” from the start in the short form holds'],
    ['format_number(${input.n}, "de", 2)', '“n” from the start as a number in German, digits after the point: 2'],
    ['parse_number(${input.text}, "de") * 2', '(the number in “text” from the start, written there in German) × 2'],
    ['write_as(${input.text}, "K-0000000")', 'the number in “text” from the start, written like “K-0000000”'],
    ['share_out(${input.lines}, ${input.freight}, "part")', '“lines” from the start, each with an equal part of “freight” from the start as “part”'],
    ['share_out(${input.lines}, ${input.freight}, "part", "weight")', '“lines” from the start, each with its part of “freight” from the start by “weight” as “part”'],
    ['share_out(${input.lines}, ${input.n}, "pallets", 0)', '“lines” from the start, each with an equal part of “n” from the start as “pallets”, digits after the point: 0'],
    ['share_out(${input.lines}, ${input.n}, "pallets", "weight", 0)', '“lines” from the start, each with its part of “n” from the start by “weight” as “pallets”, digits after the point: 0'],
    ['in_parts(${input.total}, 3)', '“total” from the start in 3 equal parts'],
    ['in_parts(${input.total}, ${input.n}, 0)', '“total” from the start in “n” from the start equal parts, digits after the point: 0'],
  ]
  for (const [source, said] of words) expect(expressionWords(t, source), source).toBe(said)
  // Each of them is here, so that a new one is not forgotten
  const calls = new Set(words.flatMap(([source]) => source.match(/[a-z0-9_]+(?=\()/g) ?? []))
  expect(FUNCTION_NAMES.filter((name) => isReshape(name) && !calls.has(name))).toEqual([])
  // Something that is no fixed text has no words: it stays as it is written
  for (const source of ['merge(${input.a}, ${input.b}, ${input.key})', 'format_date(${input.at}, ${input.pattern})', 'date_add(${input.day}, 1, "ages")', 'merge(${input.a}, ${input.b})']) expect(expressionWords(t, source)).toBe(source)
})

test('what a step "data" does, in short', () => {
  const fact = (...results: unknown[]) => reshapeFact(t, Object.fromEntries(results.map((result, index) => [`r${index + 1}`, result])))
  expect(fact('merge(${input.a}, ${input.b}, "part = number")', 'group_sum(${input.a}, "plant", "amount")', { each: '${input.a}', fields: { at: 'format_date(${item.at}, "HH:mm", "Europe/Berlin")' } })).toBe('merge by “part” · group by plant · dates in Berlin time')
  // The same is said once, and what is inside of another call too
  expect(fact('sort(where(${input.a}, "b"))', 'where(${input.a}, "c")', 'to_csv(flatten(${input.a}), "b")')).toBe('one list of many · writes a CSV table · only some items · in order')
  expect(fact({ value: 'parse_json(${input.a})', schema: { type: 'object' } }, 'hash(${input.a}, "partner")', 'hash(${input.a})', 'parse_number(${input.a}, "de")')).toBe('reads JSON · signature · SHA-256 · numbers in German')
  expect(fact('to_short_table(where(${input.a}, "b"))', 'parse_short_table(${input.b})')).toBe('writes a short table for a model · reads a short table · only some items')
  // Nothing but calculations: what it gives
  expect(fact('${input.a} + 1', '${input.b}')).toBe('gives r1 and r2')
  for (const half of [undefined, null, {}, [], 'x']) expect(reshapeFact(t, half)).toBe('…')
  for (const half of [{ a: null }, { a: 1 }, { a: { each: null, fields: [] } }, { a: 'merge(' }, { a: 'merge()' }]) expect(reshapeFact(t, half)).toBe('gives a')
})

test('times', () => {
  expect(['1d', '48h', '1m', '30s', 'soon', ''].map((value) => durationWords(t, value))).toEqual(['1 day', '48 hours', '1 minute', '30 seconds', 'soon', ''])
  expect(scheduleWords(t, '5 7 * * *', 'Europe/Berlin')).toBe('Every day at 07:05 (Europe/Berlin)')
  expect(scheduleWords(t, '0 18 * * 1-5', 'UTC')).toBe('Monday to Friday at 18:00 (UTC)')
  expect(scheduleWords(t, '0 18 * * mon-fri', 'UTC')).toBe('Monday to Friday at 18:00 (UTC)')
  // Not in words: a wrong sentence is worse than the plan as it is
  for (const plan of ['*/5 * * * *', '0 7 1 * *', '0 7 * 3 *', '0 7,8 * * *', '0 7 * * 1', 'nonsense']) expect(scheduleWords(t, plan, 'UTC')).toBe(`By the plan ${plan} (UTC)`)
})

test('numbers, amounts and days follow the language of the person', () => {
  const spoken = i18n.resolvedLanguage
  i18n.resolvedLanguage = 'de'
  try {
    expect(numberWords('12500.50')).toBe('12.500,50')
    expect(amountWords('1250.50', 'EUR')).toBe('1.250,50\u00a0EUR')
    expect(dayWords('2027-03-01')).toBe('01.03.2027')
    expect(conditionWords(t, 'decimal(${input.amount}) > 12500.5')).toContain('12.500,5')
  } finally {
    i18n.resolvedLanguage = spoken
  }
  expect(['0.10', '-3', `0.${'1'.repeat(30)}`, 'many'].map(numberWords)).toEqual(['0.10', '-3', `0.${'1'.repeat(30)}`, 'many'])
  expect(dayWords('someday')).toBe('someday')
  // a browser would say 2 March, which nobody has written
  expect(['2026-02-30', '2027-02-29', '2026-13-01'].map(dayWords)).toEqual(['2026-02-30', '2027-02-29', '2026-13-01'])
  expect(dayWords('2028-02-29')).toContain('29')
})

test('an amount keeps all its digits, also a very large one', () => {
  const plain = (text: string) => text.replaceAll('\u00a0', ' ')
  expect(plain(amountWords('5000.00', 'EUR'))).toBe('EUR 5,000.00')
  // no line ends behind the minus
  expect(['en', 'de', 'ja', 'ar'].map((language) => plain(amountWords('-5000.00', 'EUR', language)).replace(/[\u200e\u200f\u061c]/g, ''))).toEqual(['EUR -5,000.00', '-5.000,00 EUR', 'EUR -5,000.00', '-5,000.00 EUR'])
  expect(plain(amountWords('0.105', 'USD'))).toBe('USD 0.105')
  expect(plain(amountWords('12345678901234567890.12', 'EUR'))).toBe('EUR 12,345,678,901,234,567,890.12')
  expect(plain(amountWords('100', 'JPY'))).toBe('JPY 100')
  expect(amountWords('many', 'EUR')).toBe('many EUR')
  expect(amountWords('5', 'nope')).toBe('5 nope')
})

test('a limit', () => {
  const words = (limit: Parameters<typeof limitWords>[1]) => limitWords(t, limit).map((text) => text.replaceAll('\u00a0', ' '))
  expect(words({ sum_of: '${input.amount}', currency: 'EUR', max: '5000.00', per: 'day', for: 'agent' })).toEqual(['At most EUR 5,000.00 a day for each agent.'])
  expect(words([{ count_of: 'actions', max: 1, per: 'case', for: 'workflow' }, { count_of: 'actions', max: 20, per: 'month', for: 'area' }])).toEqual(['At most once in one case for each workflow.', 'At most 20 times a month for the whole area together.'])
  expect(words({ max: 'none', reason: 'It only opens a door.' })).toEqual(['No limit. The reason: It only opens a door.'])
})

test('an approval', () => {
  const needed = { when: 'always', by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head' }
  expect(approvalWords(t, needed)).toEqual(['finance-lead always has to say yes.', 'After 48 hours without a decision finance-head is asked too.'])
  expect(approvalWords(t, { ...needed, when: 'decimal(${input.amount}) > 500', people: 2, give_up: '5d', own: { reason: 'Small team.' }, together: { max_amount: { amount: '50.00', currency: 'EUR' }, reason: 'Same letter.' } }).map((text) => text.replaceAll('\u00a0', ' '))).toEqual([
    'Two people with the role finance-lead have to say yes when “amount” is more than 500.',
    'After 48 hours without a decision finance-head is asked too.',
    'After 5 days without a decision it does not happen.',
    'Who started it may say yes too. The reason: Small team.',
    'Several of up to EUR 50.00 each may be decided together. The reason: Same letter.',
  ])
  expect(approvalWords(t, { ...needed, own: { reason: 'Their own ticket.', only: true } }).at(-1)).toBe('Whoever it is for says yes alone, and nobody else reads it before the deadline. The reason: Their own ticket.')
  expect(approvalWords(t, { ...needed, when: 'true' })[0]).toBe('finance-lead always has to say yes.')
  expect(approvalWords(t, { ...needed, never_by: ['${input.employee}', 'mia@acme.test'] }).at(-1)).toMatch(/^Not asked, because it is about them: .*employee.* and mia@acme\.test\.$/)
  const as_before = { to: ['${input.iban}'], for: ['${input.supplierId}'], within: '366d' }
  const place = (more: object) => approvalWords(t, { ...needed, as_before: { ...as_before, ...more } }).slice(2).map((text) => text.replaceAll('\u00a0', ' '))
  expect(place({})).toEqual(['It is also asked when it goes somewhere else than before: “iban” is compared with what went out for the same “supplierId” within 366 days.'])
  expect(place({ name: 'payments', first: 'fine' })).toEqual(['It is also asked when it goes somewhere else than before: “iban” is compared with what went out for the same “supplierId” within 366 days, also by the other actions called “payments”.', 'Nobody is asked about the first one.'])
  expect(approvalWords(t, { ...needed, as_before: { to: 'anywhere', reason: 'The bank asks the owner.' } }).at(-1)).toBe('It may go anywhere, and nobody looks whether it went there before. The reason: The bank asks the owner.')
  // somebody is asked about another place alone
  expect(approvalWords(t, { ...needed, when: 'false', as_before })[0]).toBe('finance-lead has to say yes when one of the points below applies.')
  expect(approvalWords(t, { ...needed, when: 'false' })[0]).toBe('finance-lead has to say yes when never.')
  expect(approvalWords(t, { when: 'never', reason: 'It only reads.' })).toEqual(['Nobody has to say yes. The reason: It only reads.'])
})

test('what has to stand there as it was sent, and what may differ', () => {
  expect(sameWords(t, { customerName: '${output.display_name}' }, titles)).toEqual(['“customerName” has to stand there as it was sent. What stands there is “display_name” of the result.'])
  expect(mayDifferWords(t, { amount: 'The read shows the whole invoice.', note: 'It is cut.' })).toEqual(['“amount” may stand there otherwise, and nobody hears of it. Why: The read shows the whole invoice.', '“note” may stand there otherwise, and nobody hears of it. Why: It is cut.'])
})

test('what happens when somebody has changed it since', () => {
  const left = 'When somebody has changed in the business system what this action left there before'
  expect(changedSinceWords(t, { then: 'ask' })).toBe(`${left}, and it would change that back, a person is asked first.`)
  expect(changedSinceWords(t, { then: 'do_it', reason: 'The stock changes all day.' })).toBe(`${left}, it changes that back, and nobody hears of it. Why: The stock changes all day.`)
})
