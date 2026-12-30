/** What the packages of an area have used of each other in a month: the route of the months knows it, and it is in no sum (docs/agents/usage.md). */
import type { Answer } from '../api/client.ts'
import type { Time } from './asked.ts'
import type { Days } from './report.ts'

type Months = Answer<'usage.get'>
export type Across = NonNullable<Months['lines'][number]['across']>
/** By the name of the package. */
export type AcrossPackages = Readonly<Record<string, Across>>

export const acrossOf = ({ lines }: Pick<Months, 'lines'>): AcrossPackages =>
  Object.fromEntries(lines.flatMap(({ package: name, across }) => (name !== null && across && across.others.length + across.calledBy.length > 0 ? [[name, across]] : [])))

/** The month that a time is, whole or until today. Null: it is no month. */
export function monthOf(time: Time, { from, to }: Days, today: string): string | null {
  if ('month' in time) return time.month
  if ('name' in time) return time.name.endsWith('_month') ? from.slice(0, 7) : null
  const month = from.slice(0, 7)
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10)
  return from.endsWith('-01') && to.startsWith(month) && (to === last || to === today) ? month : null
}
