/** Where the pages for a database are: `areas/finance/connections/new-database?system=snowflake` for a further one, and `connections/database/sales`. */
import { areaPath } from '../state/address.ts'

/** Null: a new one. */
export const databasePath = (area: string, name: string | null, system: string | null = null): string =>
  name === null ? `${areaPath(area, 'connections', 'new-database')}${system === null ? '' : `?${new URLSearchParams({ system })}`}` : areaPath(area, 'connections', 'database', name)
