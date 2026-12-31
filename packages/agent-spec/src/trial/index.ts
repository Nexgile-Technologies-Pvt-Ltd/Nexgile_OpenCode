/**
 * What a release finds in a Runtime for a trial (HST-2, docs/agents/trial-runtime.md). Such a Runtime reaches no system of a company: each connection of a package leads to a
 * made-up system there, or is left out. Studio says that before somebody tries the release, and the machine of the trial then does it. Both ask here, so both say the same.
 */
import { summaryOf } from '../app-store/summary.ts'
import { otherCalls } from '../others/index.ts'
import { filesOfTest } from '../places/index.ts'
import { type AgentPackage, type Connection, modelLabelsOf, OWN_KINDS, type PackageTest, scriptsOfWork, walkSteps } from '../schema/index.ts'

/** The systems of the catalogue of ready connections that the machine of a trial has a made-up copy of. Where an administrator would agree in a browser, the copy has given the account already. */
export const TRIAL_APPS = ['algolia', 'apollo', 'arxiv', 'asana', 'box', 'contentful', 'docusign', 'dynamics', 'freshdesk', 'google-maps', 'hacker-news', 'hubspot', 'instagram', 'instantly', 'intercom', 'jira', 'linkedin', 'n8n', 'salesforce', 'sap-s4hana', 'shopify', 'stripe', 'successfactors', 'trello', 'workday', 'x', 'youtube', 'zendesk'] as const
export type TrialApp = (typeof TRIAL_APPS)[number]
/** The made-up accounting. It speaks HTTP as many systems do, so only the packages that know it by this name can use it. */
export const TRIAL_LEDGER = 'ledgerly'
/** A knowledge base that the trial makes itself, from the documents of the package that stand in for it (`test_documents`) (#2087). */
export const TRIAL_BASE = 'knowledge'
export const TRIAL_SYSTEMS = [TRIAL_LEDGER, 'servicenow', ...TRIAL_APPS, TRIAL_BASE] as const
export type TrialSystem = (typeof TRIAL_SYSTEMS)[number]

const isApp = (name: string | undefined): name is TrialApp => (TRIAL_APPS as readonly (string | undefined)[]).includes(name)

/** The made-up system behind a connection. Null: there is none, and it is left out. */
export function madeUpFor(name: string, { kind, app, test_documents: documents = [] }: Pick<Connection, 'kind' | 'app' | 'test_documents'>): TrialSystem | null {
  if (kind === 'knowledge') return documents.length > 0 ? TRIAL_BASE : null
  if (kind === 'http') return name === TRIAL_LEDGER ? TRIAL_LEDGER : null
  if (kind === 'servicenow') return kind
  return kind === 'app' && isApp(app) ? app : null
}

/** Its documents and tables came with it. A knowledge base without any of the package is an obstacle, and no system that is left out. */
const systemsOf = (pkg: AgentPackage): Array<[name: string, connection: Connection]> =>
  Object.entries(pkg.connections?.connections ?? {}).filter(([name, one]) => !OWN_KINDS.has(one.kind) && !(one.kind === 'knowledge' && madeUpFor(name, one) === null))

/**
 * Why no trial can have a release active, whatever is made up: it has code, which runs only in a sealed box; it searches in a knowledge base of the company, and brings no documents that
 * could stand in for it, or by meaning, which needs a model of its own; an agent asks for a model with a label, which is a promise about the model that nobody gives here; or it asks flows or agents of other packages, which are not here.
 */
export const TRIAL_OBSTACLES = ['code', 'knowledge_base', 'by_meaning', 'model_label', 'other_packages'] as const
export type TrialObstacle = (typeof TRIAL_OBSTACLES)[number]

export interface TrialExample {
  /** The test of the package that it comes from. */
  id: string
  title: string
  workflow: string
  input: Record<string, unknown>
}

export interface TrialOf {
  systems: Array<{ name: string; title: string; kind: Connection['kind']; madeUp: TrialSystem | null }>
  obstacles: TrialObstacle[]
  /** The roles of models and of people that it names. */
  models: string[]
  roles: string[]
  /** Those with whom people talk. */
  chats: Array<{ agent: string; title: string }>
  /** What people start by hand, those with an example first. `example`: the first of its examples. */
  starts: Array<{ workflow: string; trigger: string; title: string; example: { id: string; title: string } | null }>
}

/** By connection, the rows of its made-up system. */
export type Rows = NonNullable<PackageTest['start']>
const isSame = (a: Rows, b: Rows): boolean => JSON.stringify(a) === JSON.stringify(b)
/** The test that shows best what a package is for. Whoever makes a package can call one so. */
const NORMAL_CASE = 'a-normal-case'
/** A page can show no more, and none needs more. */
const MOST_EXAMPLES = 10
/** Of the input of one, as JSON. */
const LARGEST_EXAMPLE = 50_000

/** Whether a trial has everything that a test arranges: made-up systems with what they hold, and nothing else. */
function isArranged(pkg: AgentPackage, test: PackageTest): boolean {
  const { input, start = {} } = test
  if (test.faults || test.recorded || test.memory || test.kept || test.person || test.at !== undefined) return false
  const connections = pkg.connections?.connections ?? {}
  return Object.keys(start).every((name) => connections[name] && madeUpFor(name, connections[name]) !== null) && filesOfTest(test, pkg).length === 0 && JSON.stringify(input).length <= LARGEST_EXAMPLE
}
/** Whether somebody can do by hand what a test does: it begins a workflow with a start by hand and an input without files, and nothing else is arranged. */
const isByHand = (pkg: AgentPackage, test: PackageTest): boolean =>
  test.workflow !== undefined && (pkg.workflows[test.workflow]?.triggers.some(({ kind }) => kind === 'manual') ?? false) && isArranged(pkg, test)

/**
 * The tests of a package that people can do by hand, each as an example: `a-normal-case` first, then those in which nobody is asked something. A test says what the systems hold before it: `start` is what
 * the first example needs, and only those that need the same, or nothing, are examples beside it. Where nobody starts anything by hand, it is what the first talk needs (#2087): people can
 * ask the same there.
 */
export function examplesOf(pkg: AgentPackage): { start: Rows; examples: TrialExample[] } {
  const usable = Object.values(pkg.tests).filter((test) => isByHand(pkg, test)).sort((a, b) => Number(b.id === NORMAL_CASE) - Number(a.id === NORMAL_CASE) || Number(a.answers !== undefined) - Number(b.answers !== undefined))
  const talks = usable.length > 0 ? [] : Object.values(pkg.tests).filter((test) => test.talk !== undefined && isArranged(pkg, test))
  const start = [...usable, ...talks].find((test) => test.start)?.start ?? {}
  const examples = usable.filter((test) => !test.start || isSame(test.start, start)).slice(0, MOST_EXAMPLES)
  return { start, examples: examples.map(({ id, title, workflow, input }) => ({ id, title, workflow: workflow!, input })) }
}

/** A step of the kind `workbench`: its agent writes commands and programs. */
function hasWorkbench({ workflows }: AgentPackage): boolean {
  let has = false
  for (const workflow of Object.values(workflows)) walkSteps(workflow, ({ kind }) => void (has ||= kind === 'workbench'))
  return has
}

export function trialOf(pkg: AgentPackage): TrialOf {
  const { needs } = summaryOf(pkg)
  const { examples } = examplesOf(pkg)
  const agents = Object.values(pkg.agents)
  const starts = Object.entries(pkg.workflows).flatMap(([workflow, { title, triggers }]) => {
    const example = examples.find((one) => one.workflow === workflow)
    return triggers.filter(({ kind }) => kind === 'manual').map((one) => ({ workflow, trigger: one.id, title: one.title ?? title, example: example ? { id: example.id, title: example.title } : null }))
  })
  /** The one with the first example comes first, and that is the normal case. Those without an example come last. */
  const place = ({ example }: (typeof starts)[number]): number => (example === null ? examples.length : examples.findIndex(({ id }) => id === example.id))
  const stands: Record<TrialObstacle, boolean> = {
    code: Object.values(scriptsOfWork(pkg)).some((scripts) => scripts.length > 0) || agents.some(({ calculate, workbench }) => calculate !== undefined || workbench !== undefined) || hasWorkbench(pkg),
    knowledge_base: Object.entries(pkg.connections?.connections ?? {}).some(([name, one]) => one.kind === 'knowledge' && madeUpFor(name, one) === null),
    by_meaning: Object.values(pkg.reads).some(({ call }) => 'search' in call && call.by !== undefined && call.by !== 'words'),
    model_label: modelLabelsOf(agents).length > 0,
    other_packages: otherCalls(pkg).length > 0,
  }
  return {
    systems: systemsOf(pkg).map(([name, connection]) => ({ name, title: connection.title ?? name, kind: connection.kind, madeUp: madeUpFor(name, connection) })),
    obstacles: TRIAL_OBSTACLES.filter((one) => stands[one]),
    models: needs.models.map(({ name }) => name),
    roles: needs.roles,
    chats: agents.filter(({ chat }) => chat !== undefined).map(({ id, title }) => ({ agent: id, title })),
    starts: starts.sort((a, b) => place(a) - place(b)),
  }
}
