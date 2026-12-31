import { describe, expect, test } from 'bun:test'
import { formulaOf, isSameFormula, sayFormula } from '../latex.ts'
import formulas from '../test-pages/formulas.json'

describe('two ways to write one formula', () => {
  test.each([
    ['E = mc^2', 'E=m c^{2}'], ['\\frac{a}{b}', '\\dfrac { a } { b }'], ['x_1 + x_2', 'x_{1}+x_{2}'], ['\\left( a+b \\right)^2', '(a+b)^{2}'], ['a \\cdot b', 'a \\cdot  b'], ['\\sqrt{x}', '\\sqrt { x }'], ['\\le', '\\leq'],
  ])('%s and %s are the same', (a, b) => expect(isSameFormula(a, b)).toBe(true))
  test.each([['E = mc^2', 'E = mc^3'], ['\\frac{a}{b}', '\\frac{b}{a}'], ['x_1', 'x^1'], ['a - b', 'a + b'], ['\\sqrt{x+1}', '\\sqrt{x}+1']])('%s and %s are not', (a, b) => expect(isSameFormula(a, b)).toBe(false))
  test('each formula of the test pages is the same as itself and as no other one', () => {
    for (const [i, { latex }] of formulas.entries()) expect(formulas.findIndex((other) => isSameFormula(other.latex, latex))).toBe(i)
  })
})

describe('a formula in words', () => {
  test.each([
    ['E = mc^2', 'E equals m times c squared.', 'E ist gleich m mal c hoch zwei.'],
    ['\\frac{dy}{dx} = ky', 'd y divided by d x equals k times y.', 'd y geteilt durch d x ist gleich k mal y.'],
  ])('%s', (latex, en, de) => expect([sayFormula(latex, 'en'), sayFormula(latex, 'de')]).toEqual([en, de]))
  test('none of the 40 has a sign of LaTeX left in its words', () => {
    for (const { latex } of formulas) for (const language of ['en', 'de'] as const) expect(sayFormula(latex, language)).not.toMatch(/[\\{}^_]/)
  })
  test('what a model breaks off is still said', () => {
    for (const broken of ['\\frac{a', 'x^{', '\\left(', '}}', '\\unknown{x}', '', '\\sqrt[3]{x']) {
      expect(() => formulaOf(broken)).not.toThrow()
      expect(typeof sayFormula(broken, 'en')).toBe('string')
    }
  })
})
