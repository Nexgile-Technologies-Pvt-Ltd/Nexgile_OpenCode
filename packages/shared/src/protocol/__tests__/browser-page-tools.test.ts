/**
 * BRW-14: the accessibility report (worst rules first), Playwright locators for an element, and
 * the verify commands' checks.
 */
import { describe, expect, it } from 'bun:test'
import {
  ACCESSIBILITY_MAX_ELEMENTS,
  accessibilityPageLabel,
  accessibilityPageRunSource,
  accessibilityResultOf,
  accessibilitySelectorOf,
  formatAccessibilityReport,
  sortViolations,
  violationLine,
  type AccessibilityViolation,
} from '../browser-accessibility'
import { browserLocatorFor, verifyElementValue, verifyListItems, type BrowserElementFacts } from '../browser-page-tools'

const violation = (id: string, impact: string | null, nodes = 1): AccessibilityViolation => ({
  id,
  impact,
  help: `${id} help.`,
  tags: ['wcag2a', 'wcag111'],
  nodes: Array.from({ length: Math.min(nodes, 8) }, (_, index) => ({ target: `#el${index}`, html: `<img id="el${index}">` })),
  nodeCount: nodes,
})

describe('accessibility report', () => {
  it('lists rules worst first, then by rule id, with level, criteria and elements', () => {
    const sorted = sortViolations([violation('region', 'moderate'), violation('label', 'critical'), violation('image-alt', 'critical'), violation('x', null)])
    expect(sorted.map(v => v.id)).toEqual(['image-alt', 'label', 'region', 'x'])
    expect(violationLine(violation('image-alt', 'critical'))).toBe('- image-alt (critical, WCAG A, 1.1.1): image-alt help. 1 element: #el0 <img id="el0">')
    expect(violationLine(violation('image-alt', 'critical', 8))).toContain(`; and ${8 - ACCESSIBILITY_MAX_ELEMENTS} more`)
  })

  it('heads the report with the page, the axe-core version and the count, and notes frames', () => {
    const text = formatAccessibilityReport({
      page: '/items',
      axeVersion: '4.14.0',
      violations: [violation('region', 'moderate'), violation('image-alt', 'critical')],
      elementCount: 2,
      incomplete: 1,
      hasFrames: true,
    })
    const lines = text.split('\n')
    expect(lines[0]).toBe('Accessibility check of /items (axe-core 4.14.0, WCAG 2.2 A and AA): 2 rules failed on 2 elements.')
    expect(lines[1]).toStartWith('- image-alt (critical')
    expect(lines[2]).toStartWith('- region (moderate')
    expect(text).toContain('Frames inside the page are not checked.')
    expect(text).toContain('Some rules need a person to judge (1)')
    expect(formatAccessibilityReport({ page: '/', axeVersion: '4', violations: [], elementCount: 0, incomplete: 0, hasFrames: false })).toBe('Accessibility check of / (axe-core 4, WCAG 2.2 A and AA): no problems found.')
  })

  it('reads the selector and the page run', () => {
    expect(accessibilitySelectorOf(' main ')).toBe('main')
    expect(accessibilitySelectorOf('null')).toBeUndefined()
    expect(accessibilityPageLabel('http://127.0.0.1:1/items?x=1')).toBe('/items?x=1')
    expect(accessibilityResultOf({ missing: true }, 'http://h/', undefined).ok).toBe(false)
    expect(accessibilityResultOf({ noMatch: true }, 'http://h/a', '#nope')).toEqual({ ok: false, message: 'No element on /a matches "#nope", so nothing was checked. Leave out the selector to check the whole page.' })
    const ok = accessibilityResultOf({ version: '4.14.0', violations: [violation('label', 'critical')], elementCount: 1, incomplete: 0, hasFrames: false }, 'http://h/a', 'main')
    expect(ok.ok && ok.problems).toBe(1)
    expect(ok.ok && ok.text).toStartWith('Accessibility check of "main" on /a')
    // The page script runs only the WCAG A and AA tags
    expect(accessibilityPageRunSource('main')).toContain('"tags":["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"]')
  })
})

const facts = (over: Partial<BrowserElementFacts>): BrowserElementFacts => ({ tagName: 'button', text: '', visible: true, ...over })

describe('browserLocatorFor', () => {
  it('prefers a test id, then role and name, label, placeholder, alt, text, title, id, tag', () => {
    expect(browserLocatorFor(facts({ testId: 'load-items', role: 'button', name: 'Load' }))).toBe("getByTestId('load-items')")
    expect(browserLocatorFor(facts({ role: 'button', name: "Don't save" }))).toBe("getByRole('button', { name: 'Don\\'t save' })")
    expect(browserLocatorFor(facts({ tagName: 'input', role: 'generic', label: 'Email' }))).toBe("getByLabel('Email')")
    expect(browserLocatorFor(facts({ tagName: 'input', placeholder: 'Search' }))).toBe("getByPlaceholder('Search')")
    expect(browserLocatorFor(facts({ tagName: 'img', alt: 'Logo' }))).toBe("getByAltText('Logo')")
    expect(browserLocatorFor(facts({ tagName: 'p', text: 'Hello' }))).toBe("getByText('Hello')")
    expect(browserLocatorFor(facts({ tagName: 'div', title: 'Tip' }))).toBe("getByTitle('Tip')")
    expect(browserLocatorFor(facts({ tagName: 'div', id: 'main' }))).toBe("locator('#main')")
    expect(browserLocatorFor(facts({ tagName: 'DIV' }))).toBe("locator('div')")
  })
})

describe('verify checks', () => {
  it('compares a field value, a checkbox state and the items of a list', () => {
    expect(verifyElementValue('textbox', facts({ value: 'Alice ' }), 'Alice').ok).toBe(true)
    expect(verifyElementValue('textbox', facts({ value: 'Bob' }), 'Alice')).toEqual({ ok: false, message: 'Expected value "Alice", but got "Bob".' })
    expect(verifyElementValue('checkbox', facts({ checked: true }), 'true').ok).toBe(true)
    expect(verifyElementValue('checkbox', facts({ checked: false }), 'true').message).toBe('Expected the checkbox to be checked, but it is not checked.')
    expect(verifyElementValue('radio', facts({}), 'maybe').ok).toBe(false)
    expect(verifyListItems(facts({ text: 'Apple Pear' }), ['apple', 'Pear']).ok).toBe(true)
    expect(verifyListItems(facts({ text: 'Apple' }), ['Pear'])).toEqual({ ok: false, message: 'The list does not show: "Pear".' })
    expect(verifyListItems(facts({ visible: false, text: 'Apple' }), ['Apple']).ok).toBe(false)
  })
})
