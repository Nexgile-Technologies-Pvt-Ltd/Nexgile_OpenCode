/** CTL-11: what the cards of Settings, Benefit show. What pressing does: `apps/web/e2e/benefit.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import type { BenefitAgentNumbers, BenefitNumbers, BenefitReport, BenefitSettings } from '@nexgile/platform-client'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { BarChart, Legend } from '../BarChart'
import { CountAgain } from '../CountAgain'
import { MeaningCard } from '../MeaningCard'
import { SinglePeople } from '../SinglePeople'

const people: BenefitNumbers = { opened: 410, merged: 410, minutesToMerge: 546, changed: { n: 103, of: 410 }, takenBack: { n: 17, of: 340 } }
const agents: BenefitAgentNumbers = { opened: 221, merged: 212, minutesToMerge: 204, changed: { n: 58, of: 212 }, takenBack: { n: 10, of: 160 }, usd: 402.8, usdForEach: 1.9, finished: 268 }
const settings = (of: Partial<BenefitSettings> = {}): BenefitSettings => ({ requestMinutes: null, lookMinutes: null, peopleShown: false, version: 1, ...of })
const report = (of: Partial<BenefitReport> = {}): BenefitReport => ({
  from: '2026-10', to: '2026-12', firstMonth: '2026-10', countedUntil: '2026-12-30', countedAt: '2026-12-31T01:00:00.000Z', isCounting: false, timeZone: 'UTC', group: null, repositories: 3, agents, people, programsMerged: 62, weeks: [],
  used: { days: [], weeks: [], months: [{ startsOn: '2026-12-01', n: 41, of: 63 }] }, settings: settings(), mayShowPeople: true, groups: [], repositoryChoices: [], notRead: [], notReadCount: 0, ...of,
})
const nothing: BenefitNumbers = { opened: 0, merged: 0, minutesToMerge: null, changed: { n: 0, of: 0 }, takenBack: { n: 0, of: 0 } }

/** The row of a number, without what stands below it on a phone. */
const row = (markup: string, key: string) => textOf(new RegExp(`<tr[^>]*data-benefit-number="${key}">.*?</tr>`).exec(markup)?.[0] ?? '')

describe('all numbers, and what they mean', () => {
  const meaning = (of: Partial<BenefitReport> = {}, isPersonal = false) => render(<MeaningCard report={report(of)} isPersonal={isPersonal} />)

  test('each number of agents stands beside that of people, with what is counted and what it does not show', () => {
    const markup = meaning()
    expect(row(markup, 'used')).toStartWith('People who used an agent 41 of 63')
    expect(row(markup, 'opened')).toStartWith('Opened 221 410')
    expect(row(markup, 'merged')).toStartWith('Merged 212 410')
    expect(row(markup, 'share')).toStartWith('Share by agents 31%')
    expect(row(markup, 'untilMerged')).toStartWith('Until merged 3.4 h 9.1 h')
    expect(row(markup, 'changed')).toStartWith('Changed by people afterwards 27% 25%')
    expect(row(markup, 'takenBack')).toStartWith('Taken back within 14 days 6% 5%')
    expect(row(markup, 'cost')).toStartWith('US dollars for each merged one 1.90 – no number')
    expect(row(markup, 'finished')).toStartWith('Finished threads 268 – no number')
    for (const key of ['used', 'opened', 'merged', 'share', 'untilMerged', 'changed', 'takenBack', 'cost', 'finished']) expect(row(markup, key)).toContain('This does not show')
    expect(textOf(markup)).toContain('Only 3 repositories count, also for people')
    expect(markup).toContain('href="/guides/benefit"')
  })
  test('where there is nothing to work a number out of, there is no number, and never a zero that looks like one', () => {
    const markup = meaning({ agents: { ...nothing, usd: 0, usdForEach: null, finished: 0 }, people: nothing, programsMerged: 0, repositories: 0 })
    expect(row(markup, 'merged')).toStartWith('Merged 0 0')
    for (const key of ['share', 'untilMerged', 'changed', 'takenBack', 'cost']) expect(row(markup, key)).toContain('no number')
    expect(textOf(markup)).toContain('So no repository counts, also not for people')
  })
  test('one repository, and a space of one person, which has no number of people', () => {
    expect(textOf(meaning({ repositories: 1 }))).toContain('Only 1 repository counts')
    expect(meaning({}, true)).not.toContain('data-benefit-number="used"')
  })
})

describe('single people', () => {
  const card = (of: Partial<BenefitSettings>, mayChange: boolean, mayShow = true) => render(<SinglePeople settings={settings(of)} mayShow={mayShow} mayChange={mayChange} onSet={async () => {}} onStale={() => {}} />)
  test('there is no list, and only who manages the organisation can switch one on', () => {
    expect(textOf(card({}, true))).toBe('No list of single people. You could switch it on, and everybody would be told. Show single people')
    expect(textOf(card({}, false))).toBe('No list of single people. An administrator could switch it on, and everybody would be told.')
  })
  test('while it is on, the page says so to everybody who sees it', () => {
    expect(textOf(card({ peopleShown: true }, true))).toEndWith('Usage and plan says so to every member. Stop showing single people')
    expect(card({ peopleShown: true }, false)).not.toContain('<button')
  })
  test('an organisation that shows nobody what single people do has no list; one that was switched on before can be taken away', () => {
    expect(card({}, true, false)).not.toContain('<button')
    expect(textOf(card({ peopleShown: true }, true, false))).toBe('No list of single people. This organisation shows nobody what single people do. Stop showing single people')
    expect(card({ peopleShown: true }, true, false)).toContain('data-benefit-single-people="hidden"')
  })
})

describe('how far the numbers go', () => {
  const line = (of: Partial<BenefitReport>, mayChange = true) => render(<CountAgain report={report(of)} month="2026-12" mayChange={mayChange} onAsk={async () => {}} />)
  test('the last day, in the time zone of the organisation, and a button for who may', () => {
    expect(textOf(line({}))).toContain('The numbers go up to Dec 30, 2026 (UTC).')
    expect(line({})).toContain('data-benefit-again')
    expect(line({}, false)).not.toContain('<button')
  })
  test('while they are worked out there is no second time', () => {
    expect(textOf(line({ isCounting: true }))).toContain('They are being worked out now.')
    expect(line({ isCounting: true })).not.toContain('<button')
  })
})

describe('the chart', () => {
  const series = [{ key: 'agents', name: 'by agents', color: 'red' }, { key: 'people', name: 'by people', color: 'gray' }]
  const bars = [{ key: 'a', short: '51', name: 'Week 51', values: [1_200, 3] }, { key: 'b', short: '52', name: 'Week 52', values: [0, 4], of: 9 }]
  test('says its last bar to who cannot see it, and holds all numbers in a table', () => {
    const markup = render(<BarChart label="Merged" bars={bars} series={series} column="Week" ofName="members" />)
    expect(markup).toContain('aria-valuetext="Week 52. by agents: 0. by people: 4. members: 9"')
    expect(textOf(markup)).toContain('Week by agents by people members Week 51 1,200 3 0 Week 52 0 4 9')
  })
  test('without a bar there is no chart; the legend names both', () => {
    expect(render(<BarChart label="Merged" bars={[]} series={series} column="Week" />)).toBe('')
    expect(textOf(render(<Legend series={series} />))).toBe('by agents by people')
  })
})
