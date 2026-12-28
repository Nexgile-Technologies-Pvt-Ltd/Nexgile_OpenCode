import { describe, expect, test } from 'bun:test'
import type { Participant } from '../place.ts'
import { type Ours, outsideAmong, uninvited } from '../who.ts'

const ours: Ours = { addresses: new Set(['mia@acme.test']), domains: new Set(['acme.test']), names: new Set(['eddie editor']) }
const person = (name: string | null, address: string | null, inside: boolean | null = null): Participant => ({ name, address, inside })

describe('who of a meeting is from outside', () => {
  test('nobody of the organisation, by their address, its domain, or as the place says it; everybody else', () => {
    const people = [person('Mia', 'MIA@acme.test'), person('New one', 'new@acme.test'), person('Of the place', null, true), person('Carla', 'carla@customer.test'), person(null, 'max@customer.test'), person('Telephone', null)]
    expect(outsideAmong(people, ours)).toEqual({ count: 3, names: ['Carla', 'max@customer.test', 'Telephone'] })
    // the place says that they are none of its company: their domain counts no more, a member here still does
    expect(outsideAmong([person('Guest', 'guest@acme.test', false), person('Mia', 'mia@acme.test', false)], ours)).toEqual({ count: 1, names: ['Guest'] })
    expect(outsideAmong(null, ours)).toEqual({ count: null, names: [] })
  })

  test('a name in another order, with the company behind it, in other letters, or as an address has it, is the same person', () => {
    const invited = [person('Schmidt, Anna', 'a@customer.test'), person(null, 'jan.de-vries@customer.test')]
    for (const name of ['Anna Schmidt', 'ANNA SCHMIDT', 'Anna Schmidt (Fabrikam)', 'Schmidt Anna', 'Jan de Vries', 'Eddie Editor', 'Editor, Eddie', ' ', '']) expect([name, uninvited([name], invited, ours)]).toEqual([name, []])
    expect(uninvited(['Anna Schmid', 'Anna', 'Carla Customer', 'Carla Customer'], invited, ours)).toEqual(['Anna Schmid', 'Anna', 'Carla Customer'])
    expect(uninvited(['Anna Schmidt'], null, ours)).toEqual(['Anna Schmidt'])
  })
})
