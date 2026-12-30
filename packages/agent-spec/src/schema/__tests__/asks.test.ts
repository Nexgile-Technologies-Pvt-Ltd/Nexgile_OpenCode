import { describe, expect, test } from 'bun:test'
import { ApprovalSchema, askShape, ENOUGH_OUTPUT, formShape, PACKAGE_LIMITS as L, StepSchema, TestSchema } from '../index.ts'
import { long } from './examples.ts'
import { onlyProblem, places, valid } from './helpers.ts'

const mail = { texts: { en: { subject: 'Our offer', text: 'Please look at it.' } } }
const outside = { people: [{ email: '${input.contact}' }] }
const ask = (change: object) => ({ kind: 'ask', id: 'ask', title: 'Ask', to: 'role:sales', question: 'All right?', form: [{ id: 'answer', label: 'Answer', kind: 'choice', options: [{ value: 'yes', label: 'Yes' }] }, { id: 'note', label: 'Note', kind: 'text' }], deadline: '48h', ...change })
const approval = (change: object) => ({ when: 'always', by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head', ...change })
const written = (words: object) => ({ mail: { texts: { en: { ...mail.texts.en, ...words } } } })

describe.each([['a question', StepSchema, ask], ['an approval', ApprovalSchema, approval]] as const)('%s with words of its own, and people outside', (_, schema, one) => {
  test('nothing of it, a mail alone, and both together are valid', () => {
    for (const change of [{}, { mail }, { mail, outside }]) valid(schema, one(change))
  })

  test('somebody outside gets an email, so there has to be one', () => {
    expect(onlyProblem(schema, one({ outside }), 'outside')).toContain('Add "mail" with a subject and a text')
  })

  test('a mail has a language, a subject and a text', () => {
    expect(onlyProblem(schema, one({ mail: { texts: {} } }), 'mail.texts')).toContain('in one language at least')
    expect(places(schema, one({ mail: { texts: { en: { subject: 'Our offer' } } } }))).toEqual(['mail.texts.en.text missing'])
    expect(places(schema, one({ mail: { texts: { de: { text: 'Bitte ansehen.' } } } }))).toEqual(['mail.texts.de.subject missing'])
    expect(places(schema, one({ mail: { texts: { ...mail.texts, fr: mail.texts.en } } }))).toEqual(['mail.texts.fr unknown_field'])
  })

  test('the subject is one line, and as long as a title', () => {
    valid(schema, one(written({ subject: long(L.title) })))
    expect(places(schema, one(written({ subject: long(L.title + 1) })))).toEqual(['mail.texts.en.subject wrong_value'])
    expect(places(schema, one(written({ subject: 'Our offer\nBcc: all@acme.test' })))).toHaveLength(1)
  })

  test('each kind of value is named once', () => {
    valid(schema, one({ mail: { ...mail, allow: ['amount', 'person', 'text'] } }))
    expect(onlyProblem(schema, one({ mail: { ...mail, allow: ['amount', 'amount'] } }), 'mail.allow')).toContain('twice')
    expect(places(schema, one({ mail: { ...mail, allow: [] } }))).toHaveLength(1)
    expect(places(schema, one({ mail: { ...mail, allow: ['everything'] } }))).toHaveLength(1)
  })

  test(`${L.outsidePeople} people and ${L.outsideFiles} files are possible, one more is not`, () => {
    const many = (people: number, files: number) => one({ mail, outside: { people: Array.from({ length: people }, () => outside.people[0]), files: Array.from({ length: files }, () => '${input.offer}') } })
    valid(schema, many(L.outsidePeople, L.outsideFiles))
    expect(places(schema, many(L.outsidePeople + 1, 1))).toEqual(['outside.people too_large'])
    expect(places(schema, many(1, L.outsideFiles + 1))).toEqual(['outside.files too_large'])
    expect(places(schema, many(0, 1))).toHaveLength(1)
  })
})

describe.each([['a question', StepSchema, ask], ['an approval', ApprovalSchema, approval]] as const)('%s with a rule how many have to say yes', (_, schema, one) => {
  const people = (count: number, more: object = {}) => Array.from({ length: count }, (__, index) => ({ email: `one-${index}@supplier.test`, ...more }))
  const rule = (change: object, count = 8) => one({ mail, outside: { people: people(count), ...change } })

  test('is one, a number, all, or one of each group', () => {
    for (const enough of ['one', 'all', 1, 3, 8]) valid(schema, rule({ enough }))
    valid(schema, rule({ enough: 'each_group', people: people(3, { group: 'Purchasing' }) }))
    for (const enough of [0, 1.5, '3', 'two', null]) expect(places(schema, rule({ enough }))).toHaveLength(1)
  })

  test('can be reached', () => {
    expect(onlyProblem(schema, rule({ enough: 9 }), 'outside.enough')).toContain('9 have to say yes, and only 8 are asked')
    expect(onlyProblem(schema, rule({ enough: 'each_group', people: [...people(1, { group: 'Quality' }), ...people(1)] }), 'outside.people[1]')).toContain('has no "group"')
    // a group can stand there without the rule: people read it on the page of the question
    valid(schema, rule({ people: people(2, { group: 'Quality' }) }))
  })

  test('has a reminder, then an end, and then the deadline', () => {
    valid(schema, rule({ remind: '24h', end: '47h' }))
    valid(schema, rule({ end: '48h' }))
    expect(onlyProblem(schema, rule({ remind: '24h', end: '24h' }), 'outside.remind')).toContain('before the end')
    expect(onlyProblem(schema, rule({ end: '49h' }), 'outside.end')).toContain('longer than the deadline')
    expect(onlyProblem(schema, rule({ remind: '3d' }), 'outside.remind')).toContain('longer than the deadline')
    expect(places(schema, rule({ remind: '10s' }))).toEqual(['outside.remind wrong_value'])
  })

  test(`an email says up to ${L.mailFacts} facts, and what stands on its button`, () => {
    const facts = (count: number) => Array.from({ length: count }, () => ({ label: 'Price', value: '${input.offer}' }))
    valid(schema, one(written({ facts: facts(L.mailFacts), button: 'Yes, it is right', no: 'No, something is wrong' })))
    expect(places(schema, one(written({ facts: facts(L.mailFacts + 1) })))).toEqual(['mail.texts.en.facts too_large'])
    expect(onlyProblem(schema, one(written({ button: 'Yes, ${input.offer}' })), 'mail.texts.en.button')).toContain('No value can stand here')
    expect(places(schema, one(written({ facts: [{ label: '${input.offer}', value: 'x' }] })))).toHaveLength(1)
  })

  test('a design has a name', () => {
    valid(schema, one({ mail: { ...mail, design: 'suppliers' } }))
    expect(places(schema, one({ mail: { ...mail, design: 'Our design' } }))).toEqual(['mail.design wrong_value'])
  })
})

test('a question says which choice is a yes', () => {
  const rule = (change: object, form: object[] = []) => ask({ mail, outside: { people: [outside.people[0], outside.people[0]], enough: 'all', ...change }, ...(form.length > 0 && { form }) })
  valid(StepSchema, rule({ yes: { field: 'answer', is: 'yes' } }))
  expect(onlyProblem(StepSchema, rule({ yes: { field: 'answer', is: 'maybe' } }), 'outside.yes.is')).toContain('no choice "maybe"')
  expect(onlyProblem(StepSchema, rule({ yes: { field: 'note', is: 'yes' } }), 'outside.yes.field')).toContain('has no choices')
  expect(onlyProblem(StepSchema, rule({ yes: { field: 'other', is: 'yes' } }), 'outside.yes.field')).toContain('no field "other"')
  expect(onlyProblem(StepSchema, rule({ enough: undefined, yes: { field: 'answer', is: 'yes' } }), 'outside.yes')).toContain('Without "enough"')
  // an approval has only yes and no
  expect(places(ApprovalSchema, approval({ mail, outside: { ...outside, enough: 'one', yes: { field: 'answer', is: 'yes' } } }))).toEqual(['outside.yes unknown_field'])
  // and the output has fields of its own
  for (const id of ENOUGH_OUTPUT) {
    const field = { id, label: 'Other', kind: 'text' }
    expect(onlyProblem(StepSchema, rule({}, [field]), 'form[0].id')).toContain(`a field "${id}" of its own`)
    valid(StepSchema, rule({ enough: undefined }, [field]))
  }
})

test('the output of a question has the rule and every answer, only where there is a rule', () => {
  const form = [{ id: 'answer', label: 'Answer', kind: 'text', required: true }] as const
  expect(askShape({ form })).toEqual(formShape(form))
  // no answer is named as a yes, so the last one can be a no without the form
  expect(askShape({ form, outside: { enough: 'all' } }).required).toEqual(['reached', 'answers'])
  expect(askShape({ form, outside: { enough: 'all', yes: { field: 'answer', is: 'yes' } } })).toMatchObject({ required: ['answer', 'reached', 'answers'], properties: { reached: { type: 'boolean' }, answers: { type: 'array', items: { required: ['yes', 'at'], properties: { answer: formShape(form) } } } } })
})

test('the words of the form name a field and a choice that is there', () => {
  const fields = (words: object) => ask({ mail: { texts: { en: { ...mail.texts.en, fields: words } } } })
  valid(StepSchema, fields({ answer: { label: 'Your answer', options: { yes: 'Yes, please' } }, note: { help: 'Such as another day.' } }))
  expect(places(StepSchema, fields({ other: { label: 'Other' } }))).toHaveLength(1)
  expect(places(StepSchema, fields({ answer: { options: { maybe: 'Maybe' } } }))).toHaveLength(1)
  expect(places(StepSchema, fields({ note: { options: { yes: 'Yes' } } }))).toHaveLength(1)
  // an approval has no form
  expect(places(ApprovalSchema, approval(written({ fields: { answer: { label: 'Your answer' } } })))).toEqual(['mail.texts.en.fields unknown_field'])
})

test('who answers in a test is a role, or somebody outside', () => {
  const answered = (by: string) => ({ id: 'one', title: 'One', workflow: 'offer', input: {}, answers: [{ step: 'ask', by, answer: 'yes' }], expect: { state: 'done' } })
  valid(TestSchema, answered('outside'))
  valid(TestSchema, answered('role:sales'))
  expect(onlyProblem(TestSchema, answered('sales'), 'answers[0].by')).toContain('or "outside"')
})
