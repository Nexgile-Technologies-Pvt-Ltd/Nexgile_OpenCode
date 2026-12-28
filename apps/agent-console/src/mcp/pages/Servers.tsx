/** The MCP servers of an area: all of them, one of them (`name`), or the form for a further one. */
import type { ReactNode } from 'react'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { useAnswer } from '../../state/console.tsx'
import { AddServer } from './AddServer.tsx'
import { ServerList } from './ServerList.tsx'
import { ServerPage } from './ServerPage.tsx'

export function Servers({ area, name, above }: { area: AreaOfMe; name: string | undefined; above: ReactNode }) {
  const known = useAnswer('mcp_servers.list', { params: { area: area.id } })
  if (name === undefined) return <ServerList area={area} known={known} above={above} />
  if (name === 'new-mcp' && maySee({ needs: 'mcp_servers.save' }, area.roles)) return <AddServer key={area.id} area={area} known={known} />
  return <ServerPage key={`${area.id} ${name}`} area={area} name={name} known={known} />
}
