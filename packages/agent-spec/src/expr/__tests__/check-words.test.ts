/** What a person reads about each mistake of an expression, whole: half of a sentence, or the hint for another case, sends them the wrong way. */
import { expect, test } from 'bun:test'
import { checkExpression } from '../index.ts'
import type { ExprType, ExprTypes } from '../index.ts'

const many = Object.fromEntries(Array.from({ length: 13 }, (_, index) => [`f${String.fromCharCode(97 + index).repeat(6)}`, { type: { kind: 'text' } as ExprType }]))
const types: ExprTypes = {
  input: {
    kind: 'object',
    fields: {
      name: { type: { kind: 'text' } }, isOpen: { type: { kind: 'boolean' } }, count: { type: { kind: 'whole' } }, amount: { type: { kind: 'money', currency: 'EUR' } }, dollars: { type: { kind: 'money', currency: 'USD' } },
      day: { type: { kind: 'date' } }, at: { type: { kind: 'time' } }, lines: { type: { kind: 'list', of: { kind: 'text' } } }, any: { type: { kind: 'unknown' } },
      nothing: { type: { kind: 'object', fields: {} } }, many: { type: { kind: 'object', fields: many } }, twelve: { type: { kind: 'object', fields: Object.fromEntries(Object.entries(many).slice(0, 12)) } },
      rate: { type: { kind: 'decimal' }, optional: true },
    },
  },
  steps: { read: { type: { kind: 'decimal' } } },
}
const NAMES = Object.keys(many)
const words = (text: string, more: Partial<ExprTypes> = {}, options?: Parameters<typeof checkExpression>[2]) => {
  const { errors, warnings } = checkExpression(text, { ...types, ...more }, options)
  return [...errors, ...warnings].map(({ message }) => message)
}

test.each<[string, string]>([
  // an order
  ['"a" < ${input.name}', 'Texts have no order. Compare with "==" or "!=", or write decimal(…) around a text that holds a number.'],
  ['true < ${input.isOpen}', 'True and false have no order. Compare with "==" or "!=".'],
  // numbers
  ['${input.name} + 1', '"+" needs numbers, and this is a text. Texts are not added. Write decimal(…) around a text that holds a number.'],
  ['1 * ${input.name}', '"*" needs numbers, and this is a text. Write decimal(…) around a text that holds a number.'],
  ['${input.day} - 1', '"-" needs numbers, and this is a date. Use days_between(start, end).'],
  ['${input.at} - 1', '"-" needs numbers, and this is a time. Use days_between(start, end), or minutes_between(start, end) for two times.'],
  ['${input.isOpen} - 1', '"-" needs numbers, and this is true or false.'],
  ['-${input.name}', 'A minus sign needs a number, and this is a text.'],
  ['${input.amount} * ${input.amount}', 'An amount cannot be multiplied by an amount.'],
  ['1 / ${input.amount}', 'A number cannot be divided by an amount.'],
  ['${input.count} / 0.0', 'This divides by zero.'],
  // true and false
  ['not ${input.count}', '"not" needs true or false, and this is a whole number. Compare it with something.'],
  ['${input.count} and ${input.isOpen}', '"and" needs true or false, and this is a whole number. Compare it with something.'],
  ['${input.isOpen} or ${input.name}', '"or" needs true or false, and this is a text. Compare it with something.'],
  // functions
  ['length(${input.name})', 'There is no function "length". There are contains, starts_with, ends_with, matches, lower, trim, len, number, decimal, round, min, max, days_between, minutes_between, today, where, sort, first, unique, pick, sum, join, merge, group, group_sum, chunk, flatten, keys, values, share_out, in_parts, date_add, working_days_between, month_start, month_end, format_date, parse_date, is_right_number, hash, base64_encode, base64_decode, url_encode, url_decode, parse_json, parse_csv, to_csv, to_short_table, parse_short_table, format_number, parse_number, write_as, one_of, is_missing.'],
  ['trin(${input.name})', 'There is no function "trin". Did you mean trim?'],
  ['len()', 'Write len(text) or len(list). Nothing stands between its brackets.'],
  ['len(1, 2)', 'Write len(text) or len(list). 2 values stand between its brackets.'],
  ['starts_with("a")', 'Write starts_with(text, part). One value stands between its brackets.'],
  // fields
  ['${input.nothing.x} == 1', '${input.nothing} has no field "x".'],
  ['${input.many.x} == 1', `\${input.many} has no field "x". It has ${NAMES.slice(0, 12).join(', ')} and 1 more.`],
  ['${input.twelve.x} == 1', `\${input.twelve} has no field "x". It has ${NAMES.slice(0, 12).join(', ')}.`],
  ['${input.many.faaaaaab} == 1', '${input.many} has no field "faaaaaab". Did you mean "faaaaaa"?'],
  ['${input.lines.x} == 1', '${input.lines} is a list and has no field "x". Use "each" to look at its items.'],
  ['${input.count.x} == 1', '${input.count} is a whole number and has no field "x".'],
  ['${input.any.x} == 1', '${input.any} is a value without a known type and has no field "x". Describe it in the schema.'],
  // what may be missing
  ['${input.rate} > 1', '${input.rate} may be missing, and then this stops the run. Ask first: "not is_missing(${input.rate}) and …" or "is_missing(${input.rate}) or …".'],
  // steps and other places
  ['${steps.raed.output} > 1', 'No step "raed" is finished before this place. Did you mean "read"?'],
  ['${steps.zzzzzz.output} > 1', 'No step "zzzzzz" is finished before this place.'],
])('%s', (text, message) => expect(words(text)).toEqual([message]))

test('two currencies cannot be added, compared or divided, and it is said once', () => {
  for (const op of ['+', '-', '/', '<', '==']) {
    const [message, ...more] = words(`\${input.amount} ${op} \${input.dollars}`)
    expect([op, more, message]).toEqual([op, [], expect.stringMatching(/EUR.*USD/)])
  }
})

test('the steps of a workflow that is known as a whole', () => {
  const all = { otherSteps: ['late'], withoutResult: { stop: 'end', which: 'choose' } as const }
  expect(words('${steps.late.output} > 1', all)).toEqual(['Step "late" is not always finished before this place. Name it in "after", or use its value in a later step. A step inside "each" or "repeat" is used through the output of that step.'])
  expect(words('${steps.stop.output} > 1', all)).toEqual(['Step "stop" ends the run and has no result that another step could use.'])
  expect(words('${steps.which.output} > 1', all)).toEqual(['Step "which" is a "choose" and has no result of its own. Use the results of the steps in its branches.'])
  expect(words('${steps.raed.output} > 1', all)).toEqual(['There is no step "raed" in this workflow. Did you mean "read"?'])
  expect(words('${run.id} == "a"', { hasNoRun: true })).toEqual(['What the run is called is not known in the call of a business system. Only the input is.'])
})

test('where nothing can be asked, the hint names the condition before it', () => {
  expect(words('${input.rate}', {}, { isInText: true })).toEqual(['${input.rate} may be missing, and then this stops the run. Come here only when it is there: "when: not is_missing(${input.rate})".'])
})

test('a name is guessed for the first ten mistakes, because each is compared with every name', () => {
  const said = words(Array.from({ length: 11 }, () => '${input.nam} == "a"').join(' and '))
  expect(said.map((message) => message.includes('Did you mean "name"?'))).toEqual([...Array.from({ length: 10 }, () => true), false])
})
