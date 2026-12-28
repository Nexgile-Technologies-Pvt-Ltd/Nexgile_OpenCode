import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { shareOfDay } from '../pages/ScoreChart.tsx'
import { type AgentScore, agentName, badgesOf, byNeed, gapsOf, isLowResult, problemText, resultText, type ScoreDay, scoreIn, spanIn, type Warning, warningText } from '../words.ts'

const en = textsOf('en')
const de = textsOf('de')
/** 2026-12-28 is a Monday. */
const TODAY = '2026-12-28'
const under: Warning = { why: 'under', day: '2026-12-27', version: '1.8.0', days: 2, limit: 4, average: 3.6, judged: 40 } as Warning
const fell: Warning = { why: 'fell', day: '2026-12-27', version: '1.8.0', since: '2026-12-22', average: 3.9, judged: 40, before: 4.4 } as Warning
const agent = (more: Partial<AgentScore>): AgentScore => ({ package: 'service', packageTitle: 'Customer service', agent: 'help-desk', agentTitle: 'Help desk', warnings: [], isUnsure: false, change: null, setting: { warnUnder: 4 }, ...more }) as unknown as AgentScore
const day = (name: string, more: Partial<ScoreDay> = {}): ScoreDay => ({ day: name, chosen: 5, judged: 5, waits: 0, problem: null, warned: null, ...more }) as ScoreDay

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
  })
})

test('a warning says why, and the morning on which somebody was told', () => {
  const days = [day('2026-12-20', { warned: 'under' }), day('2026-12-23', { warned: 'fell' }), day('2026-12-25', { warned: 'under' }), day('2026-12-27')]
  expect(warningText(en, under, days)).toBe('Warning sent on 26 Dec: under 4.0 for 2 days')
  expect(warningText(en, fell, days)).toBe('Warning sent on 24 Dec: −0.5 since release 1.8.0')
  expect(warningText(de, { ...under, days: 1 } as Warning, days)).toBe('Warnung am 26. Dez. gesendet: seit 1 Tag unter 4,0')
  // longer ago than the days that are shown
  expect(warningText(en, fell, [day('2026-12-27')])).toBe('Warning: −0.5 since release 1.8.0')
  // what a package calls its release does not turn the line around
  expect(warningText(en, { ...fell, version: '1\u202E.8' } as Warning, [])).not.toContain('\u202E')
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

test('a release stands where its hour is, by the clock of the area, also on the day on which the clock changes', () => {
  expect([shareOfDay('2026-12-20T12:36:00.000Z', 'Asia/Tokyo'), shareOfDay('2026-12-20T15:00:00.000Z', 'Asia/Tokyo')]).toEqual([0.9, 0])
  // 25 hours long, twice 2 o'clock, and 23 hours long
  expect(['2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z', '2026-10-25T22:59:00Z', '2026-03-29T21:59:00Z'].map((at) => Math.round(shareOfDay(at, 'Europe/Berlin') * 1440))).toEqual([150, 150, 1439, 1439])
})
