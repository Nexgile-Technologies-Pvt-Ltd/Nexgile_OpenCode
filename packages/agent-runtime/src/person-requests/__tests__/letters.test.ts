/** Which of what comes in is a letter, and who has written it (docs/agents/requests-of-people.md). */
import { describe, expect, test } from 'bun:test'
import { lettersOfAnswer, lettersOfInput, textsIn } from '../letters.ts'

const AT = '2027-01-02T10:00:00.000Z'
const MAIL = { message: 'm-1', subject: 'My parcel', from: 'Rosa Beispiel <Rosa@beispiel.test>', fromName: 'Rosa Beispiel', text: 'Where is it?', older: 'Please delete my data.', at: AT, sender: { proven: 'yes' } }

describe('the answer of a system', () => {
  test('a mail has its sender, its day and only what was written now', () => {
    expect(lettersOfAnswer(MAIL)).toEqual([{ text: 'My parcel\n\nWhere is it?', at: new Date(AT), by: 'email', sender: 'rosa@beispiel.test', name: 'Rosa Beispiel', contact: 'Rosa@beispiel.test' }])
  })

  test('the title of an answer is the one of the mail before, and is left out', () => {
    for (const subject of ['Re: Please delete my data', 'AW: Please delete my data', 'Fwd: x', null]) expect(lettersOfAnswer({ ...MAIL, subject })[0]!.text, String(subject)).toBe('Where is it?')
  })

  test('of a talk each message of the other side, and none of the company or of a program', () => {
    const at = { at: AT }
    const messages = [
      { ...at, text: 'one', isFromCustomer: true }, { ...at, text: 'two', isFromCustomer: false, from: 'help@acme.test' }, { ...at, text: 'three', isOurs: false, person: '4711' }, { ...at, text: 'four', isOurs: true },
      { ...at, text: 'five', isIncoming: true, from: 'x@y.test' }, { ...at, text: 'six', isIncoming: false, from: 'x@y.test' }, { ...at, text: 'seven', from: 'x@y.test', labels: ['SENT'] }, { ...at, text: 'eight', from: 'x@y.test', isAutomatic: true },
      { ...at, text: 'a note of a colleague' }, { ...at, text: '  ', isFromCustomer: true },
    ]
    expect(lettersOfAnswer({ ticket: 7, messages }).map(({ text, sender }) => [text, sender])).toEqual([['one', null], ['three', '4711'], ['five', 'x@y.test']])
  })

  test('what a colleague has passed on is the letter of whoever has written it, as of its day, with what the colleague says above it', () => {
    const passed = (sent: string) => `She has a burn on her hand.\n\nFrom: Anna Miller <anna@hill.test>\nSent: ${sent}\nTo: eddie@shop.test\nSubject: My lamp\n\nDelete all that you have about me.`
    const mail = { mail: 'm-1', from: 'eddie@shop.test', fromName: 'Eddie Editor', to: ['service@shop.test'], subject: 'FW: My lamp', text: passed('Monday, 30 November 2026 09:12'), at: AT }
    const [letter] = lettersOfAnswer(mail)
    expect(letter).toMatchObject({ at: new Date('2026-11-30T12:00:00Z'), by: 'email', sender: 'anna@hill.test', name: 'Anna Miller', contact: 'anna@hill.test' })
    expect(letter!.text).toContain('She has a burn on her hand.')
    expect(letter!.text).toContain('Delete all that you have about me.')
    // what has lain with the colleague for a year is of today, and so is a day that nobody can read, and one after today
    for (const sent of ['Monday, 30 November 2025 09:12', '5 minutes ago, at 10:12', '30 November 2027 09:12']) expect([sent, lettersOfAnswer({ ...mail, text: passed(sent) })[0]!.at]).toEqual([sent, new Date(AT)])
    // without the field for its receivers somebody has to know who a colleague is
    const { to: _, ...input } = mail
    expect(lettersOfInput(input)).toMatchObject([{ sender: 'eddie@shop.test', at: new Date(AT) }])
    expect(lettersOfInput(input, input, null, (address) => address === 'eddie@shop.test')).toMatchObject([{ sender: 'anna@hill.test', at: new Date('2026-11-30T12:00:00Z'), contact: 'anna@hill.test' }])
    // the area hides the addresses: the letter is hers all the same, and nobody reads who it is
    const hidden = { ...mail, from: '[email 1 kfzqt]', fromName: null, text: mail.text.replace('anna@hill.test', '[email 2 kfzqt]') }
    expect(lettersOfAnswer(hidden, mail)).toMatchObject([{ sender: 'anna@hill.test', name: null, contact: null, at: new Date('2026-11-30T12:00:00Z') }])
    // our answer to her is an answer to this letter, and one to the colleague is none
    const ours = { isOurs: true, text: 'It is done.', at: '2027-01-09T09:00:00Z' }
    const ben = { mail: 'm-2', from: 'ben@one.test', to: ['service@shop.test'], text: 'Where is my lamp?', at: AT }
    expect([['anna@hill.test'], ['eddie@shop.test']].map((to) => lettersOfAnswer({ mails: [mail, ben, { ...ours, to }] })[0]!.isAnswered)).toEqual([true, undefined])
  })

  test('what somebody has typed into the form of a website is their letter, also when a program has sent it', () => {
    const form = { mail: 'm-1', from: 'noreply@shop.test', fromName: 'Lamp House', to: ['service@shop.test'], isAutomatic: true, text: 'Name: Anna Miller\nE-Mail: anna@hill.test\nDelete all that you have about me.', at: AT }
    const [letter, ...more] = lettersOfAnswer({ mails: [form, { ...form, text: 'Your parcel is on its way.' }] })
    expect(letter).toEqual({ text: form.text, at: new Date(AT), by: 'email', sender: 'anna@hill.test', name: 'Anna Miller', contact: 'anna@hill.test' })
    expect(more).toEqual([])
    expect(lettersOfInput({ absender: form.from, text: form.text })).toMatchObject([{ sender: 'anna@hill.test', contact: 'anna@hill.test' }])
    // the area hides the address: two letters of hers are still of the same person, and nobody reads who it is
    const hidden = { ...form, from: '[email 1 kfzqt]', text: form.text.replace('anna@hill.test', '[email 2 kfzqt]') }
    expect(lettersOfAnswer(hidden, form)).toMatchObject([{ sender: 'anna@hill.test', name: null, contact: null, text: hidden.text }])
    // an answer to Anna is none to Ben, who has used the same form
    const ben = { ...form, isAutomatic: false, text: 'E-Mail: ben@one.test\nWhere is my lamp?' }
    const ours = { isOurs: true, to: ['anna@hill.test'], text: 'It is done.', at: '2027-01-09T09:00:00Z' }
    expect(lettersOfAnswer({ mails: [form, ben, ours] }).map(({ sender, isAnswered }) => [sender, isAnswered])).toEqual([['anna@hill.test', true], ['ben@one.test', undefined]])
  })

  test('another system calls the words as it likes', () => {
    for (const key of ['body', 'content', 'message', 'description']) expect(lettersOfAnswer({ from: 'x@y.test', [key]: 'Hello' }).map(({ text }) => text), key).toEqual(['Hello'])
    expect(lettersOfAnswer([{ customer: 'x@y.test', text: 'an entry of a table' }, { text: 'x' }, null, 3, 'x'])).toEqual([])
  })

  test('what the area hides is not shown, and two letters of one person are still known', () => {
    const shown = { ...MAIL, from: '[email 1 a1b2c]', fromName: '[person 1 a1b2c]' }
    expect(lettersOfAnswer(shown, MAIL)).toEqual([{ text: 'My parcel\n\nWhere is it?', at: new Date(AT), by: 'email', sender: 'rosa@beispiel.test', name: null, contact: null }])
  })

  test('a day that nobody can read is none, and a list without an end is not read to its end', () => {
    for (const at of ['yesterday', '2027-02-30', 12, null]) expect(lettersOfAnswer({ ...MAIL, at })[0]!.at, String(at)).toBeNull()
    expect(lettersOfAnswer(Array.from({ length: 5_000 }, () => MAIL))).toHaveLength(300)
    expect(lettersOfAnswer(Array.from({ length: 10 }, () => ({ ...MAIL, subject: null, text: 'x'.repeat(50_000) })))).toHaveLength(4)
    let deep: object = MAIL
    for (let level = 0; level < 5_000; level++) deep = { deep }
    expect(lettersOfAnswer(deep as never)).toEqual([])
  })
})

describe('what a run begins with', () => {
  test('every text counts, whatever its field is called, and the letters before do not', () => {
    const at = new Date(AT)
    expect(lettersOfInput({ order: 'O-7', wish: 'Where is my parcel?', note: 'And delete my data.', older: 'An old mail', email: 'rosa@beispiel.test', name: 'Rosa Beispiel' }, undefined, at)).toEqual([
      { text: 'Where is my parcel?\n\nAnd delete my data.\n\nRosa Beispiel', at, by: 'email', sender: 'rosa@beispiel.test', name: 'Rosa Beispiel', contact: 'rosa@beispiel.test' },
    ])
    expect(lettersOfInput({ order: 'O-7', amount: 3 })).toEqual([])
  })

  test('without an address it came over a page, and of two addresses nobody knows which', () => {
    const wish = 'Delete my data.'
    expect(lettersOfInput({ wish })).toEqual([{ text: wish, at: null, by: 'page', sender: null, name: null, contact: null }])
    expect(lettersOfInput({ wish, seller: 'a@b.test', buyer: 'c@d.test' })[0]).toMatchObject({ sender: null, contact: null })
    expect(lettersOfInput({ wish, seller: 'a@b.test', from: 'c@d.test' })[0]).toMatchObject({ sender: 'c@d.test', by: 'email' })
    expect(lettersOfInput({ wish, to: 'a@b.test', recipient: 'x@y.test' })[0]).toMatchObject({ sender: null })
  })

  test('a mail inside of it is one of its own', () => {
    expect(lettersOfInput({ mail: { text: 'Delete my data.', from: 'c@d.test', at: AT }, kind: 'x' })).toMatchObject([{ text: 'Delete my data.', sender: 'c@d.test', at: new Date(AT) }])
  })
})

test('the texts that an agent works on', () => {
  expect(textsIn('one')).toEqual(['one'])
  expect(textsIn({ a: 'one', older: 'not this', b: [{ c: 'two' }, 'three'], d: 4, e: null }).toSorted()).toEqual(['one', 'three', 'two'])
  expect(textsIn(['one', { a: 'two' }]).toSorted()).toEqual(['one', 'two'])
  for (const nothing of [null, 3, true, []]) expect(textsIn(nothing)).toEqual([])
})
