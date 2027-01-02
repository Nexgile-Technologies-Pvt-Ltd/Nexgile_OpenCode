/**
 * `areas/<area>/connections`: the systems outside this Runtime with which agents work, in up to four lists.
 * - All connections of the area, and `connections/all/<name>`: one of them, whatever its kind. `connections/new-connection` adds one (docs/agents/connections.md).
 *   `connections/all/<name>/questions`: what the tables of a database mean, and a place to ask it in plain language (docs/agents/questions.md#in-the-console).
 * - The catalogue of ready connections, in `connections?list=ready`, and `connections/ready/<system>`: all that one of them can do (docs/agents/ready-connections.md).
 *   `connections/together/<id>`: several of them on one page, such as those that work together in a ready project of the app store.
 * - The agents of other platforms, in `connections?list=agents`, `connections/new-a2a`: add one, and `connections/a2a/<name>`: one of them
 *   (docs/agents/other-agents.md).
 * - Where a start chooses one of several connections, in `connections?list=choices` (docs/agents/connection-choices.md).
 * - The MCP servers, in `connections?list=mcp`, `connections/new-mcp`: add one, and `connections/<name>`: one of them (docs/agents/mcp.md).
 */
import { loadSystems } from '@nexgile/agent-connectors/late'
import type { ComponentProps } from 'react'
import { QUESTIONS } from '../asking/address.ts'
import { connectionsPath } from '../connections/address.ts'
import { withLateTexts } from '../i18n/index.ts'
import { serversPath } from '../mcp/address.ts'
import { agentsPath } from '../other-agents/address.ts'
import { OpenPage } from '../shell/OpenPage.tsx'
import { useWhileOff } from '../shell/while-off.tsx'
import { useConsole, usePlace, useTexts } from '../state/console.tsx'
import { cataloguePath } from '../systems/address.ts'
import { Tabs } from '../ui/Tabs.tsx'
import { type ConsolePageProps, isHere } from './index.ts'

/** Loaded when somebody opens them: each of these pages is large, and nobody waits for the code of the others. */
const ALL = { path: 'connections/all', load: async () => (await withLateTexts(import('../connections/pages/AllConnections.tsx'), 'agents.stop.covers', 'changes', 'connect', 'connect.app', 'connect.check', 'connect.documents', 'connect.field', 'connect.kind', 'connect.list', 'connections', 'connections.account', 'connections.actions', 'connections.setUp', 'content.kind', 'database', 'mcp', 'runs.list', 'setting')).AllConnections }
const ADD = { path: 'connections/new', load: async () => (await withLateTexts(import('../connections/pages/AddConnection.tsx'), 'a2a', 'agents.stop.covers', 'changes', 'connect', 'connect.app', 'connect.check', 'connect.documents', 'connect.field', 'connect.kind', 'connect.list', 'connections', 'connections.actions', 'connections.setUp', 'content.kind', 'database', 'mcp', 'runs.list', 'setting')).AddConnection }
const CATALOGUE = {
  path: 'connections/catalogue',
  load: async () => {
    const [{ CataloguePage }, systems] = await Promise.all([import('../systems/pages/CataloguePage.tsx'), loadSystems()])
    return (props: Pick<ComponentProps<typeof CataloguePage>, 'area' | 'above'>) => <CataloguePage {...props} systems={systems} />
  },
}
const SYSTEM = { path: 'connections/system', load: async () => (await import('../systems/pages/SystemPage.tsx')).SystemPage }
const ASK = { path: 'connections/questions', load: async () => (await withLateTexts(import('../asking/pages/AskPage.tsx'), 'asking')).AskPage }
const TOGETHER = { path: 'connections/together', load: async () => (await withLateTexts(import('../systems/pages/Together.tsx'), 'changes', 'connect.app', 'connections', 'connections.actions', 'connections.together')).Together }
const AGENTS = { path: 'connections/a2a', load: async () => (await withLateTexts(import('../other-agents/pages/OtherAgents.tsx'), 'a2a', 'agents.stop.covers', 'changes', 'connect', 'connect.check', 'connect.field', 'connect.kind', 'connections', 'connections.actions', 'content.kind', 'mcp', 'runs.list', 'setting')).OtherAgents }
const CHOICES = { path: 'connections/choices', load: async () => (await withLateTexts(import('../choices/pages/ChoicesPage.tsx'), 'alerts', 'changes', 'choices', 'connect.kind', 'connections', 'setting')).ChoicesPage }
const SERVERS = { path: 'connections/mcp', load: async () => (await withLateTexts(import('../mcp/pages/Servers.tsx'), 'changes', 'connections', 'documents', 'mcp', 'runs.list')).Servers }

/** Each of them stands in the address before the name of a connection. `http` and `database` are from before all kinds had one page. */
const ONE = ['all', 'http', 'database']
const NEW = ['new-connection', 'new-http', 'new-database']
/** What stands below the page and belongs to all connections. A server has none of these names in front of its own. */
const OF_ALL = ['ready', 'together', ...NEW, ...ONE]

export function Connections(props: ConsolePageProps) {
  const { area, me, rest } = props
  const { address } = useConsole()
  usePlace()
  const [hasAll, hasAgents, hasServers] = [isHere({ feature: 'connections' }, area), isHere({ feature: 'a2a' }, area), isHere({ feature: 'mcp' }, area)]
  const [whileNotAll, whileNoAgents] = [useWhileOff(hasAll), useWhileOff(hasAgents)]
  const [part, name, tab = ''] = rest
  if (!hasAll && part !== undefined && OF_ALL.includes(part) && (name !== undefined || NEW.includes(part))) return whileNotAll
  if (!hasAgents && (part === 'new-a2a' || (part === 'a2a' && name !== undefined))) return whileNoAgents
  if (hasAll && part === 'ready' && name !== undefined) return <OpenPage key={name} page={SYSTEM} area={area} app={name} tab={tab} />
  if (hasAll && part === 'together' && name !== undefined) return <OpenPage key={name} page={TOGETHER} area={area} id={name} />
  if (hasAll && part !== undefined && NEW.includes(part)) return <OpenPage key={part} page={ADD} {...props} />
  if (hasAgents && (part === 'new-a2a' || (part === 'a2a' && name !== undefined))) return <OpenPage key={rest.join('/')} page={AGENTS} {...props} />
  const isOne = hasAll && part !== undefined && ONE.includes(part) && name !== undefined
  if (isOne && tab === QUESTIONS && isHere({ feature: 'questions' }, area)) return <OpenPage key={`${name}/${tab}`} page={ASK} area={area} me={me} name={name} />
  const has = { all: hasAll, ready: hasAll, agents: hasAgents, mcp: hasServers, choices: hasAll || hasServers }
  const query = address.query()
  // links of before the list of all connections: they lead to the catalogue
  const asked = query.get('list') ?? (query.has('group') || query.has('system') ? 'ready' : null)
  // the name behind the address is one of a server
  const list = part !== undefined && !isOne && hasServers ? 'mcp' : isOne ? 'all' : (LISTS.find((one) => one === asked && has[one]) ?? LISTS.find((one) => has[one])!)
  const shown = LISTS.filter((one) => has[one])
  const lists = (part === undefined || isOne) && shown.length > 1 ? <Lists area={area.id} shown={shown} list={list} /> : undefined
  if (list === 'all') return <OpenPage key={ALL.path} page={ALL} area={area} me={me} name={isOne ? name : null} lists={lists} />
  if (list === 'choices') return <OpenPage key={CHOICES.path} page={CHOICES} area={area} me={me} lists={lists} />
  if (list === 'agents') return <OpenPage key={AGENTS.path} page={AGENTS} {...props} rest={[]} lists={lists} />
  return list === 'mcp' ? <OpenPage key={SERVERS.path} page={SERVERS} area={area} name={part} above={lists} /> : <OpenPage key={CATALOGUE.path} page={CATALOGUE} area={area} above={lists} />
}

const LISTS = ['all', 'ready', 'agents', 'mcp', 'choices'] as const
type List = (typeof LISTS)[number]

function Lists({ area, shown, list }: { area: string; shown: readonly List[]; list: List }) {
  const { t } = useTexts()
  const tabs = {
    all: { to: connectionsPath(area), name: t('connect.list.all') },
    ready: { to: cataloguePath(area), name: t('connections.ready') },
    agents: { to: agentsPath(area), name: t('connections.agents') },
    mcp: { to: serversPath(area), name: t('connections.servers') },
    choices: { to: `${connectionsPath(area)}?list=choices`, name: t('connections.choices') },
  }
  return <Tabs label={t('connections.lists')} tabs={shown.map((one) => ({ ...tabs[one], isShown: one === list }))} />
}
