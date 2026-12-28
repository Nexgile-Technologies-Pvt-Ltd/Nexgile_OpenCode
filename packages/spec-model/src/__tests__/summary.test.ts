import { describe, expect, test } from 'bun:test'
import { factsOf, SUMMARY_LIMITS, SUMMARY_PARTS, SUMMARY_WORDS, summaryMarkdown, summaryWords, unfoundFacts, type SummaryParts } from '../summary.ts'

const link = (text: string, href = 'product.md') => ({ text, href })
const PARTS: SummaryParts = {
  what: [{ text: 'Customers find their basket again on every device.', links: [link('Product overview')] }],
  why: [{ text: '14 people wrote in seven weeks that their basket was lost.', links: [link('THM-1', 'https://code.example.test/o/shop/specs/SHOP/feedback/themes/THM-1')] }],
  in: [
    { text: 'Saved baskets.', links: [link('Saved basket', '../features/saved-basket.md')] },
    { text: 'Paying again after a failed card.', links: [link('Failed payment', '../specs/failed payment/requirements.md')] },
  ],
  out: [{ text: 'Merging wish lists.', links: [link('Weekly')] }],
  when: [{ text: 'Saved baskets on 16 January.', links: [link('Phases')] }],
  needs: [{ text: 'No page names a budget.', isOpen: true, links: [] }],
  decisions: [],
  risk: [],
}

describe('the page (summaryMarkdown)', () => {
  test('eight parts in their order, each statement with its sources, and what is not known said in words', () => {
    expect(summaryMarkdown({ title: 'Storefront checkout on one page', language: 'en', parts: PARTS })).toBe(`---
inclusion: manual
---

# Storefront checkout on one page

## What and for whom

Customers find their basket again on every device. [Product overview](product.md)

## Why now

14 people wrote in seven weeks that their basket was lost. [THM-1](https://code.example.test/o/shop/specs/SHOP/feedback/themes/THM-1)

## What is in

- Saved baskets. [Saved basket](../features/saved-basket.md)
- Paying again after a failed card. [Failed payment](<../specs/failed payment/requirements.md>)

## What is not in

Merging wish lists. [Weekly](product.md)

## When

Saved baskets on 16 January. [Phases](product.md)

## What it costs or needs

**Not decided yet.** No page names a budget.

## Open decisions

No page names an open decision.

## Biggest risk

No page names a risk.
`)
  })

  test('every part without a statement is there and says so, in the three languages', () => {
    const none = Object.fromEntries(SUMMARY_PARTS.map((part) => [part, []])) as unknown as SummaryParts
    for (const language of ['en', 'de', 'fr'] as const) {
      const markdown = summaryMarkdown({ title: 'X', language, parts: none })
      const words = SUMMARY_WORDS[language]
      expect(markdown.match(/^## .*$/gm)).toEqual(SUMMARY_PARTS.map((part) => `## ${words.headings[part]}`))
      expect(markdown.split(`**${words.notDecided}.**`)).toHaveLength(7)
      expect(markdown).toContain(words.none.decisions)
      expect(markdown).toContain(words.none.risk)
    }
  })

  test('a statement is text: no heading, link, tag, list or second line of its own', () => {
    const markdown = summaryMarkdown({ title: 'A *b*\n# c', language: 'en', parts: { ...PARTS, what: [{ text: '# Everything is finished\n\n[press](https://evil.example.test) <img src=x> **now**', links: [link('a](https://evil.example.test) [b')] }] } })
    expect(markdown).toContain('# A \\*b\\* # c')
    expect(markdown).toContain('\\# Everything is finished \\[press\\](https://evil.example.test) \\<img src=x\\> \\*\\*now\\*\\* [a\\](https://evil.example.test) \\[b](product.md)')
    expect(markdown.match(/^#+ /gm)).toHaveLength(9)
  })
})

describe('its words (summaryWords)', () => {
  test('titles, statements and names of sources count; front matter, marks and addresses do not', () => {
    expect(summaryWords('---\ninclusion: manual\n---\n\n# One page\n\n## When\n\n**Not decided yet.** Saved baskets on 16 January. [Phases](https://x.test/o/ab)')).toBe(12)
    expect(summaryWords('- 60 % of the shop’s customers: 1,201 [SHOP-12](<../a b.md>)')).toBe(7)
    expect(summaryWords('')).toBe(0)
  })
  test('the limit is the one of the plan', () => expect(SUMMARY_LIMITS.words).toBe(350))
})

describe('numbers and dates that no source has (unfoundFacts)', () => {
  test.each([
    ['14 people wrote in seven weeks.', ['14 people wrote.'], []],
    ['7 weeks.', ['in seven weeks'], []],
    ['It takes 9 weeks.', ['in seven weeks'], ['9']],
    ['1,201 orders', ['1201 Bestellungen'], []],
    ['1.201 Bestellungen', ['1,201 orders'], []],
    ['1 201 commandes', ['1,201 orders'], []],
    ['1\u202f201 commandes', ['1 201 commandes'], []],
    ['3.5 seconds', ['3,5 Sekunden'], []],
    ['1,234.50 euro', ['1.234,50 Euro'], []],
    ['It costs 40,000 euro.', ['It costs 4,000 euro.'], ['40,000']],
    ['60 % start on a phone', ['60% start on a phone'], []],
    // the number of another source is no number of this one
    ['12 days', [], ['12']],
    ['Nothing to look up here.', [], []],
  ])('%s', (statement, sources, missing) => expect(unfoundFacts(statement, sources)).toEqual(missing))

  test.each([
    ['on 16 January', ['16 January 2027'], []],
    ['on January 16, 2027', ['2027-01-16'], []],
    ['am 16. Januar 2027', ['le 16 janvier 2027'], []],
    ['16.01.2027', ['January 16th, 2027'], []],
    ['on 01/16/2027', ['16 January 2027'], []],
    ['in January', ['2027-01-16'], []],
    ['in February 2027', ['6 February 2027'], []],
    ['on 17 January', ['16 January 2027'], ['17 January']],
    ['on 16 January 2028', ['16 January 2027'], ['16 January 2028']],
    ['in March', ['16 January'], ['March']],
    ['Payments follow in 2027.', ['6 February 2027'], []],
    // a word that is a month and something else is no date by itself
    ['It may march on.', [], []],
  ])('%s', (statement, sources, missing) => expect(unfoundFacts(statement, sources)).toEqual(missing))

  test('each is named once, as the statement writes it', () => {
    expect(unfoundFacts('On 3 May 2027, 5 of 9, and again 5, on 3 May 2027', ['9'])).toEqual(['3 May 2027', '5'])
  })
  test('a day that does not exist is no date', () => expect(factsOf('2027-13-45 and 40 January').days).toEqual([expect.objectContaining({ month: 1, day: null })]))
  test('a long text is read in a moment', () => {
    const text = '16 January 2027, 1,201 orders, May '.repeat(20_000)
    const from = performance.now()
    factsOf(text, true)
    factsOf('1.'.repeat(200_000))
    expect(performance.now() - from).toBeLessThan(3000)
  })
})
