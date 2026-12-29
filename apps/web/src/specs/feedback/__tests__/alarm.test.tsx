/**
 * An alarm from production (BTN-4), with the real English strings: how often it came and when last, after which merge it began, the
 * line of the last hour and the same as a table, what is shown only when it is there, "Many alarms at once", and when it becomes
 * Done by itself. Words of the customer's monitoring never become markup.
 */
import { describe, expect, test } from 'bun:test'
import type { AlarmMerge, FeedbackItem } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { alarmLine, closesItself, comesWords, hourPoints, inLastHour, mergedBefore } from '../alarm-model'
import { FeedbackInboxView } from '../FeedbackInboxPage'
import { FeedbackItemView } from '../FeedbackItemPage'
import { NO_FILTERS } from '../model'
import { alarmItem, alarmOf, item, summary, theme, uuid } from './fixtures'

const NOW = Date.parse('2026-12-02T12:00:00.000Z')
const SCRIPT = '<script>alert(1)</script><img src=x onerror=alert(2)>'
const noop = () => {}
const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString()
const merge = (o: Partial<AlarmMerge> = {}): AlarmMerge => ({ repository: 'acme/shop', number: 219, title: 'Shorter timeouts for the bank', url: 'https://github.example/acme/shop/pull/219', mergedAt: '2026-12-02T09:36:00.000Z', minutesBefore: 12, ...o })

describe('the words', () => {
  test('once: when; more often: the number and when last; under 45 seconds: just now; far ago: the day', () => {
    const words = (times: number, seconds: number) => comesWords({ times, lastAt: ago(seconds) }, NOW, 'en', t)
    expect([words(1, 720), words(38, 120), words(38, 44), words(2, 45), words(1, 5), words(1_200, 3 * 86_400)]).toEqual(['12 minutes ago', '38 times, last 2 minutes ago', '38 times, last just now', '2 times, last 1 minute ago', 'now', '1,200 times, last 3 days ago'])
  })

  test('a line of a list says that it is over; a clock that is behind says no time of tomorrow', () => {
    const line = (state: 'firing' | 'resolved', seconds = 120) => alarmLine({ times: 38, lastAt: ago(seconds), alarm: { state, lastHour: [] } }, NOW, 'en', t)
    expect([line('firing'), line('resolved'), line('firing', -20)]).toEqual(['Alarm from production, 38 times, last 2 minutes ago', 'Alarm from production, over, 38 times, last 2 minutes ago', 'Alarm from production, 38 times, last just now'])
    expect(alarmLine({ times: 2, lastAt: ago(60), alarm: null }, NOW, 'en', t)).toBe('Alarm from production, 2 times, last 1 minute ago')
  })

  test('after which merge it began: at once, minutes, and hours from two on', () => {
    const words = (minutesBefore: number) => {
      const { key, values } = mergedBefore({ number: 219, minutesBefore })
      return en(key, values)
    }
    expect([0, 1, 12, 119, 120, 1_439].map(words)).toEqual([
      'Began right after pull request 219 was merged',
      'Began 1 minute after pull request 219 was merged',
      'Began 12 minutes after pull request 219 was merged',
      'Began 119 minutes after pull request 219 was merged',
      'Began 2 hours after pull request 219 was merged',
      'Began 24 hours after pull request 219 was merged',
    ])
  })

  test('it becomes Done by itself only while it goes on and nobody worked on it', () => {
    expect(closesItself(alarmItem(1))).toBe(true)
    const others: FeedbackItem[] = [
      item(1),
      alarmItem(1, {}, { state: 'resolved' }),
      alarmItem(1, {}, { many: { alarms: [], more: 0 } }),
      alarmItem(1, { status: 'triaged' }),
      alarmItem(1, { theme: { id: theme(1).id, key: 'THM-1', title: 'Theme 1' } }),
      alarmItem(1, { quotes: [{ id: uuid('9000', 1) }] as never }),
      alarmItem(1, { links: [{ id: uuid('9000', 1) }] as never }),
    ]
    expect(others.map(closesItself)).toEqual(others.map(() => false))
  })
})

describe('the line of the last hour', () => {
  test('twelve points from the left to the right edge, the highest at the top, nothing at the bottom, all inside', () => {
    const points = hourPoints([0, 0, 0, 0, 0, 0, 0, 0, 0, 20, 10, 5], 56, 14, 1.5)
    expect(points).toHaveLength(12)
    expect(points[0]).toEqual({ x: 1.5, y: 12.5 })
    expect(points[9]!.y).toBe(1.5)
    expect(points[10]!.y).toBe(7)
    expect(points.at(-1)!.x).toBe(54.5)
    expect(points.every((p, i) => i === 0 || p.x > points[i - 1]!.x)).toBe(true)
  })

  test('an hour with nothing in it is a line at the bottom, and no number that is none', () => {
    expect(hourPoints(Array(12).fill(0), 56, 14, 1.5).every((p) => p.y === 12.5 && Number.isFinite(p.x))).toBe(true)
    expect(hourPoints([3], 56, 14, 1.5)).toEqual([{ x: 1.5, y: 1.5 }])
    expect([inLastHour([]), inLastHour([1, 2, 3])]).toEqual([0, 6])
  })
})

const page = (shown: FeedbackItem, o: { canTriage?: boolean } = {}) => render(<FeedbackItemView orgSlug="acme" projectKey="SHOP" item={shown} themes={[]} canTriage={o.canTriage ?? true} now={NOW} onStatus={noop} onTheme={noop} onDuplicate={noop} onRemoveLink={noop} />)
const part = (markup: string) => /<section[^>]*data-feedback-section="alarm".*?<\/section>/s.exec(markup)?.[0] ?? ''
const facts = (markup: string) => [...markup.matchAll(/data-alarm-fact="(\w+)"/g)].map((m) => m[1])

describe('the page of the item', () => {
  test('goes on, how often and when last, the line with its table, what was merged before, and its facts; before the words of the tool', () => {
    const markup = page(alarmItem(1, { lastAt: ago(120) }, { merges: [merge(), merge({ number: 217, minutesBefore: 300, title: '', url: null })], parts: [{ name: 'Payment service' }, { name: 'Payment service (old)' }] }))
    const text = textOf(part(markup)).replace(/\s+/g, ' ')
    expect(markup.indexOf('data-feedback-section="alarm"')).toBeLessThan(markup.indexOf('Body of item 1'))
    expect(markup).toContain('lucide-siren')
    expect(markup).toMatch(/data-alarm-state="firing">Goes on</)
    expect(text).toContain('38 times, last 2 minutes ago')
    expect(text).toContain('38 times in the last hour')
    expect(text).toContain('Began 12 minutes after pull request 219 was merged Shorter timeouts for the bank, acme/shop')
    expect(text).toContain('Began 5 hours after pull request 217 was merged acme/shop')
    expect(text).toContain('This says when, not why.')
    expect(markup).toContain('href="https://github.example/acme/shop/pull/219" target="_blank" rel="noreferrer noopener nofollow"')
    expect(text).toContain('In the design Payment service and Payment service (old)')
    expect(facts(markup)).toEqual(['service', 'parts', 'environment', 'severity', 'tool'])
    expect(text).toContain('Open in Prometheus Alertmanager')
    expect(text).toContain('Once it is over, this item becomes Done by itself, as long as nobody worked on it.')
    expect(textOf(markup)).toContain('Sent by Prometheus Alertmanager')
    // not said twice, and in other words
    expect(textOf(markup)).not.toContain('The same words came')
  })

  test('the picture is hidden from a screen reader, which gets each five minutes as a row', () => {
    const markup = part(page(alarmItem(1)))
    const table = textOf(/<table.*<\/table>/s.exec(markup)![0]).replace(/\s+/g, ' ')
    expect(table).toContain('How often it came in the last hour When How often 60 to 55 minutes ago 0')
    expect(table).toContain('15 to 10 minutes ago 20 10 to 5 minutes ago 12 In the last 5 minutes 6')
    expect(markup.match(/data-alarm-hour-part/g)).toHaveLength(12)
    expect(markup.indexOf('aria-hidden="true"', markup.indexOf('<figure'))).toBeLessThan(markup.indexOf('data-alarm-hour-part'))
  })

  test('only what is there: no line without an alarm in the hour, no fact without a value, no link, one that came once', () => {
    const markup = part(page(alarmItem(1, { times: 1, lastAt: ago(7_200) }, { tool: 'own', service: null, environment: null, severity: null, link: null, lastHour: Array(12).fill(0) })))
    const text = textOf(markup).replace(/\s+/g, ' ')
    expect(text).toContain('Came once, 2 hours ago')
    expect(facts(markup)).toEqual(['tool'])
    expect(text).toContain('Sent by Your monitoring')
    for (const none of ['<figure', 'data-alarm-link', 'data-alarm-merge', 'data-alarm-no-merge', 'data-alarm-follows', 'data-alarm-text', 'data-alarm-many', 'NaN', 'null', 'undefined']) expect(markup).not.toContain(none)
  })

  test('merges: nobody could look says nothing, looked and found none says so, and only for a service that is known', () => {
    const says = (o: Parameters<typeof alarmOf>[0]) => part(page(alarmItem(1, {}, o))).includes('data-alarm-no-merge')
    expect([says({ merges: null }), says({ merges: [] }), says({ merges: [], service: null })]).toEqual([false, true, false])
    expect(textOf(part(page(alarmItem(1, {}, { merges: [] }))))).toContain('Nothing that touches payment-service was merged in the 24 hours before.')
  })

  test('over: since when, no word about closing, its newest words, and the item it was before', () => {
    const markup = part(page(alarmItem(1, { status: 'done' }, { state: 'resolved', resolvedAt: '2026-12-02T11:00:00.000Z', text: 'Now 900 ms', follows: { id: uuid('fb00', 12), key: 'FB-12' } })))
    const text = textOf(markup).replace(/\s+/g, ' ')
    expect(markup).toMatch(/data-alarm-state="resolved">Over</)
    expect(text).toMatch(/Began on .+, over since .+\./)
    expect(text).toContain('What it says now Now 900 ms')
    expect(text).toContain('The same alarm was here before: FB-12')
    expect(markup).toContain('href="/o/acme/specs/SHOP/feedback/FB-12"')
    expect(markup).not.toContain('data-alarm-closes')
  })

  test('many alarms at once: what came, each with its number, and how many more', () => {
    const alarms = [{ title: 'Disk is full', state: 'firing' as const, times: 4, lastAt: ago(60) }, { title: SCRIPT, state: 'resolved' as const, times: 1, lastAt: ago(3_600) }]
    const markup = part(page(alarmItem(1, { title: 'Many alarms at once' }, { many: { alarms, more: 1_200 } })))
    const text = textOf(markup).replace(/\s+/g, ' ')
    expect(text).toContain('What came Disk is full 4 times, last 1 minute ago')
    expect(text).toContain('over, 1 hour ago')
    expect(text).toContain('and 1,200 more')
    expect(markup).toContain('data-alarm-many="1202"')
    expect(facts(markup)).toEqual([])
    expect(markup).not.toContain('data-alarm-closes')
    expect(markup).not.toContain('<script>')
  })

  test('words of the monitoring never become markup, and an item that is no alarm has no such part', () => {
    const markup = page(alarmItem(1, { title: SCRIPT, body: SCRIPT }, { service: SCRIPT, environment: SCRIPT, severity: SCRIPT, text: SCRIPT, merges: [merge({ title: SCRIPT, repository: SCRIPT })], parts: [{ name: SCRIPT }] }))
    expect(markup).not.toContain('<script>')
    expect(markup).not.toContain('<img')
    expect(part(page(item(1)))).toBe('')
  })
})

test('the list of all feedback: the way, the number, and when last in the words of an alarm; people see "the same words" as before', () => {
  const list = render(
    <FeedbackInboxView orgSlug="acme" projectKey="SHOP" onResultRead={noop} filters={NO_FILTERS} themes={[]} list={{ status: 'ready', items: [summary(1, { source: 'alarm', times: 38, lastAt: ago(120), alarm: { state: 'firing', lastHour: Array(12).fill(0) } }), summary(2, { times: 2, lastAt: ago(120) })], next: null, problem: null, more: false }} canSend canTriage selected={new Set()} now={NOW} onFilters={noop} onMore={noop} onRetry={noop} onToggle={noop} onToggleAll={noop} onBulk={noop} onNewFeedback={noop} onSuggest={noop} />,
  )
  expect(textOf(list)).toContain('Alarm from production')
  expect(list).toContain('title="38 times, last 2 minutes ago" data-feedback-times="38"')
  expect(list).toContain('title="The same words came 2 times, last 2 minutes ago." data-feedback-times="2"')
})
