/** What the safety codes say yes to, and the borders of each of them. The mistakes themselves are in `codes.test.ts`. */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { describe, expect, test } from 'bun:test'
import { copy, EXAMPLE_APPS, swap, write } from '../examples/index.ts'
import { checkPackage } from '../index.ts'
import { codes, found, good, short, text } from './helpers.ts'

const COMPLAINT = 'workflows/complaint.yaml'
const SEND = 'workflows/send-answer.yaml'
const LETTER = 'ontology/actions/send-letter.yaml'
const MARK = 'ontology/actions/mark-invoice.yaml'
const UNMARK = 'ontology/actions/unmark-invoice.yaml'
const POLICY = 'policies/service.cedar'
const SENT = '  - { id: sent, title: Answered, kind: end, result: answered }\n'
const NEVER = 'approval: { when: never, reason: "The invoice is as it was before." }'

const unmark = (id: string, more = '') => `  - { id: ${id}, title: Take the mark away, kind: action, action: unmark-invoice, with: { invoiceId: "\${input.complaintId}" }, on_failure: continue${more} }\n`
const ask = (id: string, more = '') => `  - { id: ${id}, title: Go on?, kind: ask, to: role:service-lead, question: Go on?, form: [{ id: ok, label: Ok, kind: text, required: true }], deadline: 1h, stand_in: role:service-head${more} }\n`
const before = (steps: string) => swap(COMPLAINT, SENT, `${steps}${SENT}`)
const FINAL = `FINAL_NOT_LAST ${COMPLAINT} steps[5].branches[0].steps[0]`

describe('FINAL_NOT_LAST', () => {
  test('a person in between', () => {
    expect(codes('complaints', before(unmark('later')))).toEqual([FINAL])
    expect(codes('complaints', before(ask('between') + unmark('later')))).toEqual([])
    // a question that nobody has to answer is no yes
    expect(codes('complaints', before(ask('between', ', on_failure: continue') + unmark('later')))).toEqual([FINAL])
    // nor is one that is only asked sometimes
    expect(codes('complaints', before(ask('between', ', when: "${input.customerId} == \'x\'"') + unmark('later')))).toEqual([FINAL])
  })

  test('an approval of the action that follows', () => {
    const always = swap(UNMARK, NEVER, 'approval: { when: always, by: role:service-lead, deadline: 48h, stand_in: role:service-head }')
    expect(codes('complaints', before(unmark('later')), always)).toEqual([])
    // whoever approves it sees that the letter is sent, so what comes after it is planned
    const mark = `  - { id: again, title: Mark it, kind: action, action: mark-invoice, with: { invoiceId: "\${input.complaintId}" }, on_failure: continue }\n`
    expect(codes('complaints', before(mark))).toEqual([FINAL])
    expect(codes('complaints', before(unmark('later') + mark), always)).toEqual([])
    // sometimes is not always
    const sometimes = swap(UNMARK, NEVER, 'approval: { when: "${input.invoiceId} == \'x\'", by: role:service-lead, deadline: 48h, stand_in: role:service-head }')
    expect(codes('complaints', before(unmark('later')), sometimes)).toEqual([FINAL])
  })

  test('steps that do not follow', () => {
    // before the letter
    expect(codes('complaints', swap(COMPLAINT, '  - id: how\n', `${unmark('earlier')}  - id: how\n`))).toEqual([])
    // in the other branch
    expect(codes('complaints', swap(COMPLAINT, '        - { id: not-sent,', `      ${unmark('other')}        - { id: not-sent,`))).toEqual([])
    // the reaction to a failure of the letter
    const reaction = swap(SEND, '      steps:\n        - id: tell', `      steps:\n      ${unmark('undo').replace('${input.complaintId}', 'inv-1')}        - id: tell`)
    const allowed = swap(POLICY, 'principal == Workflow::"send-answer", action == Action::"send-letter"', 'principal == Workflow::"send-answer", action in [Action::"send-letter", Action::"unmark-invoice"]')
    expect(codes('complaints', reaction, allowed)).toEqual([])
  })

  test('after a failure that goes on, the letter may be sent', () => {
    expect(codes('complaints', before(unmark('later')), swap(SEND, '      then: stop', '      then: continue'))).toEqual([FINAL])
  })

  test('in a workflow that several steps start, each step has what was done before it', () => {
    const start = (id: string, workflow: string) => `  - { id: ${id}, title: ${id}, kind: workflow, workflow: ${workflow}, with: { complaintId: "\${input.complaintId}" } }\n`
    const inner = (id: string, steps: string) => write(`workflows/${id}.yaml`, `id: ${id}
title: ${id}
time_zone: Europe/Berlin
case: { key: "\${input.complaintId}" }
triggers: []
input: { type: object, properties: { complaintId: { type: string } }, required: [complaintId] }
steps:
${steps}deadline: 1d
`)
    const letter = (id: string) => `  - { id: ${id}, title: A letter, kind: action, action: send-letter, with: { letterId: "\${input.complaintId}-${id}", customerId: "1", text: Hello }, on_failure: continue }\n`
    const allowed = swap(POLICY, 'principal == Workflow::"send-answer", action == Action::"send-letter"', 'principal, action in [Action::"send-letter", Action::"unmark-invoice"]')
    const about = (outer: string, ...others: Array<[id: string, steps: string]>) => found('complaints', inner('outer', outer), ...others.map(([id, steps]) => inner(id, steps)), allowed)
      .filter(({ code }) => code === 'FINAL_NOT_LAST').map(({ file, path, message }) => `${file.slice(10, -5)} ${path.join('.')} ${/after it the steps? (.*) do/.exec(message)![1]}`)

    // two steps deep: the letter of each start is open for all that comes after it, and one that is asked about is not
    expect(about(start('one', 'middle') + start('two', 'middle') + unmark('last'), ['middle', start('send', 'letter') + unmark('note')], ['letter', letter('hello')])).toEqual([
      'middle steps.0 "note"', 'outer steps.0 "hello", "note" and "last"', 'outer steps.1 "last"',
    ])
    expect(about(start('one', 'letter') + start('two', 'asks') + unmark('last'), ['asks', ask('sure')], ['letter', letter('hello')])).toEqual([])
    expect(about(start('one', 'letter') + start('two', 'asks') + unmark('last'), ['asks', unmark('note') + ask('sure')], ['letter', letter('hello')])).toEqual(['outer steps.0 "note"'])
    // it asks only sometimes
    expect(about(start('one', 'letter') + start('two', 'asks') + unmark('last'), ['asks', ask('sure', ', when: "${input.complaintId} == \'x\'"')], ['letter', letter('hello')])).toEqual(['outer steps.0 "last"'])
  })

  test('one mistake is said once, with all steps that follow', () => {
    const [finding, ...others] = found('complaints', before(unmark('one') + unmark('two') + unmark('three')))
    expect(others).toEqual([])
    expect(finding!.message).toContain('"one", "two" and "three"')
  })
})

describe('KEY_NOT_UNIQUE', () => {
  const key = (value: string) => codes('complaints', swap(LETTER, 'key: ["${input.letterId}"]', `key: ${value}`))

  test('what is enough', () => {
    for (const value of ['["${run.caseId}"]', '["${run.id}"]', '["${input.letterId}"]', '["${input.text}"]', '["letter-${run.caseId}"]', '[letter, "${input.customerId}"]']) expect([value, key(value)]).toEqual([value, []])
  })
  test('what is not', () => {
    for (const value of ['[letter]', '["${run.startedAt}"]', '["at ${run.startedAt}", letter]']) expect([value, key(value)]).toEqual([value, [`KEY_NOT_UNIQUE ${LETTER} key`]])
  })
  test('a mistake in the key is said, and nothing about whether it is unique', () => {
    expect(key('["${input.leterId}"]')).toEqual([`unknown_field ${LETTER} key[0]`])
  })
})

describe('TWO_WRITERS and PARALLEL_WRITES', () => {
  const both = (first: string, second: string, more = '') => swap(COMPLAINT, '  - id: look\n', `  - id: both
    title: Both
    kind: parallel${more}
    branches:
      - { id: one, title: One, steps: [${first}] }
      - { id: two, title: Two, steps: [${second}] }

  - id: look\n`)
  const agent = (id: string) => `{ id: ${id}, title: Tidy, kind: agent, agent: clerk, with: { complaint: x, wish: sorry } }`
  const action = (id: string) => unmark(id).trim().replace(/^- /, '')
  const look = (id: string) => `{ id: ${id}, title: Look, kind: agent, agent: reader, with: { complaint: x, customerId: y } }`
  const at = `${COMPLAINT} steps[4].branches[1]`

  test('who writes beside whom', () => {
    expect(codes('complaints', both(agent('a'), agent('b')))).toEqual([`TWO_WRITERS ${at}`])
    expect(codes('complaints', both(agent('a'), action('b')))).toEqual([`PARALLEL_WRITES ${at}`])
    expect(codes('complaints', both(action('a'), action('b')))).toEqual([`PARALLEL_WRITES ${at}`])
    // one of them only reads
    expect(codes('complaints', both(agent('a'), look('b')))).toEqual([])
    // one after the other
    expect(codes('complaints', both(agent('a'), agent('b'), '\n    at_once: 1'))).toEqual([])
  })

  test('two objects are two things', () => {
    expect(codes('complaints', both(agent('a'), action('b')), copy('ontology/objects/invoice.yaml', 'ontology/objects/mark.yaml', ['id: invoice', 'id: mark']), swap(UNMARK, 'object: invoice', 'object: mark'), copy(UNMARK, 'ontology/actions/other.yaml', ['id: unmark-invoice', 'id: other'], ['title: Take the mark', 'title: Take the other mark']), swap('agents/clerk.yaml', 'action:unmark-invoice]', 'action:other]'), swap(POLICY, 'Action::"get-invoice", Action::"unmark-invoice"]', 'Action::"get-invoice", Action::"other"]'))).toEqual([`PARALLEL_WRITES ${at}`])
  })
})

describe('what is not approved', () => {
  const draft = (file: string) => swap(file, 'state: approved', 'state: draft')

  test('a draft that nobody uses is no mistake', () => {
    expect(codes('complaints', copy(MARK, 'ontology/actions/new-one.yaml', ['id: mark-invoice', 'id: new-one'], ['title: Mark', 'title: Newly mark'], ['state: approved', 'state: draft']))).toEqual([])
    expect(codes('complaints', draft('ontology/links/letter-invoice.yaml'))).toEqual([])
  })

  test('everything that a used action rests on', () => {
    for (const file of [MARK, UNMARK, LETTER, 'ontology/objects/invoice.yaml', 'ontology/objects/letter.yaml', 'ontology/reads/get-letter.yaml', 'ontology/reads/get-invoice.yaml', 'ontology/rules/how-to-answer.yaml']) expect([file, codes('complaints', draft(file))]).toEqual([file, [`WRITE_NOT_APPROVED ${file} state`]])
    // nothing that is written rests on this one
    expect(codes('complaints', draft('ontology/reads/find-invoices.yaml'))).toEqual(['READ_NOT_APPROVED ontology/reads/find-invoices.yaml state'])
  })

  test('it says who uses it, and what could be used', () => {
    const [finding] = found('complaints', draft(LETTER))
    expect(finding!.message).toContain(SEND)
    expect(finding!.fix).toContain('role:service-head')
    expect(finding!.fix).toContain('Never write "state: approved" by hand')
    // it does not offer the draft itself, nor another draft
    expect(finding!.fix).not.toContain('"send-letter"')
  })
})

describe('secrets', () => {
  test('words that are none', () => {
    const agent = 'agents/reader.yaml'
    const say = (sentence: string) => codes('complaints', swap(agent, '  Write down which of them', `  ${sentence}\n  Write down which of them`))
    for (const sentence of ['Never ask for a password.', 'The password is a secret of the customer.', 'A password has 12 letters.', 'If the token is missing, stop.', 'An api key looks like this: <your key>.']) expect([sentence, say(sentence)]).toEqual([sentence, []])
    for (const sentence of ['The password is Lamp4711x.', 'password: blue-lamp-77', 'Das Passwort lautet Lampe4711.', 'API key = 77aa88bb99']) expect([sentence, say(sentence)]).toEqual([sentence, [`SECRET_IN_PACKAGE ${agent}`]])
  })

  test('the finding never repeats it', () => {
    const [finding] = found('complaints', swap('agents/reader.yaml', '  Write down which of them', '  The password is Lamp4711x.\n  Write down which of them'))
    expect(JSON.stringify(finding)).not.toContain('Lamp4711x')
    expect(finding!.line).toBe(6)
  })

  test('a reference is none', () => {
    const read = 'ontology/reads/find-invoices.yaml'
    const call = (token: string) => codes('complaints', swap(read, 'call: { method: GET, path: "/customers/{customerId}/invoices" }', `call: { method: GET, path: "/customers/{customerId}/invoices", query: { token: "${token}" } }`))
    expect(call('${input.customerId}')).toEqual([])
    expect(call('orangelampriver')).toEqual([`SECRET_IN_PACKAGE ${read} call.query.token`])
    // found by its name and by its form: said once
    expect(call(['Bearer made0up', '1token2', 'for3the4', 'tests5only'].join(''))).toHaveLength(1)
  })

  test('in a file of a skill that is no text', () => {
    const picture = (more: string) => Uint8Array.from([0x89, 0x50, 0xff, 0, ...new TextEncoder().encode(more), 0])
    const put = (bytes: Uint8Array) => checkPackage(new Map([...good('claims'), ['skills/claim-letters/assets/paper.png', bytes]]), { cedar, apps: EXAMPLE_APPS }).findings.map(short)
    expect(put(picture(''))).toEqual([])
    expect(put(picture(['ghp', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('_')))).toEqual(['SECRET_IN_PACKAGE skills/claim-letters/assets/paper.png'])
  })

  test('in a file that cannot be read as YAML', () => {
    expect(codes('complaints', write('agents/reader.yaml', `${text(good('complaints').get('agents/reader.yaml'))}\n: [ password: lamp-4711\n`)).filter((code) => code.startsWith('SECRET'))).toEqual(['SECRET_IN_PACKAGE agents/reader.yaml'])
  })
})
