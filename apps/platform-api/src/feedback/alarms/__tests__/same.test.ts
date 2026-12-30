/**
 * Which two alarms are the same one (BTN-4): 22 pairs of different alarms, none of which may be joined, and pairs that are one
 * alarm with other numbers, times or words.
 */
import { describe, expect, test } from 'bun:test'
import type { AlarmTool, OwnAlarm } from '@nexgile/platform-client'
import { readAlarms } from '../read.ts'
import { sameAlarm, withoutNumbers } from '../same.ts'
import { example } from './examples.ts'

const marks = (body: unknown): string[] => {
  const read = readAlarms(body)
  if (!read.ok) throw new Error(read.problem)
  return read.alarms.map((a) => sameAlarm(read.tool, a))
}
const mark = (body: unknown): string => {
  const all = marks(body)
  expect(all).toHaveLength(1)
  return all[0]!
}
const own = (a: OwnAlarm | string): string => mark(typeof a === 'string' ? { name: a } : a)
const alert = (labels: Record<string, string>, tool: AlarmTool = 'alertmanager', fingerprint?: string) => ({ ...(tool === 'grafana' ? { state: 'alerting' } : {}), alerts: [{ status: 'firing', labels, fingerprint }] })
const datadog = (title: string, more: object = {}) => ({ event_type: 'metric_alert_monitor', title, org: { id: '1', name: 'Shop' }, ...more })
const pagerduty = (title: string, service: string, incident_key = 'd3640fbd41094207a1c11e58e46b1662') => ({ event: { id: 'e', event_type: 'incident.triggered', resource_type: 'incident', data: { title, incident_key, service: { summary: service } } } }) // gitleaks:allow: a test value, not a secret (OPS-05)
const sentry = (issue_id: string, title: string) => ({ action: 'triggered', data: { event: { issue_id, title, url: 'https://sentry.io/api/0/projects/shop/web/events/1/' } } })

const DIFFERENT: Array<[why: string, one: unknown, other: unknown]> = [
  ['another service', { name: 'High latency', service: 'orders' }, { name: 'High latency', service: 'invoices' }],
  ['another environment', { name: 'High latency', service: 'orders', environment: 'staging' }, { name: 'High latency', service: 'orders', environment: 'production' }],
  ['another name', { name: 'PaymentTimeouts', service: 'pay' }, { name: 'PaymentErrors', service: 'pay' }],
  ['another kind', { name: 'Queue', service: 'pay', kind: 'length' }, { name: 'Queue', service: 'pay', kind: 'age' }],
  ['two servers', { name: 'web-01 is down' }, { name: 'web-02 is down' }],
  ['two addresses', { name: '10.0.3.17 does not answer' }, { name: '10.0.3.18 does not answer' }],
  ['two status codes', { name: 'HTTP 502 on checkout' }, { name: 'HTTP 504 on checkout' }],
  ['two status codes before their noun', { name: '502 errors in 5 minutes' }, { name: '504 errors in 5 minutes' }],
  ['two shards', { name: 'Shard 3 is behind by 40 s' }, { name: 'Shard 4 is behind by 40 s' }],
  ['two ports', { name: 'Port 5432 closed' }, { name: 'Port 6379 closed' }],
  ['two regions', { name: 'eu-west-1: no capacity' }, { name: 'eu-west-2: no capacity' }],
  ['two versions', { name: 'Crash in 2.4.1' }, { name: 'Crash in 2.5.0' }],
  ['the same tool\'s marks of two series', alert({ alertname: 'DiskFull' }, 'alertmanager', 'c6eadffa33fcdf37'), alert({ alertname: 'DiskFull' }, 'alertmanager', '1a2b3c4d5e6f7081')],
  ['two rules of Grafana', alert({ alertname: 'A' }, 'grafana', '57c6d9296de2ad39'), alert({ alertname: 'A' }, 'grafana', '57c6d9296de2ad3a')],
  ['two issues of Sentry with the same title', sentry('1170820242', 'TypeError: x'), sentry('1170820243', 'TypeError: x')],
  ['one monitor of Datadog for two hosts', datadog('Disk is full', { alert_id: '91', alert_scope: 'host:web-01' }), datadog('Disk is full', { alert_id: '91', alert_scope: 'host:web-02' })],
  ['two groups in Datadog\'s title alone', datadog('[Triggered on {host:web-01}] Disk is full'), datadog('[Triggered on {host:web-02}] Disk is full')],
  ['the same incident title of two services in PagerDuty', pagerduty('High latency', 'Orders'), pagerduty('High latency', 'Invoices')],
  ['two keys somebody chose in PagerDuty', pagerduty('Backup failed', 'Backups', 'backup/orders'), pagerduty('Backup failed', 'Backups', 'backup/invoices')],
  ['two things with a number for a name', { name: 'Probe 7' }, { name: 'Probe 8' }],
  ['two things, and what is wrong with them', { name: 'Fridge 12: too warm' }, { name: 'Fridge 13: too warm' }],
  ['without a name, by their labels', alert({ team: 'billing', region: 'eu' }), alert({ team: 'billing', region: 'us' })],
]

describe('different alarms', () => {
  test('there are at least 20 pairs, and none is joined', () => {
    expect(DIFFERENT.length).toBeGreaterThanOrEqual(20)
    expect(DIFFERENT.filter(([, one, other]) => mark(one) === mark(other)).map(([why]) => why)).toEqual([])
  })
  test('the same words from two tools are two alarms', () => {
    const labels = { alertname: 'HighLatency', service: 'orders' }
    expect(new Set([mark(alert(labels)), mark(alert(labels, 'grafana')), own({ name: 'HighLatency', service: 'orders' })]).size).toBe(3)
  })
})

describe('the same alarm', () => {
  test.each<[string, OwnAlarm | string, OwnAlarm | string]>([
    ['other counts and times', 'Payment service: 38 timeouts in 10 minutes', 'Payment service: 1,052 timeouts in 25 min'],
    ['other percentages', 'Disk 91 % full on web-01', 'Disk 97.5% full on web-01'],
    ['another day', 'Backup of 2026-12-27 failed at 02:00:13 UTC', 'Backup of 2026-12-28 failed at 02:00:41 UTC'],
    ['a day written out', 'No export on Dec 27, 2026', 'No export on Dec 28, 2026'],
    ['another run and another request', 'Job 48213 failed (request 4f3a9c0d1e2b7788)', 'Job 48301 failed (request 0b7d2c55e19af3aa)'],
    ['an id of another order', 'Order 8f14e45f-ceea-467f-9f1a-3d1c2b4a5e6f is stuck', 'Order 1679091c-5a88-4faf-afb5-e6087eb1b2dc is stuck'],
    ['capitals, spaces and signs', '  High-Error rate!! ', 'high-error   Rate'],
    ['a severity and words that changed', { name: 'PaymentTimeouts', title: '38 timeouts', severity: 'warning', text: 'a' }, { name: 'PaymentTimeouts', title: '52 timeouts', severity: 'critical', text: 'b', labels: { pod: 'x' } }],
    ['a mark of its own', { name: 'A', same: 'payments/timeouts' }, { name: 'B', service: 'other', same: 'payments/timeouts' }],
    ['a count of more than one at the end', 'Failed payments 38', 'Failed payments 52'],
    ['a quantity at the end', 'Queue length 250', 'Queue length 310'],
    ['a limit at the end', 'Load above 14', 'Load above 15'],
    ['a count behind a colon', 'Order backlog: 38', 'Order backlog: 41'],
    ['numbers alone', '38', '38'],
  ])('%s', (_why, one, other) => {
    expect(own(one)).toBe(own(other))
  })
  test('of each tool: the alarm and its end, whatever else changed', () => {
    expect(mark(example('alertmanager-1-firing'))).toBe(mark(example('alertmanager-2-resolved')))
    expect(mark(example('datadog-2-more-variables'))).toBe(mark(example('datadog-3-recovered')))
    expect(mark(example('pagerduty-1-triggered'))).toBe(mark(example('pagerduty-2-resolved')))
    const [grafana, metric, issue] = [example('grafana-1-firing'), example('sentry-2-metric-alert-resolved'), example('sentry-3-new-issue')]
    expect(mark({ ...grafana, status: 'resolved', alerts: (grafana.alerts as object[]).map((a) => ({ ...a, status: 'resolved', values: { B: 0 } })) })).toBe(mark(grafana))
    expect(mark({ ...metric, action: 'critical' })).toBe(mark(metric))
    expect(mark({ ...issue, action: 'resolved' })).toBe(mark(issue))
    // the older versions and forms without a mark of the sender's
    const old = example('grafana-3-older-version')
    expect(mark({ ...old, state: 'ok', message: '', evalMatches: [] })).toBe(mark(old))
    expect(mark(datadog('[Triggered on {queue:invoices}] 40 jobs wait'))).toBe(mark(datadog('[Recovered on {queue:invoices}] 2 jobs wait')))
  })
  test('an incident of PagerDuty with a key it made up is known by its words, so the next one is the same alarm', () => {
    for (const key of ['d3640fbd41094207a1c11e58e46b1662', '5ac64822-4adc-4fda-ade0-410becf0de4f', '01BU5ZQG6RSDW0V0P3H2T1T0CC', '2126']) expect(mark(pagerduty('38 card payments failed', 'Payments', key))).toBe(mark(pagerduty('51 card payments failed', 'Payments')))
  })
  test('the order of the labels of a nameless one does not matter', () => {
    expect(mark(alert({ a: 'x', b: 'y' }))).toBe(mark(alert({ b: 'y', a: 'x' })))
  })
})

test.each([
  ['p99 latency 2400ms > 500 ms', 'p99 latency'],
  ['2/3 replicas ready', 'replicas ready'],
  ['CPU 3 at 97.4 %', 'cpu 3 at'],
  ['worker 3 stuck', 'worker 3 stuck'],
  ['400 orders waiting', 'orders waiting'],
  ['Probe #7', 'probe 7'],
  ['Bus 7 is late', 'bus 7 is late'],
  ['Robot arm 4 - no signal', 'robot arm 4 no signal'],
  ['Checkout 4821', 'checkout'],
  ['Checkout 38 ms', 'checkout'],
  ['Card 38 times refused', 'card times refused'],
  ['5xx rate', '5xx rate'],
  ['/dev/sda1 is full', 'dev/sda1 is full'],
  ['Speicher zu 91 % voll', 'speicher zu voll'],
  ['支付超时 38 次', '支付超时 次'],
])('%p without its numbers is %p', (text, is) => {
  expect(withoutNumbers(text)).toBe(is)
})
