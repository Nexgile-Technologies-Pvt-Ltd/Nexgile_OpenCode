/**
 * MCH-12 (#2337): what the card "Systems in your network" says of a relay, a system, for whom it is open, its use and a refusal, with the English
 * sentences. The card and its dialogs with the real API and a real relay: `apps/web/e2e/network-systems.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { NetworkSystem, NETWORK_RELAY_STATES, PlatformApiError, SetSystemAccessBody, type NetworkRelay } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { accessProblem, bodyOf, choiceOf, found, isOpen, isSame, isUnfinished, namesOf, otherNames, problemKey, relaysByNeed, relayWords, usedOf } from '../pages/private-network-model'
import { toggled } from '../components/picked'
import { NoSystems, OpenFor, RelayStates, useUsedText } from '../pages/PrivateNetworkCard'
import { whenOf } from '../pages/SystemUsesDialog'

const NOW = Date.parse('2026-12-31T12:00:00.000Z')
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const named = (n: number, name: string) => ({ id: id(n), name })
const SHOP = named(1, 'shop-demo')
const PAYMENTS = named(2, 'payments')
const REPOSITORY = named(3, 'acme/shop')
const SET = named(4, 'Payments')

const system = (over: Partial<NetworkSystem> = {}, access: Partial<NetworkSystem['access']> = {}): NetworkSystem =>
  NetworkSystem.parse({
    id: id(10),
    relayId: id(20),
    kind: 'https',
    name: 'Packages',
    address: 'https://packages.acme.internal',
    hosts: ['packages.acme.internal'],
    port: 443,
    readsOnly: false,
    limited: false,
    signsIn: true,
    problem: null,
    databases: [],
    used: { connections: 0, requests: 0, bytes: 0 },
    version: 3,
    ...over,
    access: { openFor: 'nobody', workspaces: [], repositories: [], ruleSets: [], changed: false, by: null, at: null, ...access },
  })
const relay = (name: string, state: NetworkRelay['state'], lastSeenAt: string | null = '2026-12-31T09:05:00.000Z'): NetworkRelay => ({ id: id(20), name, state, lastSeenAt, systems: 1 })

describe('the relays', () => {
  const words = (one: NetworkRelay) => {
    const { key, values } = relayWords(one, 'en', NOW, 'UTC')
    return en(key, values)
  }
  test('each state has its sentence, and one that is away says since when', () => {
    expect(NETWORK_RELAY_STATES.map((state) => words(relay('berlin-1', state)).replaceAll(/\s/g, ' '))).toEqual(
      NETWORK_RELAY_STATES.map((state) => ({ connected: 'Relay “berlin-1” connected', away: 'Relay “berlin-1” away since 9:05 AM', unpaired: 'Relay “berlin-1” not connected yet', outdated: 'Relay “berlin-1” too old: your IT has to update it', old: 'Relay “berlin-1” offers systems from version 1.4 on' })[state]),
    )
    expect(words(relay('berlin-1', 'away', null))).toBe('Relay “berlin-1” not connected yet')
    expect(words(relay('berlin-1', 'away', '2026-12-24T09:05:00.000Z'))).toContain('Dec 24, 2026')
  })

  test('those that need somebody stand first, three are named and the others counted', () => {
    const relays = [relay('a', 'connected'), relay('b', 'connected'), relay('c', 'away'), relay('d', 'connected'), relay('e', 'old')]
    expect(relaysByNeed(relays).map(({ name }) => name)).toEqual(['c', 'e', 'a', 'b', 'd'])
    const html = render(<RelayStates relays={relays.map((one, i) => ({ ...one, id: id(20 + i) }))} now={NOW} />)
    expect(html.match(/data-relay-state="[a-z]+"/g)).toEqual(['data-relay-state="away"', 'data-relay-state="old"', 'data-relay-state="connected"'])
    expect(textOf(html)).toContain('and 2 more')
  })
})

describe('for whom it is open', () => {
  const said = (one: NetworkSystem) => textOf(render(<OpenFor system={one} />)).trim()

  test('closed, for all, and by name', () => {
    expect(said(system())).toBe('Closed')
    expect(said(system({}, { openFor: 'all' }))).toBe('All workspaces')
    expect(said(system({}, { openFor: 'some', workspaces: [SHOP, PAYMENTS], repositories: [REPOSITORY] }))).toBe('shop-demo, payments, and acme/shop')
    expect(said(system({}, { openFor: 'some', repositories: [REPOSITORY], ruleSets: [SET] }))).toBe('acme/shop and Payments')
  })

  test('many are counted, and "1 more" is never said where the name fits as well', () => {
    const many = Array.from({ length: 6 }, (_, i) => named(30 + i, `w${i}`))
    expect(namesOf(system({}, { openFor: 'some', workspaces: many.slice(0, 4) }))).toEqual({ names: ['w0', 'w1', 'w2', 'w3'], more: 0 })
    expect(said(system({}, { openFor: 'some', workspaces: many }))).toBe('w0, w1, w2, and 3 more')
  })

  test('what it was open for is gone, or its address changed: that is not the same as closed by a person', () => {
    expect(said(system({}, { openFor: 'some' }))).toBe('Nobody any more')
    const changed = system({}, { openFor: 'all', changed: true })
    expect(isOpen(changed)).toBe(false)
    expect(said(changed)).toContain('Its address changed. Open it again.')
    expect(said(changed)).not.toContain('All workspaces')
  })
})

test('databases that chats ask through it are named beside whom it is open for, and many are counted', () => {
  const said = (count: number) => textOf(render(<OpenFor system={system({ databases: Array.from({ length: count }, (_, at) => ({ id: id(100 + at), name: `shop ${at + 1}` })) })} />)).replaceAll(/\s+/g, ' ').trim()
  expect(said(0)).toBe('Closed')
  expect(said(2)).toContain('Asked by chats as shop 1 and shop 2')
  expect(said(9)).toContain('shop 5, and 4 more')
  expect(said(9)).not.toContain('shop 6')
})

describe('the use of the last days', () => {
  function Used({ one }: { one: NetworkSystem }) {
    return <>{useUsedText()(one)}</>
  }
  const said = (kind: NetworkSystem['kind'], used: Partial<NetworkSystem['used']>) => textOf(render(<Used one={system({ kind, used: { connections: 0, requests: 0, bytes: 0, ...used } })} />)).trim()

  test('the number that says most, as the target shows it', () => {
    expect(said('https', { connections: 90, requests: 1200, bytes: 19_542_101_197 })).toBe('18.2 GB')
    expect(said('https', { connections: 90, requests: 4100, bytes: 5_000_000 })).toBe('4,100 calls')
    expect(said('postgres', { connections: 12, bytes: 9 * 1024 ** 3 })).toBe('12 connections')
    expect(said('tcp', { connections: 1 })).toBe('1 connection')
    expect(said('http', { requests: 1, connections: 1 })).toBe('1 call')
    expect(said('https', {})).toBe('Not used')
    // turned down before a request was read
    expect(usedOf(system({ used: { connections: 2, requests: 0, bytes: 0 } }))).toEqual({ kind: 'connections', count: 2 })
  })

  test('an hour of use is one time with a begin and an end', () => {
    expect(whenOf({ firstAt: '2026-12-31T14:05:00.000Z', lastAt: '2026-12-31T14:52:00.000Z' }, 'en', 'UTC').replaceAll(/\s/g, ' ')).toBe('Dec 31, 2026, 2:05 – 2:52 PM')
  })
})

describe('the choice', () => {
  const open = system({}, { openFor: 'some', workspaces: [SHOP], repositories: [REPOSITORY], ruleSets: [SET] })

  test('what is sent is what the server takes', () => {
    for (const openFor of ['nobody', 'all', 'some'] as const) expect(SetSystemAccessBody.safeParse(bodyOf({ ...choiceOf(open), openFor }, 3)).success).toBe(true)
    // the names stay on the page when a person looks at another choice, and are not sent with it
    expect(bodyOf({ ...choiceOf(open), openFor: 'all' }, 3)).toEqual({ openFor: 'all', workspaceIds: [], repositoryIds: [], ruleSetIds: [], version: 3 })
    expect(bodyOf(choiceOf(open), 7)).toEqual({ openFor: 'some', workspaceIds: [SHOP.id], repositoryIds: [REPOSITORY.id], ruleSetIds: [SET.id], version: 7 })
  })

  test('"only some" without one is not finished', () => {
    expect(isUnfinished({ openFor: 'some', workspaces: [], repositories: [], ruleSets: [] })).toBe(true)
    expect(isUnfinished({ openFor: 'some', workspaces: [], repositories: [], ruleSets: [SET] })).toBe(false)
    expect(isUnfinished({ openFor: 'some', workspaces: [], repositories: [REPOSITORY], ruleSets: [] })).toBe(false)
    expect(isUnfinished({ openFor: 'nobody', workspaces: [], repositories: [], ruleSets: [] })).toBe(false)
  })

  test('nothing is sent when nothing changed, except to open one again whose address changed', () => {
    expect(isSame(choiceOf(open), open)).toBe(true)
    expect(isSame({ ...choiceOf(open), workspaces: [SHOP, PAYMENTS] }, open)).toBe(false)
    expect(isSame({ ...choiceOf(open), ruleSets: [] }, open)).toBe(false)
    expect(isSame({ ...choiceOf(open), openFor: 'all' }, open)).toBe(false)
    const two = system({}, { openFor: 'some', workspaces: [SHOP, PAYMENTS] })
    expect(isSame({ ...choiceOf(two), workspaces: [PAYMENTS, SHOP] }, two)).toBe(true)
    const changed = system({}, { openFor: 'all', changed: true })
    expect(isSame(choiceOf(changed), changed)).toBe(false)
  })

  test('a click puts one in and takes it out, and the search finds by any part of the words', () => {
    expect(toggled([SHOP], PAYMENTS)).toEqual([SHOP, PAYMENTS])
    expect(toggled([SHOP, PAYMENTS], { ...SHOP, name: 'renamed since' })).toEqual([PAYMENTS])
    expect(found([SHOP, PAYMENTS], ' DEMO  shop ')).toEqual([SHOP])
    expect(found([SHOP, PAYMENTS], '  ')).toEqual([SHOP, PAYMENTS])
    expect(found([SHOP], '(')).toEqual([])
  })
})

describe('names and problems', () => {
  test('the other names, without the one of the address', () => {
    const hosts = ['packages.acme.internal', 'registry.acme.internal']
    for (const address of ['https://packages.acme.internal', 'https://Packages.acme.internal:8443/npm', 'packages.acme.internal:5432']) expect(otherNames({ hosts, address })).toEqual(['registry.acme.internal'])
    expect(otherNames({ hosts: ['db.acme.internal'], address: '[fd00::1]:5432' })).toEqual(['db.acme.internal'])
  })

  test('every problem that a relay reports has a sentence, and one of a later relay a general one', () => {
    const keys = ['unreachable', 'address_unknown', 'certificate_unknown', 'credential_refused', 'host_not_listed', 'wrong_answer', 'gone', 'name_taken'].map(problemKey)
    expect(new Set(keys).size).toBe(8)
    for (const key of [...keys, problemKey('constructor'), problemKey('something_new')]) expect(en(key)).not.toBe(key)
    expect(problemKey('constructor')).toBe(problemKey('something_new'))
  })

  test('a refusal: the system as somebody else left it, or the reason', () => {
    const now = system({ version: 4 }, { openFor: 'all' })
    const refusal = (details: unknown) => new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details })
    expect(accessProblem(refusal({ reason: 'changed_meanwhile', system: now })).meanwhile).toEqual(now)
    expect(accessProblem(refusal({ reason: 'name_taken' }))).toEqual({ problem: { key: problemKey('name_taken') }, meanwhile: null })
    expect(accessProblem(new Error('offline')).meanwhile).toBeNull()
    expect(en(accessProblem(new Error('offline')).problem.key)).not.toBe('')
  })
})

test('without a system: how to get one, whether there is a relay or not', () => {
  const none = render(<NoSystems relays={0} connections="/o/acme/settings/connections" />)
  expect(none).toContain('href="/o/acme/settings/connections"')
  expect(textOf(none)).toContain('Connect one first.')
  const some = render(<NoSystems relays={2} connections="/o/acme/settings/connections" />)
  expect(some).not.toContain('data-systems-connect')
  expect(textOf(some)).toContain('Your IT names them in the file of the relay')
  for (const html of [none, some]) expect(html).toContain('data-systems-guide')
})
