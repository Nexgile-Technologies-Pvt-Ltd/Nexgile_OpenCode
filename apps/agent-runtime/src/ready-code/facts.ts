/** What an example for one workflow or one agent has to know (TLK-3): its fields, its starts, what it asks, and what this area allows. Never a value of a case. docs/agents/ready-code.md */
import { choicesOfStart, choicesToSee, type ChoicesToSee } from '@nexgile/agent-runtime/connection-choices'
import { getOffer, getServed, listActiveReleases, listAreaPeople, listOfferCallers, listWebhooks } from '@nexgile/agent-runtime/store'
import { personNeedOf } from '@nexgile/agent-spec/changes'
import { type PackageFacts, packageFacts } from '@nexgile/agent-spec/program-facts'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { choicesNow } from '../area-settings/connection-choices.ts'
import { cardUrlOf, urlOf } from '../asked/offers.ts'
import { hasFeature } from '../features.ts'
import type { Caller } from '../http/caller.ts'
import { MAY_START, rolesOf, seesAllRuns } from '../runs/may-see.ts'
import type { Runtime } from '../runtime.ts'
import { mayStart, mayTalk, startByHand } from './grant.ts'

/** So many people are named for whoever may not do it themselves. */
const MOST_NAMED = 5
export interface ReadyName {
  kind: 'workflow' | 'agent'
  package: string
  name: string
}

export interface ReadyFacts extends ReadyName, Omit<PackageFacts, 'talks'> {
  /** Where the Runtime is for programs. */
  address: string
  /** Two packages of the area have a workflow of this name, so a start has to say which. */
  isNameTwice: boolean
  /** For others over A2A. `isPartOn`: the area has the part. `isOpen`: an administrator has opened it. `address`: where it is, also before that when somebody has said something about it. `callers`: the keys that may ask, for an administrator, who says it anew with each change. */
  a2a: { isPartOn: boolean; isOpen: boolean; address: string | null; card: string | null; version: number; areaVersion: number; isAreaOpen: boolean; callers: string[] }
  /** Where it is a tool over MCP. */
  tool: string
  /** The hosts that an administrator allows for calls of a run, such as `shop.example.com`. Null for whoever only has a role of a package: which systems there are is not told to them. */
  webhookHosts: string[] | null
  hasFiles: boolean
  hasChat: boolean
  /** Where the area has several connections under one name: for each name the choice that an example names, `{ supplier: "south" }`. Only what the caller may choose. */
  connections: Record<string, string>
  /** What there is to choose, for whoever wants another one in the example. */
  choices: ChoicesToSee[]
  /** What the caller themselves may do here. */
  may: { start: boolean; /** The start by hand that is for them. Null: there is none. */ startWith: string | null; talk: boolean; makeKey: boolean }
  /** Who can make a key or give a role: the names of administrators, for whoever is none. */
  administrators: string[]
}

export const toolUrlOf = ({ address: { origin, path } }: Runtime['settings'], area: string, { kind, package: name, name: id }: ReadyName): string => `${origin}${path}/api/v1/areas/${area}/${kind}s/${name}/${id}/mcp`

/** The package of it, when the caller may see it. Null: there is no such thing here for them. */
export async function packageFor(runtime: Runtime, area: string, { kind, package: name, name: id }: ReadyName, caller: Caller): Promise<AgentPackage | null> {
  const pkg = await runtime.releases.active(area, name)
  if (!pkg || !Object.hasOwn(kind === 'agent' ? pkg.agents : pkg.workflows, id)) return null
  if (seesAllRuns(caller, area)) return pkg
  // a role that only a package names shows what is open to it
  const roles = rolesOf(caller, area)
  return (kind === 'agent' ? mayTalk(roles, pkg, id) : mayStart(roles, pkg, id)) ? pkg : null
}

export async function factsFor(runtime: Runtime, area: string, of: ReadyName, caller: Caller): Promise<ReadyFacts | null> {
  const { settings, store, releases, clock } = runtime
  const pkg = await packageFor(runtime, area, of, caller)
  if (!pkg) return null
  const { kind, package: name, name: id } = of
  const isAgent = kind === 'agent'
  const has = (feature: Parameters<typeof hasFeature>[2]): boolean => hasFeature(settings, area, feature)
  const roles = rolesOf(caller, area)
  const isAdministrator = caller.kind === 'person' && roles.has('administrator')
  const now = clock.now()
  const { row, served, hosts, others, people, callers } = await store.inArea(area, async (tx) => ({
    row: await getOffer(tx, of), served: await getServed(tx), hosts: (await listWebhooks(tx, now)).filter((one) => one.kind === 'host' && one.offAt === null).map((one) => one.address),
    others: (await listActiveReleases(tx)).filter((one) => one.package !== name), people: isAdministrator ? [] : await listAreaPeople(tx, { role: 'administrator', limit: MOST_NAMED }), callers: isAdministrator ? await listOfferCallers(tx, now) : [],
  }), 'ready_code.facts')
  const { talks, ...known } = packageFacts(pkg, of)!
  let isNameTwice = false
  if (!isAgent) for (const other of others) if (Object.hasOwn((await releases.active(area, other.package))?.workflows ?? {}, id)) isNameTwice = true
  const { origin, path } = settings.address
  const choices = choicesToSee(choicesOfStart(choicesNow(settings, runtime.areaSettings)(area), pkg, { part: isAgent ? 'agents' : 'workflows', id }), { roles, keys: caller.kind === 'access_key' ? [caller.id] : [] })
  return {
    ...of, ...known, address: `${origin}${path}`, isNameTwice, needsPerson: !isAgent && (await needsPerson(runtime, area, pkg, id, [...known.starts.api, ...known.starts.manual][0])),
    a2a: {
      isPartOn: has('a2a'), isOpen: has('a2a') && served.isOn && row?.isOn === true, address: row && urlOf(settings, area, row.address), card: row && cardUrlOf(settings, area, row.address), version: row?.version ?? 0,
      areaVersion: served.version, isAreaOpen: served.isOn, callers: callers.filter((one) => one.address === row?.address).map((one) => one.key),
    },
    tool: toolUrlOf(settings, area, of), webhookHosts: seesAllRuns(caller, area) ? hosts.sort() : null, hasFiles: has('files'), hasChat: has('chat') && talks, choices, connections: exampleChoices(choices),
    may: { start: caller.kind === 'person' ? !isAgent && mayStart(roles, pkg, id) : MAY_START.some((role) => roles.has(role)), startWith: (caller.kind === 'person' && !isAgent && startByHand(roles, pkg, id)) || null, talk: isAgent && mayTalk(roles, pkg, id), makeKey: isAdministrator },
    administrators: people.map((one) => one.name),
  }
}

/** The usual one, or else one that a key may choose as well: a role does not come with a key. */
const exampleChoices = (all: readonly ChoicesToSee[]): Record<string, string> =>
  Object.fromEntries(all.flatMap(({ name: connection, usual, choices }) => {
    const open = choices.filter((one) => one.isForYou)
    const key = usual ?? (open.find((one) => one.for === null) ?? open[0])?.key
    return key === undefined ? [] : [[connection, key] as const]
  }))

/** Also what the workflows of other packages need that it uses. */
async function needsPerson(runtime: Runtime, area: string, pkg: AgentPackage, id: string, start: string | undefined): Promise<boolean> {
  if (start === undefined) return personNeedOf(pkg, id) !== null
  const form = await runtime.starts.form(area, `${pkg.manifest.name}.${id}.${start}`)
  return 'reason' in form ? personNeedOf(pkg, id) !== null : form.needsPerson !== null
}
