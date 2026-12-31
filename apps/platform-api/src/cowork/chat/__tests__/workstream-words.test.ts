/** What a workstream says in its channel, and when its summary comes (AUT-8). */
import { describe, expect, test } from 'bun:test'
import type { Message } from '@nexgile/agent-runtime/chat'
import { type AnyContent, messageOf, SHOWS_ALL, type Shows } from '../words.ts'
import { nextSummaryAt } from '../workstreams/report.ts'
import { type SeenThread, type Summary, type SummaryFacts, standsWords, summaryOf, summaryText } from '../workstreams/summary.ts'
import { HELD_WORDS, homeCommandIn, type WorkstreamContents } from '../workstreams/words.ts'

const NOW = new Date('2026-12-21T08:00:00Z')
const CHANNEL: Shows = { reports: true, code: false, cost: false }
const EDDIE = 'u-eddie'
const MIA = 'u-mia'

/** How it stands at a summary: a week after the one before. */
type Goal = NonNullable<SummaryFacts['now']['goal']>
const GOAL: Goal = { id: 'g1', title: 'Builds under 10 minutes', state: 'active', way: 'under', target: 10, unit: 'minutes', values: [{ at: '2026-12-14T06:00:00Z', value: 13.2 }, { at: '2026-12-21T06:00:00Z', value: 11.2 }] }
const LAST: SummaryFacts['last'] = { at: '2026-12-14T08:00:00Z', spentUsd: 4, value: { goalId: 'g1', at: '2026-12-14T06:00:00Z', value: 13.2 } }
const facts = (o: { goal?: Partial<Goal> | null; threads?: Array<Partial<SeenThread>>; cards?: SummaryFacts['work']['cards']; last?: Partial<SummaryFacts['last']>; now?: Partial<SummaryFacts['now']>; timeZone?: string } = {}): SummaryFacts => ({
  now: { projectId: 'p1', slug: 'faster-builds', name: 'Faster builds', isPaused: false, isArchived: false, goal: o.goal === null ? null : { ...GOAL, ...o.goal }, spentUsd: 6.5, homes: [], ...o.now },
  work: { threads: Object.fromEntries((o.threads ?? []).map((one, i) => [`t${i}`, { title: `Thread ${i + 1}`, state: 'finished', since: '2026-12-16T10:00:00Z', ...one } as SeenThread])), cards: o.cards ?? {} },
  last: { ...LAST, ...o.last }, at: NOW, timeZone: o.timeZone ?? 'Europe/Berlin', names: new Map([[EDDIE, 'Eddie Editor'], [MIA, '<b>Mia</b> @channel']]),
})
/** As people read it. */
const read = (text: string): string => text.replace(/\\(?=[^\w\s])/g, '')
const lead = (o: Parameters<typeof facts>[0], shows: Pick<Shows, 'reports' | 'cost'> = CHANNEL): string | null => {
  const summary = summaryOf(facts(o))
  return summary && read(summaryText(summary, shows, (text) => text)).split('\n\n')[0]!
}
const MERGED: Partial<SeenThread> = { pr: { number: 7, state: 'merged' }, mergedAt: '2026-12-17T10:00:00Z' }

describe('a summary', () => {
  test('says the value and how it changed, what was merged, and who is waited for', () => {
    expect(lead({ threads: [MERGED, MERGED, { state: 'needs_you', worksFor: EDDIE }] })).toBe('11.2 minutes, 2.0 less than last week. Two pull requests merged. One waits for Eddie Editor.')
  })

  test('is not said when nothing is new: not for what was there already, not for money alone, and not for a pause', () => {
    const old = '2026-12-10T10:00:00Z'
    const measured = { values: [GOAL.values[0]!] }
    for (const o of [{ goal: null }, { goal: measured }, { goal: measured, threads: [{ since: old }, { since: old, state: 'needs_you' as const }, { since: old, ...MERGED, mergedAt: old }] }, { goal: null, now: { spentUsd: 90, isPaused: true } }, { goal: null, cards: { c1: { what: 'choice' as const, at: old } } }, { goal: null, threads: [{ state: 'working' as const }] }]) {
      expect([o, summaryOf(facts(o))]).toEqual([o, null])
    }
  })

  test('is said for each kind of news alone', () => {
    const measured = { values: [GOAL.values[0]!] }
    expect(lead({ goal: null, threads: [{}] })).toBe('One thread finished.')
    expect(lead({ goal: null, threads: [{ state: 'failed' }] })).toBe('One failed.')
    expect(lead({ goal: null, threads: [{ state: 'resolved' }, MERGED] })).toBe('One pull request merged. One more thread finished.')
    expect(lead({ goal: null, threads: [{ state: 'blocked' }] })).toBe('One waits for an answer.')
    expect(lead({ goal: null, cards: { c1: { what: 'threads', at: '2026-12-20T10:00:00Z' } } })).toBe('One waits for an answer.')
    expect(lead({ goal: { ...measured, report: { at: '2026-12-20T10:00:00Z', text: 'The cache of the tests is cold.' } } })).toBe('Last measured: 13.2 minutes.')
    expect(lead({ goal: null, threads: [{ pr: { number: 8, state: 'open' } }] })).toBe('One thread finished. One pull request waits for a review.')
    expect(lead({ goal: null, threads: [{ since: '2026-12-01T10:00:00Z', ...MERGED }] })).toBe('One pull request merged.')
  })

  test('compares a value with that of the summary before, and only with one of the same goal', () => {
    const values = (...of: Array<[string, number]>) => ({ goal: { values: of.map(([at, value]) => ({ at, value })) } })
    const at = '2026-12-21T06:00:00Z'
    expect(lead(values([at, 13.2]))).toBe('13.2 minutes, the same as last week.')
    expect(lead(values([at, 15]))).toBe('15 minutes, 2 more than last week.')
    expect(lead(values([at, 13.21]))).toBe('13.21 minutes, 0.01 more than last week.')
    expect(lead({ goal: { ...values([at, 21_200]).goal, unit: '' }, last: { value: { goalId: 'g1', at: LAST.value!.at, value: 1200 } } })).toContain('more than last week.')
    // the first summary of a goal compares with its first value, and where there is one value alone with nothing
    const other = { value: { goalId: 'g0', at: LAST.value!.at, value: 1 } }
    for (const last of [other, { value: undefined }]) {
      expect(lead({ last })).toBe('11.2 minutes, 2.0 less than last week.')
      expect(lead({ ...values([at, 11.2]), last })).toBe('11.2 minutes.')
      expect(lead({ ...values(['2026-12-16T06:00:00Z', 13.2], [at, 11.2]), last })).toBe('11.2 minutes, 2.0 less than on 16 December.')
      expect(lead({ ...values(['2026-12-21T05:00:00Z', 13.2], [at, 11.2]), last })).toBe('11.2 minutes, 2.0 less than at first.')
    }
    expect(lead({ last: { at: '2026-12-20T08:00:00Z' } })).toBe('11.2 minutes, 2.0 less than yesterday.')
    expect(lead({ last: { at: '2026-11-30T23:30:00Z' } })).toBe('11.2 minutes, 2.0 less than on 1 December.')
    expect(lead({ last: { at: '2026-11-30T23:30:00Z' }, timeZone: 'America/New_York' })).toBe('11.2 minutes, 2.0 less than on 30 November.')
    // a goal that is over is no goal
    expect(lead({ goal: { state: 'over' }, threads: [{}] })).toBe('One thread finished.')
  })

  test('says the cost only where the channel shows it, and what the coordinator reported only where it shows reports', () => {
    const o = { goal: { report: { at: '2026-12-20T10:00:00Z', text: 'The cache is cold.\nTwo tests are slow.' } }, now: { isPaused: true } }
    const said = (shows: Pick<Shows, 'reports' | 'cost'>) => read(summaryText(summaryOf(facts(o))!, shows, (text) => text))
    expect(said({ reports: false, cost: false })).toBe('11.2 minutes, 2.0 less than last week. It is paused.')
    expect(said({ reports: true, cost: true })).toBe('11.2 minutes, 2.0 less than last week. It is paused. It cost 2.50 US dollars since then.\n\n> The cache is cold.\n> Two tests are slow.')
    expect(lead({ now: { spentUsd: 4.001 } }, SHOWS_ALL)).toContain('It cost less than 0.01 US dollars since then.')
    expect(lead({ now: { spentUsd: 4 } }, SHOWS_ALL)).not.toContain('cost')
  })

  test('names five of each kind and counts the others, and no title or name does anything in a chat', () => {
    const summary = summaryOf(facts({ goal: null, threads: [...Array.from({ length: 12 }, () => ({})), { state: 'needs_you', worksFor: MIA, title: '<!channel> [press](https://evil.test) *now* 🛠️' }] }))!
    const text = summaryText(summary, CHANNEL, (one) => one)
    expect(text).toContain('12 threads finished.')
    expect(text.match(/• Finished: Thread/g)).toHaveLength(5)
    expect(text).toContain('• Finished: seven more')
    expect(text).toContain('🛠️')
    expect(text).not.toContain('[press](https://evil.test)')
    expect(summaryText(summaryOf(facts({ goal: { unit: '<!channel> [x](https://evil.test)' } }))!, CHANNEL, (one) => one)).toContain('\\<\\!channel\\> \\[x\\]\\(https')
    expect(text).not.toContain(' *now* ')
  })
})

describe('how it stands', () => {
  test('is one sentence or two', () => {
    const says = (o: Parameters<typeof facts>[0]) => read(standsWords(facts(o)))
    expect(says({ goal: null })).toBe('Nothing is under way.')
    expect(says({ threads: [{ state: 'working' }, { state: 'queued' }, { state: 'needs_you', worksFor: EDDIE }] })).toBe('Two threads work. One waits for Eddie Editor. Its goal: Builds under 10 minutes. Now it is at 11.2 minutes.')
    expect(says({ goal: { values: [] }, now: { isPaused: true } })).toBe('It is paused. Its goal: Builds under 10 minutes.')
    expect(says({ goal: { title: 'Faster builds', values: [] } })).toBe('Nothing is under way. Its goal: Faster builds, under 10 minutes.')
  })
})

describe('the time of a summary', () => {
  const next = (after: string, o: Partial<Parameters<typeof nextSummaryAt>[0]> = {}) => nextSummaryAt({ every: 'week', day: 1, at: '09:00', timeZone: 'Europe/Berlin', ...o }, new Date(after)).toISOString()
  test('is that of the clock of the channel, each day or on one day of the week, and never now', () => {
    expect(next('2026-12-30T10:00:00Z')).toBe('2027-01-04T08:00:00.000Z')
    expect(next('2027-01-04T08:00:00Z')).toBe('2027-01-11T08:00:00.000Z')
    expect(next('2027-01-04T07:59:59Z')).toBe('2027-01-04T08:00:00.000Z')
    expect(next('2026-12-30T10:00:00Z', { every: 'day', timeZone: 'Asia/Kolkata' })).toBe('2026-12-31T03:30:00.000Z')
    expect(next('2026-12-30T10:00:00Z', { day: 0, at: '23:45', timeZone: 'America/New_York' })).toBe('2027-01-04T04:45:00.000Z')
  })
  test('stays that of the clock when the clock changes', () => {
    expect(next('2027-03-26T10:00:00Z', { every: 'day' })).toBe('2027-03-27T08:00:00.000Z')
    expect(next('2027-03-27T10:00:00Z', { every: 'day' })).toBe('2027-03-28T07:00:00.000Z')
    expect(next('2027-10-30T10:00:00Z', { every: 'day' })).toBe('2027-10-31T08:00:00.000Z')
    // 02:30 is not there on that day, and is there twice on the other
    const night = next('2027-03-27T10:00:00Z', { every: 'day', at: '02:30' })
    expect(Date.parse(night)).toBeGreaterThan(Date.parse('2027-03-27T23:00:00Z'))
    expect(Date.parse(night)).toBeLessThanOrEqual(Date.parse('2027-03-29T00:30:00Z'))
    const twice = next('2027-10-30T10:00:00Z', { every: 'day', at: '02:30' })
    expect(Date.parse(next(twice, { every: 'day', at: '02:30' })) - Date.parse(twice)).toBeGreaterThan(3_600_000)
  })
})

describe('a message', () => {
  const of = <K extends keyof WorkstreamContents>(kind: K, content: WorkstreamContents[K], shows: Shows = CHANNEL, onlyNamed = false): Message => messageOf({ kind, content } as unknown as AnyContent, { id: 'm1', shows, now: NOW, onlyNamed })
  const at = { name: 'Faster builds', link: 'https://app.test/o/acme' }
  const labels = (m: Message): string[] => (m.buttons ?? []).map(({ label }) => label)

  test('of a card has the words and buttons for its kind, and none when somebody answered', () => {
    const card = (o: Partial<WorkstreamContents['card']['card']>, more: Partial<WorkstreamContents['card']> = {}, shows?: Shows) => of('card', { ...at, card: { id: 'c1', what: 'choice', text: 'Which cache?', options: ['The small one', 'The large one'], ...o }, ...more }, shows)
    expect(labels(card({ recommended: 1 }))).toEqual(['The small one', 'The large one', 'Open in Cowork'])
    expect(card({ recommended: 1 }).text).toContain('It recommends: The large one.')
    expect(labels(card({ what: 'threads', options: ['A', 'B'] }))).toEqual(['Start them', 'Not now', 'Open in Cowork'])
    expect(card({ what: 'threads', options: ['A'] }).text).toContain('suggests a thread')
    expect(labels(card({ what: 'app', options: [] }))).toEqual(['Open in Cowork'])
    for (const [done, says] of [['started', 'said yes'], ['dismissed', 'said no'], [{ chose: 'The large one' }, 'chose: The large one']] as const) {
      const m = card({ done }, { by: 'Eddie Editor' })
      expect([m.text.includes(`**Eddie Editor** ${says}.`), labels(m)]).toEqual([true, ['Open in Cowork']])
    }
    expect(card({ done: { chose: 'The large one' } }).text).toContain('Answered in Cowork: The large one.')
    expect(card({ text: 'Is this right?\n```ts\nconst secret = 1\n```' }).text).not.toContain('const secret')
    expect(card({ text: 'Is this right?\n```ts\nconst seen = 1\n```' }, {}, SHOWS_ALL).text).toContain('const seen')
  })

  test('shows nothing of the work where another company reads the channel too', () => {
    const shared: Shows = { reports: false, code: false, cost: false, isShared: true }
    const summary = summaryOf(facts({ threads: [MERGED, { title: 'A secret title' }] })) as Summary
    const all = [
      of('report', { id: 'r1', summary, link: at.link }, shared), of('said', { ...at, text: 'A secret title is done.' }, shared),
      of('card', { ...at, card: { id: 'c1', what: 'choice', text: 'A secret title?', options: ['secret'] } }, shared),
      of('goal', { ...at, news: { kind: 'goal', what: 'reached', title: 'Builds', value: 'secret', target: 'secret' } as never }, shared),
    ].map(({ text }) => text)
    for (const text of all) expect(text).not.toMatch(/secret|11\.2|merged/)
  })

  test('of an answer says that it is in the app when the channel shows no reports', () => {
    expect(of('said', { ...at, text: 'It is the cache.' }).text).toBe('**Faster builds**\n\nIt is the cache.')
    const hidden = of('said', { ...at, text: 'It is the cache.' }, { ...CHANNEL, reports: false })
    expect(hidden.text).toBe('**Faster builds** has answered. This channel shows no reports, so the answer is in the app.')
    expect(labels(of('said', { ...at, text: 'It is', isCut: true }))).toEqual(['Open in Cowork'])
  })

  test('of what lives in a channel has a button for each, but none for what is held', () => {
    const item = (name: string, o: Partial<WorkstreamContents['here']['items'][number]> = {}) => ({ homeId: name, name, isPaused: false, text: 'Nothing is under way.', link: at.link, ...o })
    expect(labels(of('here', { items: [item('Faster builds')] }))).toEqual(['Pause', 'Open in Cowork'])
    expect(labels(of('here', { items: [item('Faster builds', { isPaused: true }), item('Old', { isHeld: true, text: HELD_WORDS.nobody }), item('Docs')] }))).toEqual(['Go on: Faster builds', 'Pause: Docs'])
  })

  test('says every way in which words are not taken, with the name of the workstream made plain', () => {
    for (const why of ['paused', 'archived', 'workstream_gone', 'message_rules', 'thread_gone', 'takes_no_words', 'over', 'invalid_input', 'feature_disabled', 'limits', 'files', 'unreachable'] as const) {
      const { text } = of('talk', { name: '<@U1> *x*', link: at.link, state: 'refused', why })
      expect([why, text.length > 20, text.includes('undefined'), text.includes(' *x*')]).toEqual([why, true, false, false])
    }
    expect(of('talk', { ...at, state: 'budget', until: '2026-12-28T00:00:00Z' }).text).toContain('until 2026-12-28 00:00 UTC')
  })
})

test('a command to the workstream stands alone in its message', () => {
  for (const [text, name] of [['status', 'status'], ['Pause!', 'pause'], ['go  on', 'resume'], ['/resume', 'resume'], ['Continue.', 'resume'], ['new', 'new'], ['stop', 'other']] as const) expect([text, homeCommandIn(text)]).toEqual([text, name])
  for (const text of ['pause the login tests', 'go on with the tests', 'new test for the login', 'how is it going', '']) expect([text, homeCommandIn(text)]).toEqual([text, null])
})
