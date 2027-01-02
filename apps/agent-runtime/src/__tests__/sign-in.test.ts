import { USUAL_HEALTH, USUAL_KINDS, USUAL_OWNERS } from '@nexgile/agent-runtime/agent-memory'
import { DEFAULT_CONTENT_POLICY } from '@nexgile/agent-runtime/content-checks'
import { describe, expect, test } from 'bun:test'
import { USUAL_PAGE_READING } from '@nexgile/agent-runtime/recognition'
import { USUAL_FILES } from '../files-settings.ts'
import type { RuntimeKeys } from '@nexgile/agent-runtime/record'
import { pathAfter } from '../sign-in/attempts.ts'
import type { AreaSettings } from '../settings.ts'
import { LANGUAGE_COOKIE, languageFor, languageOf } from '../sign-in/pages.ts'
import { rolesFromSettings } from '../sign-in/roles.ts'
import { open, seal } from '../sign-in/sealed.ts'
import { cookie, cookieName, readCookie } from '../sign-in/session.ts'

const HTTPS = { origin: 'https://tools.example.com', path: '/agents', secure: true }
const HERE = { origin: 'http://localhost:4150', path: '', secure: false }

test('the cookie: no script reads it, it goes over https alone, not with a request that another site makes, and to no other tool of the host', () => {
  expect(cookie(HTTPS, cookieName(HTTPS), 'x', 60)).toBe('__Secure-nexgile-agents=x; Path=/agents; Max-Age=60; HttpOnly; SameSite=Lax; Secure')
  // on this machine alone, where the settings allow http
  expect(cookie(HERE, cookieName(HERE), 'x', 60)).toBe('nexgile-agents-4150=x; Path=/; Max-Age=60; HttpOnly; SameSite=Lax')
})

test('reads its cookie among others, and not one with a longer name', () => {
  const request = new Request('http://x', { headers: { cookie: 'a=1; nexgile-agents-try-x=2;nexgile-agents=a=b==; xnexgile-agents=3' } })
  expect(readCookie(request, 'nexgile-agents')).toBe('a=b==')
  expect(readCookie(new Request('http://x', { headers: { cookie: 'nexgile-agents-try-x=2; =; ;nexgile-agents' } }), 'nexgile-agents')).toBeNull()
  expect(readCookie(new Request('http://x'), 'nexgile-agents')).toBeNull()
})

test('the page after the sign-in is always one of this Runtime', () => {
  for (const [to, there] of [
    [undefined, '/agents/'],
    ['/', '/agents/'],
    ['/areas/finance?tab=runs&x=ü#7', '/agents/areas/finance?tab=runs&x=%C3%BC#7'],
    ['/agents/x', '/agents/agents/x'],
    ['//evil.example/x', '/agents//evil.example/x'],
    ['/../secrets', '/agents/'],
    ['/%2e%2E/secrets', '/agents/'],
    ['/..\\secrets', '/agents/'],
    ['/a/../../secrets', '/agents/'],
    ['/a/../b', '/agents/b'],
    ['https://evil.example', '/agents/'],
    ['.evil.example', '/agents/'],
    [`/${'x'.repeat(2000)}`, '/agents/'],
  ] as const) expect({ to, there: pathAfter(HTTPS, to) }).toEqual({ to, there })
  // without a path in front, two slashes would be the name of another host
  for (const to of ['//evil.example', '/\\evil.example', '/\t/evil.example', '/.//evil.example', '/x/..//evil.example']) {
    const there = pathAfter(HERE, to)
    expect({ to, origin: new URL(there, HERE.origin).origin }).toEqual({ to, origin: HERE.origin })
  }
})

describe('roles from the settings', () => {
  const none = { groups: [], people: [] }
  const areas: AreaSettings[] = [
    { id: 'finance', name: 'Finance', timeZone: 'UTC', workingTime: {}, nightRest: {}, telephones: {}, testsReach: { people: [], connections: [] }, filePasswords: { hours: 24 }, writing: {}, isSaidForTests: false, replyTo: null, recordDays: null, fileDays: false, fileSizes: { file: 50, start: null }, linkPlaces: {}, observationDays: 90, alerts: {}, schedules: {}, eventAddresses: {}, reports: {}, budgets: {}, outside: { places: null }, tellsUse: 'no', tellsSources: false, tellsWhoChanged: false, quality: {}, qualityRounds: { money: '5.00' }, work: {}, usage: { months: 24, byPerson: true, costCentres: [], saves: [] }, runQuestions: { model: 'main', money: '2.00' }, translations: { model: 'main', money: '2.00' }, callMakers: ['administrator'], pageOwners: [], pageReading: USUAL_PAGE_READING, improvesIn: false, testsFromCases: true, content: DEFAULT_CONTENT_POLICY, checks: {}, connections: [], connectionChoices: {}, secrets: {}, secretPlaces: {}, mcpServers: { offered: null, others: true, hosts: [] }, connectionHosts: [], connectionsLeftOut: [], channels: {}, events: [], hashKeys: [], releasesFolder: null, documentsFolder: null, modelLabels: [], modelFacts: {}, confirmWithinDays: 14, takeBackSeconds: 5, doorRequestsPerMinute: 300, forTests: false, files: USUAL_FILES, memory: { owners: USUAL_OWNERS, ...USUAL_KINDS, programs: { ask: false, longestMs: 365 * 86_400_000 }, people: {}, services: null, waitSeconds: 2, health: USUAL_HEALTH }, features: [], locked: [], twoPeople: [], written: [], conversations: { textsFor: [], releaseDays: 30, messageDays: null, summaryDays: null }, roles: { administrator: { groups: ['it'], people: ['Ada@Acme.test'] }, approver: { ...none, groups: ['leads', 'it'] } } },
    { id: 'sales', name: 'Sales', timeZone: 'UTC', workingTime: {}, nightRest: {}, telephones: {}, testsReach: { people: [], connections: [] }, filePasswords: { hours: 24 }, writing: {}, isSaidForTests: false, replyTo: null, recordDays: null, fileDays: false, fileSizes: { file: 50, start: null }, linkPlaces: {}, observationDays: 90, alerts: {}, schedules: {}, eventAddresses: {}, reports: {}, budgets: {}, outside: { places: null }, tellsUse: 'no', tellsSources: false, tellsWhoChanged: false, quality: {}, qualityRounds: { money: '5.00' }, work: {}, usage: { months: 24, byPerson: true, costCentres: [], saves: [] }, runQuestions: { model: 'main', money: '2.00' }, translations: { model: 'main', money: '2.00' }, callMakers: ['administrator'], pageOwners: [], pageReading: USUAL_PAGE_READING, improvesIn: false, testsFromCases: true, content: DEFAULT_CONTENT_POLICY, checks: {}, connections: [], connectionChoices: {}, secrets: {}, secretPlaces: {}, mcpServers: { offered: null, others: true, hosts: [] }, connectionHosts: [], connectionsLeftOut: [], channels: {}, events: [], hashKeys: [], releasesFolder: null, documentsFolder: null, modelLabels: [], modelFacts: {}, confirmWithinDays: 14, takeBackSeconds: 5, doorRequestsPerMinute: 300, forTests: false, files: USUAL_FILES, memory: { owners: USUAL_OWNERS, ...USUAL_KINDS, programs: { ask: false, longestMs: 365 * 86_400_000 }, people: {}, services: null, waitSeconds: 2, health: USUAL_HEALTH }, features: [], locked: [], twoPeople: [], written: [], conversations: { textsFor: [], releaseDays: 30, messageDays: null, summaryDays: null }, roles: { approver: { ...none, groups: ['Leads'] } } },
  ]

  test('groups count as they are written, addresses in any case, and each role comes once', () => {
    expect(rolesFromSettings(areas, { groups: ['it', 'leads', 'it'], email: 'ada@acme.TEST' })).toEqual([{ area: 'finance', role: 'administrator', through: 'group:it' }, { area: 'finance', role: 'approver', through: 'group:leads' }])
    expect(rolesFromSettings(areas, { groups: [], email: 'ada@acme.TEST' })).toEqual([{ area: 'finance', role: 'administrator', through: 'email' }])
    expect(rolesFromSettings(areas, { groups: ['Leads'], email: null })).toEqual([{ area: 'sales', role: 'approver', through: 'group:Leads' }])
    expect(rolesFromSettings(areas, { groups: ['ada@acme.test', ' leads', ''], email: 'it' })).toEqual([])
  })
})

describe('sealed', () => {
  const keys = (current: string, ...ids: string[]): RuntimeKeys => ({ current, keys: new Map(ids.map((id) => [id, new Uint8Array(32).fill(id.charCodeAt(0))])) })

  test('opens in its place alone, with its key alone, and never when a byte is another', () => {
    const sealed = seal(keys('a', 'a'), 'place', 'geheim 密')
    expect(open(keys('b', 'b', 'a'), 'place', sealed)).toBe('geheim 密')
    expect(open(keys('a', 'a'), 'other place', sealed)).toBeNull()
    expect(open(keys('b', 'b'), 'place', sealed)).toBeNull()
    for (let at = 0; at < sealed.length; at++) {
      const changed = Uint8Array.from(sealed, (byte, n) => (n === at ? byte ^ 1 : byte))
      expect(open(keys('a', 'a'), 'place', changed)).toBeNull()
    }
    for (const bytes of [new Uint8Array(0), new Uint8Array(1), new TextEncoder().encode('a\0')]) expect(open(keys('a', 'a'), 'place', bytes)).toBeNull()
  })

  test('the same text looks different each time', () => {
    expect(seal(keys('a', 'a'), 'place', 'x')).not.toEqual(seal(keys('a', 'a'), 'place', 'x'))
  })
})

test('the language of the browser, German or English', () => {
  for (const [header, language] of [[null, 'en'], ['', 'en'], ['de', 'de'], ['de-CH,de;q=0.9,en;q=0.8', 'de'], ['en-GB,de;q=0.9', 'en'], ['fr, de;q=0.1', 'de'], ['fr', 'en'], ['de;q=0', 'en'], ['de;q=x', 'de'], ['*', 'en'], ['<script>', 'en']] as const) expect({ header, language: languageOf(header) }).toEqual({ header, language })
})
test('who has chosen a language in the Console reads the pages of the Runtime in it, whatever the browser says', () => {
  const asks = (cookie: string | null, browser: string) => languageFor(new Request('https://agents.example.com/connect', { headers: { 'accept-language': browser, ...(cookie !== null && { cookie }) } }))
  expect([asks(null, 'en-US'), asks(null, 'de')]).toEqual(['en', 'de'])
  expect([asks(`a=1; ${LANGUAGE_COOKIE}=de; b=2`, 'en-US'), asks(`${LANGUAGE_COOKIE}=en`, 'de')]).toEqual(['de', 'en'])
  // another site of the same host may have written anything there
  expect(['fr', '', '"><script>', 'DE'].map((other) => asks(`${LANGUAGE_COOKIE}=${other}`, 'de'))).toEqual(['de', 'de', 'de', 'de'])
})
