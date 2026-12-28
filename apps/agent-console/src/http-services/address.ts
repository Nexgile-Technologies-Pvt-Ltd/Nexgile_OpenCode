/** Where the pages for a connection over HTTP are, and for whom: `areas/finance/connections/http/yardly`, and `connections/new-http` for a further one. */
import { type AreaOfMe, maySee } from '../pages/index.ts'
import { areaPath } from '../state/address.ts'

/** Null: a new one. */
export const httpPath = (area: string, name: string | null): string => (name === null ? areaPath(area, 'connections', 'new-http') : areaPath(area, 'connections', 'http', name))

/** Only an administrator saves one, and only where pages may change settings. */
export const mayConnect = ({ roles, features }: Pick<AreaOfMe, 'roles' | 'features'>, needs: 'connections.save' | 'other_agents.save' = 'connections.save'): boolean => maySee({ needs }, roles) && (features?.includes('settings') ?? false)
