import { describe, expect, test } from 'bun:test'
import type { ContractChange } from '@nexgile/spec-model/contracts/compare'
import { touchedBy, touchedTogether } from '../changes.ts'
import type { KnownCallers } from '../read.ts'
import type { StoredCall } from '../store.ts'

const call = (route: string, line: number, more: Partial<StoredCall> = {}): StoredCall => ({ route, file: 'client.go', line, routine: 'load', how: 'address', isSure: false, through: null, isTest: false, readers: [], ...more })

const known = (calls: StoredCall[], asked: string[] | null = ['GET /orders', 'POST /orders']): KnownCallers => ({
  apiId: 'a',
  look: { id: 'l', apiId: 'a', status: 'done', askedBy: null, askedByName: null, askedAt: new Date(0), finishedAt: new Date(0), wake: false, surfaceKey: null, missing: [] },
  open: null,
  failedAt: null,
  repositories: [{ gitRepositoryId: 'r', fullName: 'shop/web', commit: 'c', readAt: new Date(0), files: 1, isCut: false, calls, readers: [], more: 0, asked }],
  logs: [],
  fromLogs: [],
  byHand: [],
  code: new Map(),
})

const gone = (id: string, routes: string[]): ContractChange => ({
  id, rule: 'answer-field-removed', breaking: true, routes, routeCount: routes.length, where: { part: 'answer', status: '200' }, trail: 'total', place: 'answer 200 · total',
  message: 'The field "total" is gone.', messageKey: 'fieldRemoved', values: { name: 'total' }, beforeLine: 1, afterLine: null,
})
const found = (...breaking: ContractChange[]): Parameters<typeof touchedBy>[0] => ({ ok: true, breaking, notes: [], moreRoutes: {}, counts: { breaking: breaking.length, notes: 0 }, omitted: 0, complete: true, routes: { before: 2, after: 2, added: [] } })

describe('whom a breaking change touches', () => {
  // http.NewRequest(method, "/orders", …)
  const calls = [call('GET /orders', 12), call('POST /orders', 12), call('GET /orders', 40)]

  test('a line that can be a call of two of its routes is one call', () => {
    const touched = touchedBy(found(gone('1', ['GET /orders', 'POST /orders'])), known(calls), new Set(), () => [])!
    expect(touched[0]!.json).toMatchObject({ inside: 0, maybe: 2 })
    expect(touched[0]!.json.calls.map((c) => c.line)).toEqual([12, 40])
  })

  test('and one of those that the person may not see', () => {
    const touched = touchedBy(found(gone('1', ['GET /orders', 'POST /orders'])), known(calls), new Set(['r']), () => [])!
    expect(touched[0]!.json).toMatchObject({ inside: 0, maybe: 0, hidden: 2 })
  })

  test('and one of all changes together', () => {
    const touched = touchedBy(found(gone('1', ['GET /orders']), gone('2', ['POST /orders'])), known(calls), new Set(), () => [])!
    expect(touchedTogether(touched)).toEqual({ inside: 0, maybe: 2, outside: 0 })
  })
})

describe('a route that came into the comparison after the search', () => {
  const isSearched = (who: KnownCallers, ...routes: string[]) => touchedBy(found(gone('1', routes)), who, new Set(), () => [])![0]!.json.isSearched

  test('is said not to be searched for, instead of that nobody is touched', () => {
    expect(isSearched(known([]), 'GET /orders')).toBe(true)
    expect(isSearched(known([]), 'GET /orders/{id}')).toBe(false)
    expect(isSearched(known([]), 'GET /orders', 'GET /orders/{id}')).toBe(false)
  })

  test('counts in each repository: one that could not be read keeps what an earlier search was for', () => {
    const who = known([])
    expect(isSearched({ ...who, repositories: [...who.repositories, { ...who.repositories[0]!, gitRepositoryId: 's', asked: ['GET /orders'] }] }, 'POST /orders')).toBe(false)
    // no repository was read at all
    expect(isSearched({ ...who, repositories: [], logs: [{} as never] }, 'GET /orders')).toBe(false)
  })

  test('a search of before its routes were kept, and a channel, say nothing against themselves', () => {
    expect(isSearched(known([], null), 'GET /orders/{id}')).toBe(true)
    expect(isSearched(known([]), 'sends orders.paid')).toBe(true)
  })
})
