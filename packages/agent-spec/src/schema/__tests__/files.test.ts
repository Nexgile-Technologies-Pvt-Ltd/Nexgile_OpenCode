import { describe, expect, test } from 'bun:test'
import { ConnectionsSchema, FormSchema, ManifestSchema, ModelsSchema, PACKAGE_LIMITS as L, PolicySchema, SkillSchema, TestSchema, testedBy, checkData, formDetails, formShape } from '../index.ts'
import { long } from './examples.ts'
import { onlyProblem, places, valid, without } from './helpers.ts'

describe('agent-package.yaml', () => {
  const manifest = { format: 'nexgile.agents/v1', name: 'refund', version: '1.0.0', title: 'Refund', description: 'Refunds.', owner: 'role:a' }
  test('all six fields are needed', () => {
    valid(ManifestSchema, manifest)
    for (const field of Object.keys(manifest) as (keyof typeof manifest)[]) expect(places(ManifestSchema, without(manifest, field))).toEqual([`${field} missing`])
    expect(places(ManifestSchema, { ...manifest, format: 'nexgile.agents/v2' })).toEqual(['format wrong_value'])
  })

  test('versions', () => {
    for (const version of ['0.0.1', '1.10.0', '2.0.0-draft.1']) valid(ManifestSchema, { ...manifest, version })
    for (const version of ['1', '1.0', '01.0.0', 'v1.0.0', '1.0.0+build', '1.0.0-', '1.0.0.0']) expect(places(ManifestSchema, { ...manifest, version })).toEqual(['version wrong_value'])
    // YAML reads `version: 1.1` as a number.
    expect(onlyProblem(ManifestSchema, { ...manifest, version: 1.1 }, 'version')).toContain('"1.1.0"')
    expect(onlyProblem(ManifestSchema, { ...manifest, version: 2 }, 'version')).toContain('"2.0.0"')
  })
})

describe('connections.yaml and models.yaml', () => {
  test('no address and no secret', () => {
    const connection = (change: object) => ({ connections: { ledgerly: { kind: 'http', access: 'itself', ...change } } })
    valid(ConnectionsSchema, connection({}))
    for (const field of ['url', 'address', 'host']) expect(onlyProblem(ConnectionsSchema, connection({ [field]: 'x' }), `connections.ledgerly.${field}`)).toContain('settings of the area')
    for (const field of ['password', 'token', 'api_key', 'secret']) expect(onlyProblem(ConnectionsSchema, connection({ [field]: 'x' }), `connections.ledgerly.${field}`)).toContain('never stands in a package')
    expect(places(ConnectionsSchema, { connections: { ledgerly: { kind: 'http' } } })).toEqual(['connections.ledgerly.access missing'])
    expect(places(ConnectionsSchema, connection({ kind: 'ftp' }))).toEqual(['connections.ledgerly.kind wrong_value'])
    valid(ConnectionsSchema, { connections: {} })
  })

  test('how many', () => {
    const connections = (count: number) => ({ connections: Object.fromEntries(Array.from({ length: count }, (_, index) => [`c-${index}`, { kind: 'http', access: 'itself' }])) })
    valid(ConnectionsSchema, connections(L.connections))
    expect(places(ConnectionsSchema, connections(L.connections + 1))).toEqual(['connections wrong_value'])
    const models = (count: number) => ({ models: Object.fromEntries(Array.from({ length: count }, (_, index) => [`m-${index}`, {}])) })
    valid(ModelsSchema, models(L.models))
    expect(places(ModelsSchema, models(L.models + 1))).toEqual(['models wrong_value'])
  })

  test('a reserve is another model of the same file', () => {
    valid(ModelsSchema, { models: { main: { reserve: 'small' }, small: {} } })
    expect(onlyProblem(ModelsSchema, { models: { main: { reserve: 'main' } } }, 'models.main.reserve')).toContain('its own reserve')
    expect(onlyProblem(ModelsSchema, { models: { main: { reserve: 'smal' }, small: {} } }, 'models.main.reserve')).toContain('no model "smal"')
  })
})

test('policies and skills have a maximum and are not empty', () => {
  valid(PolicySchema, long(L.policyText))
  expect(places(PolicySchema, long(L.policyText + 1))).toEqual([' wrong_value'])
  expect(places(PolicySchema, ' \n')).toEqual([' wrong_value'])
  const skill = { name: 'a', description: 'A', body: long(L.skillText) }
  valid(SkillSchema, skill)
  expect(places(SkillSchema, { ...skill, body: long(L.skillText + 1) })).toEqual(['body wrong_value'])
  expect(places(SkillSchema, { ...skill, body: '' })).toEqual(['body wrong_value'])
  expect(places(SkillSchema, { ...skill, version: 1 })).toEqual(['version unknown_field'])
})

describe('a form', () => {
  const field = (change: object) => [{ id: 'a', label: 'A', kind: 'text', ...change }]
  test('its kinds and their limits', () => {
    valid(FormSchema, field({}))
    valid(FormSchema, Array.from({ length: L.formFields }, (_, index) => ({ id: `f${index}`, label: 'F', kind: 'text' })))
    expect(places(FormSchema, Array.from({ length: L.formFields + 1 }, (_, index) => ({ id: `f${index}`, label: 'F', kind: 'text' })))).toEqual([' too_large'])
    expect(places(FormSchema, [])).toEqual([' wrong_value'])
    expect(places(FormSchema, [...field({}), ...field({})])).toEqual(['[1].id wrong_value'])
    expect(places(FormSchema, field({ id: 'new-amount' }))).toEqual(['[0].id wrong_value'])
    expect(onlyProblem(FormSchema, field({ kind: 'number', min: 0.5 }), '[0].min')).toContain('Write "0.50"')
    expect(places(FormSchema, field({ kind: 'number', min: '10', max: '9' }))).toEqual(['[0].min wrong_value'])
    expect(places(FormSchema, field({ kind: 'number', min: 'abc', max: '9' }))).toEqual(['[0].min wrong_value'])
    expect(places(FormSchema, field({ kind: 'date', min: '2027-02-01', max: '2027-01-01' }))).toEqual(['[0].min wrong_value'])
    expect(places(FormSchema, field({ kind: 'choice', options: [{ value: 'x', label: 'X' }, { value: 'x', label: 'Y' }] }))).toEqual(['[0].options[1].value wrong_value'])
    expect(places(FormSchema, field({ kind: 'choice' }))).toEqual(['[0].options missing'])
    expect(places(FormSchema, field({ kind: 'file', types: ['pdf'] }))).toEqual(['[0].types[0] wrong_value'])
    expect(places(FormSchema, field({ kind: 'email' }))).toEqual(['[0].kind wrong_value'])
  })

  test('the shape of its answers', () => {
    const shape = formShape([
      { id: 'what', label: 'What', kind: 'choice', required: true, options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] },
      { id: 'amount', label: 'Amount', kind: 'number', min: '0', max: '300' },
      { id: 'day', label: 'Day', kind: 'date' },
      { id: 'words', label: 'Words', kind: 'text', max_length: 5 },
      { id: 'proof', label: 'Proof', kind: 'file' },
    ])
    expect(checkData(shape, { what: 'yes', amount: '0.1', day: '2028-02-29', words: 'five!', proof: 'file-1' })).toEqual([])
    expect(shape.properties).toMatchObject({ what: { title: 'What', enum: ['yes', 'no'] }, amount: { title: 'Amount', maximum: '300' }, words: { title: 'Words' } })
    expect(checkData(shape, { amount: '300.01', day: '2027-02-29', words: 'six...' }).map((problem) => problem.path[0])).toEqual(['what', 'amount', 'day', 'words'])
  })

  test('what the shape cannot say: the words of a choice, the possible days, and which files', () => {
    const fields = FormSchema.parse([
      { id: 'what', label: 'What', help: 'Ask the customer.', kind: 'choice', options: [{ value: 'y', label: 'Yes, all of it' }, { value: 'constructor', label: 'No' }] },
      { id: 'day', label: 'Day', kind: 'date', min: '2027-01-01', max: '2027-01-31' },
      { id: 'later', label: 'Later', kind: 'date' },
      { id: 'amount', label: 'Amount', kind: 'number', min: '0' },
      { id: 'words', label: 'Words', kind: 'text' },
      { id: 'proof', label: 'Proof', kind: 'file', types: ['image/*'], max_bytes: 1000 },
    ])
    expect(formDetails(fields)).toEqual({ what: { options: { y: 'Yes, all of it', constructor: 'No' } }, day: { min: '2027-01-01', max: '2027-01-31' }, proof: { types: ['image/*'], maxBytes: 1000 } })
    expect(formShape(fields).properties.what).toEqual({ type: 'string', enum: ['y', 'constructor'], title: 'What', description: 'Ask the customer.' })
  })
})

describe('a test', () => {
  const one = { id: 'a', title: 'A', workflow: 'refund', input: {}, expect: { result: 'booked' } }
  test('it expects something, and tests one thing', () => {
    valid(TestSchema, one)
    expect(onlyProblem(TestSchema, { ...one, expect: {} }, 'expect')).toContain('at least one thing')
    expect(places(TestSchema, { ...one, expect: { other_changes: [{ connection: 'a', place: 'b', reason: 'c' }] } })).toEqual(['expect wrong_value'])
    expect(places(TestSchema, without(one, 'workflow'))).toEqual([' wrong_value'])
    expect(places(TestSchema, { ...one, agent: 'a' })).toEqual([' wrong_value'])
    for (const kind of ['agent', 'rule', 'action'] as const) {
      const alone = { ...without(one, 'workflow'), [kind]: 'a' }
      valid(TestSchema, alone)
      expect(testedBy(alone)).toEqual({ kind, id: 'a' })
    }
    expect(onlyProblem(TestSchema, { ...one, rule: 'a' }, '')).toContain('exactly one of "workflow", "agent", "rule" and "action"')
  })

  test('one that the program made says from what', () => {
    const digest = `sha256:${'0'.repeat(64)}`
    const made = (from: object, tested: object = { rule: 'a' }) => ({ ...without(one, 'workflow'), ...tested, made_from: { entry: 'rule:a', digest, test: digest, ...from } })
    valid(TestSchema, made({}))
    valid(TestSchema, made({ entry: 'action:b' }, { action: 'b' }))
    expect(places(TestSchema, made({ digest: 'sha256:1' }))).toEqual(['made_from.digest wrong_value'])
    expect(places(TestSchema, made({ entry: 'read:a' }))).toEqual(['made_from.entry wrong_value'])
    expect(onlyProblem(TestSchema, made({ entry: 'rule:b' }), 'made_from.entry')).toBe('A test is made from the rule or the action that it tests.')
    expect(places(TestSchema, made({ entry: 'action:a' }))).toEqual(['made_from.entry wrong_value'])
  })

  test('answers of people, and faults', () => {
    expect(places(TestSchema, { ...one, answers: [{ step: 'a' }] })).toEqual(['answers[0] wrong_value'])
    expect(places(TestSchema, { ...one, answers: [{ step: 'a', answer: 'yes', value: {} }] })).toEqual(['answers[0] wrong_value'])
    expect(places(TestSchema, { ...one, answers: [{ step: 'a', answer: 'maybe' }] })).toEqual(['answers[0].answer wrong_value'])
    // YAML 1.2 keeps `answer: no` a text. A program that made a value of it gets a sentence.
    expect(onlyProblem(TestSchema, { ...one, answers: [{ step: 'a', answer: false }] }, 'answers[0].answer')).toContain('"no"')
    expect(places(TestSchema, { ...one, faults: [{ connection: 'a', fault: 'explode' }] })).toEqual(['faults[0].fault wrong_value'])
    const actions = (count: number) => ({ ...one, expect: { actions: Array.from({ length: count }, () => ({ action: 'a', times: 0 })) } })
    valid(TestSchema, actions(L.expectations))
    expect(places(TestSchema, actions(L.expectations + 1))).toEqual(['expect.actions too_large'])
  })
})
