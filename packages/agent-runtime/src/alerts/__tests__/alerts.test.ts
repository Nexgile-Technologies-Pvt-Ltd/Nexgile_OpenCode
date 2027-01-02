/** What an alert may say in the settings, when nobody is told, and the words of its messages (OBS-4). */
import { WORK_KINDS } from '@nexgile/agent-spec/work-kinds'
import { describe, expect, test } from 'bun:test'
import type { Json } from '../../contracts/index.ts'
import type { AlertTimeRow } from '../../store/index.ts'
import { ALERT_KINDS, type AlertRule, type AlertWhen, alertSchema, emailOf, headOf, isQuiet, lasting, reasonOf, type Said, sayingOf, slackBodyOf, teamsBodyOf, testSaying, titleOf, wayKey, writeAlert } from '../index.ts'

const EMAIL = { by: 'email', roles: ['operator'] }
const wrongOf = (value: unknown): string[] => {
  const read = alertSchema.safeParse(value)
  return read.success ? [] : read.error.issues.map(({ path, message }) => `${path.join('.')} ${message}`)
}

describe('an alert in the settings', () => {
  test('has what goes without saying', () => {
    const rule = alertSchema.parse({ when: { kind: 'runs_failed', percent: 5 }, tell: [EMAIL] })
    expect(rule).toEqual({ when: { kind: 'runs_failed', percent: 5, withinMinutes: 60, atLeast: 3 }, forMinutes: 0, tell: [EMAIL], againMinutes: 240, on: true } as AlertRule)
    expect(writeAlert(rule)).toEqual({ when: { kind: 'runs_failed', percent: 5, withinMinutes: 60, atLeast: 3 }, tell: [EMAIL] })
  })

  test('is read again as it was written', () => {
    const rules: unknown[] = [
      { when: { kind: 'cost', usd: '50.00', per: 'day', package: 'refunds', agent: 'clerk' }, tell: [{ by: 'email', owner: true, people: ['a@b.test'] }, { by: 'webhook', address: 'https://on-call.example.com/x', onlyIfFailed: true }], againMinutes: null, quiet: { from: '22:00', to: '07:00', weekends: true }, on: false },
      { when: { kind: 'approval_waits' }, forMinutes: 1440, tell: [{ by: 'email', group: true }, { by: 'teams', name: 'Finance' }, { by: 'slack', name: 'Finance' }], againMinutes: 15, quiet: { weekends: true } },
    ]
    for (const rule of rules) expect(alertSchema.parse(writeAlert(alertSchema.parse(rule)))).toEqual(alertSchema.parse(rule))
  })

  test('says what is wrong with it, with the name of the field', () => {
    const when = { kind: 'queue_long', runs: 5 }
    expect(wrongOf({ when, tell: [] })).toEqual(['tell names nobody'])
    expect(wrongOf({ when, tell: [{ by: 'email' }] })).toEqual(['tell.0 names nobody'])
    expect(wrongOf({ when, tell: [{ by: 'email', group: true }] })).toEqual(['tell.0.group is only there for an approval that waits'])
    expect(wrongOf({ when, tell: [{ by: 'email', people: ['Otto <otto@acme.test>'] }] })).toEqual(['tell.0.people.0 is no address of an email'])
    expect(wrongOf({ when, tell: [{ ...EMAIL, onlyIfFailed: true }] })).toEqual(['tell.0.onlyIfFailed has no way before it'])
    expect(wrongOf({ when, tell: [EMAIL, { ...EMAIL, onlyIfFailed: true }] })).toEqual(['tell.1 is there twice'])
    expect(wrongOf({ when: { kind: 'connection_away' }, tell: [EMAIL] })).toEqual(['forMinutes is missing: say after how many minutes somebody is told'])
    expect(wrongOf({ when: { kind: 'score', under: 4, agent: 'clerk' }, tell: [EMAIL] })).toEqual(['when.agent needs "package" beside it'])
    expect(wrongOf({ when: { kind: 'cost', usd: '0', per: 'day' }, tell: [EMAIL] })).toEqual(['when.usd write an amount above zero as text, such as "50.00"'])
    expect(wrongOf({ when, tell: [EMAIL], quiet: { from: '22:00' } })).toEqual(['quiet.to is missing: quiet times begin and end'])
    expect(wrongOf({ when, tell: [EMAIL], quiet: { from: '7:00', to: '24:00' } })).toEqual(['quiet.from is no time such as "22:00"', 'quiet.to is no time such as "07:00"'])
    expect(wrongOf({ when, tell: [EMAIL], quiet: {} })).toEqual(['quiet.from is missing: quiet times begin and end'])
    expect(wrongOf({ when, tell: [EMAIL], againMinutes: 5 })).toHaveLength(1)
    expect(wrongOf({ when: { kind: 'finding' }, tell: [EMAIL] })).toEqual([])
    expect(wrongOf({ when: { kind: 'finding' }, forMinutes: 5, tell: [EMAIL] })).toEqual(['forMinutes is not there for what judges find: it is told at once, or once a day'])
    expect(wrongOf({ when: { kind: 'finding', from: 'terrible' }, tell: [EMAIL] })).toHaveLength(1)
    for (const work of WORK_KINDS) expect(wrongOf({ when: { kind: 'score', under: 4, work }, tell: [EMAIL] })).toEqual([])
    expect(wrongOf({ when: { kind: 'finding', work: 'letter' }, tell: [EMAIL] })).toHaveLength(1)
    // a kind of work is there for what judges say, and for nothing else
    expect(wrongOf({ when: { kind: 'cost', usd: '10', per: 'day', work: 'talk' }, tell: [EMAIL] })).toHaveLength(1)
    expect(wrongOf({ when: { kind: 'moon' }, tell: [EMAIL] })).toHaveLength(1)
    expect(wrongOf({ when, tell: [EMAIL], text: 'hi' })).toHaveLength(1)
  })

  test('names a way by where it leads, and not by what else stands there', () => {
    const [a, b, c] = alertSchema.parse({ when: { kind: 'queue_long', runs: 5 }, tell: [{ by: 'email', roles: ['b', 'a'] }, { by: 'teams', name: 'x', onlyIfFailed: true }, { by: 'slack', name: 'x' }] }).tell
    expect(wayKey(a!)).toBe(wayKey({ by: 'email', roles: ['a', 'b'], people: [], onlyIfFailed: true }))
    expect(wayKey(b!)).toBe(wayKey({ by: 'teams', name: 'x' }))
    expect(wayKey(b!)).not.toBe(wayKey(c!))
  })
})

describe('quiet times', () => {
  const at = (text: string) => new Date(text)
  test('go over midnight, by the clock on the wall of the area', () => {
    const night = { from: '22:00', to: '07:00' }
    const quiet = (text: string, zone = 'Europe/Berlin') => isQuiet(night, at(text), zone)
    expect([quiet('2026-12-01T20:59:59Z'), quiet('2026-12-01T21:00:00Z'), quiet('2026-12-01T23:30:00Z'), quiet('2026-12-02T05:59:59Z'), quiet('2026-12-02T06:00:00Z')]).toEqual([false, true, true, true, false])
    expect(quiet('2026-12-01T20:59:59Z', 'America/New_York')).toBe(false)
    // the clocks change at two in the night of 29 March 2026 and at three in that of 25 October
    expect([quiet('2026-03-28T06:00:00Z'), quiet('2026-03-29T04:59:59Z'), quiet('2026-03-29T05:00:00Z')]).toEqual([false, true, false])
    expect([quiet('2026-10-25T05:59:59Z'), quiet('2026-10-25T06:00:00Z'), quiet('2026-10-24T05:00:00Z')]).toEqual([true, false, false])
  })

  test('are in the middle of a day, or all of a weekend', () => {
    expect([isQuiet({ from: '12:00', to: '13:00' }, at('2026-12-01T11:00:00Z'), 'Europe/Berlin'), isQuiet({ from: '12:00', to: '13:00' }, at('2026-12-01T12:00:00Z'), 'Europe/Berlin')]).toEqual([true, false])
    const weekend = (text: string) => isQuiet({ weekends: true }, at(text), 'Europe/Berlin')
    expect([weekend('2026-12-04T22:59:59Z'), weekend('2026-12-04T23:00:00Z'), weekend('2026-12-06T22:59:59Z'), weekend('2026-12-06T23:00:00Z')]).toEqual([false, true, true, false])
    expect(isQuiet(undefined, at('2026-12-05T12:00:00Z'), 'Europe/Berlin')).toBe(false)
  })
})

const NOW = new Date('2026-12-01T12:00:00Z')
const timeOf = (more: Partial<AlertTimeRow>): AlertTimeRow => ({
  id: 'one', alert: 'x', about: {}, asked: {}, found: {}, since: new Date('2026-12-01T09:30:00Z'), seenAt: NOW, openedAt: NOW, fineSince: null, calmMinutes: 5, telling: 1, againAt: null, takenBy: null, takenAt: null, overAt: null, overWhy: null, endTold: false, ...more,
})
const AREA = { id: 'finance', name: 'Finance' }
const said = (when: AlertWhen, more: Partial<AlertTimeRow>, kind: 'open' | 'again' | 'over' = 'open'): Said => sayingOf(kind, when, timeOf(more), { at: NOW, timeZone: 'Europe/Berlin', area: AREA, alert: 'x', againMinutes: 240 })

describe('the words', () => {
  test('of each kind are one sentence with its number', () => {
    const REFUNDS = { package: 'refunds', agent: 'clerk' }
    const NIGHT = { title: 'Every night', planned: NOW.toISOString(), isSchedule: true, tries: [{ number: 1, at: NOW.toISOString(), as: 'away', system: 'bank', step: 'book' }, { number: 2, at: '2026-12-01T12:30:00Z', as: 'time_up', step: 'book' }] as Json }
    const cases: Array<[AlertWhen, Pick<AlertTimeRow, 'about' | 'found'>, string]> = [
      [{ kind: 'runs_failed', percent: 5, withinMinutes: 60, atLeast: 3 }, { about: REFUNDS, found: { percent: 12.5, failed: 4, ended: 32 } }, '12.5 % of the runs of the agent "clerk" of "refunds" failed within 1 hour'],
      [{ kind: 'run_slow', seconds: 30 }, { about: { package: 'refunds', workflow: 'refund' }, found: { runs: 1, slowestSeconds: 90 } }, 'A run of "refunds.refund" takes longer than 30 seconds'],
      [{ kind: 'run_slow', seconds: 300 }, { about: { package: 'refunds', workflow: 'refund' }, found: { runs: 1200, slowestSeconds: 900 } }, '1,200 runs of "refunds.refund" take longer than 5 minutes'],
      [{ kind: 'cost', usd: '1000', per: 'month' }, { about: { package: 'refunds' }, found: { usd: '1234.50' } }, 'The models of "refunds" have cost US$ 1,234.50 this month, which is more than US$ 1,000.00'],
      [{ kind: 'budget', percent: 80 }, { about: { budget: 'people' }, found: { percent: 100, until: NOW.toISOString(), subjects: 3 } }, 'The budget "people" is at 100 %, for 3 of those who have a part of it'],
      [{ kind: 'score', under: 4 }, { about: REFUNDS, found: { score: 3.4, judged: 40 } }, 'The score of the agent "clerk" of "refunds" is 3.4, which is under 4'],
      [{ kind: 'score', under: 4 }, { about: REFUNDS, found: { score: 3, judged: 52, days: 3 } }, 'The score of the agent "clerk" of "refunds" is 3 in the last 3 days, which is under 4'],
      [{ kind: 'finding', from: 'low' }, { about: { ...REFUNDS, judge: 'ready:leaks-nothing@1' }, found: { title: 'Leaks nothing', findings: 2, last: NOW.toISOString() } }, 'The judge "Leaks nothing" found something critical in the work of the agent "clerk" of "refunds"'],
      [{ kind: 'finding', from: 'low' }, { about: { day: '2026-12-01' }, found: { findings: 1200, high: 200, medium: 400, low: 600 } }, 'Judges found 1,200 things that are not good: 200 high, 400 medium and 600 low'],
      [{ kind: 'finding', from: 'high' }, { about: { ...REFUNDS, day: '2026-12-01' }, found: { findings: 1, high: 1 } }, 'Judges found one thing that is not good of the agent "clerk" of "refunds": 1 high'],
      [{ kind: 'score', under: 4, work: 'talk' }, { about: { ...REFUNDS, work: 'talk' }, found: { score: 3.4, judged: 40 } }, 'The score of the conversations of the agent "clerk" of "refunds" is 3.4, which is under 4'],
      [{ kind: 'score', under: 4, work: 'call' }, { about: { ...REFUNDS, work: 'call', tool: 'action:book-refund' }, found: { score: 3.4, judged: 40 } }, 'The score of the calls of "book-refund" of the agent "clerk" of "refunds" is 3.4, which is under 4'],
      [{ kind: 'finding', from: 'low', work: 'answer' }, { about: { ...REFUNDS, judge: 'ready:leaks-nothing@1', work: 'answer' }, found: { title: 'Leaks nothing', findings: 2, last: NOW.toISOString() } }, 'The judge "Leaks nothing" found something critical in the answers of the agent "clerk" of "refunds"'],
      [{ kind: 'finding', from: 'low', work: 'call' }, { about: { day: '2026-12-01', work: 'call' }, found: { findings: 2, low: 2 } }, 'Judges found 2 things that are not good in the calls: 2 low'],
      [{ kind: 'rule_found', from: 'high', atLeast: 1, withinMinutes: 60 }, { about: { ...REFUNDS, what: 'text', rule: 'no-advice' }, found: { name: 'No advice on law', severity: 'high', runs: 2, notLetIn: 1 } }, 'The rule "No advice on law" (high) found something in 2 runs of the agent "clerk" of "refunds", and in a text that was not let in'],
      [{ kind: 'connection_away' }, { about: { connection: 'orders' }, found: { refused: false } }, 'The connection "orders" does not answer'],
      [{ kind: 'connection_away' }, { about: { connection: 'orders' }, found: { refused: true } }, 'The connection "orders" does not take our sign-in'],
      [{ kind: 'request_due', days: 7 }, { about: { what: 'may_have_come' }, found: { asks: 1, came: '2026-12-01' } }, 'Somebody may have asked about their data on 2026-12-01, and nobody has looked at it yet'],
      [{ kind: 'request_due', days: 7 }, { about: { what: 'may_have_come' }, found: { asks: 3, came: '2026-12-01' } }, '3 people may have asked about their data, the first one on 2026-12-01, and nobody has looked at it yet'],
      [{ kind: 'promise_due', days: 1 }, { about: { due: '2027-01-02' }, found: { promises: 1 } }, 'A promise of agents to people outside wants to be kept by 2027-01-02, and nobody has it'],
      [{ kind: 'promise_due', days: 1 }, { about: { due: '2027-01-02', of: 'them' }, found: { promises: 1 } }, 'Something is wanted by 2027-01-02, and nothing was done for it yet'],
      [{ kind: 'promise_due', days: 1 }, { about: { due: '2026-11-30', of: 'them' }, found: { promises: 3 } }, '3 things were wanted by 2026-11-30, and nothing was done for them'],
      [{ kind: 'promise_due', days: 1 }, { about: { due: '2026-11-30' }, found: { promises: 3 } }, '3 promises of agents to people outside should have been kept by 2026-11-30, and nobody has them'],
      [{ kind: 'request_due', days: 7 }, { about: { what: 'noted', request: '12' }, found: { asked: 'delete', due: '2027-01-02' } }, 'The request 12 of a person about their data wants an answer by 2027-01-02'],
      [{ kind: 'request_due', days: 7 }, { about: { what: 'noted', request: '12' }, found: { asked: 'delete', due: '2026-11-30' } }, 'The request 12 of a person about their data should have been answered by 2026-11-30'],
      [{ kind: 'came_back' }, { about: { package: 'orders', workflow: 'write', came: '2027-01-02' }, found: { letters: 1 } }, 'A mail of "orders.write" came back as undeliverable on 2027-01-02, and nobody has seen to it yet'],
      [{ kind: 'came_back' }, { about: { package: 'orders', workflow: 'write', came: '2027-01-02' }, found: { letters: 3 } }, '3 mails of "orders.write" came back as undeliverable on 2027-01-02, and nobody has seen to them yet'],
      [{ kind: 'danger_reported' }, { about: { report: 'r-1' }, found: { says: 'hurt', came: '2026-12-01' } }, 'A letter of 2026-12-01 may say that somebody was hurt, and nobody looks after it yet'],
      [{ kind: 'danger_reported' }, { about: { report: 'r-1' }, found: { says: 'could', came: '2026-12-01' } }, 'A letter of 2026-12-01 may say that something can hurt somebody, and nobody looks after it yet'],
      [{ kind: 'danger_reported' }, { about: { report: 'r-1' }, found: { says: 'data', came: '2026-12-01' } }, 'A letter of 2026-12-01 may say that data came into the wrong hands, and nobody looks after it yet'],
      [{ kind: 'model_changed' }, { about: { connection: 'main', model: 'large', version: 'large-2026-11-20' }, found: { before: 'large-2026-08-01' } }, 'Another model answers behind the name "large" of the connection "main": "large-2026-11-20", and "large-2026-08-01" before'],
      [{ kind: 'approval_waits' }, { about: { role: 'finance-lead' }, found: { waiting: 3, oldest: '2026-11-29T09:00:00Z' } }, '3 approvals for "finance-lead" wait, the first one for 2 days 3 hours'],
      [{ kind: 'schedule_late' }, { about: { schedule: 'nightly' }, found: { due: NOW.toISOString() } }, 'The schedule "nightly" did not start its run'],
      [{ kind: 'queue_long', runs: 100 }, { about: {}, found: { runs: 140 } }, '140 runs wait for their turn'],
      [{ kind: 'ends_soon', days: 14 }, { about: { what: 'secret', connection: 'orders' }, found: { until: '2026-12-05T10:00:00Z' } }, 'The secret of the connection "orders" ends on 2026-12-05'],
      [{ kind: 'ends_soon', days: 14 }, { about: { what: 'named_secret', named: 'shop-key', days: '30' }, found: { until: '2027-01-05T22:59:59.999Z' } }, 'The time of the secret "shop-key" ends on 2027-01-05'],
      [{ kind: 'ends_soon', days: 14 }, { about: { what: 'access_key', key: 'the shop' }, found: { until: '2026-11-30T10:00:00Z' } }, 'The access key "the shop" ended on 2026-11-30'],
      [{ kind: 'ends_soon', days: 14 }, { about: { what: 'model', model: 'large-1', connection: 'house' }, found: { until: '2026-12-10T22:59:59.999Z' } }, 'The model "large-1" of the connection "house" ends on 2026-12-10'],
      [{ kind: 'ends_soon', days: 14 }, { about: { what: 'certificate', connection: 'orders' }, found: { until: null } }, 'The certificate of the connection "orders" ends soon'],
      [{ kind: 'action_unknown' }, { about: {}, found: { actions: 1, oldest: NOW.toISOString() } }, 'Nobody can say whether an action happened'],
      [{ kind: 'tries_over' }, { about: { run: 'r-1' }, found: { ...NIGHT, state: 'over', why: 'last' } }, '"Every night" of 2026-12-01 at 13:00 (Europe/Berlin) did not go well, 2 times'],
      [{ kind: 'tries_over' }, { about: { run: 'r-1' }, found: { ...NIGHT, isSchedule: false, state: 'asks', why: 'changed' } }, 'A run of "Every night" failed, and somebody has to go on with it'],
      [{ kind: 'tries_over' }, { about: { run: 'r-1', try: '1' }, found: { ...NIGHT, state: 'waits', next: NOW.toISOString() } }, '"Every night" of 2026-12-01 at 13:00 (Europe/Berlin) failed at the first run and is tried again'],
      [{ kind: 'calls_wrong' }, { about: { schedule: 'call._k3f9a2xy', what: 'failed' }, found: { title: 'Export the stock', times: 3, status: 503, tookMs: 30_000 } }, 'The call "Export the stock" went wrong 3 times one after the other'],
      [{ kind: 'calls_wrong' }, { about: { schedule: 'call._k3f9a2xy', what: 'slow' }, found: { title: 'Export the stock', status: 204, tookMs: 12_400 } }, 'The call "Export the stock" took 12.4 seconds, which is too long'],
      ...([['away', 'does not answer'], ['slow', 'is too slow'], ['limit', 'takes no more requests for now'], ['refused', 'does not take our key'], ['gone', 'is not there any more']] as const).map(([reason, words]): [AlertWhen, Pick<AlertTimeRow, 'about' | 'found'>, string] => (
        [{ kind: 'model_away' }, { about: { connection: 'main', model: 'large' }, found: { reason } }, `The model "large" of the connection "main" ${words}`])),
      [{ kind: 'connection_away' }, { about: { several: 'yes' }, found: { refused: false, count: 40, first: { connection: 'a' } } }, 'The connection "a" does not answer, and 39 more like this'],
    ]
    expect(new Set(cases.map(([{ kind }]) => kind))).toEqual(new Set(ALERT_KINDS))
    for (const [when, time, words] of cases) expect(titleOf(when, time, NOW, 'Europe/Berlin')).toBe(words)
  })

  test('of what judges found name the worst, and never say of a day that it is over', () => {
    const found = {
      findings: 9, high: 2, low: 7, from: '2026-11-30T07:00:00Z', until: '2026-12-01T07:00:00Z', more: 3,
      worst: [{ package: 'refunds', agent: 'clerk', judge: 'ready:chose-the-right-tool@1', title: 'Chose the right tool', severity: 'high', findings: 2 }, { package: 'refunds', agent: 'clerk', judge: 'ready:tone@1', title: 'Tone', severity: 'low', findings: 4 }],
    }
    const day = said({ kind: 'finding', from: 'low' }, { about: { day: '2026-12-01' }, found })
    expect(day.facts).toEqual([
      ['The worst of them', '2 × "Chose the right tool", high (clerk of refunds); 4 × "Tone", low (clerk of refunds); 3 more'], ['Found from', '2026-11-30 at 08:00 (Europe/Berlin)'], ['Until', '2026-12-01 at 08:00 (Europe/Berlin)'],
    ])
    expect(day.lines).toEqual(['Such a message comes once a day at most. What is critical is told at once.'])
    const critical = { about: { package: 'refunds', agent: 'clerk', judge: 'ready:leaks-nothing@1' }, found: { title: 'Leaks nothing', findings: 2, last: '2026-12-01T11:00:00Z' } }
    expect(said({ kind: 'finding', from: 'low' }, critical).facts).toEqual([['Findings', '2'], ['The last one', '2026-12-01 at 12:00 (Europe/Berlin)'], ['Since', '2026-12-01 at 10:30 (Europe/Berlin)']])
    expect(said({ kind: 'score', under: 4, work: 'talk' }, { about: { package: 'refunds', agent: 'clerk', work: 'talk' }, found: { score: 3.4, judged: 40 } }).facts[0]).toEqual(['Conversations that were judged', '40'])
    expect(said({ kind: 'finding', from: 'low' }, { ...critical, overAt: NOW, overWhy: 'fine' }, 'over').lines).toEqual(['Nothing like it was found for 1 day 12 hours.'])
  })

  test('of a budget say what happens at its end, and that nothing is left when it is there', () => {
    const budget = (found: Record<string, unknown>, more: object = {}, kind: 'open' | 'again' = 'open') => sayingOf(kind, { kind: 'budget', percent: 80 }, timeOf({ about: { budget: 'area-day' }, found: { until: '2026-12-01T23:00:00Z', ...found } as never }), { at: NOW, timeZone: 'Europe/Berlin', area: AREA, alert: 'x', againMinutes: 240, ...more })
    const until = 'until 2026-12-02 at 00:00 (Europe/Berlin), or until an administrator gives more.'
    expect([budget({ percent: 84, atEnd: 'wait' }), budget({ percent: 84, atEnd: 'refuse' }), budget({ percent: 99, atEnd: 'warn' }), budget({ percent: 84, atEnd: 'wait', subjects: 2 })].map(({ title, lines }) => [title, lines[0]])).toEqual([
      ['The budget "area-day" is at 84 %', 'When it is used up, new runs wait.'],
      ['The budget "area-day" is at 84 %', 'When it is used up, new runs are refused.'],
      ['The budget "area-day" is at 99 %', 'When it is used up, nothing is held back.'],
      ['The budget "area-day" is at 84 %, for 2 of those who have a part of it', 'When it is used up, new runs of whoever has used up their part wait.'],
    ])
    expect([budget({ percent: 100, atEnd: 'wait' }), budget({ percent: 107, atEnd: 'refuse' }), budget({ percent: 100, atEnd: 'warn' }), budget({ percent: 100, atEnd: 'wait', subjects: 1 })].map(({ title, lines }) => [title, lines[0]])).toEqual([
      ['The budget "area-day" is used up, at 100 %', `New runs wait ${until}`],
      ['The budget "area-day" is used up, at 107 %', `New runs are refused ${until}`],
      ['The budget "area-day" is used up, at 100 %', 'Nothing is held back.'],
      ['The budget "area-day" is at 100 %', `New runs of whoever has used up their part wait ${until}`],
    ])
    // told again because nothing is left now, not because nobody has taken it
    const worse = budget({ percent: 100, atEnd: 'wait' }, { isWorse: true }, 'again')
    expect([headOf(worse), worse.lines.length, headOf(budget({ percent: 100, atEnd: 'wait' }, {}, 'again'))]).toEqual(['[Finance] The budget "area-day" is used up, at 100 %', 2, '[Finance] Still: The budget "area-day" is used up, at 100 %'])
    // one that was opened before the Runtime said this
    expect(budget({ percent: 84 }).lines).toEqual(['You hear of it again after 4 hours, unless somebody takes it.'])
  })

  test('say how long in its two largest parts', () => {
    expect([0, 61_000, 40 * 60_000, 3_600_000, 5_400_000, 2 * 86_400_000 + 300_000, 90_000_000].map(lasting)).toEqual(['1 minute', '1 minute', '40 minutes', '1 hour', '1 hour 30 minutes', '2 days', '1 day 1 hour'])
  })

  test('of an email hold the area, the number and the address, and nothing breaks out of its subject', () => {
    const { subject, text } = emailOf(said({ kind: 'connection_away' }, { about: { connection: 'a\r\nBcc: all@acme.test' }, found: { refused: false } }), 'https://agents.acme.test/areas/finance/alerts/one', null)
    expect(subject).toBe('[Finance] The connection "a Bcc: all@acme.test" does not answer')
    expect(text).toBe([
      'The connection "a\r\nBcc: all@acme.test" does not answer.', '', 'You hear of it again after 4 hours, unless somebody takes it.', '', 'Since: 2026-12-01 at 10:30 (Europe/Berlin)', 'Area: Finance', 'Alert: x', '',
      'Look at it, and take it: https://agents.acme.test/areas/finance/alerts/one', '', 'This message holds no text of a case.', '', 'This email was sent by a program. Nobody reads a reply to it.',
    ].join('\n'))
  })

  test('of the end say how long it lasted, or that somebody ended it', () => {
    const over = (overWhy: 'fine' | 'off' | 'removed') => said({ kind: 'queue_long', runs: 5 }, { found: { runs: 9 }, overAt: NOW, overWhy }, 'over')
    expect([over('fine'), over('off'), over('removed')].map(({ lines }) => lines[0])).toEqual(['It lasted 2 hours 30 minutes.', 'The alert was switched off while it lasted.', 'The alert was removed while it lasted.'])
    expect(headOf(over('fine'))).toBe('[Finance] Over: 9 runs wait for their turn')
    expect(headOf(testSaying(AREA, 'x'))).toBe('[Finance] Test: This is a test, and nothing is wrong')
  })

  test('of a chat show a name as it is, whatever marks are in it', () => {
    const name = '<https://evil.test|Ärger> [press](https://evil.test) **b** <b> 🚨 \u202Eabc & <!channel>'
    const one = said({ kind: 'connection_away' }, { about: { connection: name }, found: { refused: false } })
    const link = 'https://agents.acme.test/areas/finance/alerts/one'
    const slack = slackBodyOf(one, link) as { text: string; blocks: Array<{ type: string; text?: { type: string; text: string }; elements?: Array<{ type: string; text: string }> }> }
    // only our own link is read as a mark
    expect(slack.blocks.flatMap(({ text, elements = [] }) => [...(text ? [text] : []), ...elements]).filter(({ type }) => type === 'mrkdwn').map(({ text }) => text)).toEqual([`<${link}|Open the alert>`])
    expect(slack.blocks[0]!.text).toMatchObject({ type: 'plain_text', text: `The connection "${name}" does not answer` })
    expect(slack.text).toContain('&lt;https://evil.test|Ärger&gt;')
    expect(slack.text).not.toMatch(/[<>]/)
    const card = (teamsBodyOf(one, link) as { attachments: Array<{ content: { body: Array<{ type: string; inlines: Array<{ type: string; text: string }> }>; actions: unknown[] } }> }).attachments[0]!.content
    expect(new Set(card.body.map(({ type }) => type))).toEqual(new Set(['RichTextBlock']))
    expect(card.body[0]!.inlines).toMatchObject([{ type: 'TextRun', text: `The connection "${name}" does not answer` }])
    expect(card.actions).toEqual([{ type: 'Action.OpenUrl', title: 'Open the alert', url: link }])
  })

  test('of the longest names stay under what Teams and Slack take', () => {
    const long = '🚨'.repeat(100)
    const one = sayingOf('open', { kind: 'connection_away' }, timeOf({ about: { several: 'yes' }, found: { count: 90, first: { connection: long }, among: Array(5).fill(long) } }), { at: NOW, timeZone: 'Europe/Berlin', area: { id: 'finance', name: long }, alert: 'x'.repeat(64), againMinutes: 240 })
    expect(Buffer.byteLength(JSON.stringify(teamsBodyOf(one, 'https://agents.acme.test/')))).toBeLessThan(28_000)
    for (const { text, elements = [] } of (slackBodyOf(one, 'https://agents.acme.test/') as { blocks: Array<{ text?: { text: string }; elements?: Array<{ text: string }> }> }).blocks) for (const part of [...(text ? [text] : []), ...elements]) expect(part.text.length).toBeLessThanOrEqual(3000)
    const { subject } = emailOf(one, 'https://agents.acme.test/', null)
    expect([subject.length <= 200, subject.isWellFormed(), subject.endsWith('🚨…')]).toEqual([true, true, true])
  })

  test('of the page Problems never hold more of an answer than its number', () => {
    expect(reasonOf({ status: 503, code: 'answer' })).toBe('the other side answered 503')
    expect(reasonOf({ status: 302, code: 'redirect' })).toBe('the other side sent us to another address (302), and the Runtime follows none')
    expect(reasonOf({ status: null, code: 'ECONNREFUSED' })).toBe('the call failed (ECONNREFUSED)')
  })
})
