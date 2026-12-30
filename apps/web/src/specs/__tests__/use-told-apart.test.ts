/** The names of a page that knows its people by id and name alone (`use-told-apart.ts`). */
import { describe, expect, test } from 'bun:test'
import { hasOneNameTwice, withNamesApart } from '../use-told-apart'

const APART = new Map([['1', { name: 'Anna Berg', told: 'Anna Berg (Editor)' }], ['2', { name: 'Anna Berg', told: 'Anna Berg (Viewer)' }]])
const step = (approver: { userId: string | null; displayName: string | null }) => ({ status: 'ready', value: { steps: [{ phase: 'design', approvals: [approver] }], approvers: [{ userId: '1', displayName: 'Anna Berg' }], at: null } })

describe('a name that stands there twice', () => {
  test('is found wherever two people have it, and not for one person who stands there twice', () => {
    expect(hasOneNameTwice(step({ userId: '2', displayName: 'anna  Berg' }))).toBe(true)
    expect(hasOneNameTwice(step({ userId: '1', displayName: 'Anna Berg' }))).toBe(false)
    expect(hasOneNameTwice([{ userId: '1', name: 'Anna Berg' }, { userId: '2', name: 'Anna Berg' }])).toBe(true)
    expect([null, undefined, 'Anna Berg', [], [{ userId: '1', name: null }, { userId: '2', name: null }], [{ userId: '1', name: ' ' }, { userId: '2', name: ' ' }]].map(hasOneNameTwice)).toEqual([false, false, false, false, false, false])
  })

  test('becomes the name that tells them apart; everything else stays', () => {
    const value = step({ userId: '2', displayName: 'Anna Berg' })
    const told = withNamesApart(value, APART)
    expect(told.value.steps[0]!.approvals).toEqual([{ userId: '2', displayName: 'Anna Berg (Viewer)' }])
    expect(told.value.approvers).toEqual([{ userId: '1', displayName: 'Anna Berg (Editor)' }])
    expect([told.status, told.value.at, told.value.steps[0]!.phase]).toEqual(['ready', null, 'design'])
    expect(value.value.approvers[0]!.displayName).toBe('Anna Berg')
  })

  test('a name they had before or signed with, and somebody who is not known, stay as they are', () => {
    expect(withNamesApart([{ userId: '1', displayName: 'Anna Lind' }, { userId: '9', displayName: 'Anna Berg' }, { userId: null, displayName: 'Anna Berg' }, { name: 'Anna Berg' }], APART)).toEqual([{ userId: '1', displayName: 'Anna Lind' }, { userId: '9', displayName: 'Anna Berg' }, { userId: null, displayName: 'Anna Berg' }, { name: 'Anna Berg' }])
  })
})
