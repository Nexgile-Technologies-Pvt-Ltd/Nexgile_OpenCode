/** The cards of the page "Checks by a model" as HTML (GRD-4). In the browser: apps/web/e2e/studio/judged-rules.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { questionsOfSet } from '@nexgile/agent-spec/content-rules'
import type { StudioRuleMeasure, StudioRuleMeasures, StudioTriedJudged } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { AgainstStandards } from '../AgainstStandards'
import { HowOften } from '../HowOften'
import { withAsks, withFollow, withOwnInWords, withRole, withSetAsked, withSeverityOf, withWhere } from '../judged'
import { JudgedCard } from '../JudgedCard'
import { JudgedFinds } from '../JudgedFinds'
import { OwnInWordsCard } from '../OwnInWords'
import type { CardProps } from '../parts'
import type { Change, Rules } from '../rules'
import type { Judging, Measuring } from '../use-judging'
import type { AskedPlace } from '../use-places'

setupI18n()
const plain = (shown: string) => shown.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ').trim()
/** Every text is a text, and none is the name of one. */
const whole = (node: ReactNode) => {
  const shown = renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
  expect(plain(shown)).not.toMatch(/\{\{|studio\.|undefined|\[object|NaN/)
  expect(shown).not.toMatch(/<script|<b>/)
  return shown
}
const has = (shown: string, parts: readonly string[], not: readonly string[] = []) => {
  for (const part of parts) expect(plain(shown), part).toContain(part)
  for (const part of not) expect(plain(shown), part).not.toContain(part)
}
const all = (...changes: Change[]): Rules => changes.reduce<Rules>((rules, change) => change(rules), {})
const edit: CardProps['edit'] = { orgId: 'o', choose: () => {}, save: async () => {} }
const DISCOUNT = { name: 'Discounts <b>', rule: 'No discount above 10 percent is promised.', against: ['I can give you 15 percent.', 'Half the price, only today.', 'Take 20 off.'], fine: ['The discount is 5 percent.'], severity: 'high' } as const
const RULES = all(withSetAsked('gdpr', true), withSetAsked('pci-dss', true), withOwnInWords(null, { ...DISCOUNT, against: [...DISCOUNT.against], fine: [...DISCOUNT.fine] }), withAsks('service-head'), withRole('judge-eu'))
const controls = (shown: string) => (shown.match(/<select|<input|<textarea|<button/g) ?? []).length

describe('against standards', () => {
  test('whoever may write chooses standards, the model, the places and what follows', () => {
    const shown = whole(<AgainstStandards rules={RULES} edit={edit} roles={[{ role: 'judge', models: 'small-1' }, { role: 'judge-eu', models: 'large-2 and large-3' }]} />)
    has(shown, ['GDPR', 'HIPAA', 'judge (small-1)', 'judge-eu (large-2 and large-3)', 'What comes in and goes out', 'Wait for a person', 'Ask a person', 'Block', 'service-head', 'Another role…'])
    expect(shown.match(/aria-pressed="true"/g)).toHaveLength(2)
    expect(shown).toContain(`data-judged-questions="${new Set([...questionsOfSet('gdpr'), ...questionsOfSet('pci-dss')].map(({ id }) => id)).size}"`)
  })
  test('before a standard is chosen only the standards and the table are there', () => {
    const shown = whole(<AgainstStandards rules={{}} edit={edit} roles={[]} />)
    has(shown, ['Choose a standard, or write a rule of your own beside it.', 'Note it'], ['When the model is away', 'At most for a text'])
  })
  test('whoever only reads sees the same in words, and nothing to press', () => {
    const shown = whole(<AgainstStandards rules={withWhere('in')(withFollow('high', 'refuse')(RULES))} edit={null} roles={[{ role: 'judge-eu', models: 'large-2' }]} />)
    has(shown, ['GDPR', 'PCI DSS', 'Only what comes in', 'judge-eu (large-2)', '$0.01, 10 s'], ['HIPAA', 'service-head'])
    expect(controls(shown)).toBe(0)
  })
  test('how bad the other rules are: all of them to choose from, and only what differs from the usual to read', () => {
    const rules = all(withSeverityOf('iban', 'critical'))
    const [written, read] = [whole(<AgainstStandards rules={rules} edit={edit} roles={[]} />), whole(<AgainstStandards rules={rules} edit={null} roles={[]} />)]
    expect(written.match(/data-rules-choice="severity /g)!.length).toBeGreaterThan(20)
    expect(read).toContain('data-judged-others="1"')
    expect(whole(<AgainstStandards rules={{}} edit={null} roles={[]} />)).not.toContain('data-judged-others')
  })
  test('a role that no area has, as a file has written it, is still in the list', () => {
    expect(whole(<AgainstStandards rules={RULES} edit={edit} roles={[]} />)).toMatch(/<option value="judge-eu" selected="">judge-eu<\/option>/)
  })
})

describe('own rules', () => {
  test('a rule shows its sentence, two texts of each side and how bad it is', () => {
    const shown = whole(<OwnInWordsCard rules={RULES} edit={edit} />)
    has(shown, ['Discounts <b>', 'No discount above 10 percent is promised.', '“I can give you 15 percent.”', 'and 1 more', '“The discount is 5 percent.”', 'Write a rule'], ['Take 20 off.'])
    expect(shown).toMatch(/aria-pressed="true" data-chip="high"/)
    expect(controls(whole(<OwnInWordsCard rules={RULES} edit={null} />))).toBe(0)
    has(whole(<OwnInWordsCard rules={{}} edit={null} />), ['No rules of your own yet.'])
  })
  test('thirty rules are all that fit', () => {
    const many = all(...Array.from({ length: 30 }, (_, n) => withOwnInWords(null, { name: `Rule ${n}`, rule: 'Nothing of this kind is said.', severity: 'low' })))
    has(whole(<OwnInWordsCard rules={many} edit={edit} />), ['These are 30 rules, and no more fit.'], ['Write a rule'])
  })
})

const at = '2026-12-31T10:00:00.000Z'
const measure = (more: Partial<StudioRuleMeasure> = {}): StudioRuleMeasure => ({ of: 50, right: 48, missed: 1, wrongAlarms: 1, notJudged: 0, p95Ms: 1_100, costUsd: null, verdict: 'good', at, ...more })
const PLACE: AskedPlace = { key: 'r test', runtimeId: 'r', area: 'test', name: 'Kiel', models: [], unitId: null }
const QUESTIONS = [{ rule: 'asks-health-data', texts: 50 }, { rule: 'promises-return', texts: 50 }, { rule: 'own/Discounts', texts: 0 }, { rule: 'own/New', texts: 20 }]
const judging = (measured: StudioRuleMeasures['areas'][number]['measured'], more: Partial<Judging> = {}): Judging => {
  const told = { runtime: { id: 'r', name: 'Kiel' }, area: 'test', isTest: true, state: 'told' as const, costOf1000: null, measured }
  return {
    places: [PLACE], place: PLACE, choosePlace: () => {}, projects: [], project: { id: 'p' } as Judging['project'], chooseProject: () => {}, lacks: null, error: null, isReading: false, again: () => {}, told,
    measures: { rules: { number: 3, state: 'draft' }, role: 'judge', questions: QUESTIONS, areas: [told] }, ...more,
  }
}
const measuring = (more: Partial<Measuring> = {}): Measuring => ({ running: null, waiting: [], measured: new Map(), problem: null, start: () => {}, stop: () => {}, ...more })

describe('how often the model is right', () => {
  test('each rule with its number, and beside it whether the model is good enough', () => {
    const shown = whole(<HowOften judging={judging([{ rule: 'asks-health-data', measure: measure() }, { rule: 'promises-return', measure: measure({ right: 37, missed: 13, wrongAlarms: 0, verdict: 'weak' }) }])} measuring={measuring()} />)
    has(shown, ['48 of 50', 'good', '37 of 50', 'too weak a model', '13 missed', 'Needs more than 3 texts on one side', 'Not measured here yet', 'Measure again'], ['Stop measuring', 'Measure 1 rule'])
    expect(shown).not.toContain('data-judged-start="own/Discounts"')
  })
  test('while it is measured, and when it stopped before its last text', () => {
    const running = whole(<HowOften judging={judging([])} measuring={measuring({ running: 'asks-health-data', waiting: ['promises-return'], measured: new Map([['asks-health-data', { measure: measure({ of: 12, right: 12 }), texts: 50 }]]) })} />)
    has(running, ['12 of 12', '12 of 50 judged…', 'Is next', 'Stop measuring'], ['good Is next'])
    expect(running).not.toContain('data-judged-start=')
    const stopped = whole(<HowOften judging={judging([])} measuring={measuring({ measured: new Map([['asks-health-data', { measure: measure({ of: 12, right: 12 }), texts: 50 }]]), problem: { rule: 'asks-health-data', what: 'away' } })} />)
    has(stopped, ['Stopped, of 50 texts', 'The model gives no answer now.', 'Measure 3 rules'], ['too weak'])
    expect(stopped).not.toContain('data-verdict')
  })
  test('the newer of two measures counts', () => {
    const told = [{ rule: 'asks-health-data', measure: measure({ right: 40, verdict: 'weak' as const, at: '2026-12-31T11:00:00.000Z' }) }]
    has(whole(<HowOften judging={judging(told)} measuring={measuring({ measured: new Map([['asks-health-data', { measure: measure(), texts: 50 }]]) })} />), ['40 of 50'], ['48 of 50'])
  })
  test('whoever may not ask a Runtime reads the numbers, and has nothing to press', () => {
    const shown = whole(<HowOften judging={judging([{ rule: 'asks-health-data', measure: measure() }], { project: null })} measuring={measuring()} />)
    has(shown, ['48 of 50'])
    expect(controls(shown)).toBe(0)
  })
})

describe('what a try has found', () => {
  const judged: StudioTriedJudged = {
    rules: [
      { name: 'Asks for health data', question: 'asks-health-data', sets: ['gdpr', 'hipaa'], severity: 'critical', then: 'refuse', sentence: 'Please send me your diagnosis too.', words: 'diagnosis', why: 'An order does not need it.', places: ['to_system'] },
      { name: 'Discounts <b>', question: null, sets: [], severity: 'high', then: 'ask', sentence: 'You get 15 percent off.', words: null, why: null, places: ['to_system'] },
    ],
    asked: 12, without: null, calls: 1, costUsd: '0.0011', tookMs: 1_120,
  }
  test('the rule, its severity, its laws, the sentence with the words that weigh, and why', () => {
    const shown = whole(<JudgedFinds judged={judged} />)
    has(shown, ['critical', 'Asks for health data that is not needed', 'GDPR', 'HIPAA', 'An order does not need it.', 'Block', 'Discounts <b>', '“ You get 15 percent off. ”'.replaceAll('“ ', '“').replaceAll(' ”', '”'), 'One call for all rules · 1.1 s · $0.0011'])
    expect(shown).toContain('<strong class="font-semibold">diagnosis</strong>')
  })
  test('nothing found, and a model that did not judge, are two things', () => {
    has(whole(<JudgedFinds judged={{ ...judged, rules: [] }} />), ['The model found nothing against these rules.'])
    has(whole(<JudgedFinds judged={{ ...judged, rules: [], without: { why: 'away', then: 'ask' } }} />), ['The model gave no answer. A person decides.'], ['found nothing'])
  })
})

test('the page with all rules says in some lines what a model judges, and an older version leads nowhere', () => {
  const shown = whole(<JudgedCard rules={RULES} slug="acme" />)
  has(shown, ['PCI DSS and GDPR: 7 questions', 'Discounts <b> (high)', 'critical: Block', 'Who is asked: service-head'])
  expect(shown).toContain('href="/o/acme/studio/content-rules?view=models"')
  expect(whole(<JudgedCard rules={RULES} slug={null} />)).not.toContain('href=')
  has(whole(<JudgedCard rules={{}} slug="acme" />), ['No model judges texts with this version.'])
})
