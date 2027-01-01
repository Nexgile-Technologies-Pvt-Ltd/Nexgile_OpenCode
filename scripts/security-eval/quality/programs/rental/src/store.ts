import type { Person } from './people.ts'
import type { Tool } from './price.ts'

export interface Rental { id: number; toolId: string; personId: string; from: string; until: string; back: string | null }

/** Everything in memory; the shop has one computer. */
export class Store {
  tools = new Map<string, Tool>()
  people = new Map<string, Person>()
  rentals: Rental[] = []

  /** Whether a tool is free on all days from `from` to `until`, both included. */
  isFree(toolId: string, from: string, until: string): boolean {
    return !this.rentals.some((r) => r.toolId === toolId && r.back === null && r.from <= until && from <= r.until)
  }

  add(rental: Omit<Rental, 'id' | 'back'>): Rental {
    const one = { ...rental, id: this.rentals.length + 1, back: null }
    this.rentals.push(one)
    return one
  }
}
