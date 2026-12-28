/** Where the pages for a database are: `areas/finance/connections/new-database?system=snowflake` for a further one. One that is there stands among all connections. */
import { onePath } from '../connections/address.ts'
import { areaPath } from '../state/address.ts'

/** Null: a new one. */
export const databasePath = (area: string, name: string | null, system: string | null = null): string =>
  name === null ? `${areaPath(area, 'connections', 'new-database')}${system === null ? '' : `?${new URLSearchParams({ system })}`}` : onePath(area, name)
