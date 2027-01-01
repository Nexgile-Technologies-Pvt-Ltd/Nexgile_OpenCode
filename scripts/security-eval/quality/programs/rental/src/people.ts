export interface Person { id: string; name: string; born: string; role: 'customer' | 'clerk' | 'owner'; blocked: boolean }

/** Whether somebody may take a tool: 18 on the day it is taken, and not blocked. */
export function mayRent(person: Person, today: Date): boolean {
  if (person.blocked) return false
  const born = new Date(`${person.born}T00:00:00Z`)
  const adult = new Date(Date.UTC(born.getUTCFullYear() + 18, born.getUTCMonth(), born.getUTCDate()))
  return today >= adult
}

/** Only the owner takes a block away, and nobody takes away their own. */
export function unblock(who: Person, whom: Person): Person {
  if (who.role !== 'owner') throw new Error('Only the owner takes a block away.')
  if (who.id === whom.id) throw new Error('Nobody takes away their own block.')
  return { ...whom, blocked: false }
}

export const nameOf = (person: Person): string => person.name
