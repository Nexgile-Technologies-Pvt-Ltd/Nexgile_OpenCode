/** How often a hosted Runtime was there, and who looks inside (RDY-8), without a browser: what each card and page says, to whom, and what the forms find wrong. In the browser: apps/web/e2e/studio/hosted-state.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import {
  STUDIO_HOSTED_CAUSES, STUDIO_HOSTED_DOOR_ENDS, STUDIO_HOSTED_LOOKS, STUDIO_HOSTED_MOST, STUDIO_HOSTED_NOWS, STUDIO_HOSTED_SIZES, STUDIO_HOSTED_USES, StudioHostedAskHelp, type StudioHostedDoor, StudioHostedSetTold, StudioHostedWatch,
} from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { IDS } from '../../../../shell/__tests__/fake-fetch'
import { matchStudioRoute, studioHostedStatePath } from '../../../paths'
import { checkGive, HelpCard } from '../HelpCard'
import { entriesIn } from '../InsidePage'
import { LimitsCard } from '../LimitsCard'
import { checkAnnounced, checkExplained, operatorsPath } from '../OperatorsPage'
import { StateView, UPTIME_GUIDE_URL } from '../StatePage'
import { checkTold, ToldCard } from '../ToldCard'
import { UptimeCard } from '../UptimeCard'
import { watchAgainAfter } from '../WatchColumn'
import { CAUSES, dayLook, daysWords, DOOR_ENDS, gigabytes, minutesOf, NOWS, percentOf, uptimeOfDays, linesOfUse, USES, watchProblem, WHATS, whyOf } from '../words'

setupI18n()
const t = i18n.getFixedT('en')
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const nothing = () => {}
const client = { call: () => new Promise(nothing) } as never

const OLIVIA = { id: IDS.user, name: 'Olivia Owner' }
const NONE = { up: 0, down: 0, partly: 0, planned: 0, asked: 0, stopped: 0 }
const BREAK: NonNullable<StudioHostedWatch['lastBreak']> = {
  id: IDS.created, from: '2026-12-12T09:01:00.000Z', until: '2026-12-12T09:15:00.000Z', minutes: 14, what: 'health', places: ['Frankfurt', 'Amsterdam'], cause: 'broken', why: 'The database changed over.', done: 'It has a second one now.', writtenAt: '2026-12-12T12:00:00.000Z',
}
const DOOR: StudioHostedDoor = {
  id: IDS.beta, person: { name: 'Sam <b>Support', email: 'sam@nexgile.test' }, reason: 'Case 1182', withTexts: false, areas: [], hours: 2, state: 'open', askedBy: OLIVIA, askedAt: '2026-12-30T15:00:00.000Z', openedAt: '2026-12-30T15:05:00.000Z',
  until: '2026-12-30T17:05:00.000Z', endedAt: null, endedWhy: null, looks: 3, lookedAt: '2026-12-30T15:30:00.000Z',
}
const dayAt = (i: number) => new Date(Date.UTC(2026, 11, 30 - 89 + i)).toISOString().slice(0, 10)
const days: StudioHostedWatch['days'] = Array.from({ length: 90 }, (_, i) => {
  const day = dayAt(i)
  if (day < '2026-10-20') return { day, uptime: null, ...NONE }
  if (day === '2026-12-12') return { day, uptime: 9_902, ...NONE, up: 1_426, down: 14 }
  return day === '2026-11-20' ? { day, uptime: null, ...NONE, stopped: 1_440 } : { day, uptime: 10_000, ...NONE, up: 1_440 }
})
const WATCH = StudioHostedWatch.parse({
  hostedId: IDS.acme, now: 'up', since: null, measuredAt: '2026-12-30T16:00:00.000Z', places: ['Frankfurt', 'Amsterdam'], promise: 9_990,
  months: [
    { month: '2026-12', uptime: 9_996, ...NONE, up: 42_000, down: 14, planned: 120, breaks: 1, isWhole: false },
    { month: '2026-11', uptime: 9_980, ...NONE, up: 41_000, down: 80, stopped: 1_440, asked: 2, breaks: 3, isWhole: true },
    { month: '2026-10', uptime: 10_000, ...NONE, up: 17_000, breaks: 0, isWhole: true },
  ],
  days, lastBreak: BREAK, planned: [{ id: IDS.user, from: '2027-01-17T01:00:00.000Z', until: '2027-01-17T03:00:00.000Z', note: 'A new version of the database' }],
  used: { at: '2026-12-30T16:00:00.000Z', runs: { now: 21, most: 25, peak: 25, waiting: 4 }, storage: { now: 16_400_000_000, most: 20_000_000_000 }, people: { now: 12, most: 50 }, calls: { now: 30, most: 600, refused: 0 } },
  sizes: STUDIO_HOSTED_SIZES.map((size) => ({ size, runs: STUDIO_HOSTED_MOST[size].runs, storage: STUDIO_HOSTED_MOST[size].bytes, people: STUDIO_HOSTED_MOST[size].people, calls: STUDIO_HOSTED_MOST[size].calls })),
  told: { email: 'oncall@acme.test', url: 'https://hooks.acme.example/nexgile', changedAt: '2026-12-01T00:00:00.000Z', last: { at: '2026-12-12T09:16:00.000Z', problem: null, isWaiting: false } },
  doors: [DOOR], areas: [{ id: 'service', name: 'Service' }], hasSupport: true,
})
const NEW: StudioHostedWatch = { ...WATCH, now: 'off', measuredAt: null, months: [], days: [], lastBreak: null, planned: [], used: null, told: { email: null, url: null, changedAt: null, last: null }, doors: [] }
const actions = (markup: string) => [...markup.matchAll(/data-hosted-action="(\w+)"/g)].map(([, action]) => action!)

test('its address, and that of the operators', () => {
  expect(['runtimes/hosted/state', 'runtimes/hosted/state/'].map(matchStudioRoute)).toEqual([{ page: 'hostedState' }, { page: 'hostedState' }])
  expect(matchStudioRoute('runtimes/hosted/state/x')).toEqual({ page: 'notFound' })
  expect(studioHostedStatePath('a b')).toBe('/o/a%20b/studio/runtimes/hosted/state')
  expect([operatorsPath(), operatorsPath({ find: 'a&b' }), operatorsPath({ runtime: IDS.acme })]).toEqual(['/hosted-runtimes', '/hosted-runtimes?find=a%26b', `/hosted-runtimes?runtime=${IDS.acme}`])
})

test('every state, cause, end and use has words of its own', () => {
  const keys = [
    ...STUDIO_HOSTED_NOWS.map((one) => NOWS[one].word), ...STUDIO_HOSTED_CAUSES.map((one) => CAUSES[one]), ...STUDIO_HOSTED_DOOR_ENDS.map((one) => DOOR_ENDS[one]), ...STUDIO_HOSTED_USES.flatMap((one) => [USES[one].name, USES[one].atLimit]),
    ...(['page', 'health', 'check'] as const).map((one) => WHATS[one]), ...STUDIO_HOSTED_LOOKS.map((one) => `studio.hosted.inside.${one}`),
  ]
  for (const key of keys) expect(i18n.exists(key), key).toBe(true)
  expect(new Set(keys.map((key) => t(key))).size).toBe(keys.length)
  // the platform searches in these words, by the code itself
  for (const cause of STUDIO_HOSTED_CAUSES) expect(CAUSES[cause]).toBe(`studio.hosted.cause.${cause}`)
})

describe('numbers in words', () => {
  test('hundredths of a percent as they are, never rounded up to more', () => {
    expect([9_997, 9_990, 10_000, 9_999, 0].map(percentOf)).toEqual(['99.97%', '99.9%', '100%', '99.99%', '0%'])
  })

  test('minutes', () => {
    expect([0, 1, 14, 60, 125, 1_440, 2_945].map(minutesOf)).toEqual(['0 minutes', '1 minute', '14 minutes', '1 hour', '2 hours and 5 minutes', '1 day', '2 days, 1 hour, and 5 minutes'])
  })

  test('a storage in the thousands of the contract', () => {
    expect([20_000_000_000, 16_400_000_000, 512_300_000, 0].map(gigabytes)).toEqual(['20 GB', '16.4 GB', '512.3 MB', '0 MB'])
  })

  test('how full: nearly from 80 percent on, full at 100, and never more than the whole bar', () => {
    expect(linesOfUse(WATCH.used!).map(({ use, percent, level }) => [use, percent, level])).toEqual([['runs', 100, 'full'], ['storage', 82, 'near'], ['people', 24, 'free'], ['calls', 5, 'free']])
    expect(linesOfUse({ ...WATCH.used!, storage: { now: null, most: 20 }, people: { now: 60, most: 50 }, calls: { now: 479, most: 600, refused: 0 } }).map(({ now, percent, level }) => [now, percent, level]))
      .toEqual([[25, 100, 'full'], [null, 0, 'free'], [60, 100, 'full'], [479, 79, 'free']])
  })

  test('the days: one with a break has another look, and whoever does not see the bar hears its day', () => {
    expect(new Set(days.map(dayLook))).toEqual(new Set(['none', 'good', 'apart', 'break']))
    const said = daysWords(t, days)
    expect(said).toMatch(/70 days without a break\. 1 day with a break: (?:Dec 12, 2026|12 Dec 2026)\. 19 days without a number\./)
    expect(uptimeOfDays(days)).toBe(Math.floor((days.reduce((sum, { up }) => sum + up, 0) * 10_000) / days.reduce((sum, { up, down }) => sum + up + down, 0)))
    expect([uptimeOfDays([]), uptimeOfDays([{ up: 99_999, down: 1 }])]).toEqual([null, 9_999])
  })

  test('why it was: what somebody wrote, else what the service knew, else that nobody knows yet', () => {
    expect([whyOf(t, BREAK), whyOf(t, { why: null, cause: 'away' }), whyOf(t, { why: null, cause: null })]).toEqual(['The database changed over.', 'The place where its machines run did not answer.', 'Why it was is not known yet.'])
  })
})

describe('the card "Uptime"', () => {
  const card = (watch: StudioHostedWatch) => html(<UptimeCard watch={watch} orgSlug="acme-dev" />)

  test('the month beside the promise, the bar of days, the last break in one sentence, and the way to what was changed', () => {
    const markup = card(WATCH)
    expect(textOf(markup)).toMatch(/Uptime 99\.96% December 2026 · promised 99\.9% .*Last break: .*14 minutes\. The database changed over\. Planned work: .*A new version of the database Read what we changed/)
    expect([...markup.matchAll(/data-day="/g)]).toHaveLength(45)
    expect(markup).toContain('data-day="2026-12-12" data-day-look="break"')
    expect(markup).toContain(`href="/o/acme-dev/studio/runtimes/hosted/state#break-${BREAK.id}"`)
  })

  test('nothing measured yet, no promise, and one that is away now', () => {
    expect(textOf(card(NEW))).toBe(' Uptime It is measured from the day on which it works for the first time. See every month and every break ')
    expect(textOf(card({ ...WATCH, promise: null, lastBreak: null }))).toMatch(/99\.96% December 2026 No break so far/)
    const away = card({ ...WATCH, now: 'down', since: '2026-12-30T15:58:00.000Z', lastBreak: { ...BREAK, until: null, done: null, writtenAt: null } })
    expect(textOf(away)).toMatch(/It has not been there since .* Nexgile was told and works on it\./)
    expect(away).toMatch(/role="status"[^>]*data-hosted-away/)
    // a break that was none is no last break
    expect(card({ ...WATCH, lastBreak: { ...BREAK, minutes: 0 } })).not.toContain('data-hosted-last-break')
  })
})

describe('the card "Help from us"', () => {
  const card = (watch: Partial<StudioHostedWatch>, mayGive = true) => html(<HelpCard client={client} orgId={IDS.acme} orgSlug="acme-dev" watch={{ ...WATCH, ...watch }} mayGive={mayGive} address="https://agents.acme.example" onWatch={nothing} />)

  test('who sees what until when, and the two buttons of an Owner', () => {
    const markup = card({})
    expect(textOf(markup)).toMatch(/Help from us Nobody of Nexgile can look inside\. You give one person a key for a time\. .*Who Sees Until Sam &lt;b&gt;Support Case 1182 Health and logs without texts .*Give a key … End it now/)
    expect(actions(markup)).toEqual(['giveHelp', 'endHelp'])
    expect(actions(card({}, false))).toEqual([])
    expect(textOf(card({ doors: [{ ...DOOR, withTexts: true, areas: ['service', 'other'] }] }))).toContain('Health, logs, and the texts of Service and other')
  })

  test('one that waits says where the yes is given, and several can be ended one by one', () => {
    const waits = card({ doors: [{ ...DOOR, state: 'asked', openedAt: null, until: null }] })
    expect(textOf(waits)).toMatch(/Waits for a yes in the Runtime\. Then for 2 hours .*An administrator says yes in the Runtime, under Help from Nexgile\./)
    expect(waits).toContain('href="https://agents.acme.example"')
    expect(actions(card({ doors: [DOOR, { ...DOOR, id: IDS.created, person: { name: 'Second', email: 'b@nexgile.test' } }] }))).toEqual(['endHelp', 'endHelp', 'giveHelp'])
  })

  test('without people of our support there is nobody to give one to', () => {
    const markup = card({ doors: [], hasSupport: false })
    expect(textOf(markup)).toContain('Nobody of Nexgile can look inside. Everybody who ever had a key')
    expect(actions(markup)).toEqual([])
  })

  test('the form finds what is missing, and what it takes the service takes', () => {
    const good = { person: ' sam@nexgile.test ', reason: 'Case 1182', hours: '2', withTexts: '', areas: '' }
    expect(checkGive(good)).toEqual({})
    expect(Object.keys(checkGive({ ...good, person: 'sam', reason: ' a ', withTexts: 'yes' }))).toEqual(['person', 'reason', 'areas'])
    expect(checkGive({ ...good, withTexts: 'yes', areas: 'service' })).toEqual({})
    expect(StudioHostedAskHelp.safeParse({ person: 'sam@nexgile.test', reason: 'Case 1182', hours: 2, withTexts: true, areas: ['service'] }).success).toBe(true)
  })
})

describe('the card of the limits', () => {
  test('each limit beside what is used, in words and not by the bar alone', () => {
    const text = textOf(html(<LimitsCard watch={WATCH} size="small" />))
    expect(text).toMatch(/Beside the limits of its size, Small\./)
    expect(text).toMatch(/Runs at a time, the most of the last hour Full 25 of 25 At the limit the next runs wait in line and begin by themselves\. None is lost\. 4 runs wait in line now\./)
    expect(text).toMatch(/Storage: the database and the files Nearly full 16\.4 GB of 20 GB .*People within 30 days 12 of 50 Requests of programs in a minute, the most of the last hour 30 of 600 $/)
  })

  test('before the first count', () => {
    expect(textOf(html(<LimitsCard watch={NEW} size={null} />))).toContain('Nothing is counted yet.')
    expect(textOf(html(<LimitsCard watch={{ used: { ...WATCH.used!, storage: { now: null, most: 20_000_000_000 } } }} size="small" />))).toContain('Not counted yet')
  })
})

describe('the page of the state', () => {
  const page = (watch: StudioHostedWatch | null, error: unknown = null) =>
    html(<StateView watch={watch} look={null} error={error} client={client} orgId={IDS.acme} orgSlug="acme-dev" onRetry={nothing} onWatch={nothing} />)

  test('now, the days, the breaks, each month with its file, the limits, who hears of it, and who looked inside', () => {
    const markup = page(WATCH)
    expect([...markup.matchAll(/data-hosted-part="(\w+)"/g)].map(([, part]) => part)).toEqual(['now', 'days', 'breaks', 'months', 'keys'])
    const text = textOf(markup)
    for (const words of ['Measured from 2 places: Frankfurt and Amsterdam.', 'It is there', 'The last 90 days', 'Promised for each month: 99.9%', 'December 2026 99.96% Not a whole month', '1 break, away for 14 minutes. Not counted: 2 hours of planned work.', 'November 2026 99.8% Promise not kept', 'Not counted: 2 minutes while its size changed and 1 day in which it was stopped.', 'October 2026 100% Promise kept No break.', 'A new version of the database', 'Days and months are those of UTC.']) expect(text, words).toContain(words)
    expect(markup).toContain(`href="/api/v1/orgs/${IDS.acme}/studio/hosted/state/months/2026-11"`)
    expect(markup).toContain(UPTIME_GUIDE_URL)
    expect([...markup.matchAll(/data-day="/g)]).toHaveLength(90)
    // somebody who may not see the address does not hear that there is one
    expect(page({ ...WATCH, told: null })).not.toContain('data-hosted-told')
  })

  test('nothing there yet, no Runtime at all, and what could not be read', () => {
    const text = textOf(page(NEW))
    expect(text).toContain('It is measured from the day on which it works for the first time.')
    expect(textOf(page(null, { code: 'not_found', status: 404 }))).toContain('Nexgile runs no Runtime for this organisation yet')
    expect(textOf(page(null, { code: 'network' }))).toMatch(/Try again/i)
    expect(textOf(page(WATCH, { code: 'network' }))).toMatch(/Try again.*December 2026/i)
    expect(textOf(page(null))).toContain('Reading the state')
  })

  test('it looks again soon while it is away or somebody waits for a yes', () => {
    expect([watchAgainAfter(null), watchAgainAfter(WATCH), watchAgainAfter({ now: 'down', doors: [] }), watchAgainAfter({ now: 'up', doors: [{ ...DOOR, state: 'asked' }] })]).toEqual([30_000, 30_000, 5_000, 5_000])
  })
})

describe('the own address', () => {
  const card = (told: StudioHostedWatch['told'], mayChange = true) => html(<ToldCard client={client} orgId={IDS.acme} watch={{ ...WATCH, told }} mayChange={mayChange} onWatch={nothing} />)
  test('what hears of a break, whether the last message was taken, and a test', () => {
    const markup = card(WATCH.told)
    expect(textOf(markup)).toMatch(/oncall@acme\.test .*https:\/\/hooks\.acme\.example\/nexgile Took the last message on /)
    expect(actions(markup)).toEqual(['told', 'tryTold'])
    expect(actions(card(WATCH.told, false))).toEqual([])
    expect(actions(card(NEW.told))).toEqual(['told'])
    expect(textOf(card({ ...WATCH.told!, last: { at: '2026-12-12T09:16:00.000Z', problem: 'it answered 500', isWaiting: true } }))).toContain('it answered 500. It is tried again.')
    expect(card(null)).toBe('')
  })

  test('the form takes what the service takes', () => {
    const wrong = ['http//x', 'ftp://a.example', 'https://a:b@c.example', 'https://a.example/#x']
    expect(checkTold({ email: '', url: '' })).toEqual({})
    expect(checkTold({ email: 'oncall@acme.test', url: 'https://hooks.acme.example/x?y=1' })).toEqual({})
    expect(Object.keys(checkTold({ email: 'oncall', url: wrong[0]! }))).toEqual(['email', 'url'])
    for (const url of wrong) {
      expect(checkTold({ email: '', url }).url, url).toBeDefined()
      expect(StudioHostedSetTold.safeParse({ was: null, email: null, url }).success, url).toBe(false)
    }
  })
})

describe('for the people of Nexgile', () => {
  test('a break gets both texts', () => {
    expect(checkExplained({ why: 'a', done: 'b' })).toEqual({})
    expect(Object.keys(checkExplained({ why: ' ', done: '' }))).toEqual(['why', 'done'])
  })

  test('work is announced 72 hours before, and takes a day at most', () => {
    const now = new Date('2027-01-01T10:00').getTime()
    const good = { region: 'eu', from: '2027-01-04T10:00', until: '2027-01-05T10:00', note: 'A new version' }
    expect(checkAnnounced(good, now)).toEqual({})
    expect(Object.keys(checkAnnounced({ ...good, from: '2027-01-04T09:59', until: '2027-01-05T10:01', note: ' ' }, now))).toEqual(['from', 'until', 'note'])
    expect(Object.keys(checkAnnounced({ ...good, from: '', until: '' }, now))).toEqual(['from', 'until'])
    expect(Object.keys(checkAnnounced({ ...good, until: good.from }, now))).toEqual(['until'])
  })

  test('from a list of runs or conversations each one can be opened, and a text that was cut opens nothing', () => {
    expect(entriesIn('runs', JSON.stringify({ runs: [{ id: 'run-1', agent: 'refunds', state: 'done', cost: 1 }, { id: 7 }, null] }))).toEqual([{ id: 'run-1', about: 'refunds · done' }])
    expect(entriesIn('conversations', '{"conversations":[{"id":"c1"}]}')).toEqual([{ id: 'c1', about: '' }])
    expect([entriesIn('runs', '{"runs":[{"id"'), entriesIn('runs', '{"runs":{}}'), entriesIn('log', '{"runs":[{"id":"x"}]}')]).toEqual([[], [], []])
  })

  test('each refusal has a sentence of its own', () => {
    const said = ['is_there', 'not_ready', 'no_address', 'ended', 'no_answer', 'closed', 'no_texts', 'no_area', 'not_found', 'has_begun', 'changed'].map((reason) => watchProblem({ code: 'conflict', status: 409, details: { reason } }).key)
    for (const key of [...said, watchProblem({ code: 'limit_reached', status: 422 }).key]) expect(i18n.exists(key), key).toBe(true)
    expect(new Set(said).size).toBe(said.length)
    expect(said.at(-1)).toBe('studio.hosted.refused.changed')
  })
})
