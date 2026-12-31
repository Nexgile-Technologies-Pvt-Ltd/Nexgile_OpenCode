/** Where a database of an area is asked in plain language: `connections/all/orders-db/questions`. `?table=orders` is what is open, and `?talk=<id>` the conversation beside it. */
import { areaPath } from '../state/address.ts'

/** The last part of the address, behind the name of the connection. */
export const QUESTIONS = 'questions'
export const questionsPath = (area: string, connection: string): string => areaPath(area, 'connections', 'all', connection, QUESTIONS)

/** The same page with something else open. Null takes it out of the address. */
export function openedAt(path: string, now: URLSearchParams, open: Readonly<Record<string, string | null>>): string {
  const query = new URLSearchParams(now)
  for (const [name, value] of Object.entries(open)) {
    if (value === null) query.delete(name)
    else query.set(name, value)
  }
  return query.size === 0 ? path : `${path}?${query}`
}
