/** The person for whom a run works, in the calls and in the fields of actions, in steps and in a chat (FIN-7, docs/agents/package-format.md). */
import { describe, expect, test } from 'bun:test'
import { personNeedOf, toolNeedsPerson } from '../../changes/index.ts'
import { readPackage } from '../../files/index.ts'
import { referencesFor } from '../../forms/index.ts'
import { makeTests } from '../../make-tests/index.ts'
import { type AgentPackage, checkData, jsonSchemaOf, personFieldsOf, personIn, withoutPerson } from '../../schema/index.ts'
import { swap, write, type Change } from '../examples/index.ts'
import { changed, codes, found } from './helpers.ts'

const NOTE = 'ontology/actions/write-note.yaml'
const FLOW = 'workflows/credit.yaml'
const READ = 'ontology/reads/find-orders.yaml'
/** The note says who wants it. Its key and its check do not need them. */
const asField = (field = '{ type: string, title: For, from_person: email }', required = ', asked_by'): Change[] => [
  swap(NOTE, 'body: { note: "${input.note}" }', 'body: { note: "${input.note}", by: "${input.asked_by}" }'),
  swap(NOTE, '    note: { type: string, minLength: 1, maxLength: 1000 }\n', `    note: { type: string, minLength: 1, maxLength: 1000 }\n    asked_by: ${field}\n`),
  swap(NOTE, 'required: [customerId, note]', `required: [customerId, note${required}]`),
]
const inCall = (text = '${run.person.email}'): Change => swap(NOTE, 'body: { note: "${input.note}" }', `body: { note: "\${input.note}", by: "${text}" }`)
const BY_HAND = '  - { id: by-hand, kind: manual }\n'
const byProgram = swap(FLOW, BY_HAND, '  - { id: shop, kind: api }\n')
/** A step that writes the note itself, with these values. */
const step = (given: string): Change[] => [
  swap(FLOW, '  - id: who\n', `  - { id: note, title: Write a note, kind: action, action: write-note, with: ${given}, on_failure: continue }\n\n  - id: who\n`),
  write('policies/notes.cedar', 'permit (principal == Workflow::"credit", action == Action::"write-note", resource);\n'),
]
const modelOf = (...changes: Change[]) => readPackage(changed('credit', ...changes)).package.model as AgentPackage

describe('where the person is known', () => {
  test('in the call of an action and of a read, in a step, in a rule: nothing is wrong, and no value is missing in a call', () => {
    expect(codes('credit', inCall())).toEqual([])
    expect(codes('credit', inCall('${run.person.name} (${run.person.id})'))).toEqual([])
    expect(codes('credit', swap(READ, 'path: "/customers/{customerId}/orders"', 'path: "/customers/{customerId}/orders", query: { for: "${run.person.email}" }'))).toEqual([])
  })
  test('in a step a person can be missing, and it says so', () => {
    const [finding, ...others] = found('credit', ...step('{ customerId: "${input.customerId}", note: "${run.person.name}" }'))
    expect(others).toEqual([])
    expect(finding).toMatchObject({ code: 'may_be_missing', severity: 'warning', file: FLOW })
    expect(finding!.message).toContain('${run.person.name}')
    expect(finding!.fix).toContain('or let only people start the workflow, each in their own name')
  })
  test('another word than the three is an error that names them', () => {
    const [finding] = found('credit', inCall('${run.person.phone}'))
    expect(finding).toMatchObject({ severity: 'error', file: NOTE })
    expect(finding!.message).toContain('${run.person.email}')
  })
  test('the key of a case is made before the run is there', () => {
    const [finding] = found('credit', swap(FLOW, 'key: "${input.requestId}"', 'key: "${run.person.id}"'))
    expect(finding).toMatchObject({ code: 'unknown_reference', file: FLOW, message: 'For whom the run works is not known yet here. This is made before the run is there.' })
  })
  test('a form offers it where it can stand, and not where nobody is known yet', () => {
    const offered = (file: string, path: (string | number)[]) => referencesFor(changed('credit'), file, path).map(({ name }) => name).filter((name) => name.startsWith('run.person'))
    const all = ['run.person.email', 'run.person.name', 'run.person.id']
    expect(offered(NOTE, ['call', 'body', 'note'])).toEqual(all)
    expect(offered(FLOW, ['steps', 0, 'with', 'customerId'])).toEqual(all)
    expect(offered(FLOW, ['case', 'key'])).toEqual([])
  })
})

describe('a field that is the person', () => {
  test('nobody has to give it, and nothing is wrong', () => {
    expect(codes('credit', ...asField())).toEqual([])
    expect(codes('credit', ...asField(), ...step('{ customerId: "${input.customerId}", note: "By hand" }'))).toEqual([])
  })
  test('a step that gives it is told that the Runtime does', () => {
    const [finding, ...others] = found('credit', ...asField(), ...step('{ customerId: "${input.customerId}", note: "By hand", asked_by: "hans.fremd@example.test" }'))
    expect(others).toEqual([])
    expect(finding).toMatchObject({ code: 'unknown_field', severity: 'error', file: FLOW })
    expect(finding!.message).toBe('The Runtime writes "asked_by" by itself: it is the email address of the person for whom the run works ("from_person").')
  })
  test('a test of the action alone does not give it either, and may expect it', () => {
    const testOf = (input: string, only = '') => write('tests/note.yaml', `id: note\ntitle: A note\naction: write-note\nperson: { account: mia.member, name: Mia Member, email: mia.member@example.test }\ninput: ${input}\nexpect: { state: done, actions: [{ action: write-note, times: 1${only} }] }\n`)
    expect(codes('credit', ...asField(), testOf('{ customerId: c-1, note: a }', ', with: { asked_by: mia.member@example.test }'))).toEqual([])
    expect(found('credit', ...asField(), testOf('{ customerId: c-1, note: a, asked_by: b@example.test }')).map(({ message }) => message)).toEqual([expect.stringContaining('The Runtime writes "asked_by" by itself')])
  })
  test.each([
    ['a list of choices', '{ type: string, from_person: email, enum: [a, b] }', 'there is nothing to choose'],
    ['a format that no name has', '{ type: string, from_person: name, format: date }', 'that is no "date"'],
    ['the format of an address for a name', '{ type: string, from_person: name, format: email }', 'that is no "email"'],
    ['something else of the person', '{ type: string, from_person: phone }', 'email'],
  ])('%s does not go with it', (_, field, says) => {
    expect(found('credit', ...asField(field)).map(({ message }) => message).join(' ')).toContain(says)
  })
  test('it stands right in the input of an action, and nowhere else', () => {
    const inRead = found('credit', swap(READ, 'customerId: { type: string,', 'customerId: { type: string, from_person: id,'))
    expect(inRead[0]).toMatchObject({ severity: 'error', file: READ, code: 'unknown_field' })
    const deeper = found('credit', ...asField('{ type: object, properties: { who: { type: string, from_person: id } } }', ''))
    expect(deeper.some(({ message }) => message.includes('from_person'))).toBe(true)
  })
  test('a key of the person alone is the same for everything that they want', () => {
    const key = (parts: string) => swap(NOTE, 'key: ["${run.caseId}", "${input.customerId}"]', `key: ${parts}`)
    expect(codes('credit', ...asField(), key('["${input.asked_by}"]'))).toEqual([`KEY_NOT_UNIQUE ${NOTE} key`])
    expect(codes('credit', key('["${run.person.id}"]'))).toEqual([`KEY_NOT_UNIQUE ${NOTE} key`])
    expect(codes('credit', ...asField(), key('["${input.asked_by}", "${input.customerId}"]'))).toEqual([])
  })
})

describe('a run that works for nobody', () => {
  test('a start by a program is told, with the action that needs the person', () => {
    for (const changes of [[inCall()], asField()]) {
      const [finding, ...others] = found('credit', ...changes, byProgram)
      expect(others).toEqual([])
      expect(finding).toMatchObject({ code: 'START_WITHOUT_PERSON', severity: 'warning', message: expect.stringContaining('tells in "write-note" for whom it works. The start "shop" comes from a program and names nobody') })
      expect(finding!.fix).toContain('or give "write-note" the person in a field of the input, where the start knows them.')
    }
  })
  test('a field that is not required can be left out, so nobody is needed', () => {
    expect(codes('credit', ...asField(undefined, ''), byProgram)).toEqual([])
  })
  test('what a workflow and a tool of the open door need', () => {
    const model = modelOf(...asField())
    const { title } = model.actions['write-note']!
    expect(personNeedOf(model, 'credit')).toEqual({ connections: [], limits: [], named: [{ id: 'write-note', title }] })
    expect([toolNeedsPerson(model, { kind: 'action', id: 'write-note' }), toolNeedsPerson(modelOf(), { kind: 'action', id: 'write-note' }), toolNeedsPerson(modelOf(...asField(undefined, '')), { kind: 'action', id: 'write-note' })]).toEqual([true, false, false])
    const reads = modelOf(swap(READ, 'path: "/customers/{customerId}/orders"', 'path: "/customers/{customerId}/orders", query: { for: "${run.person.id}" }'))
    expect(personNeedOf(reads, 'credit')!.named!.map(({ id }) => id)).toEqual(['find-orders'])
    expect(toolNeedsPerson(reads, { kind: 'read', id: 'find-orders' })).toBe(true)
  })
})

describe('what others see of the field', () => {
  const { input } = modelOf(...asField()).actions['write-note']!
  test('a model does not see it, and without such a field the input is the same object', () => {
    expect(personFieldsOf(input)).toEqual([['asked_by', 'email']])
    expect(jsonSchemaOf(withoutPerson(input))).toEqual(jsonSchemaOf(modelOf().actions['write-note']!.input))
    const plain = modelOf().actions['write-note']!.input
    expect(withoutPerson(plain)).toBe(plain)
    expect(checkData(withoutPerson(input), { customerId: 'c-1', note: 'a', asked_by: 'x' }).map(({ code }) => code)).toEqual(['unknown_field'])
  })
  test('a form of an editor says it in plain JSON Schema, without our word', () => {
    expect(JSON.stringify(jsonSchemaOf(input))).not.toContain('from_person')
  })
  test('what a call says of the person', () => {
    expect(personIn({ a: ['x ${run.person.email}', { b: '${ run.person.id }' }], c: '${run.id} ${input.person}' })).toEqual(['email', 'id'])
    expect(personIn('${run.person.phone}')).toEqual([])
  })
})

test('the made cases of such an action name a made-up person, and give no value for the field', async () => {
  const [made] = await makeTests(modelOf(...asField()), { only: ['action:write-note'] })
  expect(made!.tests.length).toBeGreaterThan(2)
  for (const one of made!.tests) {
    expect(one.person).toEqual({ account: 'somebody', name: 'Somebody in a test', email: 'somebody@example.test' })
    expect(Object.keys(one.input)).not.toContain('asked_by')
  }
  // one input is refused because of itself, and not because somebody is missing
  expect(made!.tests.every(({ description = '' }) => !description.includes('asked_by'))).toBe(true)
  const [plain] = await makeTests(modelOf(), { only: ['action:write-note'] })
  expect(plain!.tests.every(({ person }) => person === undefined)).toBe(true)
})
