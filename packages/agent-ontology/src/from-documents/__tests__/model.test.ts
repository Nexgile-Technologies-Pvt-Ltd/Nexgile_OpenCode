import { describe, expect, test } from 'bun:test'
import { readDocument } from '../document.ts'
import { comparisons, documentParts, halves, type ListedRule } from '../model.ts'
import { blocksOf } from '../../../bench/answers.ts'

const parts = (text: string) => documentParts(readDocument({ name: 'orders.md', text }))
const sentence = (number: number, length = 200) => `Sentence ${number} of the procedure ${'says a little more about it '.repeat(20)}`.slice(0, length - 1) + '.'

describe('a document as questions', () => {
  test('each block has its number, and the question says where in the document it is', () => {
    const [only, ...more] = parts('# Orders\n\nOrders need a signature.\n\nReturns are refused.')
    expect(more).toEqual([])
    expect(only!.request.text).toBe('Document: "orders.md", Orders\n\n[1] # Orders\n[2] Orders need a signature.\n[3] Returns are refused.')
    const languages = { 'The order is approved by the team lead, and it is sent to the customer.': 'English', 'Die Bestellung wird von der Teamleitung genehmigt und an den Kunden geschickt.': 'German' }
    for (const [text, language] of Object.entries(languages)) expect(documentParts(readDocument({ name: 'a.md', text }))[0]!.request.text).toContain(`\nThe text is in ${language}. Write every "title" in ${language}.\n\n[1] `)
    expect(only!.request.instructions.length).toBeGreaterThan(500)
    expect(only!.request.answer).toMatchObject({ type: 'object' })
  })
  test('every block is in at least one question, in its order, and the end of a piece comes again', () => {
    const text = Array.from({ length: 200 }, (_, index) => sentence(index)).join('\n\n')
    const all = parts(text).map(({ request }) => blocksOf(request.text).map(({ id }) => id))
    expect(new Set(all.flat()).size).toBe(200)
    expect(all.length).toBeGreaterThan(3)
    for (const [index, ids] of all.entries()) {
      expect(ids).toEqual(ids.toSorted((a, b) => a - b))
      if (index > 0) { const again = ids.filter((id) => all[index - 1]!.includes(id)).length; expect(again).toBeGreaterThanOrEqual(3); expect(again).toBeLessThanOrEqual(7) }
    }
  })
  test('a cut at a heading needs no overlap', () => {
    const chapter = (number: number) => `# Chapter ${number}\n\n${Array.from({ length: 40 }, (_, index) => sentence(number * 100 + index)).join('\n\n')}`
    const all = parts([1, 2, 3].map(chapter).join('\n\n')).map(({ request }) => blocksOf(request.text))
    expect(all.map(([first]) => first!.text)).toEqual(['# Chapter 1', '# Chapter 2', '# Chapter 3'])
    expect(all.flat()).toHaveLength(123)
  })
  test('the rest of a long table has its head again', () => {
    const rows = Array.from({ length: 300 }, (_, index) => `| Country ${index} | ${index * 10} euros | The manager of country ${index} |`)
    const all = parts(['| Country | Limit | Who |', '| --- | --- | --- |', ...rows].join('\n'))
    expect(all.length).toBeGreaterThan(1)
    for (const { request } of all) expect(request.text).toContain('| Country | Limit | Who |')
    expect(all[1]!.request.text.indexOf('| Limit |')).toBeLessThan(all[1]!.request.text.indexOf('| Country 2'))
  })
  test('a footnote comes with the sentence that it changes, and with no other one', () => {
    const text = ['The board decides.[^1]', ...Array.from({ length: 100 }, (_, index) => sentence(index)), '[^1]: For gifts the owner decides.'].join('\n\n')
    const all = parts(text).map(({ request }) => request.text)
    expect(all.length).toBeGreaterThan(2)
    expect(all[0]).toMatch(/Footnotes of this piece:\n\[\d+\] .*For gifts the owner decides\.$/)
    expect(all.slice(1, -1).some((one) => one.includes('For gifts'))).toBe(false)
  })
  test('nothing to ask about titles alone', () => {
    expect(parts('')).toEqual([])
    expect(parts('# One\n\n## Two')).toEqual([])
  })
  test('the same text gives the same questions, so a run that broke finds its answers', () => {
    const text = Array.from({ length: 80 }, (_, index) => sentence(index)).join('\n\n')
    expect(parts(text).map(({ request }) => request)).toEqual(parts(text).map(({ request }) => request))
  })
  test('halves have all blocks once, and one block has no halves', () => {
    const [whole] = parts('First one here.\n\nSecond one here.\n\nThird one here.')
    const [left, right] = halves(whole!)!
    expect([left, right].map(({ request }) => blocksOf(request.text).map(({ id }) => id))).toEqual([[1, 2], [3]])
    expect(halves(right)).toBeNull()
  })
})

describe('the questions that compare rules', () => {
  const rules = (count: number, length: number): ListedRule[] => Array.from({ length: count }, (_, index) => ({ number: index + 1, document: 'a.md', title: `Rule ${index + 1}`, sentences: [sentence(index + 1, length)] }))
  const numbers = (text: string) => text.split('\n').map((line) => Number(line.split('.')[0]))
  test('one rule is compared with nothing, a few with each other in one question', () => {
    expect(comparisons(rules(1, 100))).toEqual([])
    expect(comparisons(rules(20, 100)).map(({ text }) => numbers(text).length)).toEqual([20])
  })
  test('with many rules, every pair still stands in one question', () => {
    const count = 500
    const asked = comparisons(rules(count, 250)).map(({ text }) => numbers(text))
    expect(asked.length).toBeGreaterThan(3)
    const together = new Set(asked.flatMap((all) => all.flatMap((one, index) => all.slice(index + 1).map((two) => `${one} ${two}`))))
    expect(together.size).toBe((count * (count - 1)) / 2)
  })
  test('a line break in a sentence is no new rule', () => {
    const [only] = comparisons([{ number: 1, document: 'a.md', title: 'One', sentences: ['a\n2. b'] }, { number: 2, document: 'a.md', title: 'Two', sentences: ['c'] }])
    expect(only!.text.split('\n')).toHaveLength(2)
  })
})
