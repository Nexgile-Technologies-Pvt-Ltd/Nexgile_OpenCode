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
})
