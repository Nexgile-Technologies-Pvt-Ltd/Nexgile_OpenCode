import { describe, expect, test } from 'bun:test'
import { hasNumbersToGive, NEW_FOR_MS, numbersToGive, type KnownRule, type NewNumbers, type NumbersKnown } from '../feature-numbers.ts'
import { replaceRuleIds, writeCriterionNumbers, writeRuleIds } from '../feature-rule-ids.ts'
import { kindOfRule, parseFeatureRules } from '../feature-rules.ts'

const NOW = 1_800_000_000_000
const page = (...parts: string[]) => `# Cancel an order\n\n## Requirements\n\n${parts.join('\n\n')}\n`
const requirement = (heading: string, criteria: string[], story = 'As a customer, I want to cancel, so that I pay nothing.') =>
  [`### ${heading}`, ...(story ? [`**User Story:** ${story}`] : []), '#### Acceptance Criteria', criteria.join('\n')].join('\n\n')

/** What the platform knows of a page that it read `ago` milliseconds ago. */
const readAs = (markdown: string, ago = 60_000): KnownRule[] => parseFeatureRules(markdown).map((r) => ({ ref: r.ref, text: r.text, kind: kindOfRule(r), since: NOW - ago, isGone: false }))
const known = (rules: readonly KnownRule[] = [], elsewhere: readonly string[] = [], ago = 3_600_000): NumbersKnown => ({ rules, elsewhere: new Map(elsewhere.map((ref) => [ref, NOW - ago])), now: NOW })
const plan = (markdown: string, k = known()) => numbersToGive(markdown, k)
const lineOf = (markdown: string, text: string, nth = 0) => markdown.split('\n').flatMap((l, i) => (l.includes(text) ? [i] : []))[nth]!

/** Writes the numbers as platform-api does, on the Markdown. `next`: what the platform gives. */
function written(markdown: string, numbers: NewNumbers, next: (n: number) => string = (n) => `REQ-CO-${String(100 + n).padStart(3, '0')}`): string {
  let n = 0
  let text = writeCriterionNumbers(markdown, numbers.criteria)
  const lines = text.split('\n')
  const fresh = new Map<number, string>()
  for (const { line, end, was, id } of numbers.requirements) {
    const given = id ?? next(n++)
    if (was === null) fresh.set(line, given)
    else lines.splice(line, end - line, ...replaceRuleIds(lines.slice(line, end).join('\n'), new Map([[was, given]])).split('\n'))
  }
  text = lines.join('\n')
  return writeRuleIds(text, fresh)
}

describe('a requirement without a number', () => {
  test('gets the next one', () => {
    const md = page(requirement('Cancel in time', ['1. WHEN …, THEN it is cancelled.']))
    expect(plan(md).requirements).toEqual([{ line: lineOf(md, 'Cancel in time'), end: lineOf(md, 'WHEN') + 1, was: null, id: null }])
  })
  test('also with only a story, only criteria, or a title that nobody wrote yet', () => {
    expect(plan(page('### Cancel in time\n\n**User Story:** As a customer, I want to cancel.')).requirements).toHaveLength(1)
    expect(plan(page(requirement('Cancel in time', ['1. It works.'], ''))).requirements).toHaveLength(1)
    expect(plan(page(requirement('<requirement title>', ['1. WHEN <trigger> THEN THE system SHALL <response>'], '<story>'))).requirements).toHaveLength(1)
  })
  test('in German and French, and in the place of the number that it had on the page of a change', () => {
    const de = '# Storno\n\n## Anforderungen\n\n### Rechtzeitig stornieren\n\n**Nutzergeschichte:** Als Kunde möchte ich stornieren.\n\n#### Akzeptanzkriterien\n\n1. WENN …\n'
    const fr = '# Annuler\n\n## Exigences\n\n### Annuler à temps\n\n**Récit utilisateur :** En tant que client, je veux annuler.\n\n#### Critères d’acceptation\n\n1. QUAND …\n'
    for (const md of [de, fr, page(requirement('Requirement 3: Cancel in time', ['1. It works.']))]) expect(plan(md).requirements.map((r) => [r.was, r.id])).toEqual([[null, null]])
  })
  test('not while somebody writes one, and none for a heading that only groups rules', () => {
    for (const heading of ['REQ-', 'REQ-CO-', 'REQ', 'req-co', 'AC-']) expect(hasNumbersToGive(plan(page(requirement(`${heading} Cancel`, ['1. It works.']))))).toBe(heading === 'REQ')
    expect(hasNumbersToGive(plan(page('### Refunds\n\n- One rule.\n- Another rule.')))).toBe(false)
    expect(hasNumbersToGive(plan('# Notes\n\n## Overview\n\n### Cancel\n\n**User Story:** As a customer, I want it.'))).toBe(false)
  })
  test('gets back the one that it had, when only the heading lost it, unless another line has it now', () => {
    const before = page(requirement('REQ-CO-004: Cancel in time', ['1. It is cancelled.']))
    const after = before.replace('REQ-CO-004: ', '')
    expect(plan(after, known(readAs(before, 10 * NEW_FOR_MS))).requirements).toEqual([]) // it stood there for long: a person took it away
    expect(plan(after, known(readAs(before))).requirements.map((r) => r.id)).toEqual(['REQ-CO-004'])
    expect(plan(`${after}\n- REQ-CO-004: A rule of one line.\n`, known(readAs(before))).requirements.map((r) => r.id)).toEqual([null])
  })
  test('a page from before is left alone, and what is new on it is not', () => {
    const old = page(requirement('Cancel in time', ['1. It is cancelled.', '2. The customer is told.']))
    const rows = readAs(old, 2 * NEW_FOR_MS)
    expect(hasNumbersToGive(plan(old, known(rows)))).toBe(false)
    expect(hasNumbersToGive(plan(old.replace('It is cancelled', 'It is cancelled at once').replace('Cancel in time', 'Cancel early'), known(rows)))).toBe(false)
    const more = `${old}\n${requirement('Give a reason', ['1. The reason is kept.'])}\n`
    expect(plan(more, known(rows)).requirements.map((r) => r.line)).toEqual([lineOf(more, 'Give a reason')])
  })
  test('a rule of one line that somebody makes a requirement of gets one', () => {
    const rows = readAs(page('- Cancel in time.'), 9 * NEW_FOR_MS)
    expect(plan(page(requirement('Cancel in time.', ['1. It is cancelled.'])), known(rows)).requirements).toHaveLength(1)
  })
})

describe('two requirements with one number', () => {
  const one = requirement('REQ-CO-001: Cancel in time', ['1. It is cancelled.', '2. As AC-CO-001.1 says, it is told.'])
  const two = requirement('REQ-CO-002: Give a reason', ['1. The reason is kept.'])
  test('the copy gets another one, wherever it was pasted', () => {
    const before = page(one, two)
    const below = page(one, two, one)
    const above = page('- A rule of one line.', one, '- Another one.', two, one)
    expect(plan(below, known(readAs(before))).requirements).toEqual([{ line: lineOf(below, 'REQ-CO-001', 1), end: below.split('\n').length - 1, was: 'REQ-CO-001', id: null }])
    // the page was: … two, one
    expect(plan(above, known(readAs(page('- A rule of one line.', '- Another one.', two, one)))).requirements.map((r) => r.line)).toEqual([lineOf(above, 'REQ-CO-001', 0)])
  })
  test('and so do the numbers of its criteria that are written out', () => {
    const before = page(one)
    const twice = page(one, one)
    const now = written(twice, plan(twice, known(readAs(before))))
    expect(now).toContain('REQ-CO-100: Cancel in time')
    expect(now.match(/AC-CO-001\.1/g)).toHaveLength(1)
    expect(now.match(/AC-CO-100\.1/g)).toHaveLength(1)
    expect(hasNumbersToGive(plan(now, known(readAs(now))))).toBe(false)
  })
  test('the platform read both already: the older one keeps it', () => {
    const now = page(one.replace('Cancel in time', 'A copy that somebody changed'), one)
    const [copy, was] = [readAs(page(one.replace('Cancel in time', 'A copy that somebody changed')), 1_000), readAs(page(one), 60_000)]
    expect(plan(now, known([...copy, ...was])).requirements.map((r) => r.line)).toEqual([lineOf(now, 'A copy')])
  })
  test('both are there for long: a person decides', () => {
    const twice = page(one, one)
    expect(hasNumbersToGive(plan(twice, known(readAs(twice, 3 * NEW_FOR_MS))))).toBe(false)
  })
  test('a rule of one line keeps its number, the requirement gets another', () => {
    const now = page(one, '- REQ-CO-001: A rule of one line.')
    expect(plan(now, known(readAs(page('- REQ-CO-001: A rule of one line.')))).requirements.map((r) => r.line)).toEqual([lineOf(now, 'Cancel in time')])
    // two rules of one line are left to a person
    expect(hasNumbersToGive(plan(page('- REQ-CO-001: One.', '- REQ-CO-001: Two.')))).toBe(false)
  })
  test('one that came from another feature gets another one, one that was always here keeps it', () => {
    const now = page(one, two)
    expect(plan(now, known(readAs(page(two)), ['REQ-CO-001'])).requirements.map((r) => r.was)).toEqual(['REQ-CO-001'])
    // the platform read it here already: the page that had it first keeps it
    expect(plan(now, known(readAs(now), ['REQ-CO-001'])).requirements.map((r) => r.was)).toEqual(['REQ-CO-001'])
    expect(hasNumbersToGive(plan(now, known(readAs(now), ['REQ-CO-001', 'REQ-CO-002'], 1_000)))).toBe(false)
    expect(hasNumbersToGive(plan(now, known(readAs(now, 2 * NEW_FOR_MS), ['REQ-CO-001'], 3 * NEW_FOR_MS)))).toBe(false)
    expect(hasNumbersToGive(plan(now, known(readAs(page(two)))))).toBe(false)
  })
})

describe('two criteria with one number', () => {
  const before = page(requirement('REQ-CO-001: Cancel in time', ['1. It is cancelled.', '2. It is told.', '3. The stock is free again.']))
  test('two people wrote one at the same moment', () => {
    const now = before.replace('3. The stock is free again.', '3. The stock is free again.\n4. Ann wrote this.\n4. Ben wrote this.')
    expect([...plan(now, known(readAs(before))).criteria]).toEqual([[lineOf(now, 'Ben'), 5]])
    // the platform read the one of Ben first: a moment ago, and some time ago
    const rows = (since: number) => [...readAs(before), { ref: 'AC-CO-001.4', text: 'Ben wrote this.', kind: 'criterion' as const, since, isGone: false }]
    expect([...plan(now, known(rows(NOW - 5_000))).criteria]).toEqual([[lineOf(now, 'Ben'), 5]])
    expect([...plan(now, known(rows(NOW - 300_000))).criteria]).toEqual([[lineOf(now, 'Ann'), 5]])
  })
  test('a number that a criterion had once is not given again', () => {
    const now = before.replace('3. The stock is free again.', '3. The stock is free again.\n3. New.')
    const rows = [...readAs(before), { ref: 'AC-CO-001.7', text: 'It was here once.', kind: 'criterion' as const, since: NOW - 5_000, isGone: true }]
    expect([...plan(now, known(rows)).criteria]).toEqual([[lineOf(now, 'New.'), 8]])
  })
  test('a list that counts every item as 1 gets its numbers, one from before does not', () => {
    const lazy = page(requirement('REQ-CO-001: Cancel in time', ['1. One.', '1. Two.', '1. Three.']))
    expect([...plan(lazy).criteria.values()]).toEqual([2, 3])
    expect(hasNumbersToGive(plan(lazy, known(readAs(lazy, 2 * NEW_FOR_MS))))).toBe(false)
  })
  test('one that is written out', () => {
    const now = page(requirement('REQ-CO-001: Cancel in time', ['- AC-CO-001.1: One.', '- AC-CO-001.1: Two.', '- Three.']))
    expect([...plan(now).criteria]).toEqual([[lineOf(now, 'Two'), 2]])
  })
  test('200 criteria, all in the right order, need nothing', () => {
    const many = page(requirement('REQ-CO-001: Cancel in time', Array.from({ length: 200 }, (_, i) => `${i + 1}. Criterion ${i}.`)))
    expect(hasNumbersToGive(plan(many))).toBe(false)
  })
})

test('whatever stands on a page: once the numbers are written there is nothing left to do', () => {
  let seed = 7
  const random = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n
  const blocks = [
    () => requirement(`REQ-CO-00${random(4)}: Title ${random(5)}`, Array.from({ length: random(5) }, () => `${random(4) + 1}. Criterion ${random(9)}.`)),
    () => requirement(`Title ${random(5)}`, Array.from({ length: random(5) + 1 }, () => `${random(3) + 1}. Criterion ${random(9)}.`), random(2) ? 'As a customer, I want it.' : ''),
    () => `- REQ-CO-00${random(4)}: Rule ${random(5)}.`,
    () => `- Rule ${random(5)}.`,
    () => `### REQ-CO-00${random(4)}: Only a heading`,
  ]
  for (let n = 0; n < 400; n++) {
    const some = () => page(...Array.from({ length: random(6) + 1 }, () => blocks[random(blocks.length)]!()))
    const rows = readAs(some(), random(3) ? 60_000 : 2 * NEW_FOR_MS)
    const k = known(rows, random(3) ? [] : ['REQ-CO-001'])
    const md = some()
    const now = written(md, plan(md, k))
    const left = plan(now, k)
    if (hasNumbersToGive(left)) throw new Error(`${JSON.stringify(left.requirements)} ${JSON.stringify([...left.criteria])}\n--- before\n${md}\n--- after\n${now}`)
  }
})
