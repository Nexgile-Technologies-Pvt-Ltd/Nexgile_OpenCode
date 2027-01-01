/** CMP-3 (#2435): what the page of the sources says of systems, ways and states, and why something was refused. How it is used: `apps/web/e2e/company-map-sources.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import { createInstance } from 'i18next'
import { COMPANY_SOURCE_STATES, COMPANY_SOURCE_WAY_STATES, DATA_SYSTEMS, PlatformApiError, type CompanySourceWay, type PlatformErrorCode } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import de from '@nexgile/shared/i18n/locales/de.json'
import { connectDataPath, dataSettingsPath } from '../../../cloud/data/paths'
import { sourcesPath } from '../../paths'
import { foundWords, isForCowork, isInCowork, isInRuntime, isShared, reachedBy, shareWords, sideKey, sourceProblem, stateOf, stateOfWay, systemWords, titleOfSystem } from '../words'

setupI18n()
const german = createInstance()
await german.init({ lng: 'de', keySeparator: false, nsSeparator: false, resources: { de: { translation: de } }, interpolation: { escapeValue: false } })
const inEnglish = i18n.getFixedT('en') as unknown as typeof i18n.t
const inGerman = german.t as unknown as typeof i18n.t

const ID = '00000000-0000-4000-8000-000000000001'
const way = (more: Partial<CompanySourceWay> = {}): CompanySourceWay => ({ id: ID, kind: 'cowork', name: 'crm', state: 'ready', readAt: null, tables: null, connectionId: ID, overRelay: false, runtime: null, part: null, share: null, ...more })
const ofRuntime = (name: string | null, more: Partial<CompanySourceWay> = {}): CompanySourceWay => way({ kind: 'runtime', connectionId: null, runtime: { id: ID, name, area: 'sales', lastSeenAt: null }, ...more })
const refusal = (status: number, code: PlatformErrorCode, details?: unknown) => new PlatformApiError({ status, code, message: 'x', details, requestId: 'r', routeId: 'companySources.join' })

describe('who reaches a source', () => {
  test.each([
    [[way()], 'Cowork', 'Cowork'],
    [[ofRuntime('Production')], 'Runtime “Production” only', 'Nur Runtime „Production“'],
    [[way(), ofRuntime('Production')], 'Cowork and Runtime “Production”', null],
    // two areas of one Runtime are one place
    [[way(), ofRuntime('Production'), ofRuntime('Production', { name: 'crm-2' })], 'Cowork and Runtime “Production”', null],
    [[way(), ofRuntime('A'), ofRuntime('B'), ofRuntime('C')], 'Cowork, Runtime “A” and 2 more', 'Cowork, Runtime „A“ und 2 weitere'],
    [[ofRuntime(null)], 'a Runtime that is gone only', 'Nur eine Runtime, die es nicht mehr gibt'],
    // what was deleted in Cowork does not reach it any more
    [[way({ connectionId: null, state: 'gone' })], 'Nobody now', 'Zurzeit niemand'],
    [[way({ connectionId: null, state: 'gone' }), ofRuntime('Production')], 'Runtime “Production” only', 'Nur Runtime „Production“'],
  ] as const)('%#', (ways, english, inGermanToo) => {
    expect(reachedBy({ ways: [...ways] }, inEnglish)).toBe(english)
    // "and" comes from the language of the page
    if (inGermanToo) expect(reachedBy({ ways: [...ways] }, inGerman)).toBe(inGermanToo)
  })
  test('a name from right to left does not turn the words around it', () => {
    expect(reachedBy({ ways: [ofRuntime('ייצור')] }, inEnglish)).toBe('Runtime “\u2068ייצור\u2069” only')
  })
  test('where a way is missing, it is known which', () => {
    expect([isInCowork({ ways: [way()] }), isInRuntime({ ways: [way()] })]).toEqual([true, false])
    expect([isInCowork({ ways: [ofRuntime('A')] }), isInRuntime({ ways: [ofRuntime('A')] })]).toEqual([false, true])
    expect(isInCowork({ ways: [way({ connectionId: null, state: 'gone' })] })).toBe(false)
  })
})

describe('the system', () => {
  test('is called as it calls itself, and one that nobody here knows by its short name', () => {
    expect([titleOfSystem('sqlserver'), titleOfSystem('mysql'), titleOfSystem('servicenow'), titleOfSystem('db2'), titleOfSystem('constructor')]).toEqual(['SQL Server', 'MySQL', 'ServiceNow', 'db2', 'constructor'])
    for (const system of DATA_SYSTEMS) expect([system, isForCowork(system), titleOfSystem(system) !== system]).toEqual([system, true, true])
    expect(isForCowork('mysql')).toBe(false)
  })
  test('says that a question goes through a relay', () => {
    expect(systemWords({ system: 'sqlserver', ways: [way({ overRelay: true })] }, inEnglish)).toBe('SQL Server, through the relay')
    expect(systemWords({ system: 'sqlserver', ways: [way()] }, inEnglish)).toBe('SQL Server')
  })
})

describe('how it is', () => {
  test('every state has words of its own, in both languages', () => {
    for (const t of [inEnglish, inGerman]) {
      const words = COMPANY_SOURCE_WAY_STATES.map((state) => t(stateOfWay(state).key))
      expect(new Set(words).size).toBe(COMPANY_SOURCE_WAY_STATES.length)
      expect(words.filter((one) => one.startsWith('companyMap.'))).toEqual([])
      for (const state of COMPANY_SOURCE_STATES) expect(t(`companyMap.sources.state.${state}`)).not.toStartWith('companyMap.')
      // what stands below a way that does not work
      for (const kind of ['cowork', 'runtime']) for (const state of COMPANY_SOURCE_WAY_STATES) if (state !== 'ready') expect(t(`companyMap.sources.ways.${kind}.${state}`)).not.toStartWith('companyMap.')
    }
  })
  test('one that cannot be asked says why when all its ways say the same', () => {
    expect(stateOf({ state: 'ready', ways: [way()] })).toEqual({ key: 'companyMap.sources.state.ready', tone: 'good' })
    expect(stateOf({ state: 'not_ready', ways: [way({ state: 'paused' })] })).toEqual({ key: 'companyMap.sources.way.paused', tone: 'quiet' })
    expect(stateOf({ state: 'not_ready', ways: [way({ state: 'failing' }), ofRuntime('A', { state: 'failing' })] }).key).toBe('companyMap.sources.way.failing')
    expect(stateOf({ state: 'not_ready', ways: [way({ state: 'failing' }), ofRuntime('A', { state: 'silent' })] }).key).toBe('companyMap.sources.state.not_ready')
    expect(stateOf({ state: 'not_ready', ways: [] }).key).toBe('companyMap.sources.state.not_ready')
    expect(stateOf({ state: 'partly', ways: [way(), ofRuntime('A', { state: 'silent' })] }).key).toBe('companyMap.sources.state.partly')
  })
})

describe('what it gets on each way (ACR-9)', () => {
  const share = (more: Partial<NonNullable<CompanySourceWay['share']>> = {}) => ({ atOnce: 6, away: null, slow: null, ...more })
  test('is its own number, one and many', () => {
    expect(shareWords(way({ share: share() }), inEnglish)).toEqual(['Cowork asks it up to 6 questions at once, from all people, orders by the clock and programs together.'])
    expect(shareWords(way({ share: share({ atOnce: 1 }) }), inEnglish)).toEqual(['Cowork asks it 1 question at once, from all people, orders by the clock and programs together.'])
    expect(shareWords(ofRuntime('A', { share: share({ atOnce: 5 }) }), inEnglish)).toEqual(['The Runtime asks it up to 5 questions at once.'])
    expect(shareWords(ofRuntime('A', { share: share({ atOnce: 1 }) }), inEnglish)).toEqual(['The Runtime asks it 1 question at once.'])
  })
  test('comes with how it answers now: slower, or not at all', () => {
    const since = new Date().toISOString()
    const [, slow] = shareWords(way({ share: share({ slow: { since, times: 4.5, atOnce: 3 } }) }), inEnglish)
    expect(slow).toBe('It answers 4.5 times slower than usual, so it gets 3 questions at once until it is faster again.')
    const [, away] = shareWords(way({ state: 'failing', share: share({ away: { since, nextAt: since }, slow: { since, times: 4.5, atOnce: 3 } }) }), inEnglish)
    expect(away).toMatch(/^It has given no answer since .+\. One question tries it every half a minute/)
  })
  test('is not said of a way that is not asked, or of one of which nobody told it', () => {
    for (const state of COMPANY_SOURCE_WAY_STATES.filter((one) => one !== 'ready' && one !== 'failing')) expect([state, shareWords(way({ state, share: share() }), inEnglish)]).toEqual([state, []])
    expect(shareWords(ofRuntime('A'), inEnglish)).toEqual([])
  })
  test('two that do not know of each other are two ways that are there', () => {
    expect([isShared({ ways: [way()] }), isShared({ ways: [way(), ofRuntime('A')] }), isShared({ ways: [ofRuntime('A'), ofRuntime('B')] })]).toEqual([false, true, true])
    expect([isShared({ ways: [way({ connectionId: null, state: 'gone' }), ofRuntime('A')] }), isShared({ ways: [way(), ofRuntime('A', { state: 'gone' })] }), isShared({ ways: [] })]).toEqual([false, false, false])
  })
})

describe('what waits for a word', () => {
  const runtime = { id: ID, name: 'Production', area: 'sales', lastSeenAt: null }
  test('is called with the place where it is', () => {
    expect(foundWords({ name: 'crm-db', runtime, side: { kind: 'runtime', runtimeId: ID, area: 'sales', connection: 'crm-db' } }, inEnglish)).toBe('“crm-db” of Runtime “Production”')
    expect(foundWords({ name: 'CRM', runtime: null, side: { kind: 'cowork', connectionId: ID } }, inEnglish)).toBe('“CRM” in Cowork')
    expect(foundWords({ name: 'CRM', runtime: null, side: { kind: 'source', key: 'crm' } }, inGerman)).toBe('„CRM“')
  })
  test('two with one name in two areas are two', () => {
    const at = (area: string) => sideKey({ kind: 'runtime', runtimeId: ID, area, connection: 'crm-db' })
    expect(new Set([at('sales'), at('finance'), sideKey({ kind: 'cowork', connectionId: ID }), sideKey({ kind: 'source', key: 'crm' })]).size).toBe(4)
  })
})

describe('what was refused', () => {
  test.each([
    [refusal(409, 'conflict', { reason: 'name_taken' }), 'There is a source with this name already. Choose another one.'],
    [refusal(409, 'conflict', { reason: 'version_conflict', currentVersion: 3 }), 'Somebody else changed this source meanwhile, so nothing was saved. Look at what is there now, then try again.'],
    [refusal(409, 'conflict', { reason: 'in_a_source' }), 'This one belongs to a source already. Somebody else was faster.'],
    [refusal(409, 'conflict', { reason: 'same_source' }), 'These two are one source already.'],
    [refusal(409, 'conflict', { reason: 'other_system' }), 'These are two kinds of systems, so they are not one source.'],
    [refusal(409, 'conflict', { reason: 'of_cowork' }), 'Cowork has this database, so this is set there.'],
    [refusal(409, 'conflict', { reason: 'has_entries' }), 'Entries of the map stand on this source. Take them out first, or join the source with the one that has its data now.'],
    [refusal(409, 'conflict', { reason: 'only_way' }), 'This is the only way to this source. Take the source out instead.'],
    [refusal(409, 'limit_reached', { limit: 'company_sources', max: 1_000 }), 'The map can have 1,000 sources. Take one out that nobody needs.'],
    [refusal(409, 'limit_reached', { limit: 'company_source_ways', max: 20 }), 'A source can have 20 ways. Take one away first.'],
    [refusal(400, 'validation_failed', [{ path: 'body.name', message: 'x' }]), 'This name has signs in it that nobody can see, or is too long. Write it once more.'],
    [refusal(400, 'validation_failed', [{ path: 'body.audience.people', message: 'x' }]), 'One of these people may not ask databases any more. Look at the list again.'],
    [refusal(400, 'validation_failed', [{ path: 'body.ownerId', message: 'x' }]), 'One of these people may not ask databases any more. Look at the list again.'],
    [refusal(400, 'validation_failed', [{ path: 'body.with', message: 'x' }]), 'One of the two is not there any more. Look at what is there now.'],
    [refusal(400, 'validation_failed', [{ path: 'body.ways.0', message: 'x' }]), 'One of the two is not there any more. Look at what is there now.'],
    [refusal(403, 'forbidden'), 'You may not do this. Who looks after the databases can.'],
    [refusal(404, 'not_found'), 'This source is not here any more, or it is not open for you.'],
  ])('%#', (error, words) => {
    const { key, values } = sourceProblem(error)
    expect(inEnglish(key, values)).toBe(words)
    expect(inGerman(key, values)).not.toBe(words)
  })
  test('what is old is read again, and a switch that was turned off is no lack of rights', () => {
    for (const reason of ['version_conflict', 'in_a_source', 'same_source']) expect(sourceProblem(refusal(409, 'conflict', { reason })).isOld).toBe(true)
    expect(sourceProblem(refusal(404, 'not_found')).gone).toBe(true)
    expect(sourceProblem(refusal(403, 'feature_disabled')).key).toBe('web.flags.disabled')
    expect(sourceProblem(refusal(409, 'conflict', { reason: 'constructor' })).key).not.toStartWith('companyMap.')
  })
})

test('the addresses', () => {
  expect([sourcesPath('a b'), sourcesPath('acme', 'crm-2')]).toEqual(['/o/a%20b/map/sources', '/o/acme/map/sources/crm-2'])
  expect([dataSettingsPath('acme'), dataSettingsPath('acme', ID), connectDataPath('acme'), connectDataPath('acme', 'sqlserver')]).toEqual(['/o/acme/settings/databases', `/o/acme/settings/databases?connection=${ID}`, '/o/acme/settings/databases?connect=', '/o/acme/settings/databases?connect=sqlserver'])
})
