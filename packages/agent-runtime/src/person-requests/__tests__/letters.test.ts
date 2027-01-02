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
