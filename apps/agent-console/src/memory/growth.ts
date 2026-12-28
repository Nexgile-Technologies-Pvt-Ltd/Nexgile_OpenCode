/** What the chart of the page Memory computes from the numbers of the Runtime. */
import type { Answer } from '../api/client.ts'

export type Growth = Answer<'memory.growth'>

export interface Month {
  /** When it began. */
  at: string
  /** Of the entries of today, those that were there at its end, and how many of them an agent has read. */
  entries: number
  used: number
  /** Those that were written in it. */
  added: number
}

const sum = (counts: Growth['counts'], what: 'entries' | 'used'): number => counts.reduce((all, one) => all + one[what], 0)

/** `agent`: as in the address, `<package>/<agent>`. Empty: all of them. */
export const countsOf = ({ counts }: Growth, agent: string): Growth['counts'] => (agent === '' ? counts : counts.filter((one) => `${one.package}/${one.agent}` === agent))

export function monthsOf({ months, counts }: Pick<Growth, 'months' | 'counts'>): Month[] {
  return months.map((at, month) => {
    const until = counts.filter((one) => one.month <= month)
    return { at, entries: sum(until, 'entries'), used: sum(until, 'used'), added: sum(until.filter((one) => one.month === month), 'entries') }
  })
}

export interface OfAgent {
  agent: string
  entries: number
  used: number
}

/** The agent with the most entries first. */
export const agentsOf = ({ counts }: Pick<Growth, 'counts'>): OfAgent[] =>
  [...Map.groupBy(counts, (one) => `${one.package}/${one.agent}`)].map(([agent, of]) => ({ agent, entries: sum(of, 'entries'), used: sum(of, 'used') })).sort((a, b) => b.entries - a.entries || a.agent.localeCompare(b.agent, 'en'))
