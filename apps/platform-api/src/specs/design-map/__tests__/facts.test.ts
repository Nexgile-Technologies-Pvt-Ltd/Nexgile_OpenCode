/** MAP-1: what the text of a design says for the map: its one line, its links that are arrows, and the parts an overview names. */
import { describe, expect, test } from 'bun:test'
import { newDesignDocMarkdown } from '@nexgile/spec-model/project-docs'
import { designFactsOf, LINE_CHARS, shortened, WORD_CHARS } from '../facts.ts'

describe('the one line', () => {
  test('is the first sentence that is no hint of a template', () => {
    expect(designFactsOf('---\nscope: service\n---\n# Checkout\n\n_One service: what it is for._\n\n## Responsibility\n\nBasket, **prices** and [orders](orders.md). It never talks to the card.\n').line).toBe('Basket, prices and orders')
    expect(designFactsOf('# A\n\nTwo lines\nof one paragraph.\n').line).toBe('Two lines of one paragraph')
  })
  test('a fresh document of any scope and language says nothing yet, and names no part', () => {
    for (const scope of ['overview', 'service', 'module', 'decision'] as const) {
      for (const language of ['en', 'de', 'fr'] as const) {
        const facts = designFactsOf(newDesignDocMarkdown(scope, 'X', { language }))
        expect({ scope, language, parts: facts.parts, relations: facts.relations }).toEqual({ scope, language, parts: [], relations: [] })
        if (scope !== 'decision') expect(facts.line).toBeNull()
      }
    }
  })
  test('lists, tables, quotes and code are no line; a long one is cut after a word', () => {
    expect(designFactsOf('# A\n- item\n\n> quote\n\n| a | b |\n| - | - |\n\n```\ncode\n```\n').line).toBeNull()
    const line = designFactsOf(`# A\n\n${'word '.repeat(80)}\n`).line!
    expect([...line].length).toBeLessThanOrEqual(LINE_CHARS)
    expect(line).toEndWith('word…')
    expect(shortened('x'.repeat(20), 10)).toBe(`${'x'.repeat(9)}…`)
  })
  test('names a place in the code by its last word, not by the address that the document has for it', () => {
    expect(designFactsOf('# A\n\nThe service in #[[folder:acme/shop//services/ordering-api/]] takes orders (#[[file:src/orders/place.ts#L4-L9]]).\n').line).toBe('The service in ordering-api takes orders (place.ts)')
    expect(designFactsOf('# A\n\nAll of #[[folder:acme/shop//]] is about orders.\n').line).toBe('All of shop is about orders')
    expect(designFactsOf('# A\n\n## Services\n\n| Service | What it does |\n| --- | --- |\n| Mail | Sends mail, #[[file:apps/mail/send.ts]] |\n').parts).toEqual([expect.objectContaining({ line: 'Sends mail, send.ts' })])
  })
  test('a language without spaces or full stops, and an empty text', () => {
    expect(designFactsOf('# 結帳\n\n負責購物車、價格與訂單的服務，也負責把訂單送出去。然後結束。\n').line).toContain('負責購物車')
    expect(designFactsOf('').line).toBeNull()
  })
})

describe('the links that are arrows', () => {
  const of = (markdown: string) => designFactsOf(markdown).relations
  test('are those of the sections that say so, with the few words after them', () => {
    expect(
      of(
        [
          '# Checkout',
          'See [the plan](plan.md).',
          '## Depends on',
          '- [Payment gateway](design-payment.md): takes the money. Twice when it fails.',
          '- [Orders](design-orders.md)',
          '- [Prices](design-prices.md) and [Tax](design-tax.md) for each line',
          '### When it is down',
          `- [Mail](design-mail.md) ${'very '.repeat(12)}long`,
          '## Used by',
          '- [Web shop](design-web.md) — sends the basket',
          '## See also',
          '- [Old shop](design-old.md)',
        ].join('\n'),
      ),
    ).toEqual([
      { href: 'design-payment.md', way: 'uses', word: 'takes the money' },
      { href: 'design-orders.md', way: 'uses', word: null },
      { href: 'design-prices.md', way: 'uses', word: null },
      { href: 'design-tax.md', way: 'uses', word: null },
      { href: 'design-mail.md', way: 'uses', word: null },
      { href: 'design-web.md', way: 'usedBy', word: 'sends the basket' },
    ])
    expect(WORD_CHARS).toBeLessThan(LINE_CHARS)
  })
  test('read in German and French, not in code, and the words of a table beside the link', () => {
    expect(of('## Abhängigkeiten\n- [Bezahlen](a.md)\n## Genutzt von\n- [Shop](b.md)')).toMatchObject([{ way: 'uses' }, { way: 'usedBy' }])
    expect(of('## Dépendances\n- [Paiement](a.md)\n## Utilisé par\n- [Boutique](b.md)')).toMatchObject([{ way: 'uses' }, { way: 'usedBy' }])
    expect(of('## Depends on\n```\n[A](a.md)\n```\n')).toEqual([])
    expect(of('## Depends on\n| Part | What for |\n| --- | --- |\n| [Bank](bank.md) | pays out |')).toEqual([{ href: 'bank.md', way: 'uses', word: 'pays out' }])
  })
})

describe('the parts an overview names', () => {
  test('are the rows of its Services table, with their line and what they are made of', () => {
    expect(designFactsOf('# Shop\n## Services\n\n| Service | Responsibility | Technology | Owner |\n|---|:--|---|---|\n| **Web shop** | Pages of the shop. | React | Web |\n| [Checkout](design-checkout.md) | Basket \\| prices | Bun | |\n| _Name a service._ | _What it does._ | | |\n').parts).toEqual([
      { name: 'Web shop', href: null, line: 'Pages of the shop', technology: 'React' },
      { name: 'Checkout', href: 'design-checkout.md', line: 'Basket | prices', technology: 'Bun' },
    ])
  })
  test('a table of another section, or one without its line of dashes, names none', () => {
    expect(designFactsOf('# Shop\n## Risks\n| Service | x |\n|---|---|\n| A | b |').parts).toEqual([])
    expect(designFactsOf('# Shop\n## Services\n| A | b |\n| C | d |\n| E | f |').parts).toEqual([])
  })
})
