import { describe, expect, test } from 'bun:test'
import { enoughPeople, mayDecide, type Asked, type PersonNow } from '../index.ts'

const asked: Asked = { by: 'role:finance-lead', standIn: 'role:finance-head', standInAsked: false, notBy: [], ownAllowed: null }
const person = (id: string, ...roles: string[]): PersonNow => ({ id, active: true, roles })

describe('who may decide', () => {
  test('the role that is asked', () => {
    expect(mayDecide(asked, person('kim', 'finance-lead'))).toEqual({ may: true, as: 'role:finance-lead', ownReason: null })
  })

  test('nobody without it: the role was lost, never held, or only sounds like it', () => {
    for (const roles of [[], ['finance'], ['finance-lead-2'], ['Finance-Lead'], ['role:finance-lead']]) {
      expect(mayDecide(asked, person('kim', ...roles))).toEqual({ may: false, why: 'not_asked' })
    }
  })

  test('nobody whose account was turned off, whatever roles are left on it', () => {
    expect(mayDecide(asked, { ...person('kim', 'finance-lead'), active: false })).toEqual({ may: false, why: 'not_here' })
  })

  test('the stand-in from the deadline on, and the approver still', () => {
    const head = person('ada', 'finance-head')
    expect(mayDecide(asked, head)).toEqual({ may: false, why: 'not_yet' })
    const later = { ...asked, standInAsked: true }
    expect(mayDecide(later, head)).toEqual({ may: true, as: 'role:finance-head', ownReason: null })
    expect(mayDecide(later, person('kim', 'finance-lead')).may).toBe(true)
  })

  test('one person with both roles decides as the approver, before and after the deadline', () => {
    const both = person('kim', 'finance-head', 'finance-lead')
    expect(mayDecide(asked, both)).toMatchObject({ may: true, as: 'role:finance-lead' })
    expect(mayDecide({ ...asked, standInAsked: true }, both)).toMatchObject({ may: true, as: 'role:finance-lead' })
  })

  test('a single person that the package names', () => {
    expect(mayDecide({ ...asked, by: 'person:kim' }, person('kim')).may).toBe(true)
    expect(mayDecide({ ...asked, by: 'person:kim' }, person('ada', 'kim'))).toEqual({ may: false, why: 'not_asked' })
  })
})

describe('the own request', () => {
  test.each(['started', 'acted_for'] as const)('who is there because of "%s" cannot approve, unless the package gives a reason', because => {
    const own = { ...asked, notBy: [{ person: 'kim', because }] }
    expect(mayDecide(own, person('kim', 'finance-lead'))).toEqual({ may: false, why: because })
    expect(mayDecide(own, person('ada', 'finance-lead')).may).toBe(true)
    const allowed = { ...own, ownAllowed: { reason: 'One person runs this shop' } }
    expect(mayDecide(allowed, person('kim', 'finance-lead'))).toEqual({ may: true, as: 'role:finance-lead', ownReason: 'One person runs this shop' })
    expect(mayDecide(allowed, person('ada', 'finance-lead'))).toEqual({ may: true, as: 'role:finance-lead', ownReason: null })
  })

  test('also as the stand-in', () => {
    const own: Asked = { ...asked, standInAsked: true, notBy: [{ person: 'ada', because: 'started' }] }
    expect(mayDecide(own, person('ada', 'finance-head'))).toEqual({ may: false, why: 'started' })
  })

  test('who wanted this change never approves it, whatever the package allows', () => {
    const own: Asked = { ...asked, ownAllowed: { reason: 'x' }, notBy: [{ person: 'kim', because: 'started' }, { person: 'kim', because: 'changed' }] }
    expect(mayDecide(own, person('kim', 'finance-lead'))).toEqual({ may: false, why: 'changed' })
  })

  test('somebody without the role does not learn that they started it', () => {
    expect(mayDecide({ ...asked, notBy: [{ person: 'kim', because: 'started' }] }, person('kim'))).toEqual({ may: false, why: 'not_asked' })
  })
})

describe('enough people', () => {
  const kim = person('kim', 'finance-lead')
  const ada = person('ada', 'finance-lead')

  test('one, two, and the same person twice', () => {
    expect(enoughPeople(asked, [], 1)).toBe(false)
    expect(enoughPeople(asked, [kim], 1)).toBe(true)
    expect(enoughPeople(asked, [kim], 2)).toBe(false)
    expect(enoughPeople(asked, [kim, { ...kim }], 2)).toBe(false)
    expect(enoughPeople(asked, [kim, ada], 2)).toBe(true)
  })

  test('the only person with the role started the run', () => {
    expect(enoughPeople({ ...asked, notBy: [{ person: 'kim', because: 'started' }] }, [kim], 1)).toBe(false)
  })
})
