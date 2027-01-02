import { describe, expect, test } from 'bun:test'
import { blocksOf, type Block, type Inline } from '@nexgile/agent-spec/answer-text'
import { sentencesOf } from '@nexgile/agent-spec/claims'
import { markSentences, withWords } from '../marks.ts'

/** With "‹" and "›" for the signs, so that a person can read what is expected. */
const shown = (text: string, sentences = sentencesOf(text), from = 0): string | null => {
  const marked = markSentences(text, sentences, from)
  return marked && marked.text.replaceAll(marked.begin, '‹').replaceAll(marked.end, '›')
}

describe('the signs around the sentences', () => {
  test('stand around the words, and not around the signs of a line', () => {
    expect(shown('You get it back. It comes soon.')).toBe('‹You get it back.› ‹It comes soon.›')
    expect(shown('# What we do\n\n- We pay it back.\n- We call you.\n\n1. First we look.\n> You said so.')).toBe('# ‹What we do›\n\n- ‹We pay it back.›\n- ‹We call you.›\n\n1. ‹First we look.›\n> ‹You said so.›')
    expect(shown('**You get it back.** Soon.')).toBe('‹**You get it back.**› ‹Soon.›')
  })

  test('leave the format as it is', () => {
    const plain = (blocks: readonly Block[]): unknown => blocks.map((one) => ('inside' in one ? [one.kind, inline(one.inside)] : one.kind === 'quote' ? [one.kind, plain(one.blocks)] : one.kind === 'list' ? [one.kind, one.items.map((item) => plain(item.blocks))] : one.kind === 'table' ? [one.kind, one.head.map(inline), one.rows.map((row) => row.map(inline))] : one.kind === 'code' ? one.text.replace(/[\ue000-\uf8ff]/g, '') : one))
    const inline = (parts: readonly Inline[]): unknown[] =>
      parts.map((part) => ('inside' in part ? { [part.kind]: inline(part.inside) } : part.kind === 'source' ? part.number : part.text.replace(/[\ue000-\uf8ff]/g, ''))).filter((part) => part !== '')
        .reduce<unknown[]>((all, part) => (typeof part === 'string' && typeof all.at(-1) === 'string' ? [...all.slice(0, -1), `${all.at(-1) as string}${part}`] : [...all, part]), [])
    for (const text of [
      'You get **all of it** back [source 1]. *Really.* Then `code.` is there. ~~No.~~',
      '# Head\nText with one line\nand a second one.\n\n* One thing. And another.\n* Two\n  1. Deep one.\n  2. Deep two.\n\n> Said by you. Twice.\n\n---\nEnd.',
      '| Item | Price |\n| --- | --- |\n| Lamp | EUR 12.00 |\n| Chair \\| red | EUR 80.00 |\n\nThat is all.',
      '```\nlet a = 1. And b.\n```\nThe program is above.',
      '**One sentence. And a second one in bold.** __Under.__ [Our rules](https://acme.test/rules) say it.',
      '- [x] The offer is sent. It was late.\n- [ ] The contract waits.\n\n> [!NOTE]\n> Mind this. And that.\n> - One in it.\n\n##Head without room\n▪ One point. Two.\n▪ Another one.',
      'The sales rose by 12 %.[^1] The costs fell.\n\n$$\n\\sum_{i=1}^{n} x_i = 1.5\n$$\n\nIt is $\\frac{a}{b}$. And \\(x^2\\) is more.\n\n[^1]: Source: page 4. It is new.',
      '<h2>A head.</h2>\n<p>It is <b>so.</b> And more.</p>\n<ul><li>One point.</li><li>Two points.</li></ul>\n\n| Item | Price |\n| Lamp is red. It glows. | EUR 12.00<br>each one. |\n\n[The rule][1] says it. That is all.\n\n[1]: https://acme.test/rules',
    ]) {
      const marked = markSentences(text, sentencesOf(text))!
      expect(plain(blocksOf(marked.text))).toEqual(plain(blocksOf(text)))
      expect(marked.order.length).toBeGreaterThan(1)
      expect(marked.text.split(marked.end)).toHaveLength(marked.order.length + 1)
    }
  })

  test('of a piece of the text, only the sentences that are whole in it have them', () => {
    const text = 'One is here. Two is there. Three is gone.'
    expect(shown(text.slice(13, 34), sentencesOf(text), 13)).toBe('‹Two is there.› Three i')
    expect(markSentences(text.slice(27, 34), sentencesOf(text), 27)).toBeNull()
  })

  test('are letters that this text does not have', () => {
    const marked = markSentences('\ue000\ue002 is an odd word.', [{ start: 0, end: 18 }])!
    expect([marked.begin, marked.end]).toEqual(['\ue001', '\ue003'])
  })

  test('say which sentence is which, also when the list has another order, and nothing breaks when two share letters', () => {
    expect(markSentences('One. Two.', [{ start: 5, end: 9 }, { start: 0, end: 4 }])!.order).toEqual([1, 0])
    expect(shown('One. Two.', [{ start: 0, end: 6 }, { start: 4, end: 9 }] as never)).toBe('‹One. T›wo.')
    expect(markSentences('One.', [{ start: 0, end: 900 }, { start: 3, end: 3 }, { start: -4, end: 2 }])).toBeNull()
  })
})

test('for whoever takes the text along, words stand behind a sentence without a source', () => {
  const text = '- You get it back.\n- It comes soon.\n\n| Lamp | EUR 12.00 |'
  expect(withWords(text, sentencesOf(text).slice(1), () => '(no source says this)')).toBe('- You get it back.\n- It comes soon. (no source says this)\n\n| Lamp | EUR 12.00 (no source says this) |')
  const [first, second] = sentencesOf(text)
  // each sentence has its own words, also when they come in another order
  expect(withWords(text, [{ ...second!, nth: 2 }, { ...first!, nth: 1 }], ({ nth }) => `(${nth})`)).toBe('- You get it back. (1)\n- It comes soon. (2)\n\n| Lamp | EUR 12.00 |')
  expect(withWords(text, [], () => '(no source says this)')).toBe(text)
})
