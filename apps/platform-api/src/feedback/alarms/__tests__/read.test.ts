/**
 * The forms of alarms (BTN-4): the stored examples of the five tools and of our own form, each understood without a setting, and
 * what is no alarm. Which two alarms are the same is in same.test.ts, what is hidden in hide.test.ts.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import type { AlarmTool } from '@nexgile/platform-client'
import { NOT_UNDERSTOOD, readAlarms, timeOf, type Alarm } from '../read.ts'
import { NAMELESS, wordsOf } from '../words.ts'
import { example, EXAMPLES } from './examples.ts'

const alarmsOf = (body: unknown): { tool: AlarmTool; alarms: Alarm[] } => {
  const read = readAlarms(body)
  if (!read.ok) throw new Error(read.problem)
  return read
}
const one = (body: unknown): Alarm => {
  const { alarms } = alarmsOf(body)
  expect(alarms).toHaveLength(1)
  return alarms[0]!
}

/** Each stored example: the tool, and of each alarm its state, title, service, environment, severity, begin (UTC) and end. */
type Expected = [state: Alarm['state'], title: string, service: string | null, environment: string | null, severity: string | null, began: string | null, ended: string | null]
const UNDERSTOOD: Record<string, [AlarmTool, ...Expected[]]> = {
  'alertmanager-1-firing': ['alertmanager', ['firing', 'Payment service: 38 timeouts in 10 minutes', 'Payment service', 'production', 'critical', '2026-12-28T09:48:12.114Z', null]],
  'alertmanager-2-resolved': ['alertmanager', ['resolved', 'Payment service: 0 timeouts in 10 minutes', 'Payment service', 'production', 'critical', '2026-12-28T09:48:12.114Z', '2026-12-28T10:21:12.114Z']],
  'alertmanager-3-three-in-one-call': [
    'alertmanager',
    ['firing', 'warehouse: Disk 91 % full on web-01', 'warehouse', 'production', 'warning', '2026-12-28T09:02:00.000Z', null],
    ['firing', 'warehouse: Disk 93 % full on web-02', 'warehouse', 'production', 'warning', '2026-12-28T09:02:00.000Z', null],
    ['resolved', 'warehouse: Disk 72 % full on web-03', 'warehouse', 'production', 'warning', '2026-12-28T09:02:00.000Z', '2026-12-28T09:40:00.000Z'],
  ],
  'grafana-1-firing': ['grafana', ['firing', '4.2 % of orders end with HTTP 502', 'orders', 'production', 'critical', '2026-12-28T09:31:20.000Z', null]],
  'grafana-2-no-words-of-its-own': ['grafana', ['firing', 'invoices: Queue too long', 'invoices', null, null, '2026-12-28T09:00:00.000Z', null]],
  'grafana-3-older-version': ['grafana', ['firing', 'Slow sign-in', 'sign-in', null, null, null, null]],
  'sentry-1-issue-alert': ['sentry', ['firing', "storefront: TypeError: Cannot read properties of undefined (reading 'amount')", 'storefront', 'production', 'error', '2026-12-28T09:50:41.482Z', null]],
  'sentry-2-metric-alert-resolved': ['sentry', ['resolved', 'Resolved: Too many failed sign-ins', 'sign-in', 'production', null, '2026-12-28T09:54:00.000Z', '2026-12-28T10:30:00.000Z']],
  'sentry-3-new-issue': ['sentry', ['firing', 'Invoices: MemoryError: out of memory', 'Invoices', null, 'fatal', '2026-12-28T09:58:02.000Z', null]],
  'datadog-1-usual-form': ['datadog', ['firing', 'Queue of the invoices is long', null, 'production', null, '2026-12-28T09:52:10.000Z', null]],
  'datadog-2-more-variables': ['datadog', ['firing', 'Search answers slowly', 'search', 'production', 'P2', '2026-12-28T09:55:00.000Z', null]],
  'datadog-3-recovered': ['datadog', ['resolved', 'Search answers slowly', 'search', 'production', 'P2', '2026-12-28T10:25:00.000Z', '2026-12-28T10:25:00.000Z']],
  'pagerduty-1-triggered': ['pagerduty', ['firing', 'Payment service: Card payments fail for 12 % of customers', 'Payment service', null, 'P1', '2026-12-28T09:47:59.000Z', null]],
  'pagerduty-2-resolved': ['pagerduty', ['resolved', 'Payment service: Card payments fail for 12 % of customers', 'Payment service', null, 'P1', '2026-12-28T09:47:59.000Z', '2026-12-28T10:30:09.501Z']],
  'pagerduty-3-key-of-its-own': ['pagerduty', ['firing', 'Backups: Nightly backup did not finish', 'Backups', null, 'low', '2026-12-28T09:47:59.000Z', null]],
  'own-1': ['own', ['firing', 'Payment service: 38 timeouts in 10 minutes', 'Payment service', 'production', 'critical', '2026-12-28T09:48:00.000Z', null]],
  'own-2-list': ['own', ['firing', 'Reports: NightlyExport', 'Reports', null, null, null, null], ['resolved', 'Reports: NightlyExport', 'Reports', null, null, null, null]],
}

describe('the stored examples', () => {
  test('three of each tool, and every file is in the table', () => {
    const files = readdirSync(EXAMPLES).map((f) => f.replace(/\.json$/, '')).sort()
    expect(files).toEqual(Object.keys(UNDERSTOOD).sort())
    for (const tool of ['alertmanager', 'grafana', 'sentry', 'datadog', 'pagerduty']) expect(files.filter((f) => f.startsWith(`${tool}-`))).toHaveLength(3)
  })
  test.each(Object.entries(UNDERSTOOD))('%s', (name, [tool, ...expected]) => {
    const read = alarmsOf(example(name))
    expect(read.tool).toBe(tool)
    expect(
      read.alarms.map((a): Expected => {
        const w = wordsOf(a)
        return [a.state, w.title, w.service, w.environment, w.severity, a.beganAt?.toISOString() ?? null, a.endedAt?.toISOString() ?? null]
      }),
    ).toEqual(expected)
  })
})

describe('what a tool says besides', () => {
  test('Alertmanager: a group that is over names every alarm of it; without alerts there is none', () => {
    const three = example('alertmanager-3-three-in-one-call')
    expect(alarmsOf({ ...three, alerts: (three.alerts as object[]).map((a) => ({ ...a, status: undefined })), status: 'resolved' }).alarms.map((a) => a.state)).toEqual(['resolved', 'resolved', 'resolved'])
    expect(alarmsOf({ ...three, alerts: [] }).alarms).toEqual([])
  })
  test('Grafana: its numbers stand in the text of a rule without words of its own', () => {
    expect(wordsOf(one(example('grafana-2-no-words-of-its-own'))).body).toBe('Values: A 18234.5\n\nalarm: Queue too long\nservice: invoices\nteam: billing'.replace('alarm: Queue too long\n', ''))
  })
  test('Grafana, older version: ok is over; paused and waiting say nothing', () => {
    const old = example('grafana-3-older-version')
    expect(one({ ...old, state: 'ok' }).state).toBe('resolved')
    for (const state of ['paused', 'pending']) expect(alarmsOf({ ...old, state }).alarms).toEqual([])
  })
  test('Sentry: critical and warning fire, resolved is over; somebody who takes an issue, a comment and an installation are no alarm', () => {
    const metric = example('sentry-2-metric-alert-resolved')
    for (const action of ['critical', 'warning']) expect(one({ ...metric, action }).state).toBe('firing')
    const issue = example('sentry-3-new-issue')
    expect(one({ ...issue, action: 'unresolved' }).state).toBe('firing')
    expect(one({ ...issue, action: 'resolved' }).state).toBe('resolved')
    for (const action of ['assigned', 'archived', 'ignored']) expect(alarmsOf({ ...issue, action }).alarms).toEqual([])
    expect(alarmsOf({ action: 'created', data: { installation: { uuid: 'a' } }, installation: { uuid: 'a' } }).alarms).toEqual([])
    expect(alarmsOf({ action: 'created', data: { comment_id: 1, issue_id: 2 }, installation: { uuid: 'a' } }).alarms).toEqual([])
  })
  test('Sentry, the older WebHooks plugin; an event says nothing about its person', () => {
    const a = one({ id: '27379932', project: 'shop', project_name: 'Shop', project_slug: 'shop', culprit: 'cart.total', level: 'error', logger: null, message: 'ValueError: no price', url: 'https://sentry.io/organizations/shop/issues/27379932/', triggering_rules: [], event: { event_id: 'aa', title: 'ValueError: no price', tags: [['user', 'email:ada@acme-corp.com'], ['server_name', 'web-1']] } })
    expect(wordsOf(a)).toMatchObject({ title: 'Shop: ValueError: no price', service: 'Shop', severity: 'error', link: 'https://sentry.io/organizations/shop/issues/27379932/' })
    expect(a.ownId).toBe('issue:27379932')
    expect(a.labels).toEqual([['server_name', 'web-1']])
    expect(a.messageId).toBe('aa')
  })
  test.each([
    ['Triggered', 'firing'], ['Re-Triggered', 'firing'], ['Warn', 'firing'], ['No Data', 'firing'], ['Renotify', 'firing'], ['Recovered', 'resolved'],
  ] as const)('Datadog: %s is %s, by the variable and by the title alone', (transition, state) => {
    const more = example('datadog-2-more-variables')
    expect(one({ ...more, alert_transition: transition }).state).toBe(state)
    const plain = one({ ...example('datadog-1-usual-form'), title: `[P1] [${transition} on {queue:invoices}] Queue is long` })
    expect([plain.state, plain.name, plain.summary]).toEqual([state, 'Queue is long', 'Queue is long'])
  })
  test('Datadog: its own marks, pictures and the people it tells are not in the text; the id of the monitor in the place of the event\'s is no id of the message', () => {
    const usual = example('datadog-1-usual-form')
    expect(one({ ...usual, body: '%%%\nToo many jobs wait.\n\n[![Metric Graph](https://p.datadoghq.com/a.png)](https://app.datadoghq.com/m/1)\n\n@webhook-nexgile @ada@acme-corp.com\n%%%' }).text).toBe('Too many jobs wait.')
    const more = example('datadog-2-more-variables')
    expect(one(more).messageId).not.toBeNull()
    expect(one({ ...more, id: more.alert_id }).messageId).toBeNull()
  })
  test('PagerDuty: opened again fires; taken, passed on, a note, a try and an unknown event are no alarm', () => {
    const triggered = example('pagerduty-1-triggered') as { event: Record<string, unknown> }
    const as = (event_type: string) => ({ event: { ...triggered.event, event_type } })
    expect(one(as('incident.reopened')).state).toBe('firing')
    for (const type of ['incident.acknowledged', 'incident.escalated', 'incident.reassigned', 'incident.priority_updated', 'incident.annotated', 'service.updated']) expect(alarmsOf(as(type)).alarms).toEqual([])
    expect(alarmsOf({ event: { id: '1', event_type: 'pagey.ping', resource_type: 'pagey', occurred_at: '2026-12-28T10:00:00Z', agent: null, client: null, data: { message: 'Hello', type: 'ping' } } }).alarms).toEqual([])
    expect(one(triggered).ownId).toBeNull()
    expect(one(example('pagerduty-3-key-of-its-own')).ownId).toBe('key:backup/nightly')
  })
  test('which end belongs to which beginning, and when both were, only where the tool says it', () => {
    const order = (name: string) => [one(example(name)).run, one(example(name)).saidAt?.toISOString() ?? null]
    expect(['pagerduty-1-triggered', 'pagerduty-2-resolved', 'datadog-2-more-variables', 'datadog-3-recovered', 'sentry-2-metric-alert-resolved'].map(order)).toEqual([
      ['incident:PGR0VU2', '2026-12-28T09:48:00.123Z'],
      ['incident:PGR0VU2', '2026-12-28T10:30:09.501Z'],
      ['monitor:91827364|service:search', '2026-12-28T09:55:00.000Z'],
      ['monitor:91827364|service:search', '2026-12-28T10:25:00.000Z'],
      ['incident:24', '2026-12-28T10:30:00.000Z'],
    ])
    for (const name of ['alertmanager-1-firing', 'grafana-1-firing', 'grafana-3-older-version', 'sentry-1-issue-alert', 'sentry-3-new-issue', 'own-1']) expect([name, one(example(name)).run]).toEqual([name, null])
  })
})

describe('our own form', () => {
  test('one, a list, a list with a name; an empty list has none', () => {
    const a = { name: 'A' }
    expect(alarmsOf(a).alarms).toHaveLength(1)
    expect(alarmsOf([a, { text: 'B' }]).alarms).toHaveLength(2)
    expect(alarmsOf({ alarms: [a, a, a] }).alarms).toHaveLength(3)
    for (const none of [[], { alarms: [] }]) expect(alarmsOf(none).alarms).toEqual([])
  })
  test.each([['ok', 'resolved'], ['Resolved', 'resolved'], ['closed', 'resolved'], ['FIRING', 'firing'], ['alerting', 'firing'], [undefined, 'firing']] as const)('state %p is %s', (state, is) => {
    expect(one({ name: 'A', state }).state).toBe(is)
    expect(one({ name: 'A', status: state }).state).toBe(is)
  })
  test('a state it does not know is said in one sentence', () => {
    expect(readAlarms({ name: 'A', state: 'banana' })).toEqual({ ok: false, problem: 'The "state" of an alarm is "firing" or "resolved".' })
  })
  test('a text alone is called by its first line; a service, an environment and a severity may be labels', () => {
    expect(wordsOf(one({ text: '\n  The printer is on fire.\nThird floor.', labels: { service: 'Office', env: 'hq', priority: 2, ok: true, gone: null, odd: { a: 1 } } }))).toMatchObject({
      title: 'Office: The printer is on fire.', service: 'Office', environment: 'hq', severity: '2', body: 'The printer is on fire.\n\nThe printer is on fire.\nThird floor.\n\nservice: Office\nenvironment: hq\nseverity: 2\nok: true',
    })
  })
})

describe('odd alarms', () => {
  const alert = (over: Record<string, unknown>) => ({ ...example('alertmanager-1-firing'), alerts: [{ status: 'firing', labels: {}, annotations: {}, startsAt: '2026-12-28T09:00:00Z', ...over }] })
  test('without a name', () => {
    expect(wordsOf(one(alert({}))).title).toBe(NAMELESS)
    expect(wordsOf(one(alert({}))).body).toBe(NAMELESS)
    expect(wordsOf(one(alert({ labels: { service: 'Search' } }))).title).toBe('Search: alarm without a name')
    expect(wordsOf(one(alert({ labels: null, annotations: 'x', startsAt: 5 }))).title).toBe(NAMELESS)
  })
  test('with 200 labels: the first 30 are kept, and how many more there were', () => {
    const labels = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`label_${i}`, `value ${i}`]))
    const lines = wordsOf(one(alert({ labels: { alertname: 'Many', ...labels } }))).body.split('\n')
    expect(lines).toHaveLength(31)
    expect(lines.at(-1)).toBe('and 170 more labels')
    expect(lines[29]).toBe('label_29: value 29')
  })
  test('long words are cut, control characters and halves of characters go, right-to-left marks too', () => {
    const w = wordsOf(one({ name: `A${'\u0000'}B${'\u202E'}C\nD`, title: 'x'.repeat(5000), text: 'y'.repeat(50_000), service: 's'.repeat(900), severity: 'z'.repeat(300), labels: { a: 'b'.repeat(9000), ['k'.repeat(500)]: 'v' } }))
    expect([...w.title].length).toBe(200)
    expect([...w.body].length).toBeLessThanOrEqual(10_000)
    expect(w.name).toBe('A BC D')
    expect([...w.service!].length).toBe(200)
    expect([...w.severity!].length).toBe(40)
    expect(one({ name: 'half \ud83d of one' }).name).toBe('half \ufffd of one')
  })
  test.each([
    ['2026-12-28T11:02:00+02:00', '2026-12-28T09:02:00.000Z'],
    ['2026-12-28T09:02:00', '2026-12-28T09:02:00.000Z'],
    ['2026-12-28 09:02', '2026-12-28T09:02:00.000Z'],
    ['2026-12-27T20:02:00-13:00', '2026-12-28T09:02:00.000Z'],
    [1798448520, '2026-12-28T09:02:00.000Z'],
    [1798448520000, '2026-12-28T09:02:00.000Z'],
    ['1798448520000', '2026-12-28T09:02:00.000Z'],
    ['0001-01-01T00:00:00Z', null], ['', null], ['soon', null], [null, null], [Number.NaN, null], [-5, null], ['99999-01-01', null], [{}, null],
  ])('the time %p is %p', (value, is) => {
    expect(timeOf(value)?.toISOString() ?? null).toBe(is)
  })
})

describe('no alarm', () => {
  test.each([
    ['null', null], ['a word', 'alarm'], ['a number', 5], ['an empty object', {}], ['somebody else\'s message', { zen: 'Design for failure.', hook_id: 1 }],
    ['a list of words', ['a']], ['a list in a list', [[{ name: 'A' }]]], ['one good and one bad', [{ name: 'A' }, { foo: 1 }]], ['names that are no words', { name: {}, text: [] }], ['blanks', { name: '  ', text: '\n' }],
  ])('%s', (_what, body) => {
    expect(readAlarms(body)).toEqual({ ok: false, problem: NOT_UNDERSTOOD })
  })
})
