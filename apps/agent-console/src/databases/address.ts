/** Where the pages for a database are: `areas/finance/connections/new-database?system=snowflake` for a further one. One that is there stands among all connections. */
import { onePath } from '../connections/address.ts'
import { areaPath } from '../state/address.ts'

/** `name` null: a new one. Then a release can say what it calls it, and to which page somebody goes on (`cameFrom`). */
export const databasePath = (area: string, name: string | null, system: string | null = null, { name: wanted, back }: { name?: string | null; back?: string | null } = {}): string => {
  if (name !== null) return onePath(area, name, '', back)
  const query = new URLSearchParams({ ...(system !== null && { system }), ...(wanted && { name: wanted }), ...(back && { back }) })
  return `${areaPath(area, 'connections', 'new-database')}${query.size === 0 ? '' : `?${query}`}`
}
