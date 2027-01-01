/** Where a new connection of a kind is made. Some kinds have a page of their own. */
import { databasePath } from '../databases/address.ts'
import { newServerPath } from '../mcp/address.ts'
import { agentPath } from '../other-agents/address.ts'
import { cataloguePath } from '../systems/address.ts'
import { addPath, type Wanted } from './address.ts'

export function newPath(area: string, { kind, ...wanted }: Wanted & { kind: string }): string {
  if (kind === 'sql') return databasePath(area, null, null, wanted)
  if (kind === 'mcp') return newServerPath(area)
  if (kind === 'a2a') return agentPath(area, null)
  return kind === 'app' && wanted.app === undefined ? cataloguePath(area) : addPath(area, { kind, ...wanted })
}
