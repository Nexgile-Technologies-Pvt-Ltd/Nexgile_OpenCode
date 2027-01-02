import { describe, expect, test } from 'bun:test'
import { PROPOSAL_REASONS } from '@nexgile/agent-spec/judges'
import { textsOf } from '../../i18n/all.ts'
import { shareOfDay } from '../pages/ScoreChart.tsx'
import { isLowResult, problemText, resultText, scoreIn, worstFirst } from '../results.ts'
import { type AgentScore, agentName, badgesOf, byNeed, gapsOf, hiddenAbove, hiddenText, howBad, namesOf, newlyCritical, placeOfLimit, type ScoreDay, type ScoreDays, severityWords, spanIn, type Warning, warningText, whyText } from '../words.ts'

const en = textsOf('en')
const de = textsOf('de')
/** 2026-12-28 is a Monday. */
const TODAY = '2026-12-28'
const under: Warning = { why: 'under', day: '2026-12-27', days: 2, limit: 4, average: 3.6, judged: 40, tool: null, toolTitle: null }
const fell: Warning = { why: 'fell', day: '2026-12-27', version: '1.8.0', since: '2026-12-22', average: 3.9, judged: 40, before: 4.4, model: null, tool: null, toolTitle: null }
const agent = (more: Partial<AgentScore>): AgentScore => ({ package: 'service', packageTitle: 'Customer service', agent: 'help-desk', agentTitle: 'Help desk', warnings: [], critical: 0, isUnsure: false, change: null, setting: { warnUnder: 4 }, ...more }) as unknown as AgentScore
const day = (name: string, more: Partial<ScoreDay> = {}): ScoreDay => ({ day: name, chosen: 5, judged: 5, waits: 0, problem: null, warned: null, ...more }) as ScoreDay

test('who may not read the words is told why: their role, the access of another person, or that it is the conversation of another person', () => {
  const said = [{ words: 'shown', message: 1 }, { words: 'hidden', message: null }, { words: 'others_data', message: null }, { words: 'others_data' }, { words: 'others_data', message: 1 }] as const
  expect(said.map((one) => hiddenText(en, one)?.split('. ')[0] ?? null)).toEqual([
    null, 'Judges and people have written why', 'Something in this run was read with the access of another person, so its words are not shown.',
    'Something in this run was read with the access of another person, so its words are not shown.', 'This is from the conversation of another person',
  ])
  expect(hiddenText(de, said[4])).toStartWith('Das ist aus dem Gespräch einer anderen Person.')
  // above a list once for each reason: no role reads what was written about the conversation of somebody else
  expect(hiddenAbove(en, [{ words: 'hidden', message: 2 }, { words: 'hidden', message: null }, { words: 'hidden', message: 1 }, { words: 'others_data', message: 1 }])).toEqual([
    'Judges have written why. What they wrote about a conversation is read only by the person who had it, when they are an operator or auditor too.', 'Judges and people have written why. Operators and auditors read it.',
  ])
})

test('a score has one digit behind the point, and a change has its sign', () => {
  expect([4, 4.55, 5].map((score) => scoreIn('en', score))).toEqual(['4.0', '4.6', '5.0'])
  expect([0.1, -0.5, 0].map((by) => scoreIn('en', by, { isChange: true }))).toEqual(['+0.1', '−0.5', '0.0'])
  expect([scoreIn('de', 3.9), scoreIn('de', -0.5, { isChange: true })]).toEqual(['3,9', '−0,5'])
})

describe('beside the name of an agent', () => {
  const badges = (more: Partial<AgentScore>, texts = en) => badgesOf(texts, agent(more), TODAY).map(({ text, tone }) => [text, tone])
  test('stands by how much it changed: since a release with its day, or since the week before', () => {
    expect(badges({ change: { by: -0.5, since: '2026-12-22' } })).toEqual([['−0.5 since Tuesday', 'waiting']])
    // the name of a weekday would be the wrong one after a week
    expect(badges({ change: { by: -0.5, since: '2026-12-21' } })).toEqual([['−0.5 since 21 Dec', 'waiting']])
    expect(badges({ change: { by: -0.5, since: '2026-12-22' } }, de)).toEqual([['−0,5 seit Dienstag', 'waiting']])
    expect(badges({ change: { by: 0.1, since: null } })).toEqual([['+0.1', 'good']])
    expect(badges({ change: { by: -0.1, since: null } })).toEqual([['−0.1', 'plain']])
    expect(badges({ change: { by: 0, since: null } })).toEqual([['as last week', 'good']])
    expect(badges({})).toEqual([])
  })
  test('is nothing green as long as it is under its limit', () => {
    for (const by of [0, 0.3]) expect(badges({ change: { by, since: null }, warnings: [under] })).toEqual([[by === 0 ? 'as last week' : '+0.3', 'plain'], ['under 4.0', 'waiting']])
  })
  test('is the package, where two have the same name', () => {
    const [one, other, third] = [agent({}), agent({ package: 'sales', packageTitle: null }), agent({ agent: 'refunds', agentTitle: null })]
    const all = [one, other, third]
    expect(all.map((each) => agentName(en, each, all))).toEqual(['Help desk (Customer service)', 'Help desk (sales)', 'refunds'])
    expect(agentName(en, one, [one, third])).toBe('Help desk')
  })
  test('whoever has to be looked at comes first, and the others stay in their order', () => {
    const all = [agent({ agent: 'a' }), agent({ agent: 'b', isUnsure: true }), agent({ agent: 'c' }), agent({ agent: 'd', warnings: [fell] })]
    expect(byNeed(all).map((one) => one.agent)).toEqual(['d', 'b', 'a', 'c'])
    // and before all of them the ones in which something critical was found
    expect(byNeed([...all, agent({ agent: 'e', critical: 1 }), agent({ agent: 'f', critical: 3 })]).map((one) => one.agent)).toEqual(['f', 'e', 'd', 'b', 'a', 'c'])
    expect([badges({ critical: 2, warnings: [under] })[0], badges({ critical: 1 }, de)]).toEqual([['2 critical', 'bad'], [['1 kritisch', 'bad']]])
  })
})

test('a warning says why, and the morning on which somebody was told', () => {
  const days = [day('2026-12-20', { warned: 'under' }), day('2026-12-23', { warned: 'fell' }), day('2026-12-25', { warned: 'under' }), day('2026-12-27')]
  const at = '2026-12-28'
  expect(warningText(en, under, days, at)).toBe('Warning sent on 26 Dec: 3.6 in the last 2 days, under 4.0')
  expect(warningText(en, fell, days, at)).toBe('Warning sent on 24 Dec: −0.5 since release 1.8.0')
  expect(warningText(de, { ...under, days: 5 } as Warning, days, at)).toBe('Warnung am 26. Dez. gesendet: 3,6 in den letzten 5 Tagen, unter 4,0')
  // nobody has released anything: the maker of the model has
  const model = { model: 'large', version: 'large-2026-12-22', before: 'large-2026-08-01', judges: false }
  expect(warningText(en, { ...fell, model } as Warning, days, at)).toBe('Warning sent on 24 Dec: −0.5 since large-2026-12-22 answers behind the name large')
  expect(warningText(de, { ...fell, model: { ...model, judges: true } } as Warning, days, at)).toBe('Warnung am 24. Dez. gesendet: −0,5, seit large-2026-12-22 hinter dem Namen large urteilt')
  // longer ago than the days that are shown
  expect(warningText(en, fell, [day('2026-12-27')])).toBe('Warning: −0.5 since release 1.8.0')
  // what a package calls its release does not turn the line around
  expect(warningText(en, { ...fell, version: '1\u202E.8' } as Warning, [])).not.toContain('\u202E')
  // in the new year, a morning of the last one has its year, and the first of January has none
  expect(warningText(en, under, days, '2027-01-02')).toStartWith('Warning sent on 26 Dec 2026: ')
  expect(warningText(en, under, [day('2026-12-31', { warned: 'under' })], '2027-01-02')).toStartWith('Warning sent on 1 Jan: ')
})

test('a judgement is said as its judge says it', () => {
  const result = (result: number | null, least: number, most: number, more = {}) => resultText(en, { result, least, most, problem: null, ...more })
  expect([result(1, 0, 1), result(0, 0, 1), result(40, 0, 100), result(2, 1, 5), result(2.25, 0, 3)]).toEqual(['yes', 'no', '40%', '2 of 5', '2.3 of 3'])
  expect(resultText(de, { result: 40, least: 0, most: 100, problem: null })).toBe('40\u00A0%')
  expect(result(null, 1, 5, { problem: 'judge_away' })).toBe('The model that judges did not answer.')
  // a newer Runtime knows more reasons, and an object of JavaScript has names of its own
  for (const code of ['moon_is_full', 'constructor']) expect(problemText(en, code)).toContain(code)
  expect([null, 3, 4].map((result) => isLowResult({ result, goodFrom: 4 }))).toEqual([false, true, false])
})

test('days beside each other without a score for the same reason are one gap, and a day on which nothing was to be judged is none', () => {
  const away = { judged: 0, problem: 'judge_away' }
  const gaps = gapsOf([day('2026-12-14'), day('2026-12-15', away), day('2026-12-16', away), day('2026-12-17', { judged: 0, problem: 'no_money' }), day('2026-12-18', { ...away, chosen: 0 }), day('2026-12-19', away), day('2026-12-21', away), day('2026-12-22', { ...away, waits: 3 }), day('2026-12-23', { problem: 'judge_away', judged: 1 })])
  expect(gaps.map(({ problem, isOver, ...span }) => [spanIn('en', span), problem, isOver])).toEqual([['15 Dec – 16 Dec', 'judge_away', true], ['17 Dec', 'no_money', true], ['19 Dec', 'judge_away', true], ['21 Dec', 'judge_away', true], ['22 Dec', 'judge_away', false]])
})

test('no two names of releases stand on each other above the chart, also when the last one stands before its line', () => {
  const at = (...places: number[]) => namesOf(places.map((place) => ({ version: String(place), at: place })), 0.14).map(({ version, isAtEnd, count }) => [version, isAtEnd, count])
  expect(at(0.1, 0.3, 0.95)).toEqual([['0.1', false, 1], ['0.3', false, 1], ['0.95', true, 1]])
  expect(at(0.1, 0.2)).toEqual([['0.1', false, 2]])
  // the second one would begin at 0.81, in the middle of the first
  expect(at(0.8, 0.95)).toEqual([['0.8', false, 2]])
  expect(at(0.9, 0.97)).toEqual([['0.9', true, 2]])
  expect(at(0.6, 0.95, 0.99)).toEqual([['0.6', false, 1], ['0.95', true, 2]])
  expect(at()).toEqual([])
})

test('no score runs through the name of the limit', () => {
  const at = (scores: Array<number | null>) => { const { isAtStart, isAbove } = placeOfLimit(scores, 4); return `${isAtStart ? 'start' : 'end'}, ${isAbove ? 'above' : 'below'}` }
  expect(at([5, 5, 5, 5, 5, 5, 5, 5])).toBe('end, below')
  expect(at([5, 5, 5, 5, 5, 5, 3, 2])).toBe('end, above')
  // it fell in these days: the name goes where the agent did well before, or where there is nothing yet
  expect(at([5, 5, 5, 5, 5, 5, 5, 1])).toBe('start, below')
  expect(at([null, null, 5, 5, 5, 5, 5, 1])).toBe('start, below')
  expect(at([1, 2, 5, 5, 5, 5, 5, 1])).toBe('start, above')
  // it goes up and down all the time: there is no better place
  expect(at([1, 5, 1, 5, 1, 5, 1, 5])).toBe('end, above')
  expect([at([]), at([null]), at([3]), at([4])]).toEqual(['end, below', 'end, below', 'end, above', 'end, below'])
})

test('a release stands where its hour is, by the clock of the area, also on the day on which the clock changes', () => {
  expect([shareOfDay('2026-12-20T12:36:00.000Z', 'Asia/Tokyo'), shareOfDay('2026-12-20T15:00:00.000Z', 'Asia/Tokyo')]).toEqual([0.9, 0])
  // 25 hours long, twice 2 o'clock, and 23 hours long
  expect(['2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z', '2026-10-25T22:59:00Z', '2026-03-29T21:59:00Z'].map((at) => Math.round(shareOfDay(at, 'Europe/Berlin') * 1440))).toEqual([150, 150, 1439, 1439])
})

describe('how bad a finding is', () => {
  const LEVELS = { least: 1, most: 5, goodFrom: 4 }
  test('is said for each result, as short as the scale allows', () => {
    expect([severityWords(en, { critical: 2, medium: 3 }, LEVELS), severityWords(de, { critical: 2, medium: 3 }, LEVELS)]).toEqual(['1 or 2 is critical, 3 is medium', '1 oder 2 ist kritisch, 3 ist mittel'])
    expect(severityWords(en, { high: 1 }, LEVELS)).toBe('1 is high, 2 or 3 is low')
    expect(severityWords(en, { low: 3 }, LEVELS)).toBe('1 to 3 is low')
    expect(severityWords(en, { critical: 0 }, { least: 0, most: 1, goodFrom: 1 })).toBe('“no” is critical')
    expect(severityWords(de, { high: 49, medium: 89 }, { least: 0, most: 100, goodFrom: 90 }).replaceAll('\u00a0', ' ')).toBe('0 % bis 49 % ist hoch, 50 % bis 89 % ist mittel')
  })
  test('is the worse one of what the setting and the package say, and nobody has to say it', () => {
    expect(howBad(en, { severity: { critical: 1 }, ofPackage: { high: 2, low: 3 }, scale: LEVELS })).toBe('1 is critical, 2 is high, 3 is low')
    expect([howBad(en, { severity: null, ofPackage: null, scale: LEVELS }), howBad(en, { severity: { critical: 1 }, ofPackage: null, scale: null })]).toEqual(['nobody says it', 'nobody says it'])
  })
  test('puts the worst first, and what is said by nobody last', () => {
    const judges = (['low', null, 'critical', 'high', 'critical'] as const).map((severity, id) => ({ id, severity }))
    expect(worstFirst(judges).map(({ id }) => id)).toEqual([2, 4, 3, 0, 1])
  })
  test('names what the newest release did and the one before it did not', () => {
    const found = (isNew: boolean, critical = 1) => [{ id: 'judge:a', title: 'A', critical, isNew }]
    const versions = (...all: object[]) => ({ versions: all }) as unknown as ScoreDays
    const before = { version: '1.8.0', critical: 0, found: [] }
    expect(newlyCritical(versions({ version: '1.9.0', critical: 2, found: [...found(true, 2), ...found(false)] }, before))).toEqual({ version: '1.9.0', before: '1.8.0', found: found(true, 2) })
    expect([versions(), versions(before), versions({ version: '1.9.0', critical: 1, found: found(false) }, before), versions(before, { version: '1.7.0', critical: 1, found: found(true) })].map(newlyCritical)).toEqual([null, null, null, null])
  })
})

test('why a judge fits has a sentence for every reason, in both languages, with what it is about in it', () => {
  for (const why of [...PROPOSAL_REASONS.offered, ...PROPOSAL_REASONS.possible, ...PROPOSAL_REASONS.nothing, 'needs_known', 'at_end'] as const)
    for (const texts of [en, de]) {
      const text = whyText(texts, { why, what: 'Look up <b>a ticket</b>', count: 12 })
      expect([why, text]).toEqual([why, expect.stringMatching(/^[^{}]{10,}\.$/)])
    }
  expect(whyText(en, { why: 'changes', what: 'Pay back', count: 1 })).toBe('It changes something: “Pay back”.')
  expect(whyText(en, { why: 'changes', what: 'Pay back', count: 3 })).toBe('It changes something in 3 ways, such as “Pay back”.')
  expect([whyText(en, { why: 'searches_one', what: 'Manual', count: 1 }), whyText(de, { why: 'searches_many', what: 'Handbuch', count: 2 })]).toEqual(['It searches in one place: “Manual”.', 'Er sucht an 2 Stellen, zum Beispiel „Handbuch“.'])
})
