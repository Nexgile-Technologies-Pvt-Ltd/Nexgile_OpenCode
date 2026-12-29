import { describe, expect, test } from 'bun:test'
import { randomFrom } from '../../testing/index.ts'
import { sentencesOf } from '../sentences.ts'

const cut = (text: string): string[] => sentencesOf(text).map(({ start, end }) => text.slice(start, end))

describe('an answer is cut into its sentences', () => {
  test.each<[string, string[]]>([
    ['The refund is paid. The case is closed.', ['The refund is paid.', 'The case is closed.']],
    ['Is that right? Yes! We pay… Soon.', ['Is that right?', 'Yes!', 'We pay…', 'Soon.']],
    ['One sentence without an end', ['One sentence without an end']],
    ['It is in hall 4. Ben orders it.', ['It is in hall 4.', 'Ben orders it.']],
    ['The limit is 62. Its length is 3. It is fine.', ['The limit is 62.', 'Its length is 3.', 'It is fine.']],
    ['Das gilt ab dem 3. Mai. Die 7. Klasse kommt am 4. Juni.', ['Das gilt ab dem 3. Mai.', 'Die 7. Klasse kommt am 4. Juni.']],
    ['', []],
    [' \n\t\n ', []],
    ['...', []],
  ])('%j', (text, sentences) => expect(cut(text)).toEqual(sentences))

  test.each([
    'Dr. Lind decides on the 3. of May.',
    'We pay e.g. EUR 12.50 for it.',
    'Wir zahlen z. B. 12,50 EUR bzw. mehr.',
    'It costs 1.500 EUR or 1,500.00 USD.',
    'See Art. 5 Abs. 2 Nr. 3 of the law.',
    'Müller GmbH & Co. pays it.',
    'He said "Yes, we pay." and left.',
    'The page is www.example.test/refund.html today.',
  ])('one sentence: %s', (text) => expect(cut(text)).toEqual([text]))

  test('the sign of a source belongs to the sentence before it', () => {
    expect(cut('We pay it back. [source 1] It takes 14 days [source 2]. Good. [source 1] [source 3]')).toEqual(['We pay it back. [source 1]', 'It takes 14 days [source 2].', 'Good. [source 1] [source 3]'])
  })

  test('each item of a list is one, with its sign', () => {
    const text = 'You can:\n- send it back\n- keep it. Then we pay half.\n\n1. Write to us\n2) Wait'
    expect(sentencesOf(text).map(({ start, end, sign }) => [sign, text.slice(start, end)])).toEqual([[undefined, 'You can:'], ['-', 'send it back'], ['-', 'keep it.'], [undefined, 'Then we pay half.'], ['1.', 'Write to us'], ['2)', 'Wait']])
  })

  test('each row of a table is one, with the names of its columns', () => {
    const text = 'Our times:\n\n| Kind | Days |\n| --- | ---: |\n| Lamp | 14 |\n| Sofa \\| bed | 30 |\n\nThat is all.'
    expect(sentencesOf(text).map(({ start, end, row }) => row ?? text.slice(start, end))).toEqual(['Our times:', 'Kind: Lamp; Days: 14', 'Kind: Sofa | bed; Days: 30', 'That is all.'])
  })

  test('a heading, a quote and code are not mixed with what stands around them', () => {
    expect(cut('# Your refund\nWe pay it.\n> You wrote: pay me\n\n```\ntotal = 5\npaid = 0\n```\nRegards')).toEqual(['Your refund', 'We pay it.', 'You wrote: pay me', 'total = 5', 'paid = 0', 'Regards'])
  })

  test('a line that had no room goes on in the next one, and a short line does not', () => {
    const long = 'We are sorry that your parcel was lost on its way to you, and we'
    expect(cut(`${long}\npay everything back.`)).toEqual([`${long}\npay everything back.`])
    expect(cut('Petra Weber\nHill Street 5\nSpringfield')).toEqual(['Petra Weber', 'Hill Street 5', 'Springfield'])
  })

  test('texts without spaces between the sentences', () => expect(cut('合計は5000円です。明日届きます。')).toEqual(['合計は5000円です。', '明日届きます。']))

  test('whatever the text is: the parts stand in it in their order, and no word is left out', () => {
    const pieces = ['We pay', ' it back', '. ', '.\n', '\n\n', '- ', '1. ', '| a | b |\n', '| --- | --- |\n', '```\n', '> ', '# ', ' [source 1]', ' [no source 2]', '!', '?', '…', ' Dr. ', 'z. B. ', '5,000.00', ' EUR', '。', '\t', '*', '**', 'ü', '😀', ':', '\r\n', '(', ')', '"', '---\n']
    for (let seed = 0; seed < 3_000; seed++) {
      const random = randomFrom(seed)
      const text = Array.from({ length: 1 + random.below(24) }, () => random.pick(pieces)).join('')
      const parts = sentencesOf(text)
      let from = 0
      let between = ''
      for (const { start, end } of parts) {
        expect(start).toBeGreaterThanOrEqual(from)
        expect(end).toBeGreaterThan(start)
        between += `${text.slice(from, start)} `
        from = end
      }
      between += text.slice(from)
      // what stands between them are signs, numbers of a list, heads of tables and signs of sources
      if (!text.includes('|') && !text.includes('source')) expect({ seed, between: between.replace(/\d{1,3}\. /gu, '').match(/\p{L}+/gu) }).toEqual({ seed, between: null })
    }
  })

  test('a very long text is cut at once', () => {
    const text = 'The refund of EUR 12.50 is paid on 4 May. '.repeat(20_000)
    const before = performance.now()
    expect(sentencesOf(text)).toHaveLength(20_000)
    expect(sentencesOf('a'.repeat(400_000))).toHaveLength(1)
    expect(sentencesOf(`${' '.repeat(200_000)}x`)).toHaveLength(1)
    expect(performance.now() - before).toBeLessThan(3_000)
  })
})

/** The borders of each rule: what stands just inside it, and what does not any more. */
describe('to the character', () => {
  const letters = (many: number): string => `T${'o'.repeat(many - 1)}`
  test.each<[string, string, string[]]>([
    ['a day has one or two digits before its month', 'Lieferung 3. Mai 2026 an uns. Lieferung 13. Mai 2026 an uns.', ['Lieferung 3. Mai 2026 an uns.', 'Lieferung 13. Mai 2026 an uns.']],
    ['and three are none', 'He lives in room 123. May we call him?', ['He lives in room 123.', 'May we call him?']],
    ['a count has up to three', 'Das ist der 123. Besuch. Das Jahr war das 2026. Wir zahlen.', ['Das ist der 123. Besuch.', 'Das Jahr war das 2026.', 'Wir zahlen.']],
    ['a small letter behind a full stop begins a sentence all the same', 'The parcel is lost. we send it again.', ['The parcel is lost.', 'we send it again.']],
    ['a blank line ends a sentence without a sign', 'The parcel is lost\n\nand we send it again', ['The parcel is lost', 'and we send it again']],
    ['and so does a line of three signs', 'The parcel is lost\n***\nand gone\n---\nfor good\n_ _ _\nas it seems', ['The parcel is lost', 'and gone', 'for good', 'as it seems']],
    ['and a line of code, whatever stands in it', 'The parcel is lost\n~~~\nid | lost\n# no head\n~~~\nand gone', ['The parcel is lost', 'id | lost', '# no head', 'and gone']],
    ['a heading does not go on', '# Refund\nwe pay it back', ['Refund', 'we pay it back']],
    ['a heading has up to six signs, near the border', '###### Refund\n####### Refund\n    # Refund', ['Refund', '####### Refund', '# Refund']],
    ['a line of 60 signs goes on, and one of 59 does not', `${letters(60)}\nThe next.\n\n${letters(59)}\nThe next.`, [`${letters(60)}\nThe next.`, letters(59), 'The next.']],
    ['the last line of several counts', `${letters(60)}\n${letters(60)}\nThe next.\n\n${letters(60)}\n${letters(59)}\nThe next.`, [`${letters(60)}\n${letters(60)}\nThe next.`, `${letters(60)}\n${letters(59)}`, 'The next.']],
    ['a line with an upright line in it is no table', 'We open at 8 | we close at 5.\nCome soon.', ['We open at 8 | we close at 5.', 'Come soon.']],
    ['the name of a source has up to 300 signs', `Paid. [source ${'a'.repeat(300)}] Lost.`, [`Paid. [source ${'a'.repeat(300)}]`, 'Lost.']],
    ['and what is longer is a text', `Paid. [source ${'a'.repeat(301)}] Lost.`, ['Paid.', `[source ${'a'.repeat(301)}] Lost.`]],
    ['a source alone claims nothing', `[source 1]\n\n[source ${'a'.repeat(300)}]\n\nPaid.`, ['Paid.']],
  ])('%s', (_, text, sentences) => expect(cut(text)).toEqual(sentences))

  test('a day at the beginning of a line is no sign of an item', () => {
    const signs = (text: string) => sentencesOf(text).map(({ start, end, sign }) => [text.slice(start, end), sign])
    expect(signs('4. Mai: Beginn\n12. Juni: Ende')).toEqual([['4. Mai: Beginn', undefined], ['12. Juni: Ende', undefined]])
    expect(signs('- 1. März 2026: Beginn')).toEqual([['1. März 2026: Beginn', '-']])
    // a list, whose items begin with the name of a month
    expect(signs('1. May I ask?\n2. March is late.\n3) Pay.\n4. Mai')).toEqual([['May I ask?', '1.'], ['March is late.', '2.'], ['Pay.', '3)'], ['Mai', '4.']])
  })
  test('the sign of an item has up to three digits', () => {
    expect(sentencesOf('123. Paid\n1234. Paid').map(({ sign }) => sign)).toEqual(['123.', undefined, undefined])
  })

  test('a row with a minus in it is no head of the row before it', () => {
    expect(sentencesOf('| Day | Hours |\n|---|---|\n| 1 | 2 |\n| 3 | 4-5 |').map(({ row }) => row)).toEqual(['Day: 1; Hours: 2', 'Day: 3; Hours: 4-5'])
    expect(sentencesOf('We open at 8 | we close at 5.')[0]!.row).toBeUndefined()
  })
})
