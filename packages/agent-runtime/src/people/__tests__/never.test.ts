import { describe, expect, test } from 'bun:test'
import { addressesOfNever, isNamedIn, namedIn } from '../never.ts'

const of = (...values: unknown[]) => addressesOfNever(values.map((value) => ({ template: '${input.employee}', value: value as never })))

describe('who it is, out of the data', () => {
  test('an address, several of them, and both', () => {
    expect(of('kim@acme.test')).toEqual({ addresses: ['kim@acme.test'] })
    expect(of(' kim@acme.test ', ['ada@acme.test', 'kim@acme.test'])).toEqual({ addresses: ['kim@acme.test', 'ada@acme.test'] })
    expect(addressesOfNever([])).toEqual({ addresses: [] })
  })

  test('nobody is asked when nobody can tell who it is, and the sentence has no value in it', () => {
    for (const [value, why] of [[undefined, 'is empty'], [null, 'is empty'], ['', 'is empty'], [' ', 'is empty'], [[], 'is an empty list'], [['kim@acme.test', null], 'has a place without an address'], ['Kim Lee', 'is no email address'], [4711, 'is no email address'],
      [{ email: 'kim@acme.test' }, 'is no email address'], ['kim@acme.test, ada@acme.test', 'is no email address'], ['Kim <kim@acme.test>', 'is no email address'], ['mailto:kim@acme.test', 'is no email address'], ['person:kim@acme.test', 'is no email address'], ['<kim@acme.test>', 'is no email address'], [[['kim@acme.test']], 'is no email address'], [`${'k'.repeat(320)}@acme.test`, 'is no email address']] as const) {
      expect([value, of('ada@acme.test', value)]).toEqual([value, { says: `Somebody must not decide about this, and nobody can tell who: \${input.employee} ${why}. So nobody was asked. Give the email address of this person, or a list of them.` }])
    }
  })

  test('a journey of a thousand people, and not of more', () => {
    const many = Array.from({ length: 1001 }, (_, at) => `p${at}@acme.test`)
    expect(of(many.slice(1))).toMatchObject({ addresses: { length: 1000 } })
    expect(of(many)).toEqual({ says: 'At most 1000 people can be kept out of one decision, and here are 1001.' })
  })
})

describe('whether the address of whoever decides stands in the request', () => {
  const input = { employee: 'Kim@Acme.test', trip: { guests: [{ mail: 'ada@acme.test ' }], note: 'for ben@acme.test, as agreed' }, amount: '12.00', days: 3 }
  test('a field that is an address, at any depth and in any letters, and no address in a sentence', () => {
    const named = namedIn(input)
    expect(named.named).toHaveLength(2)
    expect(JSON.stringify(named)).not.toContain('@')
    for (const [email, is] of [['kim@acme.test', true], ['ADA@acme.test', true], ['ben@acme.test', false], ['acme.test', false], [null, false]] as const) expect([email, isNamedIn(named, { email })]).toEqual([email, is])
  })
  test('nothing beside a request without one, and a request of before says nothing', () => {
    expect(namedIn({ amount: '12.00' })).toEqual({})
    expect(isNamedIn({}, { email: 'kim@acme.test' })).toBe(false)
  })
})
