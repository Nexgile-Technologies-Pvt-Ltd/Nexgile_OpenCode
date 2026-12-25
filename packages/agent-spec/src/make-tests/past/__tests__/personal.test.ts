/** Personal data is out before anything is kept, and what may still be a name is shown to a person. */
import { describe, expect, test } from 'bun:test'
import { type PersonalColumn, perhapsNames, Replacer } from '../personal.ts'
import { find } from './find.ts'

const isCard = (text: string) => [...text.replaceAll(' ', '')].reverse().reduce((sum, digit, index) => sum + (index % 2 ? (Number(digit) * 2 > 9 ? Number(digit) * 2 - 9 : Number(digit) * 2) : Number(digit)), 0) % 10 === 0
const isIban = (text: string) => BigInt([...(text.replaceAll(' ', '').slice(4) + text.slice(0, 4))].map((sign) => parseInt(sign, 36)).join('')) % 97n === 1n

const row = (replacer: Replacer, ...values: Array<[PersonalColumn, string]>) => replacer.forRow(values.map(([kind, value]) => ({ kind, value })))

describe('what a person named, and what has a shape', () => {
  test('the name of the column is gone from every text of the row, in every way in which it is written', () => {
    const personal = row(new Replacer(find), ['name', 'Miller, Jane'])
    const letter = 'Dear team,\nI am Jane Miller (JANE  MILLER). Mr. Miller pays. Jane’s lamp is broken; millers and Janet are others.\nWrite to jane.miller@corp.example.\nJ. Miller'
    const clean = personal.text(letter)
    expect(clean).toBe('Dear team,\nI am Ada Example (Ada Example). Mr. Example pays. Ada lamp is broken; Example and Janet are others.\nWrite to person1@example.test.\nJ. Example')
    expect(personal.value('Miller, Jane')).toBe('Ada Example')
    expect(Object.fromEntries(personal.replaced)).toEqual({ email: 1, name: 7 })
  })

  test('the same person has the same made-up name in every row, and another one has another', () => {
    const replacer = new Replacer(find)
    const names = ['Jane Miller', 'Tom Okafor', 'jane  miller', 'Zoë Ångström'].map((name) => row(replacer, ['name', name]).value(name))
    expect(names).toEqual(['Ada Example', 'Ben Example', 'Ada Example', 'Cora Example'])
    expect(row(replacer, ['number', 'K-4711']).value({ id: 'K-4711', note: 'for K-4711', list: ['K-4711', 5, null] })).toEqual({ id: 'K-0001', note: 'for K-0001', list: ['K-0001', 5, null] })
  })

  test('two ways of writing one name, and one value in two columns that a person called differently', () => {
    const replacer = new Replacer(find)
    expect([row(replacer, ['name', 'Miller, Jane']).value('Miller, Jane'), row(replacer, ['name', 'Jane Miller']).value('Jane Miller')]).toEqual(['Ada Example', 'Ada Example'])
    const both = row(replacer, ['number', 'K-4711'], ['other', 'K-4711'])
    expect(both.value({ customer: 'K-4711', paid_by: 'K-4711' })).toEqual({ customer: 'K-0001', paid_by: 'K-0001' })
    expect(row(replacer, ['other', 'K-4711']).value('K-4711')).toBe('K-0001')
  })

  test('a number keeps its form, so it fits the same field', () => {
    const replacer = new Replacer(find)
    expect(['4711', 'DE-2026/00417', 'JSMITH42', 'A7', '12', '99'].map((value) => replacer.madeUp('number', value))).toEqual(['1001', 'DE-0000/00002', 'X000003', 'A4', '15', '16'])
    // no room for the twelfth in one digit
    for (let index = 0; index < 5; index++) replacer.madeUp('number', `Q${index}`)
    expect([replacer.madeUp('number', 'B7'), replacer.madeUp('number', '8')]).toEqual(['X000012', '1000013'])
    // as a number in a JSON file
    const personal = row(replacer, ['number', '4711'], ['other', '815'])
    expect(personal.value({ id: 4711, other: 815, amount: 4712 })).toEqual({ id: 1001, other: 1, amount: 4712 })
  })

  test('different accounts and cards stay different, and nobody has them', () => {
    const text = row(new Replacer(find)).text('IBAN DE12 5001 0517 0648 4898 90 and DE12500105170648489890, not DE75 5121 0800 1245 1261 99; a@b.example, c@d.example, a@b.example')
    expect(text).toBe('IBAN DE89 3704 0044 0532 0130 00 and DE89 3704 0044 0532 0130 00, not DE09 0000 0000 0000 0000 01; person1@example.test, person2@example.test, person1@example.test')
    const replacer = new Replacer(find)
    const cards = Array.from({ length: 200 }, (_, index) => replacer.madeUp('card', `4111 ${index}`))
    const accounts = Array.from({ length: 200 }, (_, index) => replacer.madeUp('iban', `DE ${index}`))
    expect([new Set(cards).size, new Set(accounts).size]).toEqual([200, 200])
    expect(cards.every(isCard) && accounts.every(isIban)).toBe(true)
    expect(new Set(Array.from({ length: 5_000 }, (_, index) => replacer.madeUp('phone', `0${index}`))).size).toBe(5_000)
  })

  test('a name that is also a word is replaced only as a name', () => {
    expect(row(new Replacer(find), ['name', 'Will Young']).text('I will pay when I am young. Will Young, or will young, or just Will')).toBe('I will pay when I am young. Ada Example, or Ada Example, or just Ada')
  })

  test('a very short name: as a whole value, and with its capital letter', () => {
    const personal = row(new Replacer(find), ['name', 'Li'], ['other', '7'])
    expect([personal.value('Li'), personal.value(' LI '), personal.text('Li said: "Lisa, li, 7 lamps."'), personal.value('7')]).toEqual(['Ada Example', 'Ada Example', 'Ada Example said: "Lisa, li, 7 lamps."', '(left out 1)'])
  })

  test('scripts that write no blanks between words, and letters made of two signs', () => {
    expect(row(new Replacer(find), ['name', '李雷']).text('我叫李雷，灯坏了。')).toBe('我叫Ada Example，灯坏了。')
    expect(row(new Replacer(find), ['name', 'أحمد']).text('من أحمد')).toBe('من Ada Example')
    expect(row(new Replacer(find), ['name', 'Zoë'.normalize('NFD')]).text('Here is Zoë.')).toBe('Here is Ada Example.')
  })

  test('500 people have 500 names', () => {
    const replacer = new Replacer(find)
    expect(new Set(Array.from({ length: 500 }, (_, index) => replacer.madeUp('name', `Person ${index}`))).size).toBe(500)
  })

  test('a name that is a pattern or a word that every object has does no harm', () => {
    for (const name of ['(.*)+$', '__proto__', '\\p{L}', 'a|b', '$&']) expect(row(new Replacer(find), ['name', name]).text(`x ${name} y`)).toStartWith('x ')
    // the sign with which places are marked
    expect(row(new Replacer(find), ['name', 'Jane']).text('\u00005\u0000 Jane \u00000\u0000')).toBe('5 Ada Example 0')
  })
})

describe('what may still be a name', () => {
  test.each([
    ['Dear Mr Okafor,\nthank you.', ['Okafor']],
    ['Hallo Frau Dr. Ångström-Weiß, danke!', ['Ångström-Weiß']],
    ['The lamp is broken.\n\nKind regards,\nTom Okafor', ['Tom Okafor']],
    ['Die Lampe ist kaputt.\nMit freundlichen Grüßen\n\nJürgen von der Heide', ['Jürgen von der Heide']],
    ['I spoke with Tom Okafor on Monday.', ['Tom Okafor']],
    ['Tom Okafor called today. Ana Souza Lima knows it.', ['Souza Lima', 'Tom Okafor', 'Ana Souza Lima']],
    // one word too many is better than half a name: a person chooses
    ['Yesterday Tom Okafor called.', ['Tom Okafor', 'Yesterday Tom Okafor']],
    ['my name is Tom', ['Tom']],
    ['Hola María, gracias.', ['María']],
    // the family name was in a column and is replaced: what is left of the person is what is in the file
    ['We told Maria Ada Example about it.', ['Maria']],
    ['It was Ada Example Reyes who called.', ['Reyes']],
    ['Käuferin Ben Muster hat zu viel bezahlt', ['Käuferin']],
  ] as Array<[string, string[]]>)('%s', (text, names) => expect(perhapsNames(text).names).toEqual(names))

  test.each(['Dear Sir or Madam,\nthe lamp arrived broken.', 'Dear Support Team, please help.', 'Die Lampe kam kaputt an. Ich möchte mein Geld zurück.', 'Mit freundlichen Grüßen\nIhr Kundendienst', 'Hello Ada Example, thank you.\nBest,\nBen Example', 'I want my money back.', 'Please Help me. The Invoice is wrong. Our Order never came.', 'Neue Rechnung bitte. Defektes Gerät kam an.', 'Dear Customer Service, hello.', 'Ada Example knows it. Ben Example too.'])('nobody in: %s', (text) => expect(perhapsNames(text)).toEqual({ names: [], isBlind: false }))

  test('a script without capital letters is said and not searched', () => {
    expect(perhapsNames('我叫李雷，灯坏了。').isBlind).toBe(true)
    expect(perhapsNames('اسمي أحمد والمصباح مكسور').isBlind).toBe(true)
  })

  test('a long hostile text takes no time', () => {
    const started = performance.now()
    for (const text of ['Aa '.repeat(100_000), 'regards '.repeat(50_000), `Dear ${'A'.repeat(300_000)}`, 'Mr '.repeat(100_000), 'von de '.repeat(50_000)]) {
      perhapsNames(text)
      row(new Replacer(find), ['name', 'Aa Bb Cc']).text(text)
    }
    expect(performance.now() - started).toBeLessThan(5_000)
  }, 30_000)
})
