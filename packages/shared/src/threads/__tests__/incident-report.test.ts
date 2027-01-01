/** AUT-6: what an agent says about an alarm is taken only when people can use it at night, and always fits into one event of the runner. */
import { describe, expect, it } from 'bun:test'
import { RUNNER_EVENT_DATA_MAX_BYTES } from '../../../../platform-client/src/internal/runner-events.ts'
import { INCIDENT_REPORT_LIMITS as L, incidentReportSchema, readIncidentReport } from '../incident-report.ts'
import { outsideChangeWithin, outsideThreadChange, outsideThreadChangeKey } from '../outside.ts'

const NOW = Date.UTC(2026, 11, 31, 3, 10)
const source = { name: 'log of checkout', url: 'https://logs.example.test/q?run=1' }
const given = {
  title: 'Checkout answers 500 since 3:02 UTC',
  since: '2026-12-31T04:02:00+01:00',
  cause_found: true,
  summary: 'Most likely pull request #209, live since 2:58.',
  effect: 'Nobody can pay.',
  causes: [
    {
      what: '#209 opens a connection for each request', kind: 'code', change: { name: '#209', url: 'https://github.com/acme/shop/pull/209', at: '2026-12-31T02:58:00Z' },
      speaks_for: [{ text: 'Redis: 10,000 of 10,000 connections', source }], speaks_against: [],
    },
    { what: 'The payment provider is slow', kind: 'outside', speaks_for: [{ text: 'Two time-outs at 3:01', source }], speaks_against: [{ text: 'Their status page is green', source: { name: 'status page' } }] },
  ],
  do_now: 'Take #209 back, or raise the limit of Redis.',
  repair: 'Share one connection in src/vouchers.ts.',
  not_looked_at: [{ what: 'The graphs of the database', why: 'The source did not answer' }],
  times: [{ at: '2026-12-31T03:02:00Z', text: 'First "max number of clients"', source }, { at: '2026-12-31T02:58:00Z', text: '#209 went live', source: { name: 'deployment 8812' } }],
  afterwards: ['An alarm at 80 % of the connections.'],
}
const read = (over: Record<string, unknown> = {}, now = NOW) => readIncidentReport({ ...given, ...over }, now)
const refused = (over: Record<string, unknown>): string => {
  try {
    read(over)
  } catch (error) {
    return (error as Error).message
  }
  return 'taken'
}

describe('the report on an incident', () => {
  it('is kept with its times in order and in UTC, as the runner and the platform hold it', () => {
    const report = read()
    expect(report).toMatchObject({ since: '2026-12-31T03:02:00.000Z', found: true, later: ['An alarm at 80 % of the connections.'], notLooked: [{ why: 'The source did not answer' }] })
    expect(report.times.map(({ text }) => text)).toEqual(['#209 went live', 'First "max number of clients"'])
    expect(report.causes[0]).toMatchObject({ change: { name: '#209', at: '2026-12-31T02:58:00.000Z' }, speaksFor: [{ source }], speaksAgainst: [] })
    expect(incidentReportSchema.parse(JSON.parse(JSON.stringify(report)))).toEqual(report)
  })

  it('says what is wrong with one that cannot be taken', () => {
    expect(refused({ causes: [] })).toContain('there is no cause')
    expect(refused({ causes: [{ ...given.causes[0]!, speaks_for: [] }] })).toContain('nothing that speaks for it')
    expect(refused({ causes: Array(4).fill(given.causes[0]) })).toContain('4 entries and may have 3')
    expect(refused({ title: 'x'.repeat(L.title + 1) })).toBe(`title has ${L.title + 1} characters and may have ${L.title}: say it shorter`)
    expect(refused({ title: ' \n ' })).toContain('no words')
    expect(refused({ since: '3:02' })).toContain('no time with a time zone')
    expect(refused({ since: '2026-12-31T03:02:00' })).toContain('no time with a time zone')
    expect(refused({ since: '2027-01-01T00:00:00Z' })).toContain('in the future')
    expect(refused({ do_now: undefined })).toStartWith('do_now')
    expect(refused({ causes: [{ ...given.causes[0]!, kind: 'magic' }] })).toStartWith('causes.0.kind')
    const fact = { text: 'ä'.repeat(L.fact), source: { name: 'log', url: `https://logs.example.test/${'q'.repeat(300)}` } }
    expect(refused({ causes: given.causes.map((cause) => ({ ...cause, speaks_for: Array(4).fill(fact), speaks_against: Array(4).fill(fact) })) })).toMatch(/^the report is \d+ % too long/)
  })

  it('"I do not know" is a report, with guesses or with none, and nothing of it is repaired', () => {
    expect(read({ cause_found: false, causes: [] })).toMatchObject({ found: false, causes: [] })
    const guess = read({ cause_found: false })
    expect([guess.found, guess.causes.length, guess.repair]).toEqual([false, 2, undefined])
  })

  it('keeps no secret, and no address that is none of the web or holds a password', () => {
    const key = `ghp_${'a1B2'.repeat(9)}`
    const report = read({
      summary: `The log says ${key}.`,
      times: ['javascript:alert(1)', 'not an address', 'https://me:pw@logs.example.test/', `https://logs.example.test/${'x'.repeat(500)}`, 'ftp://logs.example.test'].map((url) => ({ at: '2026-12-31T03:00:00Z', text: 'x', source: { name: 'log', url } })),
    })
    expect(report.summary).not.toContain(key)
    expect(report.times.map(({ source: { url } }) => url)).toEqual([undefined, undefined, undefined, undefined, undefined])
  })

  it('goes out with the change of its thread, always within one event', () => {
    const report = read()
    const thread = { id: 't1', outside: { id: 'o1', tellsIncident: true, incident: report }, lastReport: { report: { summary: 'ü'.repeat(4_000) } } }
    const change = outsideThreadChange({ id: 'p1', slug: 'shop' }, thread as never, new Date(NOW))!
    expect(change.incident).toEqual(report)
    expect(outsideThreadChange({ id: 'p1', slug: 'shop' }, { ...thread, outside: { ...thread.outside, tellsIncident: undefined } } as never, new Date(NOW))!.incident).toBeUndefined()
    expect(outsideThreadChangeKey(change)).not.toBe(outsideThreadChangeKey({ ...change, incident: { ...report, summary: 'Another.' } }))
    const big = { ...change, incident: { ...report, doNow: 'x'.repeat(L.bytes - JSON.stringify(report).length) }, question: { needs: 'question' as const, text: 'ü'.repeat(1_000), choices: Array(4).fill('ü'.repeat(200)) } }
    const sent = outsideChangeWithin(big, RUNNER_EVENT_DATA_MAX_BYTES)
    expect(new TextEncoder().encode(JSON.stringify(sent)).length).toBeLessThanOrEqual(RUNNER_EVENT_DATA_MAX_BYTES)
    expect(sent.incident).toEqual(big.incident)
  })
})
