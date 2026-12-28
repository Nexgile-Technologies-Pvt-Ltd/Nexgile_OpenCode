/**
 * `areas/<area>/connections`: the systems outside this Runtime with which agents work, in two lists.
 * - The catalogue of ready connections, and `connections/ready/<system>`: all that one of them can do (docs/agents/ready-connections.md).
 * - A service with an HTTP interface, `connections/http/<name>`, and `connections/new-http`: a further one (docs/agents/sign-ins.md).
 * - The MCP servers, in `connections?list=mcp`, `connections/new-mcp`: add one, and `connections/<name>`: one of them (docs/agents/mcp.md).
 */
import { serversPath } from '../mcp/address.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import { useConsole, usePlace, useTexts } from '../state/console.tsx'
import { cataloguePath } from '../systems/address.ts'
import { CataloguePage } from '../systems/pages/CataloguePage.tsx'
import { SystemPage } from '../systems/pages/SystemPage.tsx'
import { Tabs } from '../ui/Tabs.tsx'
import { type ConsolePageProps, isHere } from './index.ts'

/** Loaded when somebody opens them: an area need not have MCP servers, and few people connect a service. */
const SERVERS = { path: 'connections/mcp', load: async () => (await import('../mcp/pages/Servers.tsx')).Servers }
const HTTP = { path: 'connections/http', load: async () => (await import('../http-services/pages/HttpConnection.tsx')).HttpConnection }

export function Connections(props: ConsolePageProps) {
  const { area, rest } = props
  const { address } = useConsole()
  usePlace()
  const [hasReady, hasServers] = [isHere({ feature: 'connections' }, area), isHere({ feature: 'mcp' }, area)]
  const [part, app, tab = ''] = rest
  if (hasReady && part === 'ready' && app !== undefined) return <SystemPage key={app} area={area} app={app} tab={tab} />
  if (hasReady && (part === 'new-http' || (part === 'http' && app !== undefined))) return <OpenPage key={rest.join('/')} page={HTTP} {...props} />
  const isOfServers = hasServers && (!hasReady || part !== undefined || address.query().get('list') === 'mcp')
  const lists = hasReady && hasServers && part === undefined ? <Lists area={area.id} isOfServers={isOfServers} /> : undefined
  return isOfServers ? <OpenPage key={SERVERS.path} page={SERVERS} area={area} name={part} above={lists} /> : <CataloguePage area={area} above={lists} />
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
