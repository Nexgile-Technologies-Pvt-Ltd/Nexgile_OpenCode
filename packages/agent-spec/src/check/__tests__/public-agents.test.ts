/** Agents for people without an account: what the check refuses, one mistake after the other. The examples of the page have one of each code. */
import { describe, expect, test } from 'bun:test'
import { swap, write, type Change } from '../examples/index.ts'
import { checkPackage } from '../index.ts'
import { proofFieldsOf } from '../../public-agents/index.ts'
import type { DataSchema, Read } from '../../schema/index.ts'
import { changed, good } from './helpers.ts'

const HELP = 'agents/help.yaml'
const found = (...changes: Change[]) => checkPackage(changed('lamp-help', ...changes)).findings.map(({ code, path }) => `${code} ${path.join('.')}`)
const says = (...changes: Change[]) => checkPackage(changed('lamp-help', ...changes)).findings.map(({ message, fix }) => `${message} ${fix}`)
const ORDER = '{ use: read:get-order, proof: { email: email } }'

describe('with which field somebody can prove that a thing is theirs', () => {
  const text = { type: 'string' } as const
  const input = { type: 'object', properties: { orderId: text } } as const
  const of = (output: DataSchema) => proofFieldsOf({ input, output } as unknown as Read)
  test('those that are always there: first the ones whose name says so, and never what has been asked with', () => {
    const properties = { orderId: text, state: text, invoiceNo: { type: 'integer' }, customer: { type: 'object', properties: { number: text, eMail: text, phone: text }, required: ['number', 'eMail'] }, customerNumber: text, note: text, paid: { type: 'boolean' }, lines: { type: 'array', items: text } } as const
    const all = { type: 'object', properties, required: ['orderId', 'state', 'invoiceNo', 'customer', 'customerNumber', 'paid', 'lines'] } as unknown as DataSchema
    expect(of(all)).toEqual({ email: ['customer.eMail', 'orderId', 'state', 'customer.number', 'customerNumber'], number: ['customerNumber', 'customer.eMail', 'invoiceNo', 'customer.number', 'state'] })
  })
  test('none in a list, and none that can be empty', () => {
    expect(of({ type: 'array', maxItems: 3, items: { type: 'object', properties: { email: text }, required: ['email'] } } as unknown as DataSchema)).toEqual({ email: [], number: [] })
    expect(of({ type: 'object', properties: { email: { ...text, nullable: true } }, required: ['email'] } as unknown as DataSchema)).toEqual({ email: [], number: [] })
  })
})

describe('an agent for people without an account', () => {
  test('the example is right, and an agent without "public" is looked at as before', () => {
    expect(checkPackage(good('lamp-help'))).toMatchObject({ ok: true, findings: [] })
  })

  test('nobody gets an action by talking', () => {
    const act = [
      swap(HELP, 'mode: read', 'mode: act'), swap(HELP, 'rule:sending-costs]', 'rule:sending-costs, action:book-refund]'),
      { file: 'ontology/actions/book-refund.yaml', text: ACTION },
      write('policies/refund.cedar', 'permit (principal == Agent::"help", action == Action::"book-refund", resource);\npermit (principal in Role::"visitor", action == Action::"book-refund", resource);\n'),
    ]
    expect(found(...act)).toEqual(['PUBLIC_TOOL tools.4'])
    expect(says(...act)[0]).toContain('"action:book-refund" changes something. No visitor may do that by talking.')
    // to name it for visitors is no way out: the format knows no such tool there
    expect(found(...act, swap(HELP, '      - { use: rule:sending-costs }\n', '      - { use: rule:sending-costs }\n      - { use: action:book-refund }\n'))).toContain('wrong_value chat.public.tools.4.use')
  })

  test.each([
    ['team', 'chat:\n', 'team: { helpers: [{ agent: second }], tools: [read:search-help] }\nchat:\n', 'team'],
    ['calculate', 'chat:\n', 'calculate: { seconds: 20 }\nchat:\n', 'calculate'],
    ['the agents of others', 'chat:\n', 'open_to: [offers]\nchat:\n', 'open_to'],
    ['something beside the chat', '  max_turns: 40\n', '  max_turns: 40\n  sheets: [table]\n', 'chat.sheets'],
    ['the name of a visitor', '  max_turns: 40\n', '  max_turns: 40\n  knows: [name]\n', 'chat.knows'],
    ['a person who looks at the answers, said', 'chat:\n', 'sources: { every_sentence: true, below: person }\nchat:\n', 'sources.below'],
    ['a person who looks at the answers, not said', 'chat:\n', 'sources: { every_sentence: true }\nchat:\n', 'sources'],
  ])('it has no %s', (_, from, to, path) => {
    const second = _ === 'team' ? [write('agents/second.yaml', SECOND), swap('policies/lamp-help.cedar', 'permit (\n  principal == Agent::"help",', 'permit (principal == Agent::"second", action == Action::"search-help", resource);\npermit (\n  principal == Agent::"help",')] : []
    expect(found(swap(HELP, from, to), ...second)).toContain(`PUBLIC_HAS_MORE ${path}`)
  })
  test('answers that say or try again by themselves may rest on sources', () => {
    for (const below of ['say_so', 'try_again']) expect(found(swap(HELP, 'chat:\n', `sources: { every_sentence: true, below: ${below} }\nchat:\n`))).toEqual([])
  })

  test('a tool that is named and not there, and one that is there and not named', () => {
    expect(found(swap(HELP, 'tools: [read:search-help, read:get-order,', 'tools: [read:search-help,'))).toEqual(['PUBLIC_TOOL chat.public.tools.1.use'])
    expect(found(swap(HELP, `      - ${ORDER}\n`, ''))).toEqual(['PUBLIC_TOOL tools.1'])
  })

  test('a rule that a person decides, and a proof for a rule', () => {
    expect(found(swap('ontology/rules/sending-costs.yaml', RULE_TABLE, 'description: The help desk says it.\ndecided_by: role:service\n'))).toEqual(['PUBLIC_TOOL chat.public.tools.3.use'])
    expect(found(swap(HELP, '{ use: rule:sending-costs }', '{ use: rule:sending-costs, proof: { email: email } }'))).toEqual(['PUBLIC_PROOF chat.public.tools.3.proof'])
  })

  test('what works with the access of a person', () => {
    expect(found(swap('connections.yaml', 'title: The shop system\n    access: itself', 'title: The shop system\n    access: person'))).toEqual(['PUBLIC_TOOL chat.public.tools.1.use', 'PUBLIC_TOOL chat.public.tools.2.use'])
  })

  test('a read that does not say which object it gives needs a proof, and one that gives documents does not', () => {
    expect(found(swap(HELP, ORDER, '{ use: read:get-order }'), swap('ontology/reads/get-order.yaml', 'object: order\n', ''))).toEqual(['PUBLIC_WITHOUT_PROOF chat.public.tools.1'])
    expect(says(swap(HELP, ORDER, '{ use: read:get-order }'))[0]).toBe('Everybody on the internet could see what "read:get-order" gives, and "email" says something about a person. Say how somebody proves that it is theirs in line 32 of agents/help.yaml: { use: read:get-order, proof: { email: email } }, or proof: { number: customerNumber, asks: { en: Your customer number } }. Or take "email" out of "output" in ontology/reads/get-order.yaml.')
  })

  test('a proof is a field that is always there, and that can be compared', () => {
    const proof = (to: string) => found(swap(HELP, 'proof: { email: email }', `proof: ${to}`))
    expect(proof('{ email: orderNo }')).toEqual(['PUBLIC_PROOF chat.public.tools.1.proof.email'])
    expect(proof('{ number: arrives, asks: { en: The day, de: Der Tag } }')).toEqual(['PUBLIC_PROOF chat.public.tools.1.proof.number'])
    // who asks for an order has said its number
    expect(proof('{ number: orderId, asks: { en: Your number } }')).toEqual(['PUBLIC_PROOF chat.public.tools.1.proof.number', 'PUBLIC_WORDS_MISSING chat.public.tools.1.proof.asks'])
    expect(says(swap(HELP, 'proof: { email: email }', 'proof: { number: orderId, asks: { en: Your number, de: Ihre Nummer } }'))[0]).toStartWith('Whoever asks "read:get-order" says "orderId" already, because it is in its "input".')
    // a list can belong to several people
    expect(found(swap('ontology/reads/get-order.yaml', ORDER_OUTPUT, 'output:\n  type: array\n  maxItems: 9\n  items: { type: object, properties: { orderId: { type: string }, email: { type: string } }, required: [orderId, email] }\n'))).toEqual(['PUBLIC_PROOF chat.public.tools.1.proof.email'])
  })
  test('a proof is given in one way', () => {
    for (const wrong of ['{}', '{ email: email, number: orderId, asks: { en: N } }', '{ number: orderId }', '{ email: email, asks: { en: N } }', '{ email: "a b" }']) {
      expect(found(swap(HELP, 'proof: { email: email }', `proof: ${wrong}`))[0]).toStartWith('wrong_value chat.public.tools.1.proof')
    }
  })

  test('somebody who wants a person begins a workflow that takes what the window has', () => {
    const over = (to: string, ...more: Change[]) => found(swap(HELP, '{ workflow: service, contact: contact, message: message, talk: talk }', to), ...more)
    expect(over('{ workflow: helpers, contact: contact, message: message }')).toEqual(['PUBLIC_HAND_OVER chat.public.hand_over.workflow'])
    expect(over('{ workflow: service, contact: phone, message: message }')).toEqual(['PUBLIC_HAND_OVER chat.public.hand_over.workflow', 'PUBLIC_HAND_OVER chat.public.hand_over.contact'])
    expect(over('{ workflow: service, contact: contact, message: message, talk: talk }', swap('workflows/service.yaml', 'talk: { type: string, title: What was said before, maxLength: 100000 }', 'talk: { type: integer }'))).toEqual(['PUBLIC_HAND_OVER chat.public.hand_over.talk'])
  })

  test('whoever answers sees what was said before', () => {
    const QUESTION = '      What was said before:\n\n      ${input.talk}\n'
    const by = (instead: string) => found(swap('workflows/service.yaml', QUESTION, instead))
    expect(by('')).toEqual(['PUBLIC_TALK_NOT_SHOWN steps.0.question'])
    expect(by('      ${input.talks}\n')).toContain('PUBLIC_TALK_NOT_SHOWN steps.0.question')
    expect(by('      ${customer.input.talk}\n')).toContain('PUBLIC_TALK_NOT_SHOWN steps.0.question')
    expect(by('      ${text(input)}\n')).not.toContain('PUBLIC_TALK_NOT_SHOWN steps.0.question')
    expect(by('      ${"Before: " + input.talk}\n')).not.toContain('PUBLIC_TALK_NOT_SHOWN steps.0.question')
    // the window does not promise it where the case does not get it
    expect(found(swap('workflows/service.yaml', QUESTION, ''), swap(HELP, 'message: message, talk: talk }', 'message: message }'), swap('workflows/service.yaml', 'required: [contact, message, talk]', 'required: [contact, message]'))).toEqual([])
  })

  test('the workflow that hears of them starts with a button', () => {
    expect(found(swap('workflows/service.yaml', '{ id: by-hand, kind: manual }', '{ id: by-hand, kind: api }'))).toContain('PUBLIC_HAND_OVER chat.public.hand_over.workflow')
  })

  test('visitors decide and start nothing in their own package, and in other packages the word means what it did', () => {
    expect(found(swap('workflows/service.yaml', '{ id: by-hand, kind: manual }', '{ id: by-hand, kind: manual, open_to: [role:visitor] }'))).toEqual(['VISITOR_DECIDES triggers.0.open_to.0'])
    expect(checkPackage(changed('refund', swap('workflows/refund.yaml', '    kind: manual\n', '    kind: manual\n    open_to: [role:visitor]\n'))).findings).toEqual([])
  })
})

const ACTION = `id: book-refund
title: Book a refund
object: order
connection: shop
call: { method: POST, path: /refunds }
input: { type: object, properties: { orderId: { type: string } }, required: [orderId] }
output: { type: object, properties: { refundId: { type: string } }, required: [refundId] }
effect: final
undo: null
key: ["\${input.orderId}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-order, expect: "\${output.status} == 'arrived'" }
limit: { count_of: actions, max: 5, per: day, for: agent }
approval: { when: always, by: role:service, deadline: 24h, stand_in: role:service-head }
state: approved
source: { kind: document, ref: help.md }
owner: role:service-head
valid: { from: 2026-01-01, until: null }
`
const SECOND = `id: second
title: Second
role: You look things up.
instructions: Look things up.
model: main
mode: read
tools: [read:search-help]
input: { type: object, properties: { question: { type: string } } }
output: { type: object, properties: { answer: { type: string } }, required: [answer] }
budget: { money: { amount: "0.10", currency: EUR } }
max_model_calls: 3
`
const RULE_TABLE = `table:
  fits: first
  rows:
    - { id: at-home, when: { country: DE }, then: { costs: "4.90" } }
    - { id: austria, when: { country: AT }, then: { costs: "9.90" } }
  otherwise: { costs: "19.90" }
`
const ORDER_OUTPUT = `output:
  type: object
  properties:
    orderId: { type: string }
    status: { type: string, enum: [packed, sent, arrived] }
    arrives: { type: string, format: date }
    email: { type: string }
  required: [orderId, status, email]
`
