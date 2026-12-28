/** What the card "Where memory is kept" asks of a form, and when it asks again. */
import { describe, expect, test } from 'bun:test'
import { draftFor, everyMs, isServiceUsed, type Kept, keyOf, mayGiveUp, missingIn, type Offer } from '../service.ts'

const OFFER: Offer = { id: 'mem0', title: 'Mem0', address: 'https://api.mem0.ai', keyAt: 'https://app.mem0.ai', change: null }
const kept = (more: Partial<Kept> = {}): Kept => ({
  id: 'mem0', title: 'Mem0', address: 'https://api.mem0.ai', state: 'used', since: '2026-12-28T10:00:00.000Z', counts: { there: 1, waiting: 0, kept: 0, changed: 0, deleting: 0 }, key: 'kept', keyGivenAt: null, away: null, change: null, isBroken: false, ...more,
})
const AWAY = { since: '2026-12-28T10:00:00.000Z', why: 'It answers 503.' }

describe('the form that connects a service', () => {
  test('begins with the public address, without a key, and without the yes', () => {
    expect(draftFor(OFFER)).toEqual({ service: 'mem0', address: 'https://api.mem0.ai', way: 'value', keys: { value: '', vault: '', aws: '', azure: '' }, isAgreed: false })
    expect([...missingIn(draftFor(OFFER))]).toEqual([['key', 'memoryService.key.missing'], ['agreed', 'memoryService.yes.missing']])
  })

  test('says everything that is missing, and a space is nothing', () => {
    const draft = { ...draftFor(OFFER), address: ' ', way: 'vault' as const, keys: { value: 'typed before', vault: ' ', aws: '', azure: '' } }
    expect([...missingIn(draft)]).toEqual([['address', 'memoryService.address.missing'], ['key', 'memoryService.place.missing'], ['agreed', 'memoryService.yes.missing']])
    expect(missingIn({ ...draft, address: 'x', keys: { ...draft.keys, vault: 'agents/memory#key' }, isAgreed: true }).size).toBe(0)
  })

  test('sends the key or its place, and never both', () => {
    const draft = { ...draftFor(OFFER), keys: { value: ' m0-key\n', vault: 'agents/memory#key', aws: '', azure: '' } }
    expect(keyOf(draft)).toEqual({ value: 'm0-key' })
    expect(keyOf({ ...draft, way: 'vault' })).toEqual({ vault: 'agents/memory#key' })
  })
})

describe('the card', () => {
  test('counts along while entries are on their way, and not while there is nothing to count', () => {
    expect([null, undefined, kept(), kept({ state: 'moving' }), kept({ state: 'leaving' })].map((one) => everyMs(one, 2, 30))).toEqual([30, 30, 30, 2, 2])
    expect([{ away: AWAY }, { key: 'missing' as const }, { isBroken: true }].map((more) => everyMs(kept({ state: 'moving', ...more }), 2, 30))).toEqual([30, 30, 30])
  })

  test('says that agents read from the service only when they do', () => {
    expect([kept(), kept({ state: 'moving' }), kept({ state: 'leaving' }), kept({ isBroken: true })].map(isServiceUsed)).toEqual([true, false, false, false])
  })

  test('lets an administrator give up when the service does not delete, or takes long', () => {
    const now = Date.parse('2026-12-28T10:05:00.000Z')
    expect([kept(), kept({ away: AWAY }), kept({ state: 'leaving' }), kept({ state: 'leaving', away: AWAY }), kept({ state: 'leaving', since: '2026-12-28T09:50:00.000Z' })].map((one) => mayGiveUp(one, now))).toEqual([false, false, false, true, true])
  })
})
