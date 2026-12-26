/** What the check says about the conditions of policies, with Cedar. */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { describe, expect, test } from 'bun:test'
import { readPackage } from '../../files/index.ts'
import type { AgentPackage } from '../../schema/index.ts'
import { copy, swap, write, type Change } from '../examples/index.ts'
import { checkPackage } from '../index.ts'
import { bytes, changed, good } from './helpers.ts'

const FILE = 'policies/x.cedar'
/** `POLICY_DOES_NOT_FIT 1:62 The input ... Write ...` for each finding about one more file of policies. */
const about = (text: string, ...more: Change[]) => checkPackage(changed('refund', write(FILE, text), ...more), { cedar }).findings.map(({ code, file, line, column, message, fix }) => `${code}${file === FILE ? '' : ` ${file}`} ${line}:${column} ${message} ${fix}`)
const BOOK = 'principal, action == Action::"book-refund", resource'
/** With one condition, and a field that may be missing. */
const when = (condition: string) => about(`permit (${PAY}) when { ${condition} };`, PAYING)
const PAY = 'principal, action == Action::"pay-back", resource'
const PAYING = copy('ontology/actions/book-refund.yaml', 'ontology/actions/pay-back.yaml', ['id: book-refund', 'id: pay-back'], ['title: Book a refund', 'title: Pay the money back'], ['  required: [invoiceId, amount]\noutput', `    note: { type: string }
    day: { type: string, format: date }
    lines: { type: array, items: { type: string } }
    buyer: { type: object, properties: { vip: { type: boolean }, credit: { type: string, format: decimal } }, required: [vip] }
  required: [invoiceId, amount, buyer]
output`])

describe('what is right has no finding', () => {
  test.each([
    'context.input.amount.lessThan(decimal("5.00"))', 'context.input has note && context.input.note == "x"', 'context.input has day && context.input.day < datetime("2027-02-01")', 'context.input has lines && context.input.lines.contains("a")',
    'context.input.buyer.vip', 'context.input.buyer has credit && context.input.buyer.credit > context.input.buyer.credit || true'.replace(' > ', '.greaterThan(').replace(' ||', ') ||'), 'context has input.note', 'context has person && context.person in Role::"lead"',
    'context.mode == "for_person" && context.area == "finance"', '"as_itself" != context.mode', 'context.time.toTime() < duration("18h")', 'context["input"]["invoiceId"] like "inv-*"', 'principal in Role::"lead"', '["for_person", "x"].contains(context.mode)',
  ])('%s', (condition) => expect(when(condition)).toEqual([]))

  test('in a policy that is about several tools, a field that one of them has', () => {
    expect(about('forbid (principal, action, resource) when { context.input has amount && context.input.amount.greaterThan(decimal("5000.00")) };')).toEqual([])
    expect(about('forbid (principal, action in [Action::"get-refund", Action::"book-refund"], resource is invoice) when { context.input has amount };')).toEqual([])
  })
})

describe('a name that is not there', () => {
  const cases: [condition: string, ...said: string[]][] = [
    ['context.input.amont.lessThan(decimal("1.0"))', 'The input of "pay-back" has no field "amont". Did you mean "amount"? Write "amount" into line 1 of policies/x.cedar.'],
    // Cedar lets the next four pass: they are never true, and that is all
    ['context.input has amont || context.input.buyer.vip', 'The input of "pay-back" has no field "amont". Did you mean "amount"? Write "amount" into line 1 of policies/x.cedar.'],
    ['context has input.amont || context.input.buyer.vip', 'The input of "pay-back" has no field "amont". Did you mean "amount"? Write "amount" into line 1 of policies/x.cedar.'],
    ['context.input.buyer has vipp || context.input.buyer.vip', '"buyer" in the input of "pay-back" has no field "vipp". Did you mean "vip"? Write "vip" into line 1 of policies/x.cedar.'],
    ['context has persn || context.input.buyer.vip', 'A call has no field "persn". Did you mean "person"? Write "person" into line 1 of policies/x.cedar.'],
    ['context.inptu.amount == decimal("1.0")', 'A call has no field "inptu". Did you mean "input"? Write "input" into line 1 of policies/x.cedar.'],
    ['context.input has weather', 'The input of "pay-back" has no field "weather". There are "invoiceId", "amount", "note", "day", "lines" and "buyer". Write the name of a field that is there into line 1 of policies/x.cedar, or take the condition out.'],
    ['context.mode == "as_person" || context.input.buyer.vip', 'There is no mode "as_person", so this is never true. Write "for_person" or "as_itself" into line 1 of policies/x.cedar.'],
    ['"for_agent" != context.mode', 'There is no mode "for_agent", so this is never true. Write "for_person" or "as_itself" into line 1 of policies/x.cedar.'],
    ['principal.team == "x"', 'A policy knows of an agent only its name, not "team". Write principal == Agent::"..." or principal in Role::"..." into line 1 of policies/x.cedar.', 'A policy knows of a workflow only its name', 'A policy knows of a person only the name and the roles'],
    ['resource.total > 3', 'A policy cannot look into the object "invoice". It knows the input of the call, not "total". Compare a field of context.input in line 1 of policies/x.cedar, or let a rule of the workflow decide it.'],
    ['resource is invoce', 'There is no type "invoce". Did you mean "invoice"? A policy knows Agent, Workflow, Person, Role and the objects of the package, with "_" for "-". Write "invoice" into line 1 of policies/x.cedar.'],
    ['action == Action::"book-refnd"', 'There is no action or read "book-refnd" in this package. Did you mean "book-refund"? Write "book-refund" into line 1 of policies/x.cedar.'],
  ]
  test.each(cases.map((one) => [one[0], one.slice(1)] as const))('%s', (condition, said) => {
    const found = when(condition)
    expect(found).toHaveLength(said.length)
    for (const [index, sentence] of said.sort().entries()) expect(found.sort()[index]).toMatch(new RegExp(`^POLICY_DOES_NOT_FIT 1:\\d+ ${RegExp.escape(sentence)}`))
  })

  test('a name that is like no other one: nothing is proposed, whatever Cedar proposes', () => {
    expect(when('resource is warehouse')).toEqual(['POLICY_DOES_NOT_FIT 1:79 There is no type "warehouse". A policy knows Agent, Workflow, Person, Role and the objects of the package, with "_" for "-". Write one of these types into line 1 of policies/x.cedar.'])
    expect(when('action == Action::"send-everything"')).toEqual(['POLICY_DOES_NOT_FIT 1:77 There is no action or read "send-everything" in this package. Write the name of an action or read that is there into line 1 of policies/x.cedar.'])
  })

  test('is said once for a policy, at its place, also behind letters of other languages', () => {
    const text = `// 日本 — für “Ärzte” 😀
permit (${PAY}) when { context.input.amount.lessThan(decimal("1.0")) };
/* */`.replace('\n/* */', '') + `
forbid (${PAY})
when { context.input.buyer.vip && "日本 😀" == context.input.invoiceId &&
  // amont
  context.input has amont && context.input.amont.lessThan(decimal("1.0")) };`
    expect(about(text, PAYING)).toEqual(['POLICY_DOES_NOT_FIT 6:21 The input of "pay-back" has no field "amont". Did you mean "amount"? Write "amount" into line 6 of policies/x.cedar.'])
    // the place of what Cedar says is counted in bytes
    expect(about(text.replaceAll('amont', 'note').replace('has note', 'has day').replaceAll('context.input.note.lessThan(decimal("1.0"))', 'context.input.note == "x"'), PAYING)).toEqual([expect.stringMatching(/^POLICY_FIELD_MAY_BE_MISSING 6:28 "note" may be missing in the input of "pay-back"/)])
  })

  test('that some of its actions have: Cedar says which ones do not', () => {
    expect(about('forbid (principal, action, resource) when { context.input.amount.greaterThan(decimal("5.0")) };')).toEqual([
      'POLICY_DOES_NOT_FIT 1:45 This policy is also about "get-invoice" and "get-refund", and their inputs have no field "amount". Name in the head of the policy which actions it is about, or write "context.input has amount && " in front of it in line 1 of policies/x.cedar.',
    ])
  })
})

describe('what cannot be compared', () => {
  const cases: [condition: string, ...oneOf: string[]][] = [
    ['context.input.amount < 500', 'Amounts are not compared with "<" and ">". Write .lessThan(decimal("5.00")), .lessThanOrEqual, .greaterThan or .greaterThanOrEqual into line 1 of policies/x.cedar.'],
    ['context.input.amount.lessThan(500)', 'Here has to stand an amount such as decimal("5.00"), and it is a whole number. Write an amount such as decimal("5.00") into line 1 of policies/x.cedar.'],
    ['context.input.amount == "5.00"', 'A text and an amount such as decimal("5.00") are never equal. Compare two values of the same kind in line 1 of policies/x.cedar.', 'An amount such as decimal("5.00") and a text are never equal.'],
    ['context.input.amount.lessThan(decimal("500"))', '"500" is no decimal. Correct it in line 1 of policies/x.cedar: valid decimal strings look like `12.34`'],
    ['context.input.amount.lessThan(decimal("5.12345"))', '"5.12345" is no decimal. Correct it in line 1 of policies/x.cedar: at most 4 digits are supported.'],
    ['context.time > datetime("tomorrow")', '"tomorrow" is no datetime. Correct it in line 1 of policies/x.cedar: valid datetime strings'],
    ['context.input == {}', 'A group of fields and a group of fields are never equal.'],
    ['context.input.invoiceId', 'Here has to stand true or false, and it is a text. Write true or false into line 1 of policies/x.cedar.'],
    // without words of ours, Cedar's own
    ['[].isEmpty()', 'Empty set literals are forbidden in policies. Correct line 1 of policies/x.cedar.'],
  ]
  test.each(cases.map((one) => [one[0], one.slice(1)] as const))('%s', (condition, oneOf) => {
    const found = when(condition)
    expect(found).toHaveLength(1)
    expect(oneOf.some((sentence) => found[0]!.replace(/^POLICY_DOES_NOT_FIT 1:\d+ /, '').startsWith(sentence)) || found).toBe(true)
  })
})

describe('what may be missing', () => {
  test.each([
    ['context.input.note == "x"', '"note" may be missing in the input of "pay-back". Then this policy cannot be decided, and the call is refused. Write "context.input has note && " in front of it in line 1 of policies/x.cedar.'],
    ['context.input.buyer.credit.lessThan(decimal("1.0"))', '"buyer.credit" may be missing in the input of "pay-back". Then this policy cannot be decided, and the call is refused. Write "context.input.buyer has credit && " in front of it in line 1 of policies/x.cedar.'],
    ['context.person in Role::"lead"', 'Not every call has a person. Without one this policy cannot be decided, and the call is refused. Write "context has person && " in front of it in line 1 of policies/x.cedar.'],
  ])('%s', (condition, said) => expect(when(condition)).toEqual([expect.stringMatching(new RegExp(`^POLICY_FIELD_MAY_BE_MISSING 1:\\d+ ${RegExp.escape(said)}$`))]))

  test('a field that may be null may be missing', () => {
    const nullable = swap('ontology/actions/book-refund.yaml', 'amount: { type: string, format: decimal, currency: EUR, minimum: "0.01" }', 'amount: { type: string, format: decimal, currency: EUR, nullable: true }')
    expect(checkPackage(changed('refund', write(FILE, `permit (${BOOK}) when { context.input.amount.lessThan(decimal("5.00")) };`), nullable), { cedar }).findings.map(({ code, file }) => `${code} ${file}`)).toContain(`POLICY_FIELD_MAY_BE_MISSING ${FILE}`)
  })
})

describe('what can never fit', () => {
  test.each([
    ['permit (principal == Role::"lead", action, resource);', 'This policy can never fit, so it allows nothing. Nobody is a role: a person is in it. Write "principal in" in place of "principal ==" into line 1 of policies/x.cedar.'],
    [`forbid (${BOOK}) when { false };`, 'This policy can never fit, so it forbids nothing. Compare its conditions and its object with the actions that it names, or take the policy in line 1 of policies/x.cedar out.'],
    ['permit (principal, action == Action::"book-refund", resource is Area);', 'This policy can never fit, so it allows nothing.'],
  ])('%s', (text, said) => expect(about(text)).toEqual([expect.stringContaining(`POLICY_NEVER_FITS 1:1 ${said}`)]))

  test('is found at its place among others', () => {
    expect(about(`permit (${BOOK});\n\n@id("x")\n  forbid (${BOOK}) when { false };`)).toEqual([expect.stringMatching(/^POLICY_NEVER_FITS 4:3 /)])
  })
})

test('a tool that is not there is said once, and nothing that follows from it', () => {
  expect(about('permit (principal, action == Action::"book-refnd", resource) when { context.input.anything == 3 };')).toEqual([expect.stringContaining('UNKNOWN_NAME 1:30 There is no action or read "book-refnd" in this package, so this policy is about nothing.')])
})

test('what Cedar cannot read is found with its place, and the other policies are compared', () => {
  expect(about(`permit (${BOOK}) when { true };
permit (${BOOK}) when { pay(3) };
permit (${BOOK}) when { principal == ?principal };
permit (${BOOK}) when { context.input.amount <> 3 };
permit (${BOOK}) when { context.input.amont == 3 };`)).toEqual([
    'POLICY_UNREADABLE 2:70 This is no policy in Cedar: `pay` is not a valid function. Cedar says: did you mean `ip`. Correct line 2 of policies/x.cedar.',
    expect.stringMatching(/^POLICY_UNREADABLE 3:\d+ This is no policy in Cedar: found template slot \?principal/),
    expect.stringMatching(/^POLICY_UNREADABLE 4:\d+ This is no policy in Cedar: unexpected token `>`/),
    expect.stringMatching(/^POLICY_DOES_NOT_FIT 5:\d+ .*"amont"/),
  ])
})

test('the ids of policies: twice in two files, or one that is the place of another one', () => {
  const twice = '@id("limit")\npermit (principal, action == Action::"get-refund", resource);\n'
  expect(about(twice, write('policies/a.cedar', twice))).toEqual(['POLICY_ID_TWICE 2:1 Another policy in policies/a.cedar is called "limit" too, so the record of a call could not say which one decided. Give the policy in line 2 of policies/x.cedar another @id("...").'])
  expect(about(`@id("x/2")\npermit (${BOOK});\npermit (${BOOK});`)).toEqual([expect.stringMatching(/^POLICY_ID_TWICE 3:1 .*"x\/2"/)])
  expect(about(`@id("Limit")\npermit (${BOOK});\n@id("limit")\npermit (${BOOK});\n@id\npermit (${BOOK});\n@id("")\npermit (${BOOK});\n@note("limit")\npermit (${BOOK});`)).toEqual([])
})

test('an entry that cannot be read is said, and nothing about the policies that name it', () => {
  const broken = checkPackage(changed('refund', write(FILE, `permit (${BOOK}) when { context.input.amont == 3 };\nforbid (principal, action, resource) when { context.input has amount };`), swap('ontology/actions/book-refund.yaml', 'effect: final ', 'effect: finl ')), { cedar })
  expect(broken.findings.map(({ file }) => file)).toEqual(['ontology/actions/book-refund.yaml'])
})

test('without Cedar the heads are read, and nothing is said about the conditions', () => {
  const files = changed('refund', write(FILE, `permit (${BOOK}) when { context.input.amont == 3 };`))
  expect(checkPackage(files).findings).toEqual([])
  expect(checkPackage(files, { cedar: null }).findings).toEqual([])
  expect(checkPackage(files, { cedar }).ok).toBe(false)
})

test('the same files give the same answer', () => {
  const files = changed('refund', write(FILE, 'forbid (principal, action, resource) when { context.input.amount.greaterThan(5) && principal.x && resource.y == context.input.z };'))
  const answers = Array.from({ length: 20 }, () => JSON.stringify(checkPackage(files, { cedar })))
  expect(new Set(answers).size).toBe(1)
  expect(answers[0]!.length).toBeGreaterThan(500)
})

test('500 policies and one of 100 KB are checked in a second', () => {
  const files = new Map(good('refund'))
  files.set('policies/many.cedar', bytes(Array.from({ length: 500 }, (_, i) => `permit (principal in Role::"r-${i}", action == Action::"book-refund", resource) when { context.input.amount.lessThan(decimal("${i}.0")) };`).join('\n')))
  files.set('policies/long.cedar', bytes(`permit (${BOOK}) when { [${Array.from({ length: 9_000 }, (_, i) => `"c-${100_000 + i}"`).join(', ')}].contains(context.input.invoiceId) };`))
  const started = performance.now()
  expect(checkPackage(files, { cedar }).findings).toEqual([])
  const ms = performance.now() - started
  console.log(`501 policies: ${ms.toFixed(0)} ms`)
  expect(ms).toBeLessThan(1_500)
})

test('the good packages have no finding', () => {
  for (const name of ['smallest', 'refund', 'complaints', 'credit', 'everything'] as const) expect([name, checkPackage(good(name), { cedar }).findings.filter(({ code }) => code.startsWith('POLICY') || code === 'TOOL_NAME_TWICE')]).toEqual([name, []])
  const model: AgentPackage = readPackage(good('refund')).package.model as AgentPackage
  expect(Object.keys(model.policies)).toEqual(['refund'])
})
