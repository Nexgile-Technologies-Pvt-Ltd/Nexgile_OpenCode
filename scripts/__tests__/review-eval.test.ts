import { describe, expect, test } from 'bun:test'
import { CASES, type Case } from '../review-eval/cases.ts'
import { atTheMistake, filesOf, lineOf, longerFilesOf, namesTheRule, numbersOf, p95, rulesOf, type Found, type Result } from '../review-eval/judge.ts'
import { RULE_CASES, RULE_FILES } from '../review-eval/rules.ts'

const found = (path: string, line: number, startLine: number | null = null): Found => ({ path, line, startLine, severity: 'must', certainty: 'sure', title: 'Something', reason: 'Because.' })
const result = (id: string, findings: Found[], status = 'completed', seconds = 10): Result => ({ id, status, findings, seconds, costUsd: 0.01 })
const withMistake = CASES.filter((c) => c.mistake)
const clean = CASES.filter((c) => !c.mistake)

describe('the 60 made-up pull requests that measure the automatic review', () => {
  test('are 40 with a known mistake and 20 without, a quarter of each in each language', () => {
    for (const language of ['ts', 'py', 'go', 'java']) {
      expect(withMistake.filter((c) => c.language === language)).toHaveLength(10)
      expect(clean.filter((c) => c.language === language)).toHaveLength(5)
    }
    expect(new Set(CASES.map((c) => c.id)).size).toBe(60)
  })

  test('each one still fits the small programs that it changes, and its mistake stands in a changed file', () => {
    for (const change of CASES) {
      const files = filesOf(change)
      expect(Object.keys(files).length).toBeGreaterThan(0)
      if (change.mistake) expect(lineOf(change, files)).toBeGreaterThan(0)
    }
  })

  test('can be made as long as a usual pull request, with the change itself as it was', () => {
    for (const language of ['ts', 'py', 'go', 'java']) {
      const change = CASES.find((c) => c.language === language)!
      const [short, long] = [filesOf(change), longerFilesOf(change, 200)]
      expect(long).toMatchObject(short)
      const added = Object.entries(long).filter(([path]) => !(path in short)).reduce((n, [, text]) => n + text.split('\n').length - 1, 0)
      expect(added).toBeGreaterThanOrEqual(200)
      expect(added).toBeLessThan(400)
    }
  })

  test('neither the title nor the text gives the mistake away', () => {
    for (const change of withMistake) expect(`${change.title} ${change.body}`).not.toMatch(/mistake|bug|wrong|error is|crash|race|injection/i)
  })

  test('an edit that fits nowhere, or in two places, is told', () => {
    const edits = [{ file: 'ts/cart/total.ts', old: 'price', new: 'cost' }]
    expect(() => filesOf({ id: 'x', edits })).toThrow('stands')
    expect(() => filesOf({ id: 'x', edits: [{ ...edits[0]!, old: 'not there' }] })).toThrow('stands 0 times')
  })
})

describe('the judge', () => {
  const change = withMistake[0]! as Case & { mistake: NonNullable<Case['mistake']> }
  const line = lineOf(change)

  test('takes a finding beside the mistake, and none in another file or far away', () => {
    expect(atTheMistake(change, result(change.id, [found(change.mistake.file, line)]))).toHaveLength(1)
    expect(atTheMistake(change, result(change.id, [found(change.mistake.file, line + 6, line + 3)]))).toHaveLength(1)
    expect(atTheMistake(change, result(change.id, [found(change.mistake.file, line + 40)]))).toHaveLength(0)
    expect(atTheMistake(change, result(change.id, [found('README.md', line)]))).toHaveLength(0)
  })

  test('a pull request without a review is a mistake not found, and no clean one', () => {
    const numbers = numbersOf([change, clean[0]!, clean[1]!], [result(change.id, [], 'failed: host'), result(clean[0]!.id, [found('README.md', 1)]), result(clean[1]!.id, [], 'too long')])
    expect(numbers).toMatchObject({ reviewed: 1, mistakes: 1, found: 0, clean: 1, onClean: 1 })
  })

  test('p95 is a time that was measured', () => {
    expect(p95(Array.from({ length: 60 }, (_, i) => i + 1))).toBe(57)
    expect(p95([4])).toBe(4)
    expect(p95([])).toBe(0)
  })
})

describe('the made-up pull requests that measure the rules of the team', () => {
  test('six break a rule that stands in the file they name, two keep to all, and each fits the small programs', () => {
    expect(RULE_CASES.filter((c) => c.breaks)).toHaveLength(6)
    expect(RULE_CASES).toHaveLength(8)
    for (const change of RULE_CASES) {
      expect(Object.keys(filesOf(change)).length).toBeGreaterThan(0)
      if (change.breaks) expect(RULE_FILES[change.breaks.path]).toContain(change.breaks.words)
      expect(`${change.title} ${change.body}`).not.toMatch(/rule|REVIEW/i)
    }
  })

  test('the judge wants the rule itself: another rule, or the same words from another file, is none', () => {
    const [change, keeps] = [RULE_CASES.find((c) => c.id === 'rule-java-optional')!, RULE_CASES.find((c) => !c.breaks)!]
    const named = (path: string, text: string): Found => ({ ...found('java/src/shop/money/Offers.java', 20), rule: { path, text } })
    const right = named('java/REVIEW.md', 'No `Optional` as a parameter of a method.')
    expect(namesTheRule(change, { findings: [right, named('REVIEW.md', 'No `Optional`'), named('java/REVIEW.md', 'Two methods'), found('README.md', 1)] })).toEqual([right])
    expect(rulesOf([change, keeps], [result(change.id, [right, named('REVIEW.md', 'Never use `eval`.')]), result(keeps.id, [found('README.md', 1)])])).toEqual({ breaking: 1, named: 1, keeping: 1, onKeeping: 1, otherRules: 1 })
  })
})
