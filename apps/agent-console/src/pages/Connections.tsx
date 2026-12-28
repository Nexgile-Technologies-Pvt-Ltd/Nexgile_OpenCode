/**
 * `areas/<area>/connections`: the systems outside this Runtime with which agents work, in up to three lists.
 * - The catalogue of ready connections, and `connections/ready/<system>`: all that one of them can do (docs/agents/ready-connections.md).
 * - A database, `connections/database/<name>`, and `connections/new-database`: a further one (docs/agents/databases.md).
 * - A service with an HTTP interface, `connections/http/<name>`, and `connections/new-http`: a further one (docs/agents/sign-ins.md).
 * - The agents of other platforms, in `connections?list=agents`, `connections/new-a2a`: add one, and `connections/a2a/<name>`: one of them
 *   (docs/agents/other-agents.md).
 * - The MCP servers, in `connections?list=mcp`, `connections/new-mcp`: add one, and `connections/<name>`: one of them (docs/agents/mcp.md).
 */
import { serversPath } from '../mcp/address.ts'
import { agentsPath } from '../other-agents/address.ts'
import { withLateTexts } from '../i18n/index.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import { useConsole, usePlace, useTexts } from '../state/console.tsx'
import { cataloguePath } from '../systems/address.ts'
import { Tabs } from '../ui/Tabs.tsx'
import { type ConsolePageProps, isHere } from './index.ts'

/** Loaded when somebody opens them: each of these pages is large, and nobody waits for the code of the others. */
const CATALOGUE = { path: 'connections/catalogue', load: async () => (await import('../systems/pages/CataloguePage.tsx')).CataloguePage }
const SYSTEM = { path: 'connections/system', load: async () => (await import('../systems/pages/SystemPage.tsx')).SystemPage }
const AGENTS = { path: 'connections/a2a', load: async () => (await import('../other-agents/pages/OtherAgents.tsx')).OtherAgents }
const SERVERS = { path: 'connections/mcp', load: async () => (await import('../mcp/pages/Servers.tsx')).Servers }
const HTTP = { path: 'connections/http', load: async () => (await import('../http-services/pages/HttpConnection.tsx')).HttpConnection }
const DATABASE = { path: 'connections/database', load: async () => (await withLateTexts(import('../databases/pages/Database.tsx'), 'changes', 'connect', 'connections', 'database', 'setting')).Database }

export function Connections(props: ConsolePageProps) {
  const { area, rest } = props
  const { address } = useConsole()
  usePlace()
  const [hasReady, hasAgents, hasServers] = [isHere({ feature: 'connections' }, area), isHere({ feature: 'a2a' }, area), isHere({ feature: 'mcp' }, area)]
  const [part, app, tab = ''] = rest
  if (hasReady && part === 'ready' && app !== undefined) return <OpenPage key={app} page={SYSTEM} area={area} app={app} tab={tab} />
  if (hasReady && (part === 'new-http' || (part === 'http' && app !== undefined))) return <OpenPage key={rest.join('/')} page={HTTP} {...props} />
  if (hasReady && (part === 'new-database' || (part === 'database' && app !== undefined))) return <OpenPage key={rest.join('/')} page={DATABASE} {...props} />
  if (hasAgents && (part === 'new-a2a' || (part === 'a2a' && app !== undefined))) return <OpenPage key={rest.join('/')} page={AGENTS} {...props} />
  const has = { ready: hasReady, agents: hasAgents, mcp: hasServers }
  const asked = address.query().get('list')
  // the name behind the address is one of a server
  const list = part !== undefined && hasServers ? 'mcp' : (LISTS.find((one) => one === asked && has[one]) ?? LISTS.find((one) => has[one])!)
  const shown = LISTS.filter((one) => has[one])
  const lists = part === undefined && shown.length > 1 ? <Lists area={area.id} shown={shown} list={list} /> : undefined
  if (list === 'agents') return <OpenPage key={AGENTS.path} page={AGENTS} {...props} rest={[]} lists={lists} />
  return list === 'mcp' ? <OpenPage key={SERVERS.path} page={SERVERS} area={area} name={part} above={lists} /> : <OpenPage key={CATALOGUE.path} page={CATALOGUE} area={area} above={lists} />
}

const LISTS = ['ready', 'agents', 'mcp'] as const
type List = (typeof LISTS)[number]

function Lists({ area, shown, list }: { area: string; shown: readonly List[]; list: List }) {
  const { t } = useTexts()
  const tabs = {
    ready: { to: cataloguePath(area), name: t('connections.ready') },
    agents: { to: agentsPath(area), name: t('a2a.agents') },
    mcp: { to: serversPath(area), name: t('mcp.servers') },
  }
  return <Tabs label={t('connections.lists')} tabs={shown.map((one) => ({ ...tabs[one], isShown: one === list }))} />
}
