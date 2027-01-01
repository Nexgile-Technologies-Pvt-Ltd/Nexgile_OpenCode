/** What stands on the page of an incident (AUT-6): the causes with what speaks for and against each, the repair in every state, and what an agent copied from a log, which is never read as HTML. */
import { describe, expect, test } from 'bun:test'
import { INCIDENT_REPAIR_STATES, type Incident, type IncidentReport, type IncidentTime } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { Report } from '../Report'
import { TimeLine } from '../TimeLine'

setupI18n()
const id = (n: number) => `01890000-0000-7000-8000-${String(n).padStart(12, '0')}`
const AT = '2026-12-01T03:02:00.000Z'
const later = (minutes: number) => new Date(Date.parse(AT) + minutes * 60_000).toISOString()
const GRAFANA = { name: 'Grafana, checkout', url: 'https://grafana.example.test/d/1' }
const REPORT: IncidentReport = {
  title: 'Checkout answers 500 since 3:02', found: true, summary: 'Each request opens a connection to the database and never gives it back.', effect: '18 % of the orders fail.',
  causes: [
    { what: '#209 opens a connection for each request', kind: 'code', change: { name: '#209', url: 'https://git.example.test/shop/web/pull/209', at: later(-4) }, speaksFor: [{ text: '100 of 100 connections', source: GRAFANA }], speaksAgainst: [] },
    { what: 'The database is slower', kind: 'outside', speaksFor: [], speaksAgainst: [{ text: 'Its answers take 2 ms as before', source: { name: 'pg_stat' } }] },
  ],
  doNow: 'Take #209 back.', repair: 'Use the pool.', notLooked: [{ what: 'The payment provider', why: 'No way to read it' }], times: [], later: [],
}
const incident = (over: Partial<Incident> = {}): Incident => ({
  id: id(1), number: 12, title: 'High 5xx rate', project: { id: id(2), key: 'SHOP', name: 'Web shop' }, service: 'checkout', environment: 'production', severity: 'critical', tool: 'grafana', isStorm: false, state: 'reported', why: null, beganAt: AT,
  lastAlarmAt: AT, overAt: null, times: 1, alarms: 1, found: true, cause: 'x', repair: null, version: 4, agent: null, begunAt: AT, report: REPORT, reportAt: later(4), reports: 1, said: null, thread: null, question: null, repairThread: null, repairWhy: null,
  pullRequest: null, alarmList: [], timeLine: [], messages: [], draft: null, spentUsd: null, mayWrite: true, mayTell: true, mayRepair: false, ...over,
})
const html = (page: ReactElement) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{page}</I18nextProvider>)
const reportOf = (over: Partial<Incident> = {}, report: Partial<IncidentReport> = {}, isAsking = false) => html(<Report incident={incident(over)} report={{ ...REPORT, ...report }} isAsking={isAsking} onRepair={() => {}} />)
const textOf = (page: string) => page.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').replaceAll(' .', '.')

describe('the report', () => {
  test('has every cause with both columns, also when nothing stands in one', () => {
    const page = reportOf()
    expect(page.match(/data-cause="/g)).toHaveLength(2)
    const text = textOf(page)
    for (const words of ['Most likely', REPORT.summary, '18 % of the orders fail.', '1. #209 opens', '2. The database is slower', '100 of 100 connections', 'pg_stat', 'Take #209 back.', 'The payment provider', '4 minutes after the alarm']) expect(text).toContain(words)
    expect(page).toContain('href="https://grafana.example.test/d/1"')
    expect(page).toContain('href="https://git.example.test/shop/web/pull/209"')
    // a table for whoever hears it: heads of columns and rows
    expect([page.match(/scope="col"/g)?.length, page.match(/scope="row"/g)?.length]).toEqual([3, 2])
  })
  test('says that it does not know, and calls the causes guesses then', () => {
    const page = reportOf({ found: false }, { found: false, causes: REPORT.causes.slice(1) })
    expect(page).toContain('data-report="not-found"')
    expect(textOf(page)).not.toContain('Most likely')
    expect(page).not.toContain('data-repair-words')
    expect(textOf(reportOf({}, { found: false, causes: [] }))).toContain('Take #209 back.')
  })
  test('what stood in a log is text: no page, no picture, no script, no turned line', () => {
    const evil = '<img src=x onerror=alert(1)><script>x</script>\u202E [a](https://evil.example.test) {{name}} $t(web.incidents.title)'
    const fact = { text: evil, source: { name: evil } }
    const page = reportOf({}, { title: evil, summary: evil, effect: evil, doNow: evil, repair: evil, notLooked: [{ what: evil, why: evil }], causes: [{ what: evil, kind: 'code', change: { name: evil }, speaksFor: [fact], speaksAgainst: [fact] }] })
    expect(page).not.toMatch(/<img|<script|\u202E|href="https:\/\/evil/)
    expect(page.match(/&lt;img src=x onerror=alert\(1\)&gt;/g)!.length).toBeGreaterThanOrEqual(9)
    expect(page).toContain('{{name}} $t(web.incidents.title)')
  })
  test('links leave without a trace', () => {
    for (const [link] of reportOf().matchAll(/<a [^>]*target="_blank"[^>]*>/g)) expect(link).toContain('noreferrer')
  })
})

describe('the repair', () => {
  test('its button is there only for who may, and once for one press', () => {
    expect(reportOf()).not.toContain('data-prepare-repair')
    expect(reportOf({ mayRepair: true })).toContain('data-prepare-repair')
    expect(reportOf({ mayRepair: true }, {}, true)).toMatch(/<button[^>]*disabled=""[^>]*data-prepare-repair|data-prepare-repair[^>]*disabled=""/)
  })
  test('each state has its words, and a pull request its number, its page and how its checks stand', () => {
    for (const repair of INCIDENT_REPAIR_STATES) expect(textOf(reportOf({ repair })), repair).not.toMatch(/web\.incidents|\{\{/)
    const pullRequest = { number: 211, url: 'https://git.example.test/shop/web/pull/211', checks: 'failing' } as const
    const page = reportOf({ repair: 'ready', pullRequest })
    expect(page).toContain('href="https://git.example.test/shop/web/pull/211"')
    expect(textOf(page)).toMatch(/#211 *, /)
    expect(textOf(reportOf({ repair: 'failed', repairWhy: 'budget' }))).toContain('budget')
  })
})

describe('the time line', () => {
  const entry = (n: number, over: Partial<IncidentTime> = {}): IncidentTime => ({ at: later(n), kind: 'found', text: `Entry ${n}`, source: null, by: null, why: null, ...over })
  const lineOf = (timeLine: IncidentTime[]) => html(<TimeLine incident={incident({ timeLine })} />)
  test('stands in order, with the place that shows each entry', () => {
    const page = lineOf([entry(-4, { text: '#209 is live', source: GRAFANA }), entry(0, { kind: 'alarm', text: 'High 5xx rate' }), entry(4, { kind: 'report', text: null })])
    expect([...page.matchAll(/data-time="([a-z_]+)"/g)].map(([, kind]) => kind)).toEqual(['found', 'alarm', 'report'])
    expect(page).toContain('href="https://grafana.example.test/d/1"')
    expect(textOf(page)).toContain('4 minutes after the alarm')
  })
  test('a long one shows its beginning and its end, and how much is between', () => {
    const page = lineOf(Array.from({ length: 40 }, (_, n) => entry(n)))
    expect(page.match(/data-time="/g)).toHaveLength(14)
    expect(textOf(page)).toMatch(/Entry 6 .*26.* Entry 33 /)
    expect(page).toContain('data-all-times')
    expect(lineOf(Array.from({ length: 15 }, (_, n) => entry(n)))).not.toContain('data-all-times')
  })
})
