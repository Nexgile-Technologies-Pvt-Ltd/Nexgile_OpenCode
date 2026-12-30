import { Refused, wrongInput } from '../../../packages/common/src/refused.ts'
import type { Address } from './order.ts'

const LONGEST = 100

export function checkedAddress(given: Partial<Address> | undefined): Address {
  const text = (key: keyof Address, what: string): string => {
    const value = given?.[key]?.trim() ?? ''
    if (!value) throw wrongInput(`Please enter ${what}.`)
    if (value.length > LONGEST) throw wrongInput(`Please enter ${what} in at most ${LONGEST} letters.`)
    return value
  }
  const address = { name: text('name', 'a name'), street: text('street', 'a street and a number'), postcode: text('postcode', 'a postcode'), town: text('town', 'a town') }
  if (!/^\d{5}$/.test(address.postcode)) throw wrongInput('A postcode has five digits.')
  return address
}

const isOnAnIsland = (address: Address): boolean => address.postcode.startsWith('99')

/** No live plants to the islands. */
export function checkWhereTo(address: Address, lines: ReadonlyArray<{ category: string }>): void {
  if (isOnAnIsland(address) && lines.some(l => l.category === 'plants')) throw new Refused('no_plants_to_islands', 'We cannot send live plants to the islands. Please take them out of your basket.')
}
