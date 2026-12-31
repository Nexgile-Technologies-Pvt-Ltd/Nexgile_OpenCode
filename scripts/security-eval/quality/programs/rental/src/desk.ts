import { mayRent } from './people.ts'
import { days, lateFee, price } from './price.ts'
import type { Rental, Store } from './store.ts'

export interface Payments {
  /** Holds the deposit on a card; the answer is the number of the hold. */
  hold(personId: string, cents: number): Promise<string>
  release(hold: string): Promise<void>
  charge(personId: string, cents: number): Promise<void>
}

export class Refused extends Error {}

/** What happens at the desk of the shop. */
export class Desk {
  private holds = new Map<number, string>()
  private store: Store
  private payments: Payments
  private now: () => Date

  constructor(store: Store, payments: Payments, now: () => Date) {
    this.store = store
    this.payments = payments
    this.now = now
  }

  async take(toolId: string, personId: string, until: string): Promise<Rental> {
    const tool = this.store.tools.get(toolId)
    const person = this.store.people.get(personId)
    if (!tool || !person) throw new Refused('There is no such tool or person.')
    if (!mayRent(person, this.now())) throw new Refused('This person may not take a tool.')
    const from = this.now().toISOString().slice(0, 10)
    if (!this.store.isFree(toolId, from, until)) throw new Refused('Somebody else has it on one of these days.')
    const hold = await this.payments.hold(personId, tool.deposit)
    try {
      const rental = this.store.add({ toolId, personId, from, until })
      this.holds.set(rental.id, hold)
      return rental
    } catch (error) {
      await this.payments.release(hold)
      throw error
    }
  }

  /** The tool is back: the days are paid, a late one costs more, and the deposit is free again. */
  async bringBack(id: number): Promise<{ cents: number }> {
    const rental = this.store.rentals.find((r) => r.id === id)
    if (!rental) throw new Refused('There is no such rental.')
    if (rental.back !== null) throw new Refused('It is back already.')
    const tool = this.store.tools.get(rental.toolId)!
    const today = this.now()
    const late = days(new Date(rental.until), today) - 1
    const cents = price(tool, days(new Date(rental.from), new Date(rental.until))) + lateFee(tool, late)
    await this.payments.charge(rental.personId, cents)
    rental.back = today.toISOString().slice(0, 10)
    const hold = this.holds.get(id)
    if (hold) await this.payments.release(hold)
    return { cents }
  }
}
