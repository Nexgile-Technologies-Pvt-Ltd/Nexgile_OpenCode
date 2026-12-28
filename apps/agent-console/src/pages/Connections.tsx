/**
 * `areas/<area>/connections`: the systems outside this Runtime with which agents work, in two lists.
 * - The catalogue of ready connections, and `connections/ready/<system>`: all that one of them can do (docs/agents/ready-connections.md).
 * - The MCP servers, in `connections?list=mcp`, `connections/new-mcp`: add one, and `connections/<name>`: one of them (docs/agents/mcp.md).
 */
import type { ReactNode } from 'react'
import { serversPath } from '../mcp/address.ts'
import { AddServer } from '../mcp/pages/AddServer.tsx'
import { ServerList } from '../mcp/pages/ServerList.tsx'
import { ServerPage } from '../mcp/pages/ServerPage.tsx'
import { useAnswer, useConsole, usePlace, useTexts } from '../state/console.tsx'
import { cataloguePath } from '../systems/address.ts'
import { CataloguePage } from '../systems/pages/CataloguePage.tsx'
import { SystemPage } from '../systems/pages/SystemPage.tsx'
import { Tabs } from '../ui/Tabs.tsx'
import { type AreaOfMe, type ConsolePageProps, isHere, maySee } from './index.ts'

export function Connections({ area, rest }: ConsolePageProps) {
  const { address } = useConsole()
  usePlace()
  const [hasReady, hasServers] = [isHere({ feature: 'connections' }, area), isHere({ feature: 'mcp' }, area)]
  const [part, app, tab = ''] = rest
  if (hasReady && part === 'ready' && app !== undefined) return <SystemPage key={app} area={area} app={app} tab={tab} />
  const isOfServers = hasServers && (!hasReady || part !== undefined || address.query().get('list') === 'mcp')
  const lists = hasReady && hasServers && part === undefined ? <Lists area={area.id} isOfServers={isOfServers} /> : undefined
  return isOfServers ? <Servers area={area} name={part} above={lists} /> : <CataloguePage area={area} above={lists} />
}

function Lists({ area, isOfServers }: { area: string; isOfServers: boolean }) {
  const { t } = useTexts()
  return (
    <Tabs
      label={t('connections.lists')}
      tabs={[
        { to: cataloguePath(area), name: t('connections.ready'), isShown: !isOfServers },
        { to: serversPath(area), name: t('mcp.servers'), isShown: isOfServers },
      ]}
    />
  )
}

function Servers({ area, name, above }: { area: AreaOfMe; name: string | undefined; above: ReactNode }) {
  const known = useAnswer('mcp_servers.list', { params: { area: area.id } })
  if (name === undefined) return <ServerList area={area} known={known} above={above} />
  if (name === 'new-mcp' && maySee({ needs: 'mcp_servers.save' }, area.roles)) return <AddServer key={area.id} area={area} known={known} />
  return <ServerPage key={`${area.id} ${name}`} area={area} name={name} known={known} />
}
