/** What the pages say about the secrets of an area (TOL-1, #2150): every kind of place has its words and its link, and a form knows what the Runtime would refuse. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { LANGUAGES, textsOf } from '../../i18n/all.ts'
import { ALL, askedOf, secretsPath } from '../address.ts'
import { aboutOf, type Draft, draftOf, EMPTY, nameOfDraft, problemsOf } from '../draft.ts'
import { wasDone } from '../lost.ts'
import { shortNameOf } from '../short-name.ts'
import { countWords, fromWords, keepWords, liesWhere, missingOf, pageOf, roleWord, type Use, untilWords, usedWords, useWords, whoWords } from '../words.ts'

const { t } = textsOf('en')
/** Every kind of place that the Runtime can name. A new one fails here until the pages have words and a link for it. */
const USES_OF: ReadonlyArray<Use['of']> = JSON.parse(readFileSync(resolve(import.meta.dir, '../../../../../docs/agents/runtime-openapi.json'), 'utf8'))
  .paths['/api/v1/areas/{area}/secrets'].get.responses['200'].content['application/json'].schema.properties.secrets.items.properties.uses.items.properties.of.enum
const use = (of: Use['of'], id = `${of}.shop`, more: Partial<Use> = {}): Use => ({ id, of, title: 'shop', page: 'shop', part: null, from: 'page', takesOld: true, ...more })

describe('the places that use one', () => {
  test('each kind has its own words in each language', () => {
    for (const language of LANGUAGES) {
      const texts = textsOf(language)
      expect(new Set(USES_OF.map((of) => useWords(texts.t, use(of)))).size).toBe(USES_OF.length)
      expect(new Set(USES_OF.map((of) => countWords(texts.t, [use(of)]))).size).toBe(USES_OF.length)
      for (const of of USES_OF) expect(useWords(texts.t, use(of))).toContain('shop')
    }
    expect(useWords(t, use('channel', 'channels.slack#botToken', { title: 'Slack', part: 'botToken' }))).toBe('Channel “Slack”, botToken')
    expect(useWords(t, use('connection', 'connections.shop#events', { part: 'events' }))).toBe('Connection “shop”, its events')
  })
  test('are counted by their kind, and one that signs in with it twice is one', () => {
    expect(countWords(t, [use('connection', 'connections.a'), use('connection', 'connections.b'), use('worker', 'connections.c#key-1'), use('worker', 'connections.c#key-2')])).toBe('2 connections, 1 worker')
  })
  test('each kind that has a page leads there, and only whoever may open it', () => {
    const features = ['connections', 'mcp', 'a2a', 'models', 'channels', 'event_addresses', 'memory', 'sealed_box', 'settings', 'usage']
    const area = { id: 'finance', roles: ['administrator'], features } as unknown as Parameters<typeof pageOf>[0]
    const at = Object.fromEntries(USES_OF.map((of) => [of, pageOf(area, use(of))]))
    expect(at).toEqual({
      connection: 'areas/finance/connections/all/shop', worker: 'areas/finance/connections/all/shop', site: 'areas/finance/connections/all/shop', mcp: 'areas/finance/connections/shop', other_agent: 'areas/finance/connections/a2a/shop',
      model: 'areas/finance/models', channel: 'areas/finance/channels?open=shop', event_address: 'areas/finance/starts/systems?open=shop', memory: 'areas/finance/memory/where', report: 'areas/finance/cost', outside_place: 'areas/finance/sealed-box',
      // they stand in the settings file alone
      start: null, check: null, page_service: null,
    })
    // the page of the places outside is there with either of the two parts that use one
    expect(['sealed_box', 'computers', 'web'].map((one) => pageOf({ ...area, features: [one] } as unknown as typeof area, use('outside_place')))).toEqual(['areas/finance/sealed-box', 'areas/finance/sealed-box', null])
    for (const of of USES_OF) {
      expect(pageOf({ ...area, roles: ['employee'] }, use(of))).toBeNull()
      expect(pageOf({ ...area, features: [] }, use(of))).toBeNull()
      expect(pageOf(area, use(of, undefined, { page: null }))).toBeNull()
    }
  })
  test('what it was made out of has words, also when the place is gone', () => {
    expect(['connections.shop', 'connections.shop#events', 'modelConnections.eu#key', 'channels.slack#botToken', 'eventAddresses.orders_returns__k3', 'memoryServices.mem0', 'pageServices.amazon-textract', 'outsidePlaces.e2b'].map((from) => fromWords(t, from))).toEqual([
      'Connection “shop”', 'Connection “shop”, its events', 'Models “eu”', 'Channel “slack”, botToken', 'Address for events “orders_returns__k3”', 'Memory service “mem0”', 'Service that reads pages “Amazon Textract”', 'Place outside of this network “E2B”',
    ])
    expect(fromWords(t, 'something.new')).toBe('something.new')
  })
  test('one is missing until it takes the new value, or says that nobody can ask it', () => {
    const uses = ['a', 'b', 'c', 'd', 'e'].map((id) => use('connection', id))
    const place = (id: string, state: 'works' | 'refused' | 'no_answer' | 'cannot_try') => ({ id, state, message: null })
    const next = { tested: { places: [place('a', 'works'), place('b', 'refused'), place('c', 'no_answer'), place('d', 'cannot_try')] } } as unknown as Parameters<typeof missingOf>[0]['next']
    expect(missingOf({ uses, next }).map(({ id }) => id)).toEqual(['b', 'c', 'e'])
    expect(missingOf({ uses, next: null })).toHaveLength(5)
  })
})

test('the short name on the page is the one that the Runtime makes', () => {
  // the test of the Runtime reads the same list
  const names: Record<string, string> = JSON.parse(readFileSync(resolve(import.meta.dir, '../../../../../packages/agent-runtime/src/secrets/__tests__/short-names.json'), 'utf8'))
  expect(Object.keys(names).length).toBeGreaterThan(15)
  for (const [title, name] of Object.entries(names)) expect([title, shortNameOf(title)]).toEqual([title, name])
})

describe('a form', () => {
  const draft = (more: Partial<Draft> = {}): Draft => ({ ...EMPTY, title: 'Shop key', ...more })
  const wrong = (more: Partial<Draft>, isNew = true, before?: string) => [...problemsOf(t, draft(more), { today: '2027-01-05', isNew, ...(before !== undefined && { before }) }).keys()]
  test('says what is wrong before it is sent', () => {
    expect(wrong({})).toEqual([])
    expect(wrong({ title: '  ' })).toEqual(['title'])
    expect(wrong({ title: 'مفتاح' })).toEqual(['name'])
    expect(wrong({ title: 'مفتاح', name: 'key' })).toEqual([])
    expect(wrong({ name: 'Shop key' })).toEqual(['name'])
    expect(wrong({ place: 'vault', reference: ' ' })).toEqual(['reference'])
    expect([wrong({ renewBy: '2027-01-05' }), wrong({ renewBy: '2027-01-06' })]).toEqual([['renewBy'], []])
    // of one that is there: its name stays, and its day may be over already
    expect(wrong({ title: '', name: 'shop-key', renewBy: '2026-01-01' }, false, '2026-01-01')).toEqual([])
    expect(wrong({ name: 'shop-key', renewBy: '2026-01-02' }, false, '2026-01-01')).toEqual(['renewBy'])
  })
  test('sends only what somebody has written, and shows it as it was', () => {
    expect(aboutOf(EMPTY)).toEqual({ place: 'stored' })
    const all = draft({ name: 'shop-key', about: ' For orders ', owner: 'operator', place: 'vault', reference: ' kv/finance/shop#key ', renewBy: '2027-06-03' })
    expect(aboutOf(all)).toEqual({ title: 'Shop key', about: 'For orders', owner: 'operator', renewBy: '2027-06-03', place: { vault: 'kv/finance/shop#key' } })
    expect(draftOf({ title: null, name: 'shop-key', about: null, owner: null, place: null, renewBy: null, purposes: null })).toEqual({ ...EMPTY, name: 'shop-key' })
    expect([nameOfDraft(draft()), nameOfDraft(draft({ name: ' own ' }))]).toEqual(['shop-key', 'own'])
  })
})

test('the address says what somebody looks for, and nothing that they did not', () => {
  expect(secretsPath('finance')).toBe('areas/finance/secrets')
  const path = secretsPath('finance', 'shop-key', { find: 'a & b', only: 'old', after: 'x' })
  expect(path).toBe('areas/finance/secrets/shop-key?find=a+%26+b&only=old&after=x')
  expect(askedOf(new URLSearchParams(path.split('?')[1]))).toEqual({ find: 'a & b', only: 'old', after: 'x' })
  expect(askedOf(new URLSearchParams('only=everything'))).toEqual(ALL)
})

test('times, roles and people in words', () => {
  const texts = textsOf('en')
  expect([31, 30, 7, 1, 0, -1, -3, null].map((days) => untilWords(texts, days))).toEqual([
    null, { words: 'in 30 days', tone: 'info' }, { words: 'in 7 days', tone: 'info' }, { words: 'tomorrow', tone: 'bad' }, { words: 'today', tone: 'bad' }, { words: '1 day late', tone: 'bad' }, { words: '3 days late', tone: 'bad' }, null,
  ])
  expect([0, 1, 24, 48, 168].map((hours) => keepWords(t, hours))).toEqual(['not at all', '1 hour', '24 hours', '2 days', '7 days'])
  const now = Date.parse('2027-01-05T12:00:00Z')
  expect([null, '2027-01-05T11:59:30Z', '2027-01-05T10:00:00Z', '2026-12-01T10:00:00Z'].map((at) => usedWords(texts, at, now, 'Europe/Berlin'))).toEqual(['never', 'now', '2 hours ago', '1 Dec 2026'])
  expect([roleWord(t, 'operator'), roleWord(t, 'finance-lead')]).toEqual(['Operator', 'finance lead'])
  const who = (kind: 'person' | 'system' | 'program', name: string | null) => whoWords(t, { kind, id: 'x', name } as Parameters<typeof whoWords>[1])
  expect([who('person', 'Ada'), who('person', null), who('program', 'pipeline'), who('program', null), who('system', null)]).toEqual(['Ada', t('shell.somebody'), 'A program (key “pipeline”)', 'A program', 'The Runtime'])
})

test('after an answer that never came, the next one says whether it was done', () => {
  type Now = Parameters<typeof wasDone>[1]
  const at = '2027-01-05T12:00:00Z'
  const value = (at: string): Now['value'] => ({ at, by: { kind: 'person', name: 'Ada' }, hasOldKey: false })
  const next = (id: string, tested: string | null = null) => ({ id, tested: tested && { at: tested, places: [] } }) as unknown as Now['next']
  const now = (more: Partial<Now> = {}): Now => ({ hasValue: true, value: value(at), next: null, oldUntil: null, ...more })
  const LATER = '2027-01-05T12:01:00Z'
  const cases: Array<[Parameters<typeof wasDone>[0], Now, Now, boolean]> = [
    ['put', now(), now({ next: next('1') }), true], ['put', now(), now(), false],
    ['put', now({ next: next('1') }), now({ next: next('2') }), true], ['put', now({ next: next('1') }), now({ next: next('1') }), false],
    ['put', now({ hasValue: false, value: null }), now(), true], ['put', now({ hasValue: false, value: null }), now({ hasValue: false, value: null }), false],
    ['test', now({ next: next('1') }), now({ next: next('1', at) }), true], ['test', now({ next: next('1', at) }), now({ next: next('1', at) }), false],
    ['test', now({ next: next('1', at) }), now({ next: next('1', LATER) }), true], ['test', now({ next: next('1') }), now({ next: next('2', at) }), false], ['test', now(), now(), false],
    ['drop', now({ next: next('1') }), now(), true], ['drop', now({ next: next('1') }), now({ next: next('1') }), false], ['drop', now({ next: next('1') }), now({ value: value(LATER) }), false],
    ['take', now({ next: next('1') }), now({ value: value(LATER) }), true], ['take', now({ next: next('1') }), now(), false],
    ['end', now({ oldUntil: at }), now(), true], ['end', now({ oldUntil: at }), now({ oldUntil: at }), false],
  ]
  for (const [what, before, after, is] of cases) expect([what, before, after, wasDone(what, before, after)]).toEqual([what, before, after, is])
})

test('a key that steps use lies in the Runtime, and nobody has typed it; everything else is as it was', () => {
  expect(liesWhere(t, { place: { kind: 'stored' }, purposes: ['lock'] })).toBe('In this Runtime')
  expect(liesWhere(t, { place: { kind: 'stored' }, purposes: null })).toBe('Typed here')
  expect(liesWhere(t, { place: { kind: 'vault' }, purposes: null })).toBe('Vault')
})
