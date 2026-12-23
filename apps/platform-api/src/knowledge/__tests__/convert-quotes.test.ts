/** Quoted replies once (SRC-13, convert/quotes.ts): what a quote repeats goes, what stands nowhere else stays. */
import { describe, expect, test } from 'bun:test'
import { withoutRepeatedQuotes } from '../convert/quotes.ts'

const one = (text: string) => withoutRepeatedQuotes([text])[0]!
const ASKS = 'How long may a customer keep a parcel?\nThe shop in Graz asks every week.'
const quote = (text: string, depth = 1) => text.split('\n').map((l) => `${'>'.repeat(depth)} ${l}`.trimEnd()).join('\n')

describe('one conversation', () => {
  test('the quote below an answer goes when the message it repeats is there, and its line above stays', () => {
    const answer = `14 days.\n\nOn 3 December Anna wrote:\n\n${quote(ASKS)}`
    expect(withoutRepeatedQuotes([ASKS, answer])).toEqual([ASKS, '14 days.\n\nOn 3 December Anna wrote:\n\n> …'])
    // and in the other order: the newest message first
    expect(withoutRepeatedQuotes([answer, ASKS])[0]).toBe('14 days.\n\nOn 3 December Anna wrote:\n\n> …')
  })

  test('a quote that is there several times stays once', () => {
    const second = `14 days.\n\n${quote(ASKS)}`
    const third = `Thank you, I tell them.\n\n> 14 days.\n>\n${quote(ASKS, 2)}`
    expect(withoutRepeatedQuotes([second, third])).toEqual([second, 'Thank you, I tell them.\n\n> 14 days.\n>\n> > …'])
  })

  test('other line breaks, bold words and capitals are the same words', () => {
    expect(withoutRepeatedQuotes([ASKS, 'Yes, that one.\n\n> How long may a **customer** keep\n> a parcel? The shop\n> in graz asks every week.'])[1]).toBe('Yes, that one.\n\n> …')
  })

  test('one sentence of a message, quoted alone', () => {
    expect(withoutRepeatedQuotes([ASKS.replace('\n', ' '), 'Every week?\n\n> The shop in Graz asks every week.'])[1]).toBe('Every week?\n\n> …')
  })
})

describe('what stays', () => {
  test('a quote whose text stands nowhere else, whole, although a part of it does', () => {
    const answer = `14 days.\n\n${quote(`${ASKS}\nLinz asks too.`)}`
    expect(withoutRepeatedQuotes([ASKS, answer])).toEqual([ASKS, answer])
    expect(one(answer)).toBe(answer)
  })

  test('another number is another sentence', () => {
    const text = 'A customer keeps a parcel for 1.5 days.\n\nNo!\n\n> A customer keeps a parcel for 15 days.'
    expect(one(text)).toBe(text)
  })

  test('a quote with an answer right below it', () => {
    const answers = `See below.\n\n> How long may a customer keep a parcel?\n\n14 days.\n\n> The shop in Graz asks every week.\n\nTell them.`
    expect(withoutRepeatedQuotes([ASKS, answers])[1]).toBe(answers)
  })

  test('a short quote, a quote in code, and a message without a quote, to the letter', () => {
    const texts = ['Shall we?  \n\n\n\nReally.', 'Yes.\n\n> Shall we?', 'Yes.\n\n```\n> How long may a customer keep a parcel?\n```']
    expect(withoutRepeatedQuotes([...texts, ASKS])).toEqual([...texts, ASKS])
  })
})

test('nested quotes that all go leave one mark; what follows them stays', () => {
  const text = `${ASKS}\n\nWe keep it at the counter for them.\n\n---\n\nok, thanks\n\n> We keep it at the counter for them.\n>\n${quote(ASKS, 2)}\n>\n> -- \n> Ben`
  expect(one(text)).toBe(`${ASKS}\n\nWe keep it at the counter for them.\n\n---\n\nok, thanks\n\n> …\n>\n${quote(ASKS, 2)}\n>\n> -- \n> Ben`)
  const tail = `${ASKS}\n\nWe keep it at the counter for them.\n\n---\n\nok, thanks\n\n> We keep it at the counter for them.\n>\n${quote(ASKS, 2)}`
  expect(one(tail)).toBe(`${ASKS}\n\nWe keep it at the counter for them.\n\n---\n\nok, thanks\n\n> …`)
})

test('a very long conversation takes no time', () => {
  const lines = Array.from({ length: 60_000 }, (_, i) => `Sentence number ${i} of a long conversation.`)
  const started = performance.now()
  const [, quoted] = withoutRepeatedQuotes([lines.join('\n\n'), `Yes.\n\n${lines.map((l) => `> ${l}`).join('\n>\n')}`])
  expect(quoted).toBe('Yes.\n\n> …')
  expect(performance.now() - started).toBeLessThan(5_000)
})
