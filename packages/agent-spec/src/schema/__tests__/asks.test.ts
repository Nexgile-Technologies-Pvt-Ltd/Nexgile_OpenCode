import { describe, expect, test } from 'bun:test'
import { ApprovalSchema, PACKAGE_LIMITS as L, StepSchema, TestSchema } from '../index.ts'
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
