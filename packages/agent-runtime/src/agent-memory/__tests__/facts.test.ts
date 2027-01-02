/** What a program says to a fact that a model has found in a case (#2081): the sentence that says it, its numbers, and what stands there already. */
import { describe, expect, test } from 'bun:test'
import { hasItsNumbers, numbersIn, saysNo, sentencesOf, sentenceWith, speakAgainst, whyNotTheSame } from '../facts.ts'
import { type FoundFact, joined } from '../propose.ts'

const LETTER = `Dear shop,

I am hard of hearing, so please do not call me and only
write emails. My order INV-2291 is late.

> Please call us at any time.
> We are glad to help.

[struck out: Send the goods to Kiel.] Send the goods to gate 3, 24103 Kiel, until 1 March.

Yours, Ada Example`
const said = (passage: string, text = LETTER) => sentenceWith(passage, [{ place: 'letter', text }])

describe('the sentence of a fact', () => {
  test('is the whole one, also over the end of a line, so that a "not" at its beginning is there', () => {
    for (const passage of ['do not call me', 'write emails', 'only\nwrite emails', 'ONLY WRITE EMAILS'])
      expect(said(passage)).toEqual({ place: 'letter', sentence: 'I am hard of hearing, so please do not call me and only write emails.' })
    expect(said('gate 3, 24103 Kiel')?.sentence).toBe('Send the goods to gate 3, 24103 Kiel, until 1 March.')
  })
  test('nothing that is not there: other words, half a number, another mail that is quoted, and what is struck out', () => {
    for (const passage of ['please ring me in the morning', 'only write email', 'gate 3, 2410', 'call us at any time', 'We are glad to help', 'the goods to Kiel', 'no', ''])
      expect([passage, said(passage)]).toEqual([passage, null])
  })
  test('the first text that says it, with its place', () => {
    const texts = [{ place: 'letter', text: 'Hello.' }, { place: 'note.pdf', text: 'She only wants emails.' }, { place: 'other', text: 'She only wants emails.' }]
    expect(sentenceWith('only wants emails', texts)).toEqual({ place: 'note.pdf', sentence: 'She only wants emails.' })
  })
  test('a passage over several sentences gets all of them, and a sentence without an end the passage alone', () => {
    expect(said('only write emails. My order INV-2291')?.sentence).toBe('I am hard of hearing, so please do not call me and only write emails. My order INV-2291 is late.')
    const endless = `${'word '.repeat(400)}please never ring me ${'word '.repeat(400)}`
    expect(said('please never ring me', endless)?.sentence).toBe('please never ring me')
  })
  test('texts of other languages, with other signs and none between their words', () => {
    expect(said('nur per E-Mail', 'Bitte rufen Sie nicht an. Schreiben Sie mir bitte nur per E‑Mail!')?.sentence).toBe('Schreiben Sie mir bitte nur per E‑Mail!')
    expect(said('メールだけでお願いします', '電話はしないでください。メールだけでお願いします。')?.sentence).toBe('メールだけでお願いします。')
    expect(said('لا تتصلوا بي بالهاتف', 'مرحبا. لا تتصلوا بي بالهاتف.')?.sentence).toBe('لا تتصلوا بي بالهاتف.')
  })
  test('lines of a list and of an address stay apart', () => {
    expect(sentencesOf('Name: Ada\nPhone: none\n- mail only\n- gate 3')).toEqual(['Name: Ada', 'Phone: none', '- mail only', '- gate 3'])
  })
  test('a person reads neither what is struck out nor what another mail said', () => {
    expect(sentencesOf('Please call me [struck out: at noon] at five.\n> Never call me\nat home. Thanks.')).toEqual(['Please call me  at five.', 'at home.', 'Thanks.'])
  })
})

describe('the numbers of a fact', () => {
  test('one number in several spellings', () => {
    for (const text of ['5,000', '5.000', "5'000", '5 000', '5000', '５０００']) expect([text, [...numbersIn(text)]]).toEqual([text, ['5000']])
    expect([...numbersIn('on 24.12. at 5.50')]).toEqual(['24', '12', '5', '50'])
  })

  test('a debt is another number than the same one without its minus', () => {
    for (const text of ['-500.00', '\u2212500,00', '500.00-', 'EUR -500.00', '-\u20ac500.00']) expect([text, [...numbersIn(text)]]).toEqual([text, ['-500', '00']])
    for (const text of ['INV-500', '10-500', '- 500', '500,-']) expect([text, [...numbersIn(text)].some((one) => one.startsWith('-'))]).toEqual([text, false])
    expect(whyNotTheSame('The balance is -500 EUR.', 'The balance is 500 EUR.')).toBe('number')
    expect([hasItsNumbers('Owes 500 EUR.', 'Balance: -500 EUR'), hasItsNumbers('The balance is -500 EUR.', 'Balance: 500 EUR')]).toEqual([true, false])
  })
  test('each one has to stand in the sentence', () => {
    expect([hasItsNumbers('Goods go to gate 3.', 'Please bring the goods to gate 3 of the yard.'), hasItsNumbers('Goods go to gate 5.', 'Please bring the goods to gate 3.'), hasItsNumbers('Wants mails.', 'Mails, 3 a day.')]).toEqual([true, false, true])
  })
})

describe('whether two facts say the same', () => {
  test('a program believes a model that they do, unless a number or a "no" speaks against it', () => {
    const cases: Array<[string, string, ReturnType<typeof whyNotTheSame>]> = [
      ['Wants only emails.', 'Does not want calls, only emails.', null], ['Möchte nur E-Mails.', 'Bitte nur E-Mails schreiben.', null], ['Wants calls.', 'Wants no calls.', 'no'], ['Möchte Anrufe am Vormittag.', 'Möchte keine Anrufe.', 'no'],
      ['Goods go to gate 3.', 'Goods go to gate 5.', 'number'], ['Can be reached after 9.', 'Can be reached.', 'number'], ["Doesn't want paper.", 'Wants paper.', 'no'],
    ]
    for (const [one, other, why] of cases) expect([one, other, whyNotTheSame(one, other), whyNotTheSame(other, one)]).toEqual([one, other, why, why])
  })
  test('and it sees itself what is plainly the opposite, and nothing that is only near', () => {
    const cases: Array<[string, string, boolean]> = [
      ['Wants phone calls.', 'Wants no phone calls.', true], ['Keine Anrufe bitte.', 'Anrufe sind am Vormittag möglich.', true], ['Goods go to gate 3.', 'The goods go to gate 5.', true],
      ['Invoices go to the office in Kiel.', 'Wants no invoices on paper.', false], ['Wants emails.', 'Is hard of hearing.', false], ['Goods go to gate 3.', 'Has 5 lorries.', false],
      ['Wants no calls.', 'Wants no letters.', false], ['', 'Wants no letters.', false], ['3', '5', false],
    ]
    for (const [one, other, is] of cases) expect([one, other, speakAgainst(one, other), speakAgainst(other, one)]).toEqual([one, other, is, is])
  })
  test('a no in several languages', () => {
    for (const text of ['Never ring.', "Don't ring.", 'Bitte nicht anrufen.', 'Keine Anrufe.', 'Ne pas appeler.', 'No llamar.', 'Non telefonare.', 'Niet bellen.']) expect([text, saysNo(text)]).toEqual([text, true])
    for (const text of ['Please ring.', 'Now and then.', 'Bitte anrufen.', 'A note for the kitchen.']) expect([text, saysNo(text)]).toEqual([text, false])
  })
})

describe('a new fact and what stands there', () => {
  const entries = [{ number: 2, text: 'Goods go to gate 3.' }, { number: 1, text: 'Wants phone calls.' }]
  const waiting = [{ id: 'proposal-a', text: 'Pays by bank transfer.' }]
  const what = (text: string, says: Partial<Pick<FoundFact, 'same' | 'against'>> = {}) => joined({ text, same: null, against: null, ...says }, entries, waiting)

  test('the same words, however they are written, and what a model says is the same', () => {
    expect(what('  goods go to GATE 3.')).toEqual({ entry: entries[0]! })
    expect(what('Deliveries are brought to gate 3.', { same: 2 })).toEqual({ entry: entries[0]! })
  })
  test('what waits is not proposed twice', () => {
    expect([what('pays by bank transfer.'), what('Wants to pay by transfer.', { same: 'proposal-a' })]).toEqual([{ proposal: 'proposal-a' }, { proposal: 'proposal-a' }])
  })
  test('a contradiction that a model names, one that it takes for the same, and one that it does not see', () => {
    expect([what('Is only at home in the evening.', { against: 1 }), what('Deliveries go to gate 5.', { same: 2 }), what('Wants no phone calls.')]).toEqual([{ against: entries[1]! }, { against: entries[0]! }, { against: entries[1]! }])
  })
  test('the same as one entry and against another one: a person looks', () => {
    expect(what('Deliveries are brought to gate 3.', { same: 2, against: 1 })).toEqual({ against: entries[1]! })
  })
  test('everything else is new, also when a model names something that is not there', () => {
    expect([what('Is hard of hearing.'), what('Is hard of hearing.', { same: 9 }), what('Is hard of hearing.', { same: 'proposal-z', against: 7 })]).toEqual([{ against: null }, { against: null }, { against: null }])
  })
})
