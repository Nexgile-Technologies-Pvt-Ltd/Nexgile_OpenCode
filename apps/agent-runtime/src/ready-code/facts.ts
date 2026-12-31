/** What an example for one workflow or one agent has to know (TLK-3): its fields, its starts, what it asks, and what this area allows. Never a value of a case. docs/agents/ready-code.md */
import { getOffer, getServed, listActiveReleases, listAreaPeople, listOfferCallers, listWebhooks } from '@nexgile/agent-runtime/store'
import { personNeedOf } from '@nexgile/agent-spec/changes'
import { fieldsOfWorkflow } from '@nexgile/agent-spec/places'
import { type AgentPackage, askShape, type AskStep, type ObjectData, walkSteps } from '@nexgile/agent-spec/schema'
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

export interface ReadyFacts extends ReadyName {
  title: string
  description: string | null
  packageTitle: string
  /** Of the active release: the example is as new as this. */
  version: string
  /** Where the Runtime is for programs. */
  address: string
  /** The fields of the input and of the result, as the package has them. Null for an agent: it takes a message and gives an answer. */
  input: ObjectData | null
  output: ObjectData | null
  /** Two packages of the area have a workflow of this name, so a start has to say which. */
  isNameTwice: boolean
  /** The starts of the workflow that programs use, and those by hand, with their names. */
  starts: { api: string[]; manual: string[] }
  /** The workflow uses the access or a limit of a person, so it only works in the name of one. */
  needsPerson: boolean
  /** The first question that the workflow asks: its title, the fields of its answer, and who is asked. */
  question: { title: string; to: string; form: ObjectData } | null
  /** Of an agent with which nobody talks: the workflows in which it works. */
  workflows: Array<{ name: string; title: string }>
  /** For others over A2A. `isPartOn`: the area has the part. `isOpen`: an administrator has opened it. `address`: where it is, also before that when somebody has said something about it. `callers`: the keys that may ask, for an administrator, who says it anew with each change. */
  a2a: { isPartOn: boolean; isOpen: boolean; address: string | null; card: string | null; version: number; areaVersion: number; isAreaOpen: boolean; callers: string[] }
  /** Where it is a tool over MCP. */
  tool: string
  /** The hosts that an administrator allows for calls of a run, such as `shop.example.com`. Null for whoever only has a role of a package: which systems there are is not told to them. */
  webhookHosts: string[] | null
  hasFiles: boolean
  hasChat: boolean
  /** What the package of an agent gives people to begin with, in its own words. */
  examples: readonly string[]
  /** What the caller themselves may do here. */
  may: { start: boolean; /** The start by hand that is for them. Null: there is none. */ startWith: string | null; talk: boolean; makeKey: boolean }
  /** Who can make a key or give a role: the names of administrators, for whoever is none. */
  administrators: string[]
}

const firstQuestion = (pkg: AgentPackage, id: string): AskStep | null => {
  let found: AskStep | null = null
  walkSteps(pkg.workflows[id]!, (step) => {
    if (found === null && step.kind === 'ask') found = step
  })
  return found
}
/** The workflows in which an agent works, those that programs start first. */
function workflowsWith(pkg: AgentPackage, agent: string): Array<{ name: string; title: string }> {
  const all = Object.values(pkg.workflows).filter((workflow) => {
    let works = false
    walkSteps(workflow, (step) => {
      if ('agent' in step && step.agent === agent) works = true
    })
    return works
  })
  const rank = ({ triggers }: (typeof all)[number]) => (triggers.some(({ kind }) => kind === 'api') ? 0 : triggers.some(({ kind }) => kind === 'manual') ? 1 : 2)
  return all.sort((one, other) => rank(one) - rank(other) || one.title.localeCompare(other.title, 'en')).map(({ id, title }) => ({ name: id, title }))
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
  const { title, description } = (isAgent ? pkg.agents[id] : pkg.workflows[id])!
  const workflow = isAgent ? null : pkg.workflows[id]!
  const startsOf = (wanted: 'api' | 'manual'): string[] => workflow?.triggers.filter((one) => one.kind === wanted).map((one) => one.id) ?? []
  const question = workflow && firstQuestion(pkg, id)
  let isNameTwice = false
  if (workflow) for (const other of others) if (Object.hasOwn((await releases.active(area, other.package))?.workflows ?? {}, id)) isNameTwice = true
  const { origin, path } = settings.address
  const starts = { api: startsOf('api'), manual: startsOf('manual') }
  return {
    ...of, title, description: description ?? null, packageTitle: pkg.manifest.title, version: pkg.manifest.version, address: `${origin}${path}`,
    input: workflow?.input ?? null, output: workflow && fieldsOfWorkflow(pkg, id), isNameTwice, starts,
    needsPerson: workflow !== null && (await needsPerson(runtime, area, pkg, id, [...starts.api, ...starts.manual][0])),
    question: question && { title: question.title, to: question.to, form: askShape(question) },
    workflows: isAgent ? workflowsWith(pkg, id) : [],
    a2a: {
      isPartOn: has('a2a'), isOpen: has('a2a') && served.isOn && row?.isOn === true, address: row && urlOf(settings, area, row.address), card: row && cardUrlOf(settings, area, row.address), version: row?.version ?? 0,
      areaVersion: served.version, isAreaOpen: served.isOn, callers: callers.filter((one) => one.address === row?.address).map((one) => one.key),
    },
    tool: toolUrlOf(settings, area, of), webhookHosts: seesAllRuns(caller, area) ? hosts.sort() : null, hasFiles: has('files'), hasChat: isAgent && has('chat') && pkg.agents[id]!.chat !== undefined,
    examples: isAgent ? (pkg.agents[id]!.chat?.examples ?? []) : [],
    may: { start: caller.kind === 'person' ? workflow !== null && mayStart(roles, pkg, id) : MAY_START.some((role) => roles.has(role)), startWith: (caller.kind === 'person' && workflow && startByHand(roles, pkg, id)) || null, talk: isAgent && mayTalk(roles, pkg, id), makeKey: isAdministrator },
    administrators: people.map((one) => one.name),
  }
}

/** Also what the workflows of other packages need that it uses. */
async function needsPerson(runtime: Runtime, area: string, pkg: AgentPackage, id: string, start: string | undefined): Promise<boolean> {
  if (start === undefined) return personNeedOf(pkg, id) !== null
  const form = await runtime.starts.form(area, `${pkg.manifest.name}.${id}.${start}`)
  return 'reason' in form ? personNeedOf(pkg, id) !== null : form.needsPerson !== null
}
