import { describe, expect, test } from 'bun:test'
import { marksIn, messagesOf } from '../index.ts'

const marks = (text: string, hasTags = false): string[] => marksIn(text, { hasTags }).map(({ of, written }) => `${of}: ${written}`)

describe('signs of Markdown', () => {
  test.each<[string, string[]]>([
    ['Dear Anna,\n\n**Your lamp** is on its way.', ['bold: **Your lamp**']],
    ['You get a **refund of €129.00** back.', ['bold: **refund of €129.00**']],
    ['Liebe Anna, „**morgen**“ kommen wir.', ['bold: **morgen**']],
    ['***Important*** please read.', ['bold: ***Important***']],
    ['__Your order__ is here.', ['bold: __Your order__']],
    ['## Your order\n\nIt is on its way.', ['heading: ## Your order']],
    ['# Your order\n\nIt is on its way.', ['heading: # Your order']],
    ['Follow it here: [Track it](https://lamps.test/t/1).', ['link: [Track it](https://lamps.test/t/1)']],
    ['Write to [us](mailto:service@lamps.test).', ['link: [us](mailto:service@lamps.test)']],
    ['![Lamp](https://lamps.test/a.png)', ['link: ![Lamp](https://lamps.test/a.png)']],
    ['Here:\n\n| Part | Price |\n| --- | ---: |\n| Lamp | 49.90 |', ['table: | Part | Price |\n| --- | ---: |']],
    ['Here:\nPart | Price\n--- | ---\nLamp | 49.90', ['table: Part | Price\n--- | ---']],
    ['Enter `K-4711` there.', ['code: `K-4711`']],
    ['Run this:\n```\nlamp on\n```', ['code: ```']],
    ['Please:\n- [ ] send a photo\n- [x] order number', ['box: - [ ] send a photo']],
    ['It costs ~~49.90~~ 39.90.', ['struck: ~~49.90~~']],
    ['## Your order\n\n**Lamp** and **shade**. [Track it](https://lamps.test/t)', ['heading: ## Your order', 'bold: **Lamp**', 'link: [Track it](https://lamps.test/t)']],
    ['| **Part** | Price |\n|---|---|\n| Lamp | 4 |', ['table: | **Part** | Price |\n|---|---|', 'bold: **Part**']],
  ])('%p', (text, found) => expect(marks(text)).toEqual(found))

  test.each([
    'Dear Anna,\n\nplease send us:\n\n- a photo\n- the number of your order\n\nKind regards\nYour lamp shop',
    '1. Unplug the lamp.\n2. Wait.\n\n* One star is a list too.',
    'Your card ****1234 was charged, and **** **** **** 4711 was not.',
    'IBAN DE02 **** **** **** 51',
    '2 * 3 * 4 = 24, and 2**3 is 8, 2**3**2 is 512',
    'WhatsApp writes *bold* and _slanted_ and ~gone~ so.',
    'Your number is # 4711 and #4711.',
    '#1 in lamps\nsince 1985',
    '# 4711\n\nis your number.',
    'The price* is without the tax.\n\n* plus 19 %',
    '** Please read this first',
    'Prices ** and times ** can change',
    'The file __init__.py and snake__case__name and ./__tests__/a.ts',
    'Name: ____________  Day: ____________',
    'A | B, and nothing else | here',
    '-----\nYour lamp shop\n-----',
    'You find it at https://lamps.test/track?id=1 (until Friday).',
    'See [1] and [EXTERNAL] and [Ticket 4711] (new).',
    'The note says [Track it](later).',
    "It is 5' 3`` tall, l`eau, and ``",
    'Use 5~6 lamps ~ and ~~',
    'On Monday Anna wrote:\n> **hello** [x](https://a.test)',
    'Yes.\n\nOn Fri, 8 Jan 2027 at 10:00, Anna wrote:\n> **hello** [x](https://a.test)',
    '', ' ', '**', '****', '__', '`', '```', '| --- |', '[](https://a.test)',
  ])('quiet: %p', (text) => expect(marks(text)).toEqual([]))

  test('tags only where no page is', () => {
    const text = 'Hello Anna,<br><b>your lamp</b> is here. 3 < 4 and a <- b, x<y> z'
    expect(marks(text)).toEqual([])
    expect(marks(text, true)).toEqual(['tag: <br>'])
    expect(marks('<p>Hello Anna</p>', true)).toEqual(['tag: <p>Hello Anna</p>'])
    expect(marks('Anna <anna@example.test> wrote, and 3 < 4 > 2', true)).toEqual([])
  })

  test('long texts and nasty ones end soon', () => {
    const began = performance.now()
    for (const one of ['**a', '[a](', '| a ', '__a', '`a', '~~a', '<b>', '## a\n', '- [ ] a\n', '|---', '*', '[', '# a\n']) marks(one.repeat(60_000), true)
    expect(performance.now() - began).toBeLessThan(8_000)
  })
})

describe('text messages', () => {
  const say = (text: string): string => (({ are, could, signs }) => `${are} ${could} ${signs.join('')}`)(messagesOf(text))
  test.each<[string, number, string]>([
    ['a', 160, '1 1 '], ['a', 161, '2 2 '], ['a', 306, '2 2 '], ['a', 307, '3 3 '], ['a', 459, '3 3 '], ['a', 460, '4 4 '],
    ['ä', 160, '1 1 '], ['€', 80, '1 1 '], ['€', 81, '2 2 '],
    ['ł', 70, '1 1 '], ['ł', 71, '2 2 '], ['ł', 134, '2 2 '], ['ł', 135, '3 3 '],
    ['Ж', 71, '2 2 '], ['灯', 71, '2 2 '],
    ['–', 70, '1 1 '], ['–', 71, '2 1 –'],
  ])('%s %d times: %s', (sign, times, is) => expect(say(sign.repeat(times))).toBe(is))

  test('one dash among 160 signs', () => {
    const text = 'Your lamp is on its way - it comes on Friday between 10 and 12. '.repeat(3).slice(0, 160)
    expect(text).toHaveLength(160)
    expect(say(text)).toBe('1 1 ')
    expect(say(text.replace('-', '–'))).toBe('3 1 –')
    expect(say(text.replace('-', '–').replace('Your', '“Your”').slice(0, 160))).toBe('3 1 “”–')
  })
  test('a picture between the words, whatever it is made of', () => {
    const text = `${'Your lamp is here. '.repeat(5)}`
    for (const picture of ['💡', '👍🏽', '👩‍🔧', '❤️', '🇩🇪', '1️⃣', '✅']) expect([picture, say(text + picture)]).toEqual([picture, `2 1 ${picture}`])
  })
  test('a letter that the language needs is no mistake, and the sign beside it changes nothing', () => {
    expect(say('Twoja lampa już jest – odbierz ją w piątek. '.repeat(2))).toBe('2 2 ')
    expect(say('Η λάμπα σας είναι εδώ – ελάτε. '.repeat(3))).toBe('2 2 ')
  })
  test('a sign of two places is not cut in the middle', () => {
    expect(say(`${'a'.repeat(152)}€${'a'.repeat(152)}`)).toBe('3 3 ')
    expect(say(`${'a'.repeat(151)}€${'a'.repeat(153)}`)).toBe('2 2 ')
    expect(say(`${'ł'.repeat(66)}😀${'ł'.repeat(66)}`)).toBe('3 2 😀')
  })
  test('"…" is three signs in the table', () => {
    expect(say('…'.repeat(60))).toBe('1 1 ')
    expect(say(`${'a'.repeat(69)}……`)).toBe('2 1 …')
  })
  test('nothing at all is one', () => expect(say('')).toBe('1 1 '))
})
