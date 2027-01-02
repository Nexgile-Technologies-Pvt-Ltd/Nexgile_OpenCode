/** MCH-10: the pools of own machines: what one is used for, the form that makes one, the card, and the workspaces that a change concerns. Pressing is in `apps/web/e2e/pools.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { TFunction } from 'i18next'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { CreateMachinePoolBody, MACHINE_LIMITS, POOL_USED_BY, POOL_WHEN_FULL, PlatformApiError, type MachinePool } from '@nexgile/platform-client'
import { i18n, render, textOf } from '../../specs/__tests__/fixtures'
import { matchesMachine, stateOf } from '../pages/machines-model'
import { PoolsCard } from '../pages/PoolsCard'
import { AFFECTED_KEYS, affectedBy, bindsNow, formOf, isSamePool, NEW_POOL, poolBody, poolFault, poolProblem, sameWhenFull, usedForText, type PoolForm } from '../pages/pools-model'
import { id, machine, NOW, pool } from './machines-fixtures'

const words = en as Record<string, string>
const t = ((k: string, values?: Record<string, unknown>) => i18n.t(k, { lng: 'en', ...values })) as unknown as TFunction
const repository = (n: number, fullName: string) => ({ id: id(100 + n), fullName })
const person = (n: number, displayName: string | null) => ({ userId: id(200 + n), displayName })
const plain = (text: string) => text.replace(/[\u2068\u2069]/g, '')
const used = (over: Partial<MachinePool>) => plain(usedForText(pool(over), t, 'en'))
const refused = (details: unknown, code: 'conflict' | 'limit_reached' = 'conflict') => new PlatformApiError({ status: 409, code, message: 'English for a log', details, routeId: 'machines.pools.update' })

describe('what a pool is used for', () => {
  test('in one line: who asks, all, or the first three names and how many more', () => {
    expect(used({})).toBe('Who asks for it')
    expect(used({ usedBy: 'all' })).toBe('All workspaces')
    expect(used({ usedBy: 'all', onlyHere: true })).toBe('All workspaces, only here')
    expect(used({ usedBy: 'listed', onlyHere: true, repositories: [repository(1, 'acme/payment-service')] })).toBe('payment-service, only here')
    expect(used({ usedBy: 'listed', repositories: [repository(1, 'acme/a'), repository(2, 'acme/group/b')], people: [person(1, 'Eddie Editor'), person(2, null), person(3, 'Mia')] })).toBe('a, b, Eddie Editor, and 2 more')
    // each of its repositories was disconnected
    expect(used({ usedBy: 'listed' })).toBe('Nobody any more')
  })

  test('what happens when it is full is said once where it is the same for all', () => {
    expect(sameWhenFull([])).toBeNull()
    expect(sameWhenFull([pool({ onlyHere: true, usedBy: 'all' }), pool({ onlyHere: true, usedBy: 'all' })])).toEqual({ whenFull: 'wait', noCloud: true })
    expect(sameWhenFull([pool(), pool({ onlyHere: true, usedBy: 'all' })])).toEqual({ whenFull: 'wait', noCloud: false })
    expect(sameWhenFull([pool(), pool({ whenFull: 'cloud' })])).toBeNull()
  })

  test('the card: machines, use and who waits; a pool without a machine stands out', () => {
    const card = (pools: MachinePool[]) => render(createElement(PoolsCard, { pools, onNew() {}, onOpen() {} }))
    const said = (pools: MachinePool[]) => plain(textOf(card(pools)).replace(/\s+/g, ' '))
    const vault = pool({ name: 'Data centre', usedBy: 'listed', onlyHere: true, repositories: [repository(1, 'acme/payment-service')], waiting: 2 })
    expect(said([vault])).toContain('payment-service, only here')
    expect(said([vault])).toContain('2 workspaces wait for a machine')
    expect(said([vault])).toContain('When a pool is full: wait, our cloud is not allowed')
    expect(said([vault, pool({ id: id(71), machines: 0 })])).toContain('When a pool is full: wait')
    expect(said([vault, pool({ id: id(71), machines: 0 })])).toMatch(/None/)
    const mixed = said([vault, pool({ id: id(71), whenFull: 'cloud' })])
    expect(mixed).toContain('When it is full: use our cloud')
    expect(mixed).not.toContain('When a pool is full')
    expect(said([])).toContain('No pool yet')
    // a name is text, whatever it holds
    expect(card([pool({ name: '<img src=x onerror=alert(1)>' })])).not.toContain('<img')
  })
})

describe('the form', () => {
  const form = (over: Partial<PoolForm> = {}): PoolForm => ({ ...NEW_POOL, name: ' Vault ', ...over })
  const repositories = [{ id: id(101), name: 'acme/app' }]

  test('every form that has no fault is one that the platform takes', () => {
    for (const usedBy of POOL_USED_BY) for (const onlyHere of [false, true]) for (const whenFull of POOL_WHEN_FULL) {
      const one = form({ usedBy, onlyHere, whenFull, repositories })
      expect(poolFault(one)).toBeNull()
      expect([usedBy, onlyHere, whenFull, CreateMachinePoolBody.safeParse(poolBody(one)).success]).toEqual([usedBy, onlyHere, whenFull, true])
    }
    expect(poolBody(form({ usedBy: 'listed', onlyHere: true, whenFull: 'cloud', repositories }))).toEqual({ name: 'Vault', usedBy: 'listed', repositoryIds: [id(101)], userIds: [], onlyHere: true, whenFull: 'wait' })
    // what was chosen for another use is not sent
    expect(poolBody(form({ usedBy: 'asked', onlyHere: true, repositories }))).toMatchObject({ repositoryIds: [], onlyHere: false })
    expect(bindsNow({ usedBy: 'asked', onlyHere: true })).toBe(false)
  })

  test('what is missing is said', () => {
    const fault = (one: PoolForm) => words[poolFault(one)?.key ?? '']
    expect(fault(form({ name: '  ' }))).toBe('Give the pool a name.')
    expect(fault(form({ usedBy: 'listed' }))).toBe('Choose at least one repository or person.')
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: id(1000 + i), name: `r${i}` }))
    expect(fault(form({ usedBy: 'listed', repositories: many(MACHINE_LIMITS.poolRepositories) }))).toBeUndefined()
    expect(poolFault(form({ usedBy: 'listed', repositories: many(MACHINE_LIMITS.poolRepositories + 1) }))?.values).toEqual({ max: 500 })
    expect(poolFault(form({ usedBy: 'listed', people: many(MACHINE_LIMITS.poolPeople + 1) }))?.values).toEqual({ max: 500 })
  })

  test('what was opened and not changed is not sent, whatever the order', () => {
    const before = formOf(pool({ name: 'Vault', usedBy: 'listed', repositories: [repository(1, 'a/b'), repository(2, 'a/c')], people: [person(1, null)] }), 'Nameless')
    expect(before.people).toEqual([{ id: id(201), name: 'Nameless' }])
    expect(isSamePool({ ...before, repositories: [...before.repositories].reverse(), name: 'Vault ' }, before)).toBe(true)
    for (const change of [{ name: 'X' }, { usedBy: 'all' as const }, { onlyHere: true }, { whenFull: 'cloud' as const }, { people: [] }]) expect(isSamePool({ ...before, ...change }, before)).toBe(false)
  })
})

describe('refusals', () => {
  test('have words of their own', () => {
    expect(words[poolProblem(refused({ reason: 'name_taken' })).key]).toBe('Another pool has this name.')
    expect(words[poolProblem(refused({ reason: 'changed_meanwhile' })).key]).toContain('Somebody else changed this pool')
    expect(poolProblem(refused({ what: 'pools', limit: 100 }, 'limit_reached'))).toEqual({ key: 'web.settings.machines.problem.tooManyPools', values: { limit: 100 } })
  })

  test('the workspaces that a change concerns are read from the answer, and nothing else is taken for them', () => {
    const one = { id: id(300), name: 'cash-desk', owner: person(1, 'Mia'), isRunning: true, what: 'cannot_start' }
    expect(affectedBy(refused({ reason: 'affects_workspaces', count: 1, workspaces: [one] }))).toMatchObject({ count: 1, workspaces: [{ name: 'cash-desk' }] })
    for (const details of [undefined, { reason: 'name_taken' }, { reason: 'affects_workspaces' }, { reason: 'affects_workspaces', count: 1, workspaces: [{ ...one, what: 'else' }] }]) expect(affectedBy(refused(details))).toBeNull()
    for (const key of Object.values(AFFECTED_KEYS)) expect(words[key]).toBeTruthy()
  })
})

test('a machine that is emptied says so, and is found by its pool', () => {
  const state = (over: Parameters<typeof machine>[0]) => words[stateOf(machine({ state: 'paused', pausedAt: '2026-12-31T09:00:00.000Z', emptiedAt: '2026-12-31T09:00:00.000Z', ...over }), NOW, 'en').key]
  expect([state({ running: 2 }), state({ running: 0 }), state({ emptiedAt: null })]).toEqual(['Being emptied', 'Emptied', 'Paused'])
  expect(state({ emptiedAt: null, emptiesAt: '2026-12-31T09:10:00.000Z', running: 2 })).toBe('Empties at {{when}}')
  expect([matchesMachine(machine(), 'data centre', 'Data centre'), matchesMachine(machine(), 'windows', 'Data centre')]).toEqual([true, false])
})
