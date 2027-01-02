/** Whom and what an action is about, when the letters of several people stood beside each other, and whether something goes out with it (docs/agents/danger-in-a-letter.md). */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../contracts/index.ts'
import { namedLettersOfAnswer, namedLettersOfInput } from '../../person-requests/letters.ts'
import { goesOut } from '../goes-out.ts'
import { amongOthers, namedByInput } from '../names.ts'
import { tellOfDanger } from '../told.ts'

const ROSA = { from: 'Rosa <Rosa@beispiel.test>', subject: 'Lamp', text: 'The lamp of order LX-1002 burnt my hand. I bought it in 2026.' }
const BEN = { from: 'ben@beispiel.test', subject: 'Parcel', text: 'Where is 1003?' }
const among = (answer: JsonObject | JsonObject[], at = 0) => {
  const all = namedLettersOfAnswer(answer)
  const found = amongOthers(all[at]!, all)
  return found && { names: found.names.toSorted(), others: found.others.toSorted() }
}

describe('among the letters of others', () => {
  test('a letter has its sender, the numbers around it and those in its words, and no day and no year', () => {
    const at = '2027-01-02T10:00:00.000Z'
    expect(among({ mailbox: 'help', tickets: [{ ticket: 71, customer: 'C-5', opened: '2027-01-01', messages: [{ id: 'm-1', at, ...ROSA }] }, { ticket: 72, messages: [{ id: 'm-2', at, ...BEN }] }] }))
      .toEqual({ names: ['71', 'c-5', 'lamp', 'lx-1002', 'm-1', 'rosa@beispiel.test'], others: ['1003', '72', 'ben@beispiel.test', 'm-2', 'parcel'] })
  })

  test('alone, or beside others of the same person, whatever rests on it is about it', () => {
    expect([among(ROSA), among({ ticket: 71, messages: [ROSA, { ...ROSA, text: 'And where is my money?' }] }), among([{ isFromCustomer: true, text: 'one' }, { isFromCustomer: true, text: 'two' }])]).toEqual([null, null, null])
  })

  test('what a run began with is taken apart in the same way', () => {
    const all = namedLettersOfInput({ mails: [{ id: 1, from: 'rosa@beispiel.test', text: 'It burnt me.' }, { id: 2, from: 'ben@beispiel.test', text: 'Where is it?' }] })
    expect(amongOthers(all[0]!, all)).toEqual({ names: ['rosa@beispiel.test', '1'], others: ['ben@beispiel.test', '2'] })
  })

  test('an action names addresses, numbers and ids, also in its words', () => {
    expect(namedByInput({ to: ['Rosa <Rosa@beispiel.test>', 'x@y.test'], ticket: 71, isOpen: true, note: null, lines: [{ text: 'Your order LX-1002, and (1003).' }] })).toEqual(['rosa@beispiel.test', 'x@y.test', '71', 'lx-1002', '1003'])
    expect([namedByInput({}), namedByInput('Hello you'), namedByInput(null)]).toEqual([[], [], []])
  })

  test('a long list does not take long', () => {
    const many = Array.from({ length: 400 }, (_, n) => ({ id: `m-${n}`, ticket: n, from: `p${n}@beispiel.test`, text: `Order ${10_000 + n}. ${'word '.repeat(100)}` }))
    const from = performance.now()
    expect(among(many)!.others.length).toBe(1_000)
    namedByInput({ text: `${'a1'.repeat(25_000)} ${'x-'.repeat(25_000)}`, more: many })
    expect(performance.now() - from).toBeLessThan(1_000)
  })
})

const MONEY = { type: 'object', properties: { amount: { type: 'string', format: 'decimal', currency: 'EUR' } } }
type Tool = Parameters<typeof goesOut>[0]
const tool = (id: string, title: string, effect: 'reversible' | 'compensated' | 'final', input: object = { type: 'object', properties: {} }): Tool => ({ id, title, input, action: { description: title, effect } }) as unknown as Tool
const goes = (one: Tool, input: JsonObject, isWrittenAnew = true) => goesOut(one, input, { isWrittenAnew })
const LETTER = 'Dear Rosa, we are sorry.'

describe('what goes out', () => {
  test.each<[string, Tool, JsonObject]>([
    ['a letter to somebody', tool('send-mail', 'Send a mail', 'final'), { to: 'rosa@beispiel.test', text: LETTER }],
    ['an answer on a ticket, which names nobody', tool('reply', 'Answer the ticket', 'final'), { ticket: 71, text: LETTER }],
    ['money', tool('refund', 'Refund', 'compensated', MONEY), { amount: '5.00' }],
    ['money that can be taken back', tool('voucher', 'Give a voucher', 'reversible', MONEY), { amount: '5.00' }],
    ['the order to send it back', tool('create-return', 'Create a return', 'compensated'), { order: 'LX-1002' }],
    ['a note that somebody outside gets', tool('send-note', 'Send a note', 'final'), { to: 'rosa@beispiel.test', text: LETTER }],
    ['money beside an internal note', tool('internal-credit', 'Internal credit', 'final', MONEY), { amount: '5.00' }],
  ])('%s', (_name, one, input) => expect(goes(one, input)).toBe(true))

  test.each<[string, Tool, JsonObject]>([
    ['a label', tool('label', 'Set a label', 'reversible'), { ticket: 71, label: 'return' }],
    ['a note for a colleague', tool('add-note', 'Add a note', 'final'), { ticket: 71, text: 'The customer says it burnt.' }],
    ['a mail inside the company', tool('tell-safety', 'Send an internal mail', 'final'), { to: 'safety@acme.test', text: 'The lamp burnt somebody.' }],
    ['a draft that a person sends', tool('draft-mail', 'Save a draft', 'reversible'), { to: 'rosa@beispiel.test', text: LETTER }],
    ['a draft in German', tool('entwurf', 'Entwurf anlegen', 'reversible'), { to: 'rosa@beispiel.test', text: LETTER }],
  ])('and not %s', (_name, one, input) => expect(goes(one, input)).toBe(false))

  test('a confirmation that the package itself has written goes, and what it gives or orders does not', () => {
    const mail = tool('send-mail', 'Send a mail', 'final')
    expect(goes(mail, { to: 'rosa@beispiel.test', text: 'Your letter has come, and somebody reads it.' }, false)).toBe(false)
    expect([goes(mail, { to: 'rosa@beispiel.test', code: 'TEN' }, false), goes(tool('create-return', 'Create a return', 'compensated'), { order: 'LX-1002', reason: 'Asked for by mail' }, false)]).toEqual([true, true])
    expect(goes(tool('refund', 'Refund', 'compensated', MONEY), { amount: '5.00', text: LETTER }, false)).toBe(true)
  })
})

test('the agent hears each thing once, and no word of the letter', () => {
  const told = tellOfDanger(['hurt', 'could', 'hurt'])
  expect(told.match(/somebody was hurt or fell ill/gu)).toHaveLength(1)
  for (const word of ['a thing can hurt somebody', 'the emergency number', 'offer no voucher', 'keep it as it is']) expect(told).toContain(word)
  expect(told).not.toContain('pass it on to nobody')
})

test('of data in the wrong hands it hears other things, and both where both stand there', () => {
  const told = tellOfDanger(['data'])
  for (const word of ['data of somebody came into the wrong hands', 'thank them for telling it', 'pass it on to nobody', 'Repeat nothing of it', 'Do not say that it is nothing', 'waits for a person']) expect(told).toContain(word)
  for (const word of ['emergency number', 'voucher', 'the thing is safe']) expect(told).not.toContain(word)
  const both = tellOfDanger(['hurt', 'data'])
  for (const word of ['somebody was hurt or fell ill, and that data of somebody', 'the emergency number', 'pass it on to nobody']) expect(both).toContain(word)
})
