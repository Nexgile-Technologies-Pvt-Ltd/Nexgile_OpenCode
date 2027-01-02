/**
 * The objects that stand for values of the case write expressions of the format. Each text is given to the reader and the check of the
 * format itself (packages/agent-spec/src/expr), with the types of the same shape.
 */
import { describe, expect, test } from 'bun:test'
import { checkExpression, evaluate, typeOfData, type ExprValues } from '@nexgile/agent-spec/expr'
import { boolean, date, dateTime, decimal, integer, list, objectOf, oneOf, optional, text, type Shape } from '../data.ts'
import { all, any, conditionText, daysBetween, describing, expressionText, ExpressionError, isExpr, isMissing, largest, minutesBetween, not, passedOn, root, runRoot, smallest, templateText, today, type ExprOf, type ObjectExpr } from '../expr.ts'

const INPUT = {
  invoiceId: text({ maxLength: 80 }),
  countText: 'text',
  amount: decimal({ currency: 'EUR' }),
  rate: 'decimal',
  count: 'integer',
  country: oneOf('DE', 'AT', 'FR'),
  urgent: 'boolean',
  vip: boolean(),
  due: date(),
  paidAt: dateTime(),
  note: optional('text'),
  tags: list('text'),
  amounts: list('decimal'),
  customer: { group: 'text', address: { city: 'text' } },
  lines: list({ sku: 'text', price: 'decimal' }),
} satisfies Shape

const types = { input: typeOfData(objectOf(INPUT)), output: typeOfData(objectOf({ status: oneOf('booked', 'open'), total: 'decimal' })) }
const VALUES: ExprValues = {
  input: { invoiceId: 'inv-1', countText: '42', amount: '612.40', rate: '0.19', count: 3, country: 'DE', urgent: true, vip: false, due: '2027-03-31', paidAt: '2027-03-01T09:30:00Z', tags: ['vip', 'new'], amounts: ['1.50', '2.50'], customer: { group: 'gold', address: { city: 'Köln' } }, lines: [] },
  output: { status: 'booked', total: '10.00' },
  run: { id: 'run-1', caseId: 'case-1', startedAt: '2027-03-15T08:00:00Z', timeZone: 'Europe/Berlin' },
}

/** What the function gives, as the text of the format, after the format itself has read and checked it. */
function written(make: (input: ObjectExpr<typeof INPUT>, output: ObjectExpr<{ status: ReturnType<typeof oneOf<'booked' | 'open'>>; total: 'decimal' }>) => unknown, wants: 'boolean' | 'any' = 'boolean'): { text: string; value: unknown } {
  const result = describing(
    () => make(root('input', INPUT, 'the input'), root('output', { status: oneOf('booked', 'open'), total: 'decimal' }, 'the output')),
    (value) => (wants === 'boolean' ? conditionText(value, 'the test') : expressionText(value, 'the test')),
  ) as never
  const text = wants === 'boolean' ? conditionText(result, 'the test') : expressionText(result, 'the test')
  const check = checkExpression(text, types, wants === 'boolean' ? { result: 'boolean' } : {})
  expect(check.errors).toEqual([])
  const outcome = evaluate(check.expression!, VALUES)
  if (!outcome.ok) throw new Error(`${text}: ${JSON.stringify(outcome)}`)
  return { text, value: outcome.value }
}

describe('each method writes the sign or the function of the format', () => {
  const cases: [string, Parameters<typeof written>[0], string, unknown][] = [
    ['an amount above a fixed one', (i) => i.amount.above('500'), '${input.amount} > 500', true],
    ['below', (i) => i.amount.below('612.40'), '${input.amount} < 612.40', false],
    ['at least', (i) => i.amount.atLeast('612.40'), '${input.amount} >= 612.40', true],
    ['at most', (i) => i.count.atMost(2), '${input.count} <= 2', false],
    ['a text that is one value', (i) => i.country.is('DE'), '${input.country} == "DE"', true],
    ['a text that is not one value', (i) => i.country.isNot('AT'), '${input.country} != "AT"', true],
    ['two values of the case', (i) => i.invoiceId.is(i.customer.group), '${input.invoiceId} == ${input.customer.group}', false],
    ['a field inside a field inside a field', (i) => i.customer.address.city.is('Köln'), '${input.customer.address.city} == "Köln"', true],
    ['one of several', (i) => i.country.oneOf('DE', 'AT'), 'one_of(${input.country}, "DE", "AT")', true],
    ['a whole number that is one of several', (i) => i.count.oneOf(1, 2), 'one_of(${input.count}, 1, 2)', false],
    ['true or false as it is', (i) => i.urgent, '${input.urgent}', true],
    ['compared with true', (i) => i.vip.is(false), '${input.vip} == false', true],
    ['and', (i) => i.amount.above('500').and(i.country.is('DE')), '${input.amount} > 500 and ${input.country} == "DE"', true],
    ['and with several', (i) => i.urgent.and(i.vip, i.count.above(1)), '${input.urgent} and ${input.vip} and ${input.count} > 1', false],
    ['or', (i) => i.vip.or(i.urgent), '${input.vip} or ${input.urgent}', true],
    ['and inside or gets brackets', (i) => i.vip.or(i.urgent.and(i.count.above(5))), '${input.vip} or (${input.urgent} and ${input.count} > 5)', false],
    ['or inside and gets brackets', (i) => i.vip.or(i.urgent).and(i.count.above(5)), '(${input.vip} or ${input.urgent}) and ${input.count} > 5', false],
    ['not of a field', (i) => i.vip.not(), 'not ${input.vip}', true],
    ['not of a comparison', (i) => i.amount.above('500').not(), 'not ${input.amount} > 500', false],
    ['not as a function', (i) => not(i.vip.or(i.urgent)), 'not (${input.vip} or ${input.urgent})', false],
    ['not inside and', (i) => i.urgent.and(i.vip.not()), '${input.urgent} and not ${input.vip}', true],
    ['all', (i) => all(i.urgent, i.count.is(3), i.country.is('DE')), '${input.urgent} and ${input.count} == 3 and ${input.country} == "DE"', true],
    ['any', (i) => any(i.vip, i.count.is(4)), '${input.vip} or ${input.count} == 4', false],
    ['any of all', (i) => any(all(i.vip, i.urgent), all(i.urgent, i.count.is(3))), '(${input.vip} and ${input.urgent}) or (${input.urgent} and ${input.count} == 3)', true],
    ['plus and times in the order of school', (i) => i.amount.asDecimal().plus(i.rate.times('100')).above('600'), 'decimal(${input.amount}) + ${input.rate} * 100 > 600', true],
    ['brackets where the order of school is not meant', (i) => i.rate.plus('1').times(i.count).is('3.57'), '(${input.rate} + 1) * ${input.count} == 3.57', true],
    ['minus of a minus keeps its brackets', (i) => i.count.minus(i.count.minus(1)).is(1), '${input.count} - (${input.count} - 1) == 1', true],
    ['divided and rounded', (i) => i.count.dividedBy(7).rounded(2).is('0.43'), 'round(${input.count} / 7, 2) == 0.43', true],
    ['rounded to a whole number', (i) => i.rate.times('10').rounded().is('2'), 'round(${input.rate} * 10) == 2', true],
    ['a negative amount', (i) => i.rate.above('-0.5'), '${input.rate} > -0.5', true],
    ['the number without its currency', (i) => i.amount.asDecimal().is(i.rate.asDecimal()), 'decimal(${input.amount}) == decimal(${input.rate})', false],
    ['a text that holds a part', (i) => i.invoiceId.contains('nv-'), 'contains(${input.invoiceId}, "nv-")', true],
    ['begins with', (i) => i.invoiceId.startsWith('inv'), 'starts_with(${input.invoiceId}, "inv")', true],
    ['is right as an IBAN', (i) => i.invoiceId.isRightNumber('iban'), 'is_right_number(${input.invoiceId}, "iban")', false],
    ['ends with', (i) => i.invoiceId.endsWith(i.customer.group), 'ends_with(${input.invoiceId}, ${input.customer.group})', false],
    ['a pattern with a backslash', (i) => i.invoiceId.matches('^inv-\\d+$'), 'matches(${input.invoiceId}, "^inv-\\d+$")', true],
    ['a pattern with a point, a quote and a backslash as itself', (i) => i.invoiceId.matches('^a\\.b"c\\\\d$'), 'matches(${input.invoiceId}, "^a\\.b\\"c\\\\\\\\d$")', false],
    ['small letters without spaces around', (i) => i.customer.group.trimmed().lower().is('gold'), 'lower(trim(${input.customer.group})) == "gold"', true],
    ['the length of a text', (i) => i.invoiceId.length().is(5), 'len(${input.invoiceId}) == 5', true],
    ['the whole number in a text', (i) => i.countText.asInteger().is(42), 'number(${input.countText}) == 42', true],
    ['the exact number in a text', (i) => i.countText.asDecimal().plus('0.5').is('42.5'), 'decimal(${input.countText}) + 0.5 == 42.5', true],
    ['a list that holds a value', (i) => i.tags.contains('vip'), 'contains(${input.tags}, "vip")', true],
    ['the length of a list', (i) => i.lines.length().is(0), 'len(${input.lines}) == 0', true],
    ['the smallest and the largest of a list', (i) => i.amounts.smallest().plus(i.amounts.largest()).is('4'), 'min(${input.amounts}) + max(${input.amounts}) == 4', true],
    ['the smallest of several', (i) => smallest(i.amount, i.rate, '0.05').is('0.05'), 'min(${input.amount}, ${input.rate}, 0.05) == 0.05', true],
    ['the largest of several', (i) => largest(i.count, 10).is(10), 'max(${input.count}, 10) == 10', true],
    ['a day after a fixed day', (i) => i.due.above('2027-01-31'), '${input.due} > 2027-01-31', true],
    ['a moment before a fixed moment', (i) => i.paidAt.below('2027-03-01T10:00:00+01:00'), '${input.paidAt} < 2027-03-01T10:00:00+01:00', false],
    ['days between and today', (i) => daysBetween(i.due, today()).atMost(30), 'days_between(${input.due}, today()) <= 30', true],
    ['minutes between two moments', (i) => minutesBetween(i.paidAt, '2027-03-02T12:00:00Z').above(60), 'minutes_between(${input.paidAt}, 2027-03-02T12:00:00Z) > 60', true],
    ['days between a fixed day and a moment', (i) => daysBetween('2027-02-27', i.paidAt).is(2), 'days_between(2027-02-27, ${input.paidAt}) == 2', true],
    ['a value that may be missing', (i) => i.note.isMissing(), 'is_missing(${input.note})', true],
    ['an object that may be missing', (i) => not(isMissing(i.customer)), 'not is_missing(${input.customer})', true],
    ['asked first, then used', (i) => not(isMissing(i.note)).and(i.note.is('x')), 'not is_missing(${input.note}) and ${input.note} == "x"', false],
    ['the answer of the system', (_, o) => o.status.is('booked').and(o.total.is('10.00')), '${output.status} == "booked" and ${output.total} == 10.00', true],
    ['a quote and a backslash in a text', (i) => i.invoiceId.is("it's a \\ \"test\""), '${input.invoiceId} == "it\'s a \\\\ \\"test\\""', false],
    ['a line end and a tab in a text', (i) => i.invoiceId.is('a\nb\tc\r'), '${input.invoiceId} == "a\\nb\\tc\\r"', false],
    ['Arabic, Chinese and an emoji in a text', (i) => i.invoiceId.is('فاتورة 发票 🧾'), '${input.invoiceId} == "فاتورة 发票 🧾"', false],
  ]
  for (const [name, make, text, value] of cases) {
    test(name, () => {
      expect(written(make)).toEqual({ text, value })
    })
  }

  test('a value without a comparison is an expression that gives a value', () => {
    expect(written((i) => i.amount.times(i.count), 'any')).toEqual({ text: '${input.amount} * ${input.count}', value: '1837.20' })
    expect(written((i) => i.customer.group.lower(), 'any')).toEqual({ text: 'lower(${input.customer.group})', value: 'gold' })
  })

  test('the run has its fields and no other, also those of the person for whom it works', () => {
    const run = runRoot()
    expect(conditionText(run.caseId.is(run.id), 'here')).toBe('${run.caseId} == ${run.id}')
    expect(expressionText(run.startedAt, 'here')).toBe('${run.startedAt}')
    expect(() => (run as never as { nope: unknown }).nope).toThrow('There is no field "nope" in the run. Its fields are: id, caseId, startedAt, person.')
    expect(expressionText(run.person.email, 'here')).toBe('${run.person.email}')
    expect(conditionText(isMissing(run.person.name), 'here')).toBe('is_missing(${run.person.name})')
  })

  test('a text of the format is taken as it is, for who knows the format', () => {
    expect(conditionText('decimal(${input.amount}) > 500 and ${input.country} == "DE"', 'here')).toBe('decimal(${input.amount}) > 500 and ${input.country} == "DE"')
    expect(expressionText('${input.amount}', 'here')).toBe('${input.amount}')
  })
})

describe('a sign of JavaScript in such a function', () => {
  const input = () => root('input', INPUT, 'the input of the action "book-refund"') as ObjectExpr<typeof INPUT>
  const explains = 'A sign of JavaScript (such as >, <, +, - or ==) does not work on a value of the case.'

  test('a comparison sign fails and says what to write, and is not a value that is always true', () => {
    expect(() => (input().amount as never as number) > 500).toThrow(explains)
    expect(() => (input().amount as never as number) > 500).toThrow("Write it with the methods: input.amount.above('500')")
    expect(() => (input().amount as never as number) <= 500).toThrow(ExpressionError)
    expect(() => (input().count as never as number) >= (input().count as never as number)).toThrow(explains)
  })
  test('plus, minus, times and a minus sign fail', () => {
    expect(() => (input().amount as never as number) + 1).toThrow(explains)
    expect(() => (input().amount as never as number) - 1).toThrow(explains)
    expect(() => (input().amount as never as number) * 2).toThrow(explains)
    expect(() => -(input().amount as never as number)).toThrow(explains)
    expect(() => +(input().count as never as number)).toThrow(explains)
    expect(() => (input().invoiceId as never as string) + '-x').toThrow(explains)
  })
  test('two equal signs with a fixed value fail, on a field and on an object', () => {
    expect(() => (input().country as never as string) == 'DE').toThrow(explains)
    expect(() => (input().customer as never as string) == 'x').toThrow(explains)
  })
  test('"if" finds that the condition it looked at is not in the result', () => {
    const make = () =>
      describing(
        () => {
          const i = input()
          if (i.amount.above('500') as unknown) return i.urgent
          return i.vip
        },
        (value) => conditionText(value, 'when'),
      )
    expect(make).toThrow('"${input.amount} > 500" was looked at here and is not part of the result. JavaScript decides "if", "&&", "||", "!" and "? :" at once')
    expect(make).toThrow('such a condition would always count as true')
  })
  test('"&&" finds the side that got lost', () => {
    const and = () => describing(() => { const i = input(); return (i.amount.above('500') as unknown) && i.country.is('DE') }, (value) => conditionText(value, 'when'))
    expect(and).toThrow('"${input.amount} > 500" was looked at here and is not part of the result.')
  })
  test('the right side of "||" is never looked at by JavaScript, so the kit cannot see it: a linter has to (no-unnecessary-condition)', () => {
    const or = describing(() => { const i = input(); return (i.urgent as unknown) || i.vip }, (value) => conditionText(value, 'when'))
    expect(conditionText(or, 'when')).toBe('${input.urgent}')
  })
  test('"? :" finds the condition that got lost', () => {
    const make = () => describing(() => { const i = input(); return (i.vip as unknown) ? i.urgent : i.count.above(1) }, (value) => conditionText(value, 'when'))
    expect(make).toThrow('"${input.vip}" was looked at here and is not part of the result.')
  })
  test('"!" gives false of JavaScript, and that is said', () => {
    const make = () => describing(() => { const i = input(); return !(i.vip as unknown) }, (value) => conditionText(value, 'when'))
    expect(make).toThrow('when got false of JavaScript and not a condition of the case. This happens when "!", "&&", "||" or a comparison sign of JavaScript stands there')
    expect(() => input().urgent.and(!(input().vip as unknown) as never)).toThrow('.and() got false of JavaScript')
  })
  test('a field that was read and not used is said too, and one that is used twice is fine', () => {
    const lost = () => describing(() => { const i = input(); void i.note; return i.vip }, (value) => conditionText(value, 'when'))
    expect(lost).toThrow('"${input.note}" was looked at here and is not part of the result.')
    const twice = describing(() => { const i = input(); const amount = i.amount; return amount.above('1').and(amount.below('9')) }, (value) => conditionText(value, 'when'))
    expect(conditionText(twice, 'when')).toBe('${input.amount} > 1 and ${input.amount} < 9')
  })
  test('a function inside a function is checked for itself and counts for the outer one', () => {
    const outer = describing(
      () => {
        const i = input()
        const inner = describing(() => i.amount.above('5'), (value) => conditionText(value, 'inner'))
        return inner.and(i.vip)
      },
      (value) => conditionText(value, 'outer'),
    )
    expect(conditionText(outer, 'outer')).toBe('${input.amount} > 5 and ${input.vip}')
  })
})

describe('what the types refuse is refused in plain JavaScript too', () => {
  const input = () => root('input', INPUT, 'the input') as never as Record<string, Record<string, (...args: unknown[]) => unknown>>

  test('a method of another kind names both kinds', () => {
    expect(() => input().invoiceId!.above!('500')).toThrow('.above() is for a whole number, a number, a day, a moment, and "invoiceId" of the input is a text.')
    expect(() => input().amount!.contains!('5')).toThrow('.contains() is for a text, a list, and "amount" of the input is a number.')
    expect(() => input().count!.and!(input().vip)).toThrow('.and() is for true or false, and "count" of the input is a whole number.')
    expect(() => input().tags!.lower!()).toThrow('.lower() is for a text, and "tags" of the input is a list.')
  })
  test('a fixed value of the wrong kind names what was given', () => {
    expect(() => input().amount!.above!(499.9)).toThrow("A number with a point is written as a text in quotes, so that no digit is lost: '499.90'. This is the number 499.9.")
    expect(() => input().amount!.above!('5,000')).toThrow("A number is written with digits and a point: '5000.00'. This is the text \"5,000\".")
    expect(() => input().amount!.above!('1e5')).toThrow("A number is written with digits and a point")
    expect(() => input().amount!.above!(Number.NaN)).toThrow('A number with a point is written as a text in quotes')
    expect(() => input().invoiceId!.is!(5)).toThrow('A number cannot stand beside a text. This is the number 5.')
    expect(() => input().urgent!.is!('true')).toThrow('A field that is true or false is compared with true or false, not with a text.')
    expect(() => input().count!.is!(true)).toThrow('true and false can only be compared with a field that is true or false.')
    expect(() => input().due!.above!('31.01.2027')).toThrow("A day is written as year, month and day: '2027-01-31'.")
    expect(() => input().paidAt!.above!('2027-01-31T14:30:00')).toThrow("A moment is written as day, time and time zone: '2027-01-31T14:30:00Z'.")
    expect(() => input().invoiceId!.is!(null)).toThrow('A fixed value in an expression is a text, a number, true or false. This is null.')
    expect(() => input().invoiceId!.is!({ a: 1 })).toThrow('This is an object.')
    expect(() => input().invoiceId!.is!(undefined)).toThrow('This is the undefined undefined.')
  })
  test('a text with the sign of a reference cannot be a fixed text', () => {
    expect(() => input().invoiceId!.is!('${input.amount}')).toThrow('A fixed text in an expression cannot hold "${"')
  })
  test('a field that is not there names the fields that are', () => {
    expect(() => input().amont).toThrow('There is no field "amont" in the input. Its fields are: invoiceId, countText, amount, rate, count, country')
    expect(() => (input().customer as never as Record<string, unknown>).name).toThrow('There is no field "name" in "customer" of the input. Its fields are: group, address.')
    expect(() => (root('input', {}, 'the input of the read "all"') as never as Record<string, unknown>).id).toThrow('There is no field "id" in the input of the read "all". It has no fields.')
  })
  test('what programs ask every object does not count as a field', async () => {
    const i = root('input', INPUT, 'the input') as never as Record<string | symbol, unknown>
    expect(i.then).toBeUndefined()
    expect(i.toJSON).toBeUndefined()
    expect(i[Symbol.iterator]).toBeUndefined()
    expect(await Promise.resolve(i)).toBe(i)
    expect(Object.keys(i)).toEqual(Object.keys(INPUT))
    expect('amount' in i).toBe(true)
    expect('nope' in i).toBe(false)
  })
  test('nothing can be written into a value of the case', () => {
    expect(() => { (root('input', INPUT, 'the input') as never as Record<string, unknown>).amount = '5' }).toThrow('A value of the case cannot be changed here.')
  })
  test('empty calls say what is missing', () => {
    expect(() => (input().vip!.and as () => unknown)()).toThrow('.and() needs at least one other condition.')
    expect(() => (input().country!.oneOf as () => unknown)()).toThrow('.oneOf() needs at least one value to compare with.')
    expect(() => (all as () => unknown)()).toThrow('all() needs at least one condition.')
    expect(() => (any as () => unknown)()).toThrow('any() needs at least one condition.')
    expect(() => (smallest as (a: unknown) => unknown)(input().amount)).toThrow('smallest() compares at least two values')
    expect(() => input().rate!.rounded!(7)).toThrow('.rounded() takes the digits after the point, from 0 to 6.')
    expect(() => input().invoiceId!.matches!(input().country)).toThrow('The pattern of .matches() is a fixed text that is written here.')
    expect(() => not('x' as never)).toThrow("not() needs a condition of the case, such as input.amount.above('500').")
    expect(() => not(input().amount as never)).toThrow('not() needs something that is true or false, and "amount" of the input is not.')
    expect(() => isMissing('x' as never)).toThrow('isMissing() asks about a value of the case')
    expect(() => (input().amount!.plus!('1') as { isMissing(): unknown }).isMissing()).toThrow('Only a value of the case can be missing, and this is "${input.amount} + 1".')
  })
})

describe('a value without a schema', () => {
  const free = () => root('steps.look.output', undefined, 'the output of the step "look"') as never as Record<string, Record<string, (...args: unknown[]) => unknown>> & { is(value: unknown): unknown }

  test('every field can be named, and every method is there', () => {
    expect(conditionText(free().total!.above!(5), 'x')).toBe('${steps.look.output.total} > 5')
    expect(conditionText(free().status!.is!('open'), 'x')).toBe('${steps.look.output.status} == "open"')
    expect(conditionText(free().done!.is!(true), 'x')).toBe('${steps.look.output.done} == true')
    expect(conditionText((free().a as never as Record<string, Record<string, () => unknown>>).b!.isMissing!(), 'x')).toBe('is_missing(${steps.look.output.a.b})')
    expect(templateText(free().name, 'x')).toBe('${steps.look.output.name}')
    expect(templateText(free(), 'x')).toBe('${steps.look.output}')
  })

  test('a field with the name of a method that reshapes is still a field, and called it is the method', () => {
    const names = ['asCsv', 'asDate', 'asJson', 'asMoment', 'asNumberIn', 'asRows', 'asShortRows', 'asShortTable', 'base64Decoded', 'base64Encoded', 'first', 'flattened', 'groupedBy', 'hashed', 'inChunks', 'joined', 'mergedWith', 'monthEnd', 'monthStart', 'pick', 'sharing', 'sorted', 'sortedBy', 'sum', 'sumsBy', 'unique', 'urlDecoded', 'urlEncoded', 'where', 'written', 'writtenAs', 'writtenIn']
    for (const name of names) {
      expect(templateText(free()[name], 'x')).toBe(`\${steps.look.output.${name}}`)
      expect(describing(() => free()[name]!.is!('open'), (value) => conditionText(value, 'x'))).toBeDefined()
      expect(conditionText(free()[name]!.is!('open'), 'x')).toBe(`\${steps.look.output.${name}} == "open"`)
      expect(isExpr(free()[name])).toBe(true)
      expect(passedOn({ [name]: free()[name] }, 'x')).toEqual({ [name]: `\${steps.look.output.${name}}` })
    }
    const call = (name: string, ...args: unknown[]) => {
      const text = (value: unknown) => expressionText(value, 'x')
      return text(describing(() => (free()[name] as never as (...args: unknown[]) => unknown)(...args), text as never) as never)
    }
    expect(call('sum', 'price')).toBe('sum(${steps.look.output}, "price")')
    expect(call('first', 3)).toBe('first(${steps.look.output}, 3)')
    expect(call('written', 'dd.MM.yyyy')).toBe('format_date(${steps.look.output}, "dd.MM.yyyy")')
    // and the methods that were always there stay methods
    expect(typeof free().above).toBe('function')
    expect(isExpr(free().above)).toBe(false)
  })
})

describe('texts and values that are passed on', () => {
  const input = () => root('input', INPUT, 'the input') as ObjectExpr<typeof INPUT>

  test('a value of the case in a text of JavaScript with backticks is its reference', () => {
    const i = input()
    expect(templateText(`Refund ${i.amount} for the invoice ${i.invoiceId} of ${i.customer.address.city}`, 'message')).toBe('Refund ${input.amount} for the invoice ${input.invoiceId} of ${input.customer.address.city}')
    expect(templateText(i.amount, 'message')).toBe('${input.amount}')
    expect(String(i.customer)).toBe('${input.customer}')
    expect(JSON.stringify({ a: i.count })).toBe('{"a":"${input.count}"}')
  })
  test('nothing is calculated inside a text', () => {
    expect(() => `${input().amount.times('2')}`).toThrow('Nothing is calculated inside a text: only a value of the case can stand there, and this is "${input.amount} * 2". Put the calculation into a rule, and use its result.')
    expect(() => templateText(input().amount.above('5'), 'message')).toThrow('Nothing is calculated inside a text')
    expect(() => templateText(5, 'message')).toThrow('message is a text. Values of the case stand in it like this: `Refund for ${input.invoiceId}`.')
  })
  test('fixed values, values of the case, lists and objects are passed on, and what was not said is left out', () => {
    const i = input()
    expect(passedOn({ id: i.invoiceId, amount: '5.00', count: 2, ok: true, none: null, list: [i.count, 'x', { deep: i.customer.group }], left: undefined }, 'with')).toEqual({
      id: '${input.invoiceId}', amount: '5.00', count: 2, ok: true, none: null, list: ['${input.count}', 'x', { deep: '${input.customer.group}' }],
    })
  })
  test('a number with a point, a calculation and a function are refused with their place', () => {
    expect(() => passedOn({ amount: 0.1 }, 'with')).toThrow("with.amount: a number with a point is written as a text in quotes, so that no digit is lost: '0.1'.")
    expect(() => passedOn({ list: [1, 2 ** 60] }, 'with')).toThrow('with.list[1]: a number with a point is written as a text in quotes')
    expect(() => passedOn({ a: input().amount.plus('1') }, 'with')).toThrow('Nothing is calculated inside a text')
    expect(() => passedOn({ a: () => 1 }, 'with')).toThrow('with.a: a function cannot be written into a package.')
    expect(() => passedOn({ a: 5n }, 'with')).toThrow('with.a: a value of the kind bigint cannot be written into a package.')
  })
  test('isExpr tells a value of the case from everything else', () => {
    expect(isExpr(input())).toBe(true)
    expect(isExpr(input().amount)).toBe(true)
    expect(isExpr(input().amount.above('1'))).toBe(true)
    expect([null, undefined, 'x', 5, {}, [], () => 1].map(isExpr)).toEqual([false, false, false, false, false, false, false])
  })
})

describe('the types', () => {
  test('each kind of field gets its own object', () => {
    type Input = ObjectExpr<typeof INPUT>
    const check = (i: Input) => {
      const amount: ExprOf<'decimal'> = i.amount
      const country: ExprOf<ReturnType<typeof oneOf<'DE' | 'AT' | 'FR'>>> = i.country
      // @ts-expect-error a text has no .above()
      i.invoiceId.above('5')
      // @ts-expect-error an amount beside an amount is a text in quotes, not a number of JavaScript
      i.amount.above(500)
      // @ts-expect-error "IT" is not one of the possible values
      i.country.is('IT')
      // @ts-expect-error there is no such field
      void i.amont
      // @ts-expect-error a list has no .lower()
      i.tags.lower()
      // @ts-expect-error a day is compared with a day
      i.due.above(5)
      return [amount, country]
    }
    expect(typeof check).toBe('function')
  })
})
