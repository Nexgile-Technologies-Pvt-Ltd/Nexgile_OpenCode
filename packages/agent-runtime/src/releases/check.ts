/**
 * What the Runtime asks a package again, although somebody checked and signed it: whether it runs here. The machine of the builder may have
 * had an older check, or none.
 */
import { basesIn, groupsIn } from '../knowledge-bases/users.ts'
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { checkPackage, WAITS_FOR_A_PERSON } from '@nexgile/agent-spec/check'
import type { OpenPackage } from '@nexgile/agent-spec/files'
import { SHAPES_BY_CHOICE } from '@nexgile/agent-spec/content-rules'
import { JUDGE_ROLE } from '@nexgile/agent-spec/judges'
import { howToTurnOn } from '@nexgile/agent-spec/parts'
import { MAIL_KINDS, type MailKind } from '@nexgile/agent-spec/mails'
import { type Agent, type AgentPackage, agentsOfTeam, isAppCall, LIST_PLACES, listFormAt, modelLabelsOf, needsApproval, OWN_KINDS, type Read, scriptsOfWork, walkSteps, type Workbench } from '@nexgile/agent-spec/schema'
import { linksFiles, movesFiles } from '@nexgile/agent-spec/places'
import { filesBeside } from '@nexgile/agent-spec/skills'
import { levelsOf, otherCalls } from '@nexgile/agent-spec/others'
import { rolesOfStep, rolesOfSteps } from '@nexgile/agent-spec/scores'
import { agentProblem } from '../agent-step/from-package.ts'
import { checkedWorkflow } from '../interpreter/checked.ts'
import { CannotRun } from '../interpreter/problems.ts'
import { addressOf } from '../people/outside/address.ts'
import type { LabelsMissing, ReleaseProblem } from './types.ts'

/** At most so many are named: whoever repairs a package has the check of the command line, which names all. */
export const MOST_PROBLEMS = 50

export function problemsOf(opened: OpenPackage<AgentPackage>): ReleaseProblem[] {
  const { model } = opened
  // what only waits for its owner comes last: a try goes on without those, and must see everything else
  const { waiting = [], own: problems = [] }: { waiting?: ReleaseProblem[]; own?: ReleaseProblem[] } = Object.groupBy(
    checkPackage({ ok: true, package: opened, problems: [] }, { cedar, apps: ALL_FACTS, only: 'error' }).findings, ({ code }) => (WAITS_FOR_A_PERSON.has(code) ? 'waiting' : 'own'),
  )
  if (problems.length > 0) return [...problems, ...waiting].slice(0, MOST_PROBLEMS)
  // The same words as a run would fail with
  const said = (work: () => string | null): string | null => {
    try {
      return work()
    } catch (error) {
      if (error instanceof CannotRun) return error.message
      throw error
    }
  }
  for (const id of Object.keys(model.agents)) {
    const message = said(() => agentProblem(model, id))
    if (message) problems.push({ file: `agents/${id}.yaml`, code: 'wrong_value', message })
  }
  for (const id of Object.keys(model.workflows)) {
    const message = said(() => (checkedWorkflow(model, id), null))
    if (message) problems.push({ file: `workflows/${id}.yaml`, code: 'wrong_value', message })
  }
  // asking them comes in the next part of this task (#2459). Until then such a release is not taken, because a question that asks one source of several has a wrong answer
  for (const { id, call } of Object.values(model.reads)) {
    if ('question' in call && call.across) problems.push({ file: `ontology/reads/${id}.yaml`, code: 'wrong_value', message: `The read "${id}" asks several sources in one question ("across"), and this version of the Runtime cannot do that yet. Write a read for each source.` })
  }
  return [...problems, ...waiting].slice(0, MOST_PROBLEMS)
}

/** The names in `connections.yaml`: each has to be set up in an area before the release is active there. The documents and tables of the package came with it, and a knowledge base is no matter of the settings (`basesOf`). */
export const connectionsOf = (pkg: AgentPackage): string[] => Object.entries(pkg.connections?.connections ?? {}).flatMap(([name, { kind }]) => (OWN_KINDS.has(kind) || kind === 'knowledge' ? [] : [name])).sort()

/** Its connections through which something is read for a decision. */
export const decidingOf = (pkg: AgentPackage): ReadonlySet<string> => new Set(Object.values(pkg.reads).flatMap(({ connection, use }) => (use === 'decide' ? [connection] : [])))

/** The knowledge bases of the area that it names, one by one or as several that are searched as one, with the connections that lead there. `decides`: a read with one of them is for a decision. */
export function basesOf(pkg: AgentPackage): Array<{ base: string; connections: string[]; decides: boolean }> {
  const deciding = decidingOf(pkg)
  const named = [...basesIn(pkg), ...[...groupsIn(pkg)].flatMap(([name, group]) => ('bases' in group ? group.bases.map((base) => [name, base] as const) : []))]
  return [...Map.groupBy(named, ([, base]) => base)].map(([base, named]) => ({ base, connections: named.map(([name]) => name).sort(), decides: named.some(([name]) => deciding.has(name)) })).sort((a, b) => (a.base < b.base ? -1 : 1))
}

/** For its answers, for the summary of a long conversation, for what is worth keeping of a case, and for the sources of its sentences. */
const modelsOfAgent = ({ model, chat, memory, sources }: Agent): string[] => [...new Set([model, chat?.history?.model, memory?.propose?.model, sources?.model].filter((role) => role !== undefined))]

/** The models that the agents, the steps with scores and the content rules ask for, by their role, and those that only stand in for one. */
export function modelsOf(pkg: AgentPackage): { needed: string[]; reserves: string[] } {
  // one looks for the topics that the package does not want
  const needed = new Set([...Object.values(pkg.agents).flatMap(modelsOfAgent), ...rolesOfSteps(pkg), ...((pkg.manifest.content_rules?.topics ?? []).length > 0 ? [JUDGE_ROLE] : [])])
  const reserves = [...needed].flatMap((role) => pkg.models?.models[role]?.reserve ?? []).filter((role) => !needed.has(role))
  return { needed: [...needed].sort(), reserves: [...new Set(reserves)].sort() }
}

/** Whether it does something with a kind of value that is found by choice (GRD-7): in its head, before it keeps a document, or in what a connection may not tell. */
export function asksForChosen({ manifest: { content_rules: rules }, workflows, connections }: Pick<AgentPackage, 'manifest' | 'workflows' | 'connections'>): boolean {
  if (rules?.hidden_as !== undefined) return true
  const kinds: unknown[] = (rules?.data ?? []).flatMap((rule) => rule.kinds)
  for (const workflow of Object.values(workflows)) walkSteps(workflow, (step) => void (step.kind === 'keep-in-knowledge' && kinds.push(...(step.hide ?? []))))
  for (const connection of Object.values(connections?.connections ?? {})) if ('hide' in connection && Array.isArray(connection.hide)) kinds.push(...connection.hide)
  return kinds.some((kind) => SHAPES_BY_CHOICE.some((one) => one === kind))
}
/** Whether it names the topics that its agents speak about alone. The model `judge` sorts the texts, or the search by meaning, so an area needs one of the two. */
export const sortsTopics = ({ manifest }: Pick<AgentPackage, 'manifest'>): boolean => manifest.content_rules?.only_topics !== undefined

/**
 * The agents whose answers come from this role, or for whom it stands in, and that cannot do their work with a model that calls no tools: they read, act, ask
 * a rule or another agent, remember, open a skill or a file, calculate, or write files. All of these are tools for a model.
 */
export function agentsWithTools(pkg: AgentPackage, role: string): string[] {
  return Object.values(pkg.agents).flatMap(({ id, model, tools, team, skills = [], always_read: always = [], memory, calculate, write_files: writes }) => {
    const isOfRole = model === role || pkg.models?.models[model]?.reserve === role
    return isOfRole && (tools.length > 0 || (team?.helpers.length ?? 0) > 0 || skills.length > 0 || always.some((skill) => filesBeside(pkg.skillFiles, skill).length > 0) || memory !== undefined || calculate !== undefined || writes !== undefined) ? [id] : []
  })
}

/**
 * What the models of an area lack for the agents of a package: a helper reads what the agents above it read, and needs their labels too. One of another
 * package works with the models of its own.
 */
export function labelsMissing(pkg: AgentPackage, lacks: (role: string, asked: readonly string[]) => readonly string[]): LabelsMissing[] {
  const callers = new Map<string, Agent[]>()
  for (const agent of Object.values(pkg.agents)) for (const helper of agentsOfTeam(pkg.agents, agent.id)) if (helper !== agent.id) callers.set(helper, [...(callers.get(helper) ?? []), agent])
  // the model that a step names for the sources reads what the agent has read
  const ofSteps = new Map<string, string[]>()
  for (const workflow of Object.values(pkg.workflows)) walkSteps(workflow, (step) => void ((step.kind === 'agent' || step.kind === 'plan') && ofSteps.set(step.agent, [...(ofSteps.get(step.agent) ?? []), ...rolesOfStep(step, pkg.judges)])))
  return Object.values(pkg.agents).flatMap((agent) => {
    const asked = modelLabelsOf([agent, ...(callers.get(agent.id) ?? [])])
    return [...new Set([...modelsOfAgent(agent), ...(ofSteps.get(agent.id) ?? [])])].flatMap((role) => {
      const labels = asked.length === 0 ? [] : lacks(role, asked)
      return labels.length === 0 ? [] : [{ role, agent: agent.id, labels: [...labels] }]
    })
  })
}

/**
 * What of its work runs in a sealed box: its scripts, or programs that its agents write (docs/agents/calculate.md). The area has to allow that before such a release is installed. A program that is
 * only a judge of tests and of work that is over holds up no case: where no code runs it judges nothing, and says so (EVA-5).
 */
export const codeOf = (pkg: Pick<AgentPackage, 'python' | 'javascript' | 'agents' | 'workflows' | 'judges'>): 'scripts' | 'agents' | null =>
  Object.values(scriptsOfWork(pkg)).some((scripts) => scripts.length > 0) ? 'scripts' : Object.values(pkg.agents).some(({ calculate }) => calculate !== undefined) ? 'agents' : null

/** No name of the list `features`: a setting of its own, `areas.<id>.files.links`. */
export const FILE_LINKS = 'files.links'

/** How somebody turns these parts on. Links of files are no part of their own, and stand in the settings file alone. */
export function onWith(names: readonly string[]): string {
  const parts = names.filter((name) => name !== FILE_LINKS)
  return [
    ...(parts.length > 0 ? [howToTurnOn(parts)] : []),
    ...(names.includes(FILE_LINKS) ? ['Whoever runs the Runtime writes "files: { links: { minutes: 10 } }" to the area in its settings file.'] : []),
  ].join(' ')
}

/** Whether a ready connection hands a file over as an address, because its system takes no bytes. */
const appFetches = ({ connections, actions }: AgentPackage): boolean =>
  Object.values(actions).some(({ call, connection, input }) => {
    const app = connections?.connections[connection]?.app
    if (!isAppCall(call) || app === undefined) return false
    const { fetches = [] } = ALL_FACTS[app]?.actions[call.action]?.find(({ version }) => version === call.version) ?? {}
    return fetches.some((name) => Object.hasOwn(call.values ?? {}, name) || Object.hasOwn(input.properties, name))
  })

/**
 * The parts of the Runtime that a package uses and that an area can have switched off, by their names in the settings (`areas.<id>.features`).
 * Such a release can be installed, and is not activated before they are on. A new part adds its line here.
 */
const NEEDS_FEATURE: Readonly<Record<string, (pkg: AgentPackage) => boolean>> = {
  // the sentences of an answer are held against what was read (docs/agents/sources-of-answers.md)
  answer_sources: (pkg) => holdsSentences(pkg),
  // its agents speak about their topics alone, or nobody asks them with a text without sense (docs/agents/only-these-topics.md)
  // or it does something with links, dates, times, ages or numbers of devices (docs/agents/personal-data.md)
  organization_rules: (pkg) => sortsTopics(pkg) || pkg.manifest.content_rules?.sense !== undefined || asksForChosen(pkg),
  // it asks agents of other platforms
  a2a: ({ connections }) => Object.values(connections?.connections ?? {}).some(({ kind }) => kind === 'a2a'),
  // its reads compare what the question means, and not only its words, or search in a knowledge base of the area
  knowledge: ({ reads, connections }) => Object.values(reads).some(isByMeaning) || Object.values(connections?.connections ?? {}).some(({ kind }) => kind === 'knowledge'),
  // it asks the facts out of the documents of a knowledge base (docs/agents/knowledge-facts.md)
  knowledge_facts: ({ reads }) => Object.values(reads).some(({ call }) => 'ask_facts' in call),
  // a ready connection, a server of Git repositories, or a call that sends XML or reads something else than JSON (docs/agents/xml.md)
  connections: ({ connections, reads, actions }) => Object.values(connections?.connections ?? {}).some(({ kind }) => kind === 'app' || kind === 'git') || [...Object.values(reads), ...Object.values(actions)].some(({ call }) => 'xml' in call || 'soap' in call || ('answer' in call && call.answer?.kind !== 'file')),
  // it uses flows or agents of other packages, lets others use its own, or has a team of more than two levels (docs/agents/other-packages.md)
  // or its agents get lists in a short form (docs/agents/short-lists.md). Or it encrypts and signs (docs/agents/protect.md)
  flows: (pkg) => usesOthers(pkg) || protects(pkg) || Object.values(pkg.agents).some(({ lists }) => LIST_PLACES.some((place) => listFormAt(lists, place) !== 'json')),
  // its steps or its agents write files (docs/agents/written-files.md), or a system gets one or gives one (docs/agents/http.md#files)
  files: (pkg) => writesFiles(pkg) || [...Object.values(pkg.reads), ...Object.values(pkg.actions)].some(movesFiles),
  // a system gets an address and fetches the file by itself (docs/agents/files.md#links-to-a-file)
  [FILE_LINKS]: (pkg) => [...Object.values(pkg.reads), ...Object.values(pkg.actions)].some(linksFiles) || appFetches(pkg),
  // its agents work on a computer of their own (docs/agents/computer.md)
  computers: (pkg) => usesComputers(pkg),
  // its agents work with a shell and files on one (docs/agents/workbench.md)
  workbench: (pkg) => usesWorkbenches(pkg),
  // nobody could look at what they keep, or put it right
  memory: ({ workflows }) => Object.values(workflows).some(({ kept }) => kept !== undefined),
  // without it nobody has said which connection has a label, or how far an agent may go
  models: ({ agents }) => Object.values(agents).some((agent) => agent.model_labels !== undefined || agent.temperature !== undefined || agent.top_p !== undefined),
  // its agents ask about tables in plain language (docs/agents/questions.md)
  questions: ({ reads }) => Object.values(reads).some(({ call }) => 'question' in call),
  // nobody would see the tries, or could stop them (docs/agents/tries.md)
  schedules: ({ workflows }) => Object.values(workflows).some(({ triggers }) => triggers.some((trigger) => 'try_again' in trigger && trigger.try_again !== undefined)),
  // a workbench is a sealed box too, whose image and whose limits are others
  sealed_box: (pkg) => codeOf(pkg) !== null || usesWorkbenches(pkg),
}
const usesOthers = (pkg: AgentPackage): boolean =>
  otherCalls(pkg).length > 0 || [...Object.values(pkg.workflows), ...Object.values(pkg.agents)].some(({ open_to }) => open_to !== undefined) || Object.keys(pkg.agents).some((id) => levelsOf(pkg.agents, id) > 2)
const protects = ({ workflows }: AgentPackage): boolean => {
  let found = false
  for (const workflow of Object.values(workflows)) walkSteps(workflow, ({ kind }) => void (found ||= kind === 'protect'))
  return found
}
const writesFiles = ({ agents, workflows }: AgentPackage): boolean => {
  if (Object.values(agents).some(({ write_files }) => write_files !== undefined)) return true
  let found = false
  for (const workflow of Object.values(workflows)) walkSteps(workflow, ({ kind }) => void (found ||= kind === 'write-file'))
  return found
}
const holdsSentences = ({ agents, workflows }: AgentPackage): boolean => {
  if (Object.values(agents).some(({ sources }) => sources?.every_sentence)) return true
  let found = false
  for (const workflow of Object.values(workflows)) walkSteps(workflow, (step) => void (found ||= step.kind === 'agent' && step.sources?.every_sentence === true))
  return found
}
function usesComputers({ workflows }: Pick<AgentPackage, 'workflows'>): boolean {
  let found = false
  for (const workflow of Object.values(workflows)) walkSteps(workflow, ({ kind }) => void (found ||= kind === 'computer'))
  return found
}
function benchesOf({ agents, workflows }: Pick<AgentPackage, 'agents' | 'workflows'>): Workbench[] {
  const found = Object.values(agents).flatMap(({ workbench }) => workbench ?? [])
  for (const workflow of Object.values(workflows)) walkSteps(workflow, (step) => void (step.kind === 'workbench' && found.push(step.workbench)))
  return found
}
const usesWorkbenches = (pkg: Pick<AgentPackage, 'agents' | 'workflows'>): boolean => benchesOf(pkg).length > 0
export const featuresOf = (pkg: AgentPackage): string[] => Object.entries(NEEDS_FEATURE).flatMap(([name, needs]) => (needs(pkg) ? [name] : []))

/** Whether this read asks the index of the documents (docs/agents/search.md). */
export const isByMeaning = ({ call }: Pick<Read, 'call'>): boolean => 'search' in call && call.by !== undefined && call.by !== 'words'

/** The emails in its own words, and the people outside the company: of every question and every approval together. Null: it has none. */
export function asksOf(pkg: AgentPackage): { kinds: MailKind[]; /** Of the addresses that stand in it. */ domains: string[]; asksOutside: boolean; /** Of the organisation, by their names. */ designs: string[] } | null {
  const asking = Object.values(pkg.actions).flatMap(({ approval }) => (needsApproval(approval) ? [approval] : []))
  const steps = Object.values(pkg.workflows).flatMap((workflow) => {
    const found: Array<Pick<(typeof asking)[number], 'mail' | 'outside'>> = []
    walkSteps(workflow, (step) => void (step.kind === 'ask' && found.push(step)))
    return found
  })
  const all = [...asking, ...steps].filter(({ mail, outside }) => mail || outside)
  if (all.length === 0) return null
  const people = all.flatMap(({ outside }) => outside?.people ?? [])
  const kinds = new Set(all.flatMap(({ mail }) => mail?.allow ?? []))
  const domains = people.flatMap(({ email }) => (email.includes('${') ? [] : (addressOf(email)?.domain ?? [])))
  return { kinds: MAIL_KINDS.filter((kind) => kinds.has(kind)), domains: [...new Set(domains)].sort(), asksOutside: people.length > 0, designs: [...new Set(all.flatMap(({ mail }) => mail?.design ?? []))].sort() }
}
