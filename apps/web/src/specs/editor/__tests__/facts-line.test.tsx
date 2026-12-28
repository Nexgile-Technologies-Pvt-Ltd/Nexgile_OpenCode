/**
 * What stands under the name of a page and above it (PGE-5): the line of facts, and the way back to the list. The press, the focus and
 * that the text does not move are looked at in a browser: `apps/web/e2e/specs/specs-one-page.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { en, render, textOf } from '../../__tests__/fixtures'
import { FactsLine, type Fact } from '../FactsLine'
import { PlaceLine } from '../PhaseLine'

const fact = (id: string, words: string, more: Partial<Fact> = {}): Fact => ({ id, words, label: `About ${id}`, details: `All of ${id}`, ...more })

describe('the line of facts', () => {
  test('says each fact once, in one button that is closed, and marks what the reader has to know', () => {
    const markup = render(<FactsLine facts={[fact('places', 'Live in 2 of 5 places'), null, false, undefined, fact('code', '3 places in the code, 1 not found', { isWarning: true })]} />)
    expect(textOf(markup)).toContain('Live in 2 of 5 places')
    expect(markup.match(/<button/g)).toHaveLength(1)
    expect(markup).toContain('data-facts-line="closed"')
    expect(markup).toContain('aria-expanded="false"')
    expect(markup).not.toContain('All of places')
    expect(markup.match(/data-tone="warning"/g)).toHaveLength(1)
    expect(markup).toMatch(/data-fact="code" data-tone="warning"/)
  })

  test('has its height while the facts are read, and says that they are', () => {
    const markup = render(<FactsLine isReading facts={[fact('code', '3 places in the code')]} />)
    expect(markup).toContain('data-facts-line="reading"')
    expect(textOf(markup)).toBe(en('specs.frame.facts.reading'))
    expect(markup).not.toContain('<button')
  })

  test('is not there for a page of which there is nothing to say', () => {
    expect(render(<FactsLine facts={[null, false]} />)).toBe('')
  })
})

describe('the way back to the list', () => {
  test('names the list with its address, and the kind of the page where it says more', () => {
    const markup = render(<PlaceLine list={{ name: 'Designs', href: '/o/shop/specs/SHOP/design/text' }} kind="Service" />)
    expect(markup).toContain('<nav')
    expect(markup).toContain(`aria-label="${en('specs.frame.place')}"`)
    expect(markup).toContain('href="/o/shop/specs/SHOP/design/text"')
    expect(markup.match(/<li/g)).toHaveLength(2)
    expect(render(<PlaceLine list={{ name: 'Features', href: '/f' }} kind={null} />).match(/<li/g)).toHaveLength(1)
  })
})
