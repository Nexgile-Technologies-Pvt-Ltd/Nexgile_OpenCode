import { describe, expect, test } from 'bun:test'
import { mayDecide, namesOf, whoOf, type Asked, type PersonNow } from '../index.ts'
import { keyOfAddress, personIn } from '../who.ts'

const asked: Asked = { role: 'finance-lead', standInRole: 'finance-head', standInAsked: false, excluded: [], ownAllowed: null, wantedBy: [], neverBy: [] }
const person = (id: string, ...roles: string[]): PersonNow => ({ id, email: `${id}@acme.test`, active: true, roles })

describe('who may decide', () => {
  test('the role that is asked', () => {
    expect(mayDecide(asked, person('kim', 'finance-lead'))).toEqual({ may: true, role: 'finance-lead', ownReason: null })
  })

  test('nobody without it: the role was lost, never held, or only sounds like it', () => {
    for (const roles of [[], ['finance'], ['finance-lead-2'], ['Finance-Lead'], ['role:finance-lead'], ['operator', 'administrator']]) {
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
    expect(mayDecide(later, head)).toEqual({ may: true, role: 'finance-head', ownReason: null })
    expect(mayDecide(later, person('kim', 'finance-lead')).may).toBe(true)
  })

  test('one person with both roles decides as the approver, before and after the deadline', () => {
    const both = person('kim', 'finance-head', 'finance-lead')
    expect(mayDecide(asked, both)).toMatchObject({ may: true, role: 'finance-lead' })
    expect(mayDecide({ ...asked, standInAsked: true }, both)).toMatchObject({ may: true, role: 'finance-lead' })
  })
})

describe('the own request', () => {
  test('who started it cannot approve it, unless the package gives a reason', () => {
    const own = { ...asked, excluded: ['kim'] }
    expect(mayDecide(own, person('kim', 'finance-lead'))).toEqual({ may: false, why: 'own' })
    expect(mayDecide(own, person('ada', 'finance-lead')).may).toBe(true)
    const allowed = { ...own, ownAllowed: 'One person runs this shop' }
    expect(mayDecide(allowed, person('kim', 'finance-lead'))).toEqual({ may: true, role: 'finance-lead', ownReason: 'One person runs this shop' })
    expect(mayDecide(allowed, person('ada', 'finance-lead'))).toEqual({ may: true, role: 'finance-lead', ownReason: null })
  })

  test('also as the stand-in', () => {
    expect(mayDecide({ ...asked, standInAsked: true, excluded: ['ada'] }, person('ada', 'finance-head'))).toEqual({ may: false, why: 'own' })
  })

  test('who wanted this change never approves it, whatever the package allows', () => {
    const own: Asked = { ...asked, ownAllowed: 'x', excluded: ['kim'], wantedBy: ['kim'] }
    expect(mayDecide(own, person('kim', 'finance-lead'))).toEqual({ may: false, why: 'wanted' })
  })

  test('somebody without the role does not learn that they started it', () => {
    expect(mayDecide({ ...asked, excluded: ['kim'] }, person('kim'))).toEqual({ may: false, why: 'not_asked' })
  })
})

describe('what is about somebody of the company', () => {
  const aboutKim: Asked = { ...asked, neverBy: [keyOfAddress(' Kim@ACME.test ')] }
  test('they hear what anybody hears who has nothing to do with it', () => {
    expect(mayDecide(aboutKim, person('kim', 'finance-lead'))).toEqual({ may: false, why: 'not_asked' })
    expect(mayDecide(aboutKim, person('ada', 'finance-lead')).may).toBe(true)
    expect(mayDecide({ ...aboutKim, standInAsked: true }, person('kim', 'finance-head'))).toEqual({ may: false, why: 'not_asked' })
  })

  test('their account is known by its id too, whatever its address is today, and without one', () => {
    for (const email of ['kim.lee@acme.test', null]) {
      expect(mayDecide({ ...asked, neverBy: ['kim'] }, { ...person('kim', 'finance-lead'), email })).toEqual({ may: false, why: 'not_asked' })
      expect(mayDecide(aboutKim, { ...person('kim', 'finance-lead'), email }).may).toBe(true)
    }
  })

  test('who started it and who sees every case know that it is there, so they hear why', () => {
    expect(mayDecide({ ...aboutKim, excluded: ['kim'], ownAllowed: 'One person runs this shop' }, person('kim', 'finance-lead'))).toEqual({ may: false, why: 'own' })
    for (const role of ['operator', 'auditor']) expect(mayDecide(aboutKim, person('kim', 'finance-lead', role))).toEqual({ may: false, why: 'kept_out' })
    expect(mayDecide(aboutKim, person('kim', 'operator'))).toEqual({ may: false, why: 'not_asked' })
  })
})

describe('whom a package names', () => {
  test('a role with and without its prefix is the same, a person keeps it', () => {
    expect(whoOf('role:finance-lead')).toBe('finance-lead')
    expect(whoOf('finance-lead')).toBe('finance-lead')
    expect(whoOf('person:Mia@Acme.test')).toBe('person:mia@acme.test')
    // a role keeps its letters: it has to be the role that somebody has
    expect(whoOf('role:Finance-Lead')).toBe('Finance-Lead')
    expect(whoOf('Finance-Lead')).toBe('Finance-Lead')
    expect(['person:mia', 'finance-lead', null].map(personIn)).toEqual(['mia', null, null])
  })

  test('a person by the id or the address, in any case of the letters', () => {
    for (const named of ['person:Mia@Acme.test', 'person:mia']) {
      expect(mayDecide({ ...asked, role: whoOf(named) }, person('mia', 'approver')).may).toBe(true)
      expect(mayDecide({ ...asked, role: whoOf(named) }, person('kim', 'approver'))).toEqual({ may: false, why: 'not_asked' })
    }
  })

  test('a person without an address has only their id', () => {
    expect(namesOf({ ...person('Mia', 'approver'), email: null })).toEqual(['approver', 'person:mia'])
  })

  test('without any role in this area a named person is nobody here', () => {
    expect(namesOf(person('mia'))).toEqual([])
    expect(mayDecide({ ...asked, role: 'person:mia' }, person('mia'))).toEqual({ may: false, why: 'not_asked' })
  })

  test('a role cannot pretend to be a person', () => {
    expect(mayDecide({ ...asked, role: 'person:mia' }, person('kim', 'mia', 'mia@acme.test')).may).toBe(false)
  })
})
