import { expect, test } from 'bun:test'
import type { Json, JsonObject } from '../../contracts/index.ts'
import { MailboxesOfNobody, type NobodyReadsAsked } from '../nobody-reads.ts'

const TICKET = { ticket: 4711, requester: { name: 'Lamp House', email: 'noreply@shop.test' }, description: 'E-Mail: anna@hill.test\nMy lamp is broken.' }

/** Without a database: a person was asked about it already, so nobody looks what they were asked before. */
const look = (read: Json, value: JsonObject, { isTheirs = false, answers = true, id = 'answer-ticket', title = 'Answer a ticket' } = {}) =>
  new MailboxesOfNobody({
    store: null as never, keys: null as never, approvals: null as never, content: null as never,
    said: { each: async () => [{ by: 'system', texts: [], value: read, read: { tool: { kind: 'read', id: 'get-ticket' } as never, forPerson: isTheirs ? 'mia' : null } }] },
  }).look({
    scope: {} as never, requestKey: 'a', tool: { id, title }, input: { value, shown: value }, observationIds: [], isNamed: () => false, isAnswer: async () => answers, isTheirs: () => isTheirs, isAnswered: true,
  } satisfies NobodyReadsAsked)

test('whoever answers a ticket names its number, and the system writes to the form that has opened it', async () => {
  const held = { all: [{ path: null, address: 'noreply@shop.test', why: 'name', near: ['anna@hill.test'] }] }
  expect(await look(TICKET, { ticket: 4711, text: 'We are sorry.' })).toMatchObject(held as never)
  expect(await look({ tickets: [TICKET, { ...TICKET, ticket: 4712 }] }, { ticket: '4711', text: 'We are sorry.' })).toMatchObject(held as never)
  // another ticket, one of a person, and an action that answers nobody
  expect(await look(TICKET, { ticket: 9, text: 'We are sorry.' })).toBeNull()
  expect(await look({ ...TICKET, requester: { email: 'anna@hill.test' } }, { ticket: 4711, text: 'We are sorry.' })).toBeNull()
  expect(await look(TICKET, { ticket: 4711, state: 'closed' }, { answers: false })).toBeNull()
  expect(await look(TICKET, { ticket: 4711, text: 'Look at the lamp.' }, { id: 'write-note', title: 'Write an internal note' })).toBeNull()
})

test('what was read with the access of a person stays theirs: that it names somebody is said, and not whom', async () => {
  const mail = { from: 'orders@market.test', answersTo: ['a7@buyers.test'], text: 'A lamp was sold. Please do not reply to this email.' }
  expect((await look(mail, { to: 'orders@market.test', text: 'Thank you.' }, { isTheirs: true }))!.all).toEqual([{ path: '/to', address: 'orders@market.test', why: 'says', written: null, near: [], isHidden: true }])
  expect((await look(mail, { to: 'orders@market.test', text: 'Thank you.' }))!.all).toEqual([{ path: '/to', address: 'orders@market.test', why: 'says', written: 'Please do not reply to this email.', near: ['a7@buyers.test'], isHidden: false }])
})

test('our own mailbox beside the number of the mail is no receiver', async () => {
  expect(await look({ mail: 'M-1', ...TICKET, from: 'noreply@shop.test' }, { mailbox: 'service@shop.test', mail: 'M-1', text: 'We are sorry.' })).toMatchObject({ all: [{ path: null, address: 'noreply@shop.test' }] })
})
