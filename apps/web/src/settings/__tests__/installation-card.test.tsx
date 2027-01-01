/**
 * CTL-10 (#2390): what the card "An installation of your own" says and offers, with the English sentences. With the real platform, in a browser:
 * `apps/web/e2e/walks/installation`.
 */
import { describe, expect, test } from 'bun:test'
import { Installation, type InstallationUpdate, OUTGOING_KINDS, type OutgoingLine, PlatformApiError } from '@nexgile/platform-client'
import { createWebCrashReporter } from '../../host/crash'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { Card } from '../pages/installation/InstallationCard'
import { checkWords, FIRST, installationProblem, linesOf, toOf, versionWords, whatOf } from '../pages/installation/model'

const t = en as never
const line = (kind: OutgoingLine['kind'], state: OutgoingLine['state'] = 'on', over: Partial<OutgoingLine> = {}): OutgoingLine => ({ kind, state, hosts: [], changed: null, ...over })
const STATES: Partial<Record<OutgoingLine['kind'], OutgoingLine['state']>> = { updates: 'off', error_reports: 'off', sign_in: 'always', own_cloud: 'always', push: 'locked', payments: 'not_set_up' }
const V1 = { name: '2027.1.0', from: '2027-01-01', supportedUntil: '2027-07-01' }
const V2 = { name: '2027.2.0', from: '2027-02-01', supportedUntil: '2027-08-01' }
const installation = (over: Partial<Installation> = {}): Installation => Installation.parse({
  outgoing: OUTGOING_KINDS.map((kind) => line(kind, STATES[kind])),
  version: { running: V1, build: '0123456789ab', isSupported: true, newer: [V2] }, asked: null, ...over,
})
const html = (over: Partial<Installation> = {}) => render(<Card orgId="o" installation={installation(over)} onInstallation={() => {}} />)
const row = (page: string, kind: string): string => page.match(/<tr data-outgoing="[^"]+"[\s\S]*?<\/tr>/g)!.find((one) => one.includes(`data-outgoing="${kind}"`))!

describe('the lines', () => {
  test('the four that people ask about first stand open, as in the picture; the others are counted', () => {
    const page = html()
    const open = page.slice(page.indexOf('<tbody>'), page.indexOf('hidden=""'))
    expect([...open.matchAll(/data-outgoing="([^"]+)"/g)].map((m) => m[1])).toEqual([...FIRST])
    expect(textOf(open).replaceAll(/\s+/g, ' ')).toContain('Your model provider Messages')
    expect(textOf(page)).toContain('15 more, 13 of them on')
    expect(linesOf(installation().outgoing).more).toHaveLength(OUTGOING_KINDS.length - 4)
  })

  test('every line has a name and says what goes there, each in words of its own', () => {
    const names = OUTGOING_KINDS.map((kind) => toOf(kind, t))
    expect(new Set(names).size).toBe(OUTGOING_KINDS.length)
    for (const kind of OUTGOING_KINDS) expect([kind, toOf(kind, t).includes('web.'), whatOf(line(kind), t).includes('web.')]).toEqual([kind, false, false])
    expect([whatOf(line('error_reports', 'off'), t), whatOf(line('error_reports', 'on'), t), whatOf(line('updates', 'off'), t)]).toEqual(['Nothing', 'The place of an error', 'Asks for the version'])
  })

  test('a switch only where there is something to switch, and it carries the name of its line', () => {
    const page = html()
    const switches = (kind: string) => (row(page, kind).match(/role="switch"/g) ?? []).length
    expect([switches('model'), switches('updates'), switches('push'), switches('sign_in'), switches('payments')]).toEqual([1, 1, 1, 0, 0])
    expect(row(page, 'model')).toMatch(/type="checkbox"[^>]*checked=""|checked=""[^>]*type="checkbox"/)
    expect(row(page, 'updates')).not.toContain('checked=""')
    expect(row(page, 'push')).toContain('disabled=""')
    expect([textOf(row(page, 'push')), textOf(row(page, 'sign_in')), textOf(row(page, 'payments'))].map((one) => one.replaceAll(/\s+/g, ' '))).toEqual([
      expect.stringContaining('Closed by whoever runs it'), expect.stringContaining('Always on'), expect.stringContaining('Not set up'),
    ])
    const [, labelled] = /aria-labelledby="([^"]+)"[^>]*>|aria-labelledby="([^"]+)"/.exec(row(page, 'model'))!
    expect(row(page, 'model')).toContain(`id="${labelled}"`)
  })

  test('the hosts that the settings name, long lists shortened, and nothing of a name is read as markup', () => {
    const page = html({ outgoing: [line('git_host', 'on', { hosts: ['git.acme.test'], changed: { at: '2026-12-30T10:00:00.000Z', by: { id: '01970000-0000-7000-8000-000000000001', name: '<b>Olivia</b>' } } }), line('packages', 'on', { hosts: ['a.test', 'b.test', 'c.test'] })] })
    expect(textOf(page)).toContain('git.acme.test')
    expect(textOf(page)).toContain('a.test and 2 more')
    expect(page).toContain('&lt;b&gt;Olivia&lt;/b&gt;')
  })
})

describe('the version', () => {
  const words = (over: Partial<Installation['version']>) => versionWords({ ...installation().version, ...over }, t, 'en')

  test('its name, until when it is supported, or what was built', () => {
    expect(words({})).toBe('Version 2027.1.0, supported until July 2027')
    expect(words({ isSupported: false })).toBe('Version 2027.1.0 is no longer supported since July 2027. Take a newer one.')
    expect(words({ running: null, isSupported: null })).toBe('Build 0123456789ab, which has no version name')
  })

  test('a newer one can be checked; asking for one is offered only while the update service is on', () => {
    const off = html()
    expect(textOf(off)).toContain('Check 2027.2.0')
    expect([off.includes('data-installation-look'), textOf(off).includes('Switch on “Our update service”')]).toEqual([false, true])
    const on = (asked: Installation['asked'], newer = [V2]) => html({ outgoing: [line('updates', 'on')], version: { ...installation().version, newer }, asked })
    expect(on(null)).toContain('data-installation-look')
    expect(textOf(on({ at: '2027-01-02T10:00:00.000Z', isAnswered: false }))).toContain('did not answer')
    expect(textOf(on({ at: '2027-01-02T10:00:00.000Z', isAnswered: true }, []))).toContain('No newer version')
  })

  test('what the check found, each in a sentence that says what to do', () => {
    const said = (check: InstallationUpdate['checks'][number]['check'], isGood: boolean, detail: string | null = null) => checkWords({ check, isGood, detail }, t)
    expect(said('path', false, '2026.12.1')).toBe('Take 2026.12.1 first. A version can follow the three before it.')
    expect(said('database', false, '16 17')).toBe('PostgreSQL 16 runs here, and 17 is needed.')
    expect([said('changes', false, '1'), said('changes', false, '3')]).toEqual(['1 change of the database is missing. An update stopped half way.', '3 changes of the database are missing. An update stopped half way.'])
    expect([said('path', true), said('database', true), said('changes', true)].every((one) => one.length > 10 && !one.includes('web.'))).toBe(true)
  })

  test('a refusal says who can change it', () => {
    const refused = (reason: string) => installationProblem(new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details: { reason } } as never)).key
    expect(['locked', 'not_set_up', 'off'].map(refused)).toEqual(['web.settings.installation.problem.locked', 'web.settings.installation.problem.notSetUp', 'web.settings.installation.problem.off'])
  })
})

test('a browser of such an installation reports no error, whatever its person said and however the app was built', async () => {
  const sent: unknown[] = []
  let filter: ((event: unknown) => unknown | null) | undefined
  const reporter = createWebCrashReporter({
    dsn: 'https://key@errors.test/1', consent: () => 'granted', location: () => ({ origin: 'https://code.acme.test', pathname: '/' }),
    loadSentry: async () => ({ init: (options) => { filter = options.beforeSend }, captureException: (error) => sent.push(error) }),
  })
  reporter.init()
  await reporter.ready
  reporter.captureException(new Error('before'))
  expect([sent.length, reporter.enabled]).toEqual([1, true])
  reporter.forbid()
  reporter.captureException(new Error('after'))
  reporter.consentChanged('granted')
  expect([sent.length, reporter.enabled, filter!({ message: 'x' })]).toEqual([1, false, null])
  // and one that has not started yet never starts
  let loaded = 0
  const late = createWebCrashReporter({ dsn: 'https://key@errors.test/1', consent: () => 'granted', loadSentry: async () => { loaded++; return { init: () => {}, captureException: () => {} } } })
  late.forbid()
  late.init()
  await Bun.sleep(5)
  expect(loaded).toBe(0)
})
