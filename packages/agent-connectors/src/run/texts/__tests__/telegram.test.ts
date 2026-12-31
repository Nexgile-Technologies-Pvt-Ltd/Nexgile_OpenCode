/** What people read in Telegram: the look of a text, and never a sign that breaks it (ACT-11, #2145). */
import { describe, expect, it } from 'bun:test'
import { markdownOf } from '@nexgile/agent-spec/text-tree'
import { type Entity, inMessages, type Shown, telegramOf } from '../telegram.ts'
import { SPECIAL } from '../../../testing/special.ts'

/** Somebody who wants to show exactly these signs. */
const literal = (text: string): string => markdownOf([{ kind: 'paragraph', inside: [{ kind: 'text', text }] }])
const looks = ({ text, entities }: Shown): string[] => entities.map(({ type, offset, length }) => `${type}: ${text.slice(offset, offset + length)}`)
/** The rules of https://core.telegram.org/bots/api#formatting-options, written down once more. */
function broken({ text, entities }: Shown): string[] {
  const end = ({ offset, length }: Entity): number => offset + length
  const isTorn = (at: number): boolean => /[\ud800-\udbff]/.test(text[at - 1] ?? '') && /[\udc00-\udfff]/.test(text[at] ?? '')
  return entities.flatMap((one, index) => [
    ...(one.length < 1 || one.offset < 0 || end(one) > text.length ? ['outside of the text'] : []),
    ...(isTorn(one.offset) || isTorn(end(one)) ? ['inside of an emoji'] : []),
    ...(text.slice(one.offset, end(one)).trim() === '' ? ['only spaces'] : []),
    ...entities.slice(index + 1).flatMap((other) => {
      if (other.offset >= end(one) || one.offset >= end(other)) return []
      const isInside = (other.offset >= one.offset && end(other) <= end(one)) || (one.offset >= other.offset && end(one) <= end(other))
      if (!isInside) return ['two that cross']
      return [one, other].some(({ type }) => type === 'pre' || type === 'code') ? ['a look in code'] : one.type === 'blockquote' && other.type === 'blockquote' ? ['a quote in a quote'] : []
    }),
  ])
}

describe('a text in Telegram', () => {
  it('shows 60 texts with special signs as they are', () => {
    expect(SPECIAL.length).toBe(60)
    expect(SPECIAL.filter((text) => { const shown = telegramOf(literal(text)); return shown.text !== text || shown.entities.length > 0 })).toEqual([])
  })
  it('breaks with none of them either when nobody took care, alone or inside of a look', () => {
    const all = SPECIAL.flatMap((text) => [text, `**${text}**`, `> ${text}`, `- ${text}\n- ${text}`, `\`${text}\``, `before ${text} after *${text}*`, `| a | b |\n| --- | --- |\n| ${text} | 2 |`])
    expect(all.filter((text) => broken(telegramOf(text)).length > 0)).toEqual([])
  })
  it('has the looks of Markdown beside the words, and none of its signs in them', () => {
    const shown = telegramOf('# Tour 4\n\n**Gate** *four* is ~~closed~~ <u>open</u>, see `A-1`.\n\n```sh\nls *\n```\n\n> Mind the **dog**.')
    expect(shown.text).toBe('Tour 4\n\nGate four is closed open, see A-1.\n\nls *\n\nMind the dog.')
    expect(looks(shown)).toEqual(['bold: Tour 4', 'bold: Gate', 'italic: four', 'strikethrough: closed', 'underline: open', 'code: A-1', 'pre: ls *', 'blockquote: Mind the dog.', 'bold: dog'])
    expect(shown.entities.find(({ type }) => type === 'pre')).toMatchObject({ language: 'sh' })
    expect(broken(shown)).toEqual([])
  })
  it('makes one piece of a heading that has bold words in it, and leaves code in it alone', () => {
    expect(looks(telegramOf('## The **big** tour `x`'))).toEqual(['bold: The big tour', 'code: x'])
  })
  it('always shows where a link leads, and hides no address behind words', () => {
    expect(telegramOf('Pay at [our bank](https://evil.example.test/pay).')).toEqual({ text: 'Pay at our bank (https://evil.example.test/pay).', entities: [] })
    expect(telegramOf('See https://example.test/a_b and [example.test/x](https://example.test/x) or [kim@example.test](mailto:kim@example.test).').text).toBe('See https://example.test/a_b and example.test/x or kim@example.test.')
  })
  it('has lists, things to do and tables as people read them on a telephone', () => {
    expect(telegramOf('1. Berlin\n2. Hamburg\n   - Harbour\n\n- [x] fuel\n- [ ] papers').text).toBe('1. Berlin\n2. Hamburg\n   • Harbour\n\n☑ fuel\n☐ papers')
    const table = telegramOf('| Town | Parcels |\n| --- | --- |\n| Köln | 4 |\n| Bad Homburg | 12 |')
    expect(table).toEqual({ text: 'Town         Parcels\n-----------  -------\nKöln         4\nBad Homburg  12', entities: [{ type: 'pre', offset: 0, length: 72 }] })
  })
  it('counts an emoji as Telegram does: in units of UTF-16', () => {
    expect(telegramOf('👍🏽 **ok**')).toEqual({ text: '👍🏽 ok', entities: [{ type: 'bold', offset: 5, length: 2 }] })
  })
})

describe('a long text in Telegram', () => {
  const long = `**${'The road to the north is closed. '.repeat(200).trim()}**\n\nThe rest is as it was.`
  it('goes on with its look in the next message', () => {
    const all = inMessages(telegramOf(long), 4_096)
    expect(all.length).toBe(2)
    expect(all.map(({ text }) => text.length <= 4_096)).toEqual([true, true])
    expect(all.flatMap(broken)).toEqual([])
    expect(all.map(({ entities }) => entities.map(({ type, offset }) => [type, offset]))).toEqual([[['bold', 0]], [['bold', 0]]])
    expect(all[1]!.text.slice(all[1]!.entities[0]!.length)).toBe('\n\nThe rest is as it was.')
    expect(all[0]!.text.at(-1)).toBe('.')
  })
  it('breaks nowhere, wherever the 60 texts stand in it', () => {
    const text = SPECIAL.map((one, index) => (index % 3 === 0 ? `**${one}** and ${one}` : index % 3 === 1 ? `> ${one}` : `- \`${one}\` 👍🏽`)).join('\n\n')
    for (const most of [60, 97, 200, 1_024]) expect(inMessages(telegramOf(text), most).filter((one) => broken(one).length > 0 || one.text.length > most || one.text.trim() === '')).toEqual([])
  })
})
