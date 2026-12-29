/** How a text is cut into parts, and which of them fit a question. */
import { describe, expect, test } from 'bun:test'
import type { Block } from '@nexgile/agent-spec/documents'
import { randomFrom } from '../../testing/random.ts'
import { longestStop } from '../../testing/standstill.ts'
import { chooseParts, partsOf, type Part } from '@nexgile/agent-spec/documents'
import { likeness, wordsOf } from '@nexgile/agent-spec/documents'

const textOf = (blocks: Block[]) => ({ blocks })
const sentence = (n: number) => `This is the sentence with the number ${n}. `

describe('parts', () => {
  test('two chapters or two pages never share a part, and small pieces of one do', () => {
    expect(partsOf(textOf([{ text: 'A', level: 1 }, { text: 'one' }, { text: 'two' }, { text: 'B', level: 2 }, { text: 'three' }, { text: 'C', level: 1 }, { text: 'four' }]))).toEqual([
      { place: 'A', text: 'one\ntwo' }, { place: 'A > B', text: 'three' }, { place: 'C', text: 'four' },
    ])
    expect(partsOf(textOf([{ text: 'one', page: 1 }, { text: 'two', page: 2 }, { text: 'three', page: 2 }]))).toEqual([{ place: 'Page 1', text: 'one' }, { place: 'Page 2', text: 'two\nthree' }])
  })

  test('a long piece is cut at the ends of sentences, and nothing of it is lost', () => {
    const long = Array.from({ length: 200 }, (_, i) => sentence(i)).join('').trim()
    const parts = partsOf(textOf([{ text: 'Rules', level: 1 }, { text: long }]))
    expect(parts.length).toBeGreaterThan(4)
    for (const { place, text } of parts) {
      expect(place).toBe('Rules')
      expect(text.length).toBeLessThanOrEqual(1_600)
      expect(text).toEndWith('.')
    }
    expect(parts.map(({ text }) => text).join(' ')).toBe(long)
  })

  test('one without a sentence is cut anywhere, but never inside a sign', () => {
    const long = 'x😀'.repeat(3_000)
    const parts = partsOf(textOf([{ text: long }]))
    expect(parts.map(({ text }) => text).join('')).toBe(long)
    expect(parts.every(({ text }) => text.isWellFormed())).toBe(true)
    expect(partsOf(textOf([{ text: '返品は三十日以内です。'.repeat(400) }])).every(({ text }) => text.endsWith('。'))).toBe(true)
  })

  test('a heading of any length costs no time, and its place has its beginning only', () => {
    const begun = performance.now()
    const parts = partsOf(textOf([{ text: 'a'.repeat(3_000_000), level: 1 }, { text: 'b', level: 2 }, ...Array.from({ length: 200_000 }, () => ({ text: 'x' }))]))
    expect([parts[0]!.place, parts.at(-1)!.place, parts.length]).toEqual([`${'a'.repeat(119)}…`, `${'a'.repeat(119)}… > b`, 1_875 + 250])
    expect(parts.slice(0, 1_875).map(({ text }) => text).join('')).toBe('a'.repeat(3_000_000))
    expect(performance.now() - begun).toBeLessThan(2_000)
  })

  test('a heading without a text below it is a text of the chapter above it, such as the questions of a form that nobody has filled in', () => {
    const [h1, h2, h3] = [1, 2, 3].map((level) => (text: string): Block => ({ text, level })) as [(text: string) => Block, (text: string) => Block, (text: string) => Block]
    const parts = (...blocks: Block[]) => partsOf(textOf(blocks)).map(({ place, text }) => `${place}: ${text}`)
    expect(parts(h1('A'), h2('B'))).toEqual(['A: B'])
    expect(parts(h1('A'))).toEqual([': A'])
    expect(parts(h1('Claim form'), h1('1. About you'), h2('1.1 Name'), h2('1.2 Address'), { text: 'With the postcode' }, h2('1.3 Phone'), h2('1.4 Email'), h1('2. Sign'), { text: 'Date' }, h2('Thank you'))).toEqual([
      ': Claim form', '1. About you: 1.1 Name', '1. About you > 1.2 Address: With the postcode', '1. About you: 1.3 Phone\n1.4 Email', '2. Sign: Date', '2. Sign: Thank you',
    ])
    // a heading that has a text somewhere below it stands in the place of that text, and is not said once more
    expect(parts(h1('A'), h2('B'), h3('C'), { text: 'x' }, h1('D'), h2('E'), h3('F'), h3('G'), h1('H'))).toEqual(['A > B > C: x', 'D > E: F\nG', ': H'])
    expect(parts(h1('A'), h2('B'), { text: 'x' }, h2('B'), h2('B'), { text: 'y' })).toEqual(['A > B: x', 'A: B', 'A > B: y'])
    // what begins a part once more does not stand in front of a heading, nor a heading in front of a text
    expect(partsOf(textOf([h1('A'), { text: 'One. Two.' }, h2('B'), h2('C'), { text: 'Three.' }]), Infinity, { length: 100, shared: 20 })).toEqual([{ place: 'A', text: 'One. Two.' }, { place: 'A', text: 'B' }, { place: 'A > C', text: 'Three.' }])
    const many = parts(...Array.from({ length: 1_000 }, (_, i) => h2(`Question ${i}`)))
    expect([many.length, many.map((part) => part.slice(2)).join('\n')]).toEqual([9, Array.from({ length: 1_000 }, (_, i) => `Question ${i}`).join('\n')])
  })

  test('a heading that is a whole paragraph stands in the text too, and the place says how it begins', () => {
    const long = `If you were made redundant because your employer became insolvent, ${'you must fill in this part, '.repeat(9)}and sign it.`
    const [first, ...others] = partsOf(textOf([{ text: long, level: 2 }, { text: 'Yes or no' }]))
    expect([first!.text, others]).toEqual([`${long}\nYes or no`, []])
    expect(first!.place).toMatch(/^If you were made redundant .{60,90}[a-z,]…$/)
    expect(partsOf(textOf([{ text: long, level: 2 }, { text: 'Next', level: 2 }])).map(({ text }) => text)).toEqual([long, 'Next'])
  })

  test('the lowest heading stands in the place whole, however long the ones above it are', () => {
    const placed = (...headings: string[]) => partsOf(textOf([...headings.map((text, i) => ({ text, level: i + 1 })), { text: 'x' }])).at(-1)!.place
    const upper = 'Regulation on the definition, description, presentation and labelling of spirit drinks'
    const place = placed(upper, 'Geographical indications and what may be called by their names', 'Article 21', 'Which files the producers send in, and who looks at them')
    expect(place).toBe('Regulation on the definition, description, presentation and… > Geographical indications and what may be called by their names > Article 21 > Which files the producers send in, and who looks at them')
    for (const depth of [1, 2, 3, 6, 9]) {
      const all = Array.from({ length: depth }, (_, i) => `${i} ${'wort '.repeat(30)}`.slice(0, 118))
      const said = placed(...all)
      expect(said.length).toBeLessThanOrEqual(200)
      expect(said).toEndWith(all.at(-1)!.trimEnd())
    }
    expect(placed(...'abcdefghi'.split(''), 'z'.repeat(110))).toBe(`${'abcdefghi'.split('').join(' > ')} > ${'z'.repeat(110)}`)
    expect(placed('😀'.repeat(300), '😀'.repeat(300))).toSatisfy((said) => said.isWellFormed() && said.length <= 200)
  })
})

describe('words', () => {
  test('in scripts with and without spaces', () => {
    expect(wordsOf('Wie lange ist die Rücksendefrist?')).toEqual(['wie', 'lange', 'ist', 'die', 'rücksendefrist'])
    expect(wordsOf('متى يعود المال؟')).toEqual(['متى', 'يعود', 'المال'])
    expect(wordsOf('返品の期限は何日ですか')).toContain('返品')
    expect(wordsOf('ﬁle Ａ')).toEqual(['file', 'a'])
    expect(wordsOf('?! …')).toEqual([])
  })

  test.each([['return', 'return', 1], ['return', 'returned', 0.6], ['Rücksendung', 'Rücksendungen', 0.6], ['order', 'ordinary', 0], ['reimbursement', 'reimburse', 0.6], ['orders', 'order', 0.6], ['refund', 'refuse', 0], ['the', 'them', 0], ['tax', 'taxi', 0]])('%s and %s: %p', (a, b, much) => {
    expect(likeness(a, b)).toBe(much)
    expect(likeness(b, a)).toBe(much)
  })
})

describe('the choice', () => {
  const document = (title: string, ...parts: Array<string | Part>) => ({ of: { title }, parts: parts.map((part, i) => (typeof part === 'string' ? { place: `Page ${i + 1}`, text: part } : part)) })
  const chosen = async (question: string, documents: Parameters<typeof chooseParts>[1], most = 5) => {
    const { chosen: found, more } = await chooseParts(question, documents, most)
    return { found: found.map(({ of, place }) => `${of.title}, ${place}`), more }
  }

  test('a word that few parts have counts more than one that all have', async () => {
    const documents = [document('A', 'The order is sent. The order is packed. The order is paid.', 'The order has a voucher.'), document('B', 'The order leaves the house.')]
    expect(await chosen('Which order has a voucher?', documents, 1)).toEqual({ found: ['A, Page 2'], more: true })
  })

  test('the place and the title count too, less than the text', async () => {
    const documents = [document('Handbook', { place: 'Fees', text: 'Five for each parcel.' }, { place: 'Greeting', text: 'Hello.' }), document('Parcels abroad', { place: 'Page 1', text: 'Nothing more.' }), document('Letter', { place: 'Page 1', text: 'The fees for parcels are five.' })]
    expect((await chosen('fees parcels', documents)).found).toEqual(['Letter, Page 1', 'Handbook, Fees', 'Parcels abroad, Page 1'])
  })

  test('of a document that the search found by another word, the beginning comes last', async () => {
    expect(await chosen('reimbursement', [document('Refunds', 'Money goes back.', 'Within five days.'), document('B', 'Every reimbursement is checked.')])).toEqual({ found: ['B, Page 1', 'Refunds, Page 1'], more: false })
  })

  test('the same score: the document that the search put first', async () => {
    expect((await chosen('fee', [document('First', 'The fee.'), document('Second', 'The fee.')])).found).toEqual(['First, Page 1', 'Second, Page 1'])
  })

  test('Japanese and Arabic', async () => {
    const documents = [document('規則', '配送は無料です。', '返品の期限は三十日です。'), document('قواعد', 'الشحن مجاني.', 'يعود المال خلال خمسة أيام.')]
    expect((await chosen('返品の期限は何日ですか', documents, 1)).found).toEqual(['規則, Page 2'])
    expect((await chosen('متى يعود المال؟', documents, 1)).found).toEqual(['قواعد, Page 2'])
  })

  test('a question without a word gives the beginnings', async () => {
    expect(await chosen('???', [document('A', 'one', 'two'), document('B', 'three')])).toEqual({ found: ['A, Page 1', 'B, Page 1'], more: false })
    expect(await chosen('x', [])).toEqual({ found: [], more: false })
  })

  test('is the same as when each word is held to each other, for any documents', async () => {
    const [STARTS, ENDS] = [['retu', 'refu', 'orde', 'ship', 'Rück', 'a', 'to', '返品', 'fee', '12'], ['', 'rn', 'rns', 'rned', 'nd', 'nds', 'sendung', 'r', 's', '期限']]
    const wrong: number[] = []
    for (let story = 1; story <= 400; story++) {
      const random = randomFrom(story * 7_919)
      const words = (most: number) => Array.from({ length: random.below(most) }, () => random.pick(STARTS) + random.pick(ENDS)).join(random.pick([' ', '. ', '\n']))
      const documents = Array.from({ length: random.below(6) }, (_, i) => ({ of: { title: `${words(4)} ${i}` }, parts: Array.from({ length: random.below(12) }, () => ({ place: words(3), text: words(random.pick([3, 40, 300])) })) }))
      const [question, most, isFromEach] = [words(random.pick([3, 12, 60])), random.below(12) + 1, random.below(2) === 0]
      if (!Bun.deepEquals(await chooseParts(question, documents, most, { isFromEach }), slowly(question, documents, most, isFromEach))) wrong.push(story)
    }
    expect(wrong).toEqual([])
  })

  /** Ten documents of a thousand parts, none of them the same. */
  const large = (): Parameters<typeof chooseParts>[1] => Array.from({ length: 10 }, (_, rank) => document(`Handbook ${rank}`, ...Array.from({ length: 1_000 }, (_, at) => ({ place: `Page ${at}`, text: `The rule number${at}x${rank} says when a lantern goes back to the shop. `.repeat(8) }))))
  const longest = (count: number) => Array.from({ length: count }, (_, i) => `lantern${i} rule${i}`).join(' ')

  test('everything else of the program goes on while it is made', async () => {
    const documents = large()
    let found: unknown[] = []
    const stopped = await longestStop(async () => {
      found = (await chooseParts(longest(200), documents, 10)).chosen
    })
    expect(found).toHaveLength(10)
    // 10 to 20 ms on a quiet machine. Before, it stood for all of it
    expect(stopped).toBeLessThan(250)
  }, 30_000)

  test('a long question costs about as much as a short one', async () => {
    const documents = large()
    const took = async (question: string) => {
      const times: number[] = []
      for (let i = 0; i < 3; i++) {
        const begun = performance.now()
        await chooseParts(question, documents, 10)
        times.push(performance.now() - begun)
      }
      return Math.min(...times)
    }
    const words = (count: number) => Array.from({ length: count }, (_, i) => `${i.toString(36)}lantern`).join(' ')
    expect(await took(words(3_000))).toBeLessThan(3 * (await took(words(8))))
  }, 60_000)

  test('it ends with the call that asked for it', async () => {
    const [documents, call] = [large(), new AbortController()]
    const choice = chooseParts('lantern', documents, 10, { signal: call.signal })
    setTimeout(() => call.abort(new Error('the time is over')), 20)
    const begun = performance.now()
    expect(await choice.then(() => 'made', (error: Error) => error.message)).toBe('the time is over')
    expect(performance.now() - begun).toBeLessThan(500)
  })
})

/** The same choice in the plainest way, which holds each word to each other one. */
function slowly(question: string, documents: Parameters<typeof chooseParts>[1], most: number, isFromEach: boolean) {
  const asked = [...new Set(wordsOf(question))]
  const countIn = (word: string, text: string) => wordsOf(text).reduce((sum, one) => sum + likeness(word, one), 0)
  const all = documents.flatMap(({ of, parts }, rank) => parts.map((part, at) => ({
    of, part, rank, at, length: wordsOf(part.text).length, found: asked.map((word) => countIn(word, part.text) + 0.6 * Math.min(1, countIn(word, part.place)) + 0.3 * Math.min(1, countIn(word, of.title))),
  })))
  const usual = Math.max(1, all.reduce((sum, { length }) => sum + length, 0) / Math.max(1, all.length))
  const weights = asked.map((_, i) => all.filter(({ found }) => found[i]! > 0).length).map((having) => Math.log(1 + (all.length - having + 0.5) / (having + 0.5)))
  const scored = all.map((one) => ({ ...one, score: one.found.reduce((sum, count, i) => sum + weights[i]! * ((count * 2.2) / (count + 1.2 * (0.25 + (0.75 * one.length) / usual))), 0) }))
  const fitting = scored.filter(({ score, rank, at }) => score > 0 || (at === 0 && !scored.some((other) => other.rank === rank && other.score > 0))).sort((a, b) => b.score - a.score || a.rank - b.rank || a.at - b.at)
  const firsts = fitting.filter(({ rank }, i) => fitting.findIndex((other) => other.rank === rank) === i)
  const taken = isFromEach ? new Set([...firsts, ...fitting.filter((one) => !firsts.includes(one))].slice(0, most)) : new Set(fitting.slice(0, most))
  return { chosen: fitting.filter((one) => taken.has(one)).map(({ of, part }) => ({ of, ...part })), more: fitting.length > most }
}
