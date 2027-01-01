import { describe, expect, test } from 'bun:test'
import { PlatformApiError } from '@nexgile/platform-client'
import { isAlreadySo, sendUnlessSo } from '../already-so'

const conflict = (current: unknown) => new PlatformApiError({ status: 409, code: 'version_conflict', message: 'changed', details: { current } })
const CASE = {
  id: 'c1', version: 3, title: 'A basket is kept', status: 'active', defaultAssigneeId: null,
  labels: [{ id: 'l1', name: 'cart', colour: '#aa0000' }, { id: 'l2', name: 'phone', colour: '#00aa00' }],
  steps: [{ id: 's1', action: 'Close the page', expected: 'It is there' }, { id: 's2', action: 'Wait', expected: '' }],
  workItems: [{ id: 'w1', key: 'SHOP-1', title: 'x' }],
}

describe('a save that was stored before, its answer lost', () => {
  test('is no conflict: every field that it asked for stands there', () => {
    for (const change of [
      { title: 'A basket is kept' },
      { title: 'A basket is kept', status: 'active', defaultAssigneeId: null },
      { title: 'A basket is kept', status: undefined },
      { labels: ['phone', 'cart'] },
      { workItems: ['SHOP-1'] },
      { workItems: ['w1'] },
      { steps: [{ action: 'Close the page', expected: 'It is there' }, { action: 'Wait', expected: '' }] },
    ]) expect({ change, so: isAlreadySo(conflict(CASE), change) }).toEqual({ change, so: true })
  })
  test('is one as soon as anything of it is not there', () => {
    for (const change of [
      { title: 'A basket is kept for a day' },
      { title: 'A basket is kept', status: 'draft' },
      { defaultAssigneeId: 'p1' },
      { labels: ['cart'] },
      { labels: ['cart', 'tablet'] },
      { labels: [] },
      { steps: [{ action: 'Wait', expected: '' }, { action: 'Close the page', expected: 'It is there' }] },
      { steps: [{ action: 'Close the page', expected: 'It is there' }] },
      { description: 'not in what the service said' },
    ]) expect({ change, so: isAlreadySo(conflict(CASE), change) }).toEqual({ change, so: false })
  })
  test('another refusal, or one that does not say how the record is now, stays what it is', () => {
    expect(isAlreadySo(conflict(undefined), { title: 'A basket is kept' })).toBe(false)
    expect(isAlreadySo(new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details: { current: CASE } }), { title: 'A basket is kept' })).toBe(false)
    expect(isAlreadySo(new TypeError('Failed to fetch'), {})).toBe(false)
  })
  test('the record is read only then', async () => {
    const reads: string[] = []
    const read = async () => { reads.push('read'); return 'as it is now' }
    expect(await sendUnlessSo({ title: 'x' }, async () => 'stored', read)).toBe('stored')
    expect(reads).toEqual([])
    expect(await sendUnlessSo({ status: 'active' }, async () => { throw conflict(CASE) }, read)).toBe('as it is now')
    expect(reads).toEqual(['read'])
    await expect(sendUnlessSo({ status: 'draft' }, async () => { throw conflict(CASE) }, read)).rejects.toThrow('changed')
    expect(reads).toEqual(['read'])
  })
  test('where the refusal does not say how the record is now, the record that is read says it', async () => {
    const PLAN = { id: 'p1', version: 2, name: 'The night of the change', contacts: null, owner: { userId: 'u1', displayName: 'Ada' }, steps: [{ id: 's1', name: 'Close the shop', minutes: 20 }] }
    const save = (change: object, of?: (now: typeof PLAN) => unknown, read = async () => PLAN) => sendUnlessSo(change, async () => { throw conflict(undefined) }, read, of)
    expect(await save({ name: 'The night of the change', contacts: null, owner: 'u1' })).toBe(PLAN)
    await expect(save({ name: 'Another night' })).rejects.toThrow('changed')
    // a part of it: one step, and a name that the record has for something else
    const step = (id: string) => (now: typeof PLAN) => ({ ...now.steps.find((s) => s.id === id), after: null })
    expect(await save({ minutes: 20, after: null }, step('s1'))).toBe(PLAN)
    await expect(save({ minutes: 30 }, step('s1'))).rejects.toThrow('changed')
    await expect(save({ minutes: 20 }, step('gone'))).rejects.toThrow('changed')
    // a reading that fails says nothing about the change
    await expect(save({ name: 'The night of the change' }, undefined, async () => { throw new TypeError('Failed to fetch') })).rejects.toThrow('changed')
  })
  test('a few routes say it as the reason of a conflict', async () => {
    const changed = (reason: string) => async () => { throw new PlatformApiError({ status: 409, code: 'conflict', message: reason, details: { reason } }) }
    expect(await sendUnlessSo({ name: 'x' }, changed('changed'), async () => ({ name: 'x' }))).toEqual({ name: 'x' })
    await expect(sendUnlessSo({ name: 'x' }, changed('name_taken'), async () => ({ name: 'x' }))).rejects.toThrow('name_taken')
  })
  test('another refusal reads nothing', async () => {
    const reads: string[] = []
    const gone = new PlatformApiError({ status: 404, code: 'not_found', message: 'gone' })
    await expect(sendUnlessSo({ name: 'x' }, async () => { throw gone }, async () => { reads.push('read'); return {} })).rejects.toThrow('gone')
    expect(reads).toEqual([])
  })
})
