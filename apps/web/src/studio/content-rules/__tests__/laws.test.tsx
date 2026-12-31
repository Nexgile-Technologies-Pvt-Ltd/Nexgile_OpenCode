/** "Laws and standards" (GRD-1) as words and as HTML: how much of a set is kept, what is missing and why, and how a setting stands in each area. In the browser: apps/web/e2e/studio/laws.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import {
  AREA_FACT_IDS, AREA_FACTS, type AreaFactId, answerOfPoint, asksPerson, bringsOf, findLawSet, isLeast, LAW_SET_IDS, type LawRule, type LawSetId, NOTHING_SEEN, numberOf, pointsOfSet, type SetAnswer, SET_RULE_STATES, seenOutside, switchedOn, wantedOf, wordsOfRule, type WrittenRules,
} from '@nexgile/agent-spec/content-rules'
import { StudioContentRulesPage, StudioRuleSetsSeen } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { IDS } from '../../../shell/__tests__/fake-fetch'
import { answerOf, areasNow, consolePageOf, factOf, isFound, isLeftToYou, keptOf, missingOf, pointsKept, pointsNow, proofLines, setKept, shareOf } from '../laws'
import { LawsPage } from '../LawsPage'
import { RepairWords } from '../RuleParts'
import { isSameAnswer, type Rules, sameQuestion, withAnswer, withAnswerIn } from '../rules'
import { type RuleNow, rulesNow, type SetsSeen } from '../use-sets'

setupI18n()
const t = i18n.t.bind(i18n)
const plain = (shown: string) => shown.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ').replaceAll(/ ([.,])/g, '$1').trim()
const whole = (node: ReactNode) => {
  const shown = renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
  expect(plain(shown)).not.toMatch(/\{\{|studio\.(?!keepsBack)[a-z]|undefined|\[object|NaN|Invalid/)
  expect(shown).not.toMatch(/<script|<b>/)
  return shown
}

const at = '2026-12-28T10:00:00.000Z'
const STANDARDS = ['soc2', 'iso-27001', 'pci-dss'] as const
const on = (rules: WrittenRules, ...ids: LawSetId[]) => ids.reduce((all, id) => switchedOn(all, findLawSet(id)), rules) as Rules
/** Every setting as every rule of every set wants it. */
const RIGHT = Object.fromEntries(AREA_FACT_IDS.map((fact) => {
  const bounds = LAW_SET_IDS.flatMap((id) => findLawSet(id).rules).flatMap((rule) => { const wanted = wantedOf(rule, undefined); return wanted?.fact === fact ? [wanted.bound] : [] })
  const numbers = bounds.map(numberOf)
  return [fact, bounds.length === 0 ? 0 : isLeast(bounds[0]!) ? Math.max(...numbers) : Math.min(...numbers)]
})) as Record<AreaFactId, number | null>
type Changed = NonNullable<NonNullable<StudioRuleSetsSeen['areas'][number]['facts']>[number]['changed']>
const area = (name: string, facts: Partial<Record<AreaFactId, number | null>> | null = {}, more: object = {}, changed: Partial<Record<AreaFactId, Changed>> = {}) => ({
  runtime: { id: IDS.user, name: 'Kiel', console: 'https://agents.kiel.example.com/console/' }, area: name, number: 8, why: null, takesRules: true, silentSince: null,
  proofs: { at, keepsDays: 400, deletedRuns: 0, list: { number: 12, digest: 'a'.repeat(64), at }, events: [{ type: 'content.checked', count: 1_204, first: at, last: at }] },
  facts: facts && Object.entries({ ...RIGHT, ...facts }).filter(([fact, value]) => fact !== 'record_days' && value !== undefined).map(([fact, value]) => ({ fact, value, changed: changed[fact as AreaFactId] ?? null })), ...more,
})
const seenAs = (areas: object[] = [], projects: object[] = [], now = at): SetsSeen => {
  const seen = StudioRuleSetsSeen.parse({ people: [{ id: IDS.acme, name: 'Olivia Owner' }], areas, projects })
  return { seen, outside: seenOutside({ ...seen, now }), error: null, again: () => {} }
}
const NOBODY: SetsSeen = { seen: null, outside: NOTHING_SEEN, error: null, again: () => {} }
/** Each question of a set answered with yes, on this day. */
const answered = (rules: Rules, id: LawSetId, day = '2026-12-20'): Rules =>
  findLawSet(id).rules.filter(asksPerson).reduce((all, rule) => withAnswer(id, rule.id, { says: 'yes', ...(rule.held.by === 'person' && rule.held.again !== undefined && { on: day }) })(all), rules)
const lineOf = (id: LawSetId, rule: string, rules: Rules, { outside }: SetsSeen): RuleNow => rulesNow(id, rules, outside).find((line) => line.rule.id === rule)!
const said = (id: LawSetId, rule: string, rules: Rules, sets: SetsSeen) => proofLines(t, id, rules, lineOf(id, rule, rules, sets), sets.seen)

describe('how much is kept', () => {
  test('a rule that is not about this organisation counts nowhere', () => {
    const sets = seenAs([area('finance')])
    const rules = answered(on({}, 'pci-dss'), 'pci-dss')
    const all = findLawSet('pci-dss').rules.length
    expect(keptOf(rulesNow('pci-dss', rules, sets.outside))).toEqual({ kept: all, all })
    const without = withAnswer('pci-dss', 'virus', { says: 'not_ours', words: 'No files come in.' })(rules)
    expect(keptOf(rulesNow('pci-dss', without, sets.outside))).toEqual({ kept: all - 1, all: all - 1 })
  })
  test('the bar: most from 85 in 100, some from 60', () => {
    expect([[0, 0], [38, 38], [85, 100], [84, 100], [60, 100], [59, 100], [0, 38]].map(([kept, all]) => shareOf({ kept: kept!, all: all! }))).toEqual(['most', 'most', 'most', 'some', 'some', 'few', 'few'])
  })
  test('with every setting right and every question answered nothing is missing, in each standard', () => {
    for (const id of STANDARDS) {
      const sets = seenAs([area('finance'), area('claims')])
      const rules = answered(on({}, id), id)
      expect(missingOf(id, rules, rulesNow(id, rules, sets.outside)).map(({ rule, state, why }) => [rule.id, state, why]), id).toEqual([])
    }
  })
})

describe('what is missing', () => {
  const sets = seenAs([area('finance', { idle_minutes: null, unused_keys: 2 })])
  const rules = answered(on({}, ...STANDARDS), 'soc2')
  test('what brings the most points of all sets stands first', () => {
    for (const id of STANDARDS) {
      const missing = missingOf(id, rules, rulesNow(id, rules, sets.outside))
      const brings = missing.map((line) => line.brings)
      expect(brings, id).toEqual(brings.toSorted((a, b) => b - a))
      expect(brings.every((one) => one > 0), id).toBe(true)
      for (const line of missing) expect(line.brings).toBe(bringsOf(rules as WrittenRules, id, line.rule))
      expect(missing.some(({ state }) => state === 'kept' || state === 'not_ours'), id).toBe(false)
    }
    expect(missingOf('soc2', rules, rulesNow('soc2', rules, sets.outside)).map(({ rule }) => rule.id).toSorted()).toEqual(['idle-minutes', 'unused-keys'])
  })
  test('of the same worth: what is wrong stands before what nobody has said', () => {
    const lines = rulesNow('pci-dss', on({}, 'pci-dss'), seenAs([area('finance', { virus: 1, files_unscanned: 1 } as never)]).outside)
    const missing = missingOf('pci-dss', on({}, 'pci-dss'), lines)
    for (const [one, next] of missing.slice(1).map((line, i) => [missing[i]!, line] as const)) if (one.brings === next.brings && next.state === 'not_kept') expect(one.state).toBe('not_kept')
  })
})

describe('the words under “Proof”', () => {
  const rules = answered(on({}, 'pci-dss'), 'pci-dss')
  const DANA: Changed = { at: '2026-12-27T09:00:00.000Z', how: 'page', event: 41, by: 'Dana Osei' }
  test('a setting that is wrong: how it stands, where, and who changed it last', () => {
    const wrong = seenAs([area('finance', { unused_keys: 2 }, {}, { unused_keys: { at: '2026-12-01T09:00:00.000Z', how: 'keys', event: 7, by: 'Adam Admin' } }), area('claims', { unused_keys: 5 }, {}, { unused_keys: DANA }), area('people')])
    const [is, where, changed] = said('pci-dss', 'unused-keys', rules, wrong)
    expect(is).toMatch(/2.*5/)
    expect(where).toBe('Kiel, finance and Kiel, claims')
    expect(changed).toContain('Dana Osei')
    expect(changed).toContain('Dec 27, 2026')
    // the area did not let Studio know who it was
    expect(said('pci-dss', 'unused-keys', rules, seenAs([area('finance', { unused_keys: 2 }, {}, { unused_keys: { ...DANA, by: null } })]))[2]).not.toMatch(/Dana|null/)
    expect(said('pci-dss', 'unused-keys', rules, seenAs([area('finance', { unused_keys: 2 })]))).toHaveLength(2)
  })
  test('without end is said, and it is the worse end', () => {
    const [is] = said('pci-dss', 'idle-minutes', rules, seenAs([area('a', { idle_minutes: 30 }), area('b', { idle_minutes: null })]))
    expect(is).toMatch(/30/)
    expect(is).not.toMatch(/null|Infinity/)
  })
  test('forty areas: three names, and how many more', () => {
    const [, where] = said('pci-dss', 'virus', rules, seenAs(Array.from({ length: 40 }, (_, i) => area(`a${i}`, { files_unscanned: 1 }))))
    expect(where).toBe('Kiel, a0, Kiel, a1, Kiel, a2, and 37 more')
  })
  test('nobody told it, nobody answered, the answer is old, it is not about us', () => {
    expect(said('pci-dss', 'virus', rules, seenAs([]))[0]).toBe(t('studio.contentRules.sets.why.no_area'))
    expect(said('pci-dss', 'virus', rules, seenAs([area('finance', null)]))[0]).toContain('Kiel, finance')
    const question = said('pci-dss', 'roles-reviewed', on({}, 'pci-dss'), seenAs([area('finance')]))
    expect([question.length, question[0]!.endsWith('?')]).toEqual([1, true])
    const old = seenAs([area('finance')], [], '2027-09-01T00:00:00.000Z')
    expect(lineOf('pci-dss', 'roles-reviewed', rules, old).state).toBe('old')
    expect(said('pci-dss', 'roles-reviewed', rules, old)).toEqual(['Done last on Dec 20, 2026.', question[0]!])
    // an answer without a day of its own counts from the moment in which it was written
    const written: Rules = { ...on({}, 'pci-dss') }
    written.sets!['pci-dss']!.answers = { 'roles-reviewed': { says: 'yes', by: IDS.acme, at: '2026-01-02T10:00:00.000Z' } }
    expect(said('pci-dss', 'roles-reviewed', written, old)[0]).toBe('Done last on Jan 2, 2026.')
    expect(said('pci-dss', 'virus', withAnswer('pci-dss', 'virus', { says: 'not_ours', words: 'No files come in.' })(rules), old)).toEqual(['No files come in.'])
  })
  test('what is kept: the events that prove it, or what holds it', () => {
    const sets = seenAs([area('finance'), area('claims')])
    const all = STANDARDS.flatMap((id) => rulesNow(id, answered(on({}, ...STANDARDS), id), sets.outside).map((line) => [id, line] as const))
    for (const [id, line] of all) {
      const lines = proofLines(t, id, answered(on({}, ...STANDARDS), id), line, sets.seen)
      expect([line.state, lines.length > 0 && lines.every(Boolean)], `${id}/${line.rule.id}`).toEqual(['kept', true])
      expect(lines.join(' '), `${id}/${line.rule.id}`).not.toMatch(/\{\{|studio\.|undefined|NaN/)
    }
    expect(all.some(([id, line]) => proofLines(t, id, answered(on({}, id), id), line, sets.seen)[0]!.endsWith(': 2,408'))).toBe(true)
  })
  test('each state of each rule has words, also with nothing known', () => {
    const states = new Set<string>()
    for (const sets of [NOBODY, seenAs([]), seenAs([area('a', null, { takesRules: false }), area('b', null, { proofs: null, why: 'kept_back' })]), seenAs([area('a', Object.fromEntries(AREA_FACT_IDS.map((fact) => [fact, 9_999])))]), seenAs([area('a')], [{ id: IDS.user, title: 'Claims', version: '1.4.0', alike: 0, different: 0, notKnown: 1 }])]) {
      for (const written of [{}, on({}, ...LAW_SET_IDS), LAW_SET_IDS.reduce((all, id) => answered(all, id), on({}, ...LAW_SET_IDS))] as Rules[]) {
        for (const id of LAW_SET_IDS) for (const line of rulesNow(id, written, sets.outside)) {
          states.add(line.state)
          const lines = proofLines(t, id, written, line, sets.seen)
          expect([lines.length > 0, lines.join(' ').match(/\{\{|studio\.contentRules|undefined|NaN|null/)], `${id}/${line.rule.id} ${line.state} ${line.why}`).toEqual([true, null])
        }
      }
    }
    expect([...states].toSorted()).toEqual(SET_RULE_STATES.filter((state) => state !== 'old' && state !== 'not_ours').toSorted())
  })
})

describe('a setting in each area', () => {
  const rule = findLawSet('pci-dss').rules.find(({ id }) => id === 'idle-minutes')!
  test('those that are wrong first, then the silent ones', () => {
    const { seen } = seenAs([area('right', { idle_minutes: 15 }), area('silent', null), area('wrong', { idle_minutes: 16 }), area('endless', { idle_minutes: null })])
    expect(areasNow(rule, undefined, seen!.areas).map(({ area: { area: name }, value, isRight }) => [name, value, isRight])).toEqual([['wrong', 16, false], ['endless', null, false], ['silent', undefined, null], ['right', 15, true]])
  })
  test('a number of their own counts in place of that of the standard, and the record that has to end is no number', () => {
    const { seen } = seenAs([area('finance', { session_hours: 20 }, { proofs: null, why: 'kept_back' }), area('claims', {}, { proofs: { at, keepsDays: null, deletedRuns: 0, list: null, events: [] } })])
    const hours = findLawSet('soc2').rules.find(({ id }) => id === 'session-hours')!
    const is = (one: LawRule, answer?: SetAnswer) => areasNow(one, answer, seen!.areas).find(({ area: { area: name } }) => name === 'finance')!.isRight
    expect([is(hours), is(hours, { says: 'yes', value: 24 })]).toEqual([false, true])
    const ends = findLawSet('soc2').rules.find(({ id }) => id === 'log-ends')!
    expect(areasNow(ends, undefined, seen!.areas).map(({ area: { area: name }, isRight }) => [name, isRight])).toEqual([['claims', false], ['finance', null]])
  })
  test('each setting has one place where it is changed', () => {
    for (const fact of AREA_FACT_IDS) expect(consolePageOf(fact), fact).toBe('page' in AREA_FACTS[fact] ? (AREA_FACTS[fact] as { page: string }).page : null)
    expect([factOf(rule), factOf(findLawSet('soc2').rules.find(({ id }) => id === 'log-stays')!), factOf(findLawSet('soc2').rules.find(({ id }) => id === 'watched')!)]).toEqual(['idle_minutes', 'record_days', null])
  })
})

describe('the points of a standard', () => {
  const sets = seenAs([area('finance', { unused_people: 3 })])
  test('each point is in one list, and those with a rule stand as the worst of their rules', () => {
    for (const id of STANDARDS) {
      const rules = answered(on({}, id), id)
      const points = pointsNow(t, id, rules, rulesNow(id, rules, sets.outside), answerOfPoint)
      expect(points.map((point) => point.id), id).toEqual(pointsOfSet(findLawSet(id)).map((point) => point.id))
      for (const { list, state, rules: held, title } of points) {
        expect(title).not.toMatch(/^studio\./)
        expect(state === null, `${id} ${title}`).toBe(list === 'not_touched')
        if (list !== 'not_touched' && held.length === 0) expect(state).toBe('outside')
        if (list !== 'not_touched' && held.some((one) => one.state === 'not_kept')) expect(state).toBe('not_kept')
      }
    }
  })
  test('what somebody wrote about a point without a rule', () => {
    const point = pointsOfSet(findLawSet('soc2')).find(({ list, rules }) => list === 'yours' && rules.length === 0)!.id
    const now = (answer: SetAnswer) => pointsNow(t, 'soc2', withAnswer('soc2', answerOfPoint(point), answer)(on({}, 'soc2')), rulesNow('soc2', on({}, 'soc2'), sets.outside), answerOfPoint).find(({ id }) => id === point)!
    expect([now({ says: 'yes', words: 'The handbook, page 4.' }).state, now({ says: 'no' }).state, now({ says: 'not_ours', words: 'We have no office.' }).state]).toEqual(['kept', 'not_kept', 'not_ours'])
    expect(now({ says: 'yes', words: 'The handbook, page 4.' }).answer).toMatchObject({ words: 'The handbook, page 4.' })
  })
  test('an assessment is counted by the points of the assessor, every other set by its rules', () => {
    for (const id of LAW_SET_IDS) {
      const rules = answered(on({}, id), id)
      const lines = rulesNow(id, rules, sets.outside)
      const points = pointsNow(t, id, rules, lines, answerOfPoint)
      expect(setKept(id, lines, points), id).toEqual(id === 'irap' ? pointsKept(points) : keptOf(lines))
    }
  })
  test('the card of IRAP goes up with each point that somebody answers, and leaves out what is not about you', () => {
    const start = answered(on({}, 'irap'), 'irap')
    const cardOf = (rules: Rules) => {
      const shown = laws(rules, sets, 'irap')
      const card = /data-law="irap" data-on="true" data-kept="(\d+)" data-all="(\d+)"/.exec(shown)!
      return { card: [Number(card[1]), Number(card[2])], left: Number(/data-laws-left="(\d+)"/.exec(shown)?.[1] ?? 0), words: plain(shown) }
    }
    const yours = pointsOfSet(findLawSet('irap')).filter(({ rules }) => rules.length === 0).map(({ id }) => id)
    const before = cardOf(start)
    expect(before).toMatchObject({ card: [58 - yours.length, 58], left: yours.length })
    expect(before.words).toContain(`${58 - yours.length} of 58 kept`)
    expect(before.words).toContain(`${yours.length} points have no rule here: you do them outside of the product, and nobody has said yet that they are done. Show the points for you`)
    // every rule is kept, and still nobody reads that nothing is missing
    expect(before.words).toContain(t('studio.contentRules.sets.laws.everyRule'))
    expect(before.words).not.toContain(t('studio.contentRules.sets.laws.nothing'))
    const say = (says: SetAnswer['says'], ...points: string[]) => points.reduce((all, point) => withAnswer('irap', answerOfPoint(point), { says, words: 'The plan, page 4.' })(all), start)
    expect(cardOf(say('yes', yours[0]!))).toMatchObject({ card: [59 - yours.length, 58], left: yours.length - 1 })
    expect(cardOf(say('no', yours[0]!))).toMatchObject({ card: [58 - yours.length, 58], left: yours.length })
    expect(cardOf(say('not_ours', yours[0]!))).toMatchObject({ card: [58 - yours.length, 57], left: yours.length - 1 })
    expect(cardOf(say('yes', ...yours.slice(1))).words).toContain('1 point has no rule here: you do it outside of the product, and nobody has said yet that it is done.')
    const all = cardOf(say('yes', ...yours))
    expect(all).toMatchObject({ card: [58, 58], left: 0 })
    expect(all.words).toContain(t('studio.contentRules.sets.laws.nothing'))
  })
  test('a point with a rule is never left to you, whatever its rule says', () => {
    for (const state of ['kept', 'not_kept', 'needs_answer', 'not_ours', 'old', 'not_known', 'outside', null] as const) {
      expect([state, isLeftToYou({ rules: [{ id: 'log-stays', title: 'x', state: 'kept' }], state })]).toEqual([state, false])
      expect([state, isLeftToYou({ rules: [], state })]).toEqual([state, state === 'outside' || state === 'not_kept'])
    }
  })
  test('an answer is read by its own name alone', () => {
    const rules = on({}, 'soc2')
    for (const name of ['constructor', '__proto__', 'toString']) expect(answerOf(rules, 'soc2', name), name).toBeUndefined()
  })
})

test('a line is found by each word, wherever it stands and however it is written', () => {
  expect(isFound('', ['A'])).toBe(true)
  expect(isFound('  ', ['A'])).toBe(true)
  expect(isFound('KEYS cc6', ['CC6.1', 'Old keys are taken away'])).toBe(true)
  expect(isFound('keys cc7', ['CC6.1', 'Old keys are taken away'])).toBe(false)
  expect(isFound('.*', ['CC6.1'])).toBe(false)
})

// ── as HTML ──────────────────────────────────────────────────────────────────

const page = (rules: Rules, more: object = {}) => StudioContentRulesPage.parse({
  newest: null, runtimes: [], key: null, approvers: 1, mayNotReview: null, isPersonal: false, mayWrite: true,
  draft: { version: { id: IDS.acme, number: 9, state: 'draft', revision: 1, backTo: null, writers: [], changed: { by: { id: IDS.acme, name: 'Olivia Owner' }, at }, asked: null, refused: null, approved: null, signed: null }, rules, hasHidden: false, since: null, changes: [], moreChanges: 0 }, ...more,
})
const EDIT = { save: async () => {}, choose: () => {}, orgId: IDS.acme }
const laws = (rules: Rules, sets = NOBODY, set: LawSetId | null = null, edit: typeof EDIT | null = EDIT, more: object = {}) => whole(<LawsPage rules={rules} edit={edit} page={page(rules, more)} slug="acme" sets={sets} set={set} />)
const card = (shown: string, id: string) => shown.split('<li').find((part) => part.includes(`data-law="${id}"`))!.split('</li>')[0]!
const line = (shown: string, id: string) => shown.split('<tr').find((part) => part.includes(`data-laws-rule="${id}"`))!.split('</tr>')[0]!

describe('the page', () => {
  test('a card for each set: its name, its switch, how much is kept in words and as a bar', () => {
    const rules = answered(on({}, 'pci-dss'), 'pci-dss')
    const shown = laws(rules, seenAs([area('finance', { idle_minutes: null, unused_keys: 1 })]))
    expect(shown.match(/data-law="/g)).toHaveLength(LAW_SET_IDS.length)
    expect(shown.match(/role="switch"/g)).toHaveLength(LAW_SET_IDS.length)
    expect(plain(`<${card(shown, 'pci-dss')}`)).toContain('PCI DSS 36 of 38 kept')
    expect(card(shown, 'pci-dss')).toContain('data-share="most"')
    expect(card(shown, 'soc2')).toContain('data-on="false"')
  })
  test('beside them the classes of information, which are changed on the page of the rules', () => {
    const shown = laws({ content: { classes: { scheme: 'pspf', rules: [{ from: 'protected', models: { connections: ['own-au'] }, roles: ['case-officer'] }] } } } as Rules, seenAs([area('finance')]))
    const classes = shown.split('data-rules-card="classes"')[1]!.split('</section>')[0]!
    expect(plain(classes)).toContain('PROTECTED and higher: only the model “own-au”, only the role case-officer.')
    expect(classes).toContain('/studio/content-rules"')
    expect(classes).not.toContain('<button')
  })
  test('the table is about the set of the address, else the first one that is on, else the first of all', () => {
    const of = (shown: string) => /data-laws-set="([^"]+)"/.exec(shown)![1]
    expect([of(laws({})), of(laws(on({}, 'pci-dss', 'hipaa'))), of(laws(on({}, 'pci-dss'), NOBODY, 'gdpr'))]).toEqual(['soc2', 'pci-dss', 'gdpr'])
  })
  test('a line: the point as a link to the standard, our words, what it brings, how it stands, why, and the button', () => {
    const shown = laws(answered(on({}, 'pci-dss'), 'pci-dss'), seenAs([area('finance', { idle_minutes: 45 })]))
    const text = line(shown, 'idle-minutes')
    expect(plain(`<${text}`)).toMatch(/^8\.2\.8 .*Repairing it brings \d+ points? .*Kiel, finance Repair$/)
    expect(text).toContain('target="_blank" rel="noreferrer noopener"')
    expect(text).toContain('data-set-state="not_kept"')
    expect(text).toContain('data-rule-step="repair"')
    expect(shown.match(/data-laws-rule="/g)).toHaveLength(1)
    expect(plain(shown)).toContain('PCI DSS: what is missing Read as of ')
  })
  test('nothing is missing: it says so', () => {
    const rules = answered(on({}, 'pci-dss'), 'pci-dss')
    const yours = pointsOfSet(findLawSet('pci-dss')).filter(({ list, rules: held }) => list === 'yours' && held.length === 0)
    const all = yours.reduce((so, { id }) => withAnswer('pci-dss', answerOfPoint(id), { says: 'yes', words: 'The handbook, page 4.' })(so), rules)
    const shown = laws(all, seenAs([area('finance')]))
    expect(shown).toContain('data-laws-nothing')
    expect(plain(shown)).toContain('Nothing is missing.')
    // with a point that nobody has answered it does not
    const open = plain(laws(rules, seenAs([area('finance')])))
    expect(open).toContain('Every rule is kept, or somebody wrote why it is not about you.')
    expect(open).not.toContain('Nothing is missing.')
  })
  test('two sets ask for the same: both numbers, and which one holds', () => {
    const both = laws(on({}, 'soc2', 'pci-dss'))
    const same = plain(`<${both.split('data-laws-same="idle_minutes"')[1]!.split('</li>')[0]!}`)
    expect(same).toMatch(/after 15 minutes at the latest for PCI DSS and after 30 minutes at the latest for SOC 2\. It holds: after 15 minutes at the latest\.$/)
    expect(laws(on({}, 'pci-dss'))).toContain('data-laws-together="0"')
    expect(plain(laws(on({}, ...STANDARDS)))).toContain('Several sets ask for the same')
    // of many sets, those that ask for the same number stand together: no number stands there twice
    const every = laws(on({}, ...LAW_SET_IDS)).split('data-laws-same="').slice(1).map((part) => plain(`<${part.split('</li>')[0]!}`).split(' It holds: ')[0]!)
    expect(every.length).toBeGreaterThan(1)
    for (const line of every) {
      const numbers = [...line.matchAll(/(?:after )?(\d+ [a-z]+(?: [a-z]+)*?) for /g)].map((found) => found[1]!)
      expect(numbers.length, line).toBeGreaterThan(1)
      expect(new Set(numbers).size, line).toBe(numbers.length)
    }
  })
  test('whoever only reads has no switch that turns, no answer to give, and may look how it is repaired', () => {
    const shown = laws(on({}, 'pci-dss'), seenAs([area('finance', { idle_minutes: 45 })]), null, null)
    expect(shown.match(/role="switch"[^>]*(?:aria-disabled="true"|disabled="")/g)).toHaveLength(LAW_SET_IDS.length)
    expect(shown).not.toMatch(/data-rule-step="(?:answer|holds)"/)
    expect(line(shown, 'idle-minutes')).toContain('data-rule-step="repair"')
  })
  test('a set that is off shows how it would stand, and nothing to answer', () => {
    const shown = laws({}, seenAs([area('finance')]), 'soc2')
    expect(shown).not.toContain('data-rule-step="answer"')
    expect(line(shown, 'roles-reviewed')).toContain('data-set-state="needs_answer"')
  })
  test('a draft is named with the way to it', () => {
    expect(plain(laws(on({}, 'gdpr')))).toContain('What you change here is in version 9, a draft. It works when somebody else has approved it. To the draft')
    expect(laws({}, NOBODY, null, EDIT, { draft: null })).not.toContain('data-laws-draft')
  })
  test('until somebody of that profession has a name there it says that nobody checked it', () => {
    expect(plain(laws({}, NOBODY, 'iso-27001'))).toMatch(/Read on \w+ \d+, 2026 by the team of Nexgile OpenCode\. No lawyer and no auditor has checked it\./)
    const rules = on({}, 'soc2')
    rules.sets!.soc2!.lawyer = { name: 'Nora <b>Notary</b>', on: '2026-12-01' }
    expect(plain(laws(rules, NOBODY, 'soc2'))).toContain('Nora <b>Notary</b>')
  })
  test('names that nobody expects stand as text', () => {
    const odd = '<script>alert(1)</script> \u202Egnp.exe'
    const sets = seenAs([{ ...area(odd, { idle_minutes: 45 }, {}, { idle_minutes: { at, how: 'file', event: 1, by: odd } }), runtime: { id: IDS.user, name: odd, console: null } }])
    expect(plain(laws(on({}, 'pci-dss'), sets))).toContain('<script>alert(1)</script>')
  })
})

describe('one question of several sets', () => {
  const three = on({}, 'soc2', 'iso-27001', 'mas', 'gdpr')
  const yes: SetAnswer = { says: 'yes', words: 'The register of suppliers.', on: '2026-12-15' }
  const saidIn = (rules: Rules) => Object.fromEntries((['soc2', 'iso-27001', 'mas'] as const).map((set) => [set, answerOf(rules, set, 'providers')?.says ?? null]))

  test('every set in use that asks the same is named, and no other', () => {
    expect(sameQuestion(three, 'soc2', 'providers')).toEqual([{ set: 'iso-27001', answer: undefined }, { set: 'mas', answer: undefined }])
    expect(sameQuestion(withAnswer('mas', 'providers', yes)(three), 'soc2', 'providers').find(({ set }) => set === 'mas')).toEqual({ set: 'mas', answer: yes })
    // a set that is off, a rule about a setting, a question of one law alone, and a point without a rule
    expect(sameQuestion(on({}, 'soc2'), 'soc2', 'providers')).toEqual([])
    expect(sameQuestion(three, 'soc2', 'idle-minutes')).toEqual([])
    const ofGdpr = findLawSet('gdpr').rules.find(asksPerson)!
    expect(sameQuestion(three, 'gdpr', ofGdpr.id)).toEqual([])
    expect(sameQuestion(three, 'soc2', answerOfPoint('CC1.1'))).toEqual([])
  })
  test('each question of the shared ones is asked in the same words in every set', () => {
    const all = on({}, ...LAW_SET_IDS)
    let pairs = 0
    for (const id of LAW_SET_IDS) for (const rule of findLawSet(id).rules.filter(asksPerson)) for (const { set } of sameQuestion(all, id, rule.id)) {
      pairs++
      expect(wordsOfRule(set, findLawSet(set).rules.find((one) => one.id === rule.id)!, 'ask'), `${id}, ${set}, ${rule.id}`).toBe(wordsOfRule(id, rule, 'ask'))
    }
    expect(pairs).toBeGreaterThan(200)
  })
  test('one answer goes to all of them, and to none that somebody has answered otherwise meanwhile', () => {
    expect(saidIn(withAnswerIn('soc2', 'providers', yes, undefined, ['iso-27001', 'mas'])(three))).toEqual({ soc2: 'yes', 'iso-27001': 'yes', mas: 'yes' })
    expect(saidIn(withAnswerIn('soc2', 'providers', yes, undefined, [])(three))).toEqual({ soc2: 'yes', 'iso-27001': null, mas: null })
    // the dialog stood open while somebody else said no for one of them
    const meanwhile = withAnswer('mas', 'providers', { says: 'no' })(three)
    expect(saidIn(withAnswerIn('soc2', 'providers', yes, undefined, ['iso-27001', 'mas'])(meanwhile))).toEqual({ soc2: 'yes', 'iso-27001': 'yes', mas: 'no' })
    // and one that was switched off meanwhile stays off
    expect(withAnswerIn('soc2', 'providers', yes, undefined, ['pspf'])(three).sets).not.toHaveProperty('pspf')
  })
  test('a changed answer goes where the old one stood', () => {
    const all = withAnswerIn('soc2', 'providers', yes, undefined, ['iso-27001'])(three)
    expect(isSameAnswer(answerOf(all, 'soc2', 'providers'), answerOf(all, 'iso-27001', 'providers'))).toBe(true)
    expect(saidIn(withAnswerIn('soc2', 'providers', { says: 'no' }, yes, ['iso-27001', 'mas'])(all))).toEqual({ soc2: 'no', 'iso-27001': 'no', mas: null })
    expect(isSameAnswer(yes, { ...yes, on: '2026-12-16' })).toBe(false)
  })
})

describe('how to repair it', () => {
  const repair = (id: LawSetId, rule: string, rules: Rules, sets: SetsSeen, may = true) =>
    whole(<RepairWords id={id} line={lineOf(id, rule, rules, sets)} rules={rules} seen={sets.seen} slug="acme" onSwitchOn={may ? () => {} : null} />)
  test('a setting of a page of the Console: a link to that page of each area, with who changed it last', () => {
    const shown = repair('pci-dss', 'unused-keys', on({}, 'pci-dss'), seenAs([area('old claims', { unused_keys: 2 }, {}, { unused_keys: { at, how: 'keys', event: 3, by: 'Dana Osei' } }), area('finance')]))
    expect(shown).toContain('href="https://agents.kiel.example.com/console/areas/old%20claims/access" target="_blank" rel="noopener noreferrer"')
    expect(plain(shown)).toContain('Dana Osei, on Dec 28, 2026')
    expect(plain(shown)).toContain('Nobody has changed it since the record began.')
    expect(shown.indexOf('data-set-area-now="old claims"')).toBeLessThan(shown.indexOf('data-set-area-now="finance"'))
  })
  test('a setting of the file: the field, and no link', () => {
    const shown = repair('pci-dss', 'idle-minutes', on({}, 'pci-dss'), seenAs([area('finance', { idle_minutes: null })]))
    expect(plain(shown)).toMatch(/idleMinutes/)
    expect(shown).not.toContain('data-set-to-page')
  })
  test('another set in use asks for more: its number stands in what to write, with its name', () => {
    const seen = seenAs([area('finance', { idle_minutes: null })])
    const both = plain(repair('soc2', 'idle-minutes', on({}, 'soc2', 'pci-dss', 'ism', 'fedramp'), seen))
    expect(both).toContain('Wanted: after 30 minutes at the latest')
    expect(both).toContain('Stricter is PCI DSS and ISM: after 15 minutes at the latest. That holds for you.')
    expect(both).toContain('Write “idleMinutes: 15” or less')
    expect(both).not.toContain('idleMinutes: 30')
    // the strictest itself, and one without a stricter one beside it, say nothing of it
    for (const [id, rules] of [['pci-dss', on({}, 'soc2', 'pci-dss')], ['soc2', on({}, 'soc2', 'iso-27001')]] as const) expect(repair(id, 'idle-minutes', rules, seen)).not.toContain('data-set-stricter')
    expect(plain(repair('soc2', 'idle-minutes', on({}, 'soc2', 'iso-27001'), seen))).toContain('Write “idleMinutes: 30” or less')
  })
  test('a Runtime that is silent, or keeps it back, is no proof, and says why', () => {
    const shown = plain(repair('pci-dss', 'virus', on({}, 'pci-dss'), seenAs([area('a', null, { silentSince: '2026-12-20T10:00:00.000Z' }), area('b', null, { proofs: null, why: 'kept_back' }), area('c', null)])))
    for (const words of ['Not heard since Dec 20, 2026', 'The Runtime keeps it back', 'Not told yet']) expect(shown).toContain(words)
  })
  test('each rule that can be wrong says what to do, in each set', () => {
    const wrong = seenAs([area('a', Object.fromEntries(AREA_FACT_IDS.map((fact) => [fact, ['alerts_on', 'budgets_on', 'record_copies', 'record_stream', 'network_limited', 'administrators'].includes(fact) ? 0 : 9_999])), { proofs: { at, keepsDays: 3, deletedRuns: 0, list: null, events: [] } })], [{ id: IDS.user, title: 'Claims', version: '1.4.0', alike: 1, different: 1, notKnown: 0 }])
    let looked = 0
    for (const sets of [wrong, seenAs([]), seenAs([area('a', null, { takesRules: false, proofs: { at, keepsDays: null, deletedRuns: 0, list: null, events: [] } })])]) for (const rules of [{}, on({}, ...LAW_SET_IDS)] as Rules[]) for (const id of LAW_SET_IDS) {
      for (const { rule, state } of rulesNow(id, rules, sets.outside)) {
        if ((state !== 'not_kept' && state !== 'not_known') || rule.held.by === 'person') continue
        looked++
        expect(repair(id, rule.id, rules, sets), `${id}/${rule.id}`).toMatch(/data-set-how="/)
      }
    }
    expect(looked).toBeGreaterThan(150)
  })
  test('a set that is off is switched on from here, by whoever may', () => {
    expect(repair('gdpr', 'minimise', {}, NOBODY)).toContain('data-set-switch-on')
    expect(repair('gdpr', 'minimise', {}, NOBODY, false)).not.toContain('data-set-switch-on')
  })
  test('two hundred areas: twenty of them, those that are wrong first, and a button', () => {
    const shown = repair('pci-dss', 'virus', on({}, 'pci-dss'), seenAs(Array.from({ length: 200 }, (_, i) => area(`a${i}`, { files_unscanned: i === 199 ? 1 : 0 }))))
    expect(shown.match(/data-set-area-now="/g)).toHaveLength(20)
    expect(shown.indexOf('data-set-area-now="a199"')).toBeLessThan(shown.indexOf('data-set-area-now="a0"'))
    expect(plain(shown)).toContain('Show all 200 areas')
  })
})
