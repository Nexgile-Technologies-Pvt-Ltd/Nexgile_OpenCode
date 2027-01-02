/**
 * Makes the request of an agent step out of the files of a signed package (RTM-4). The same package, the same input and
 * the same start of the run always give the same request, also after a restart. Only the money limit follows a setting: what
 * a currency is worth in US dollars.
 */

import {
  type Agent,
  type AgentPackage,
  agentsOfTeam,
  type AnswerSources,
  type BusinessObject,
  type DataOfAgent,
  type DataSchema,
  durationMs,
  filePath,
  type Helper,
  jsonSchemaOf,
  personFieldsOf,
  personIn,
  withoutPerson,
  kindOfTemplate,
  modelLabelsOf,
  needsApproval,
  type Memory,
  nameOfHelper,
  type ObjectField,
  connectionsOfRead,
  type GitAction,
  isGitCall,
  type KeptIn,
  type Rate,
  PACKAGE_LIMITS,
  type PageRules,
  PICTURE_KIND,
  type Rule,
  type Workbench,
  toolOf,
  useOf,
  whyNotInUse,
  holdsAnswer,
} from '@nexgile/agent-spec/schema'
import { rulesOfAnswer, underSourcesRule } from '@nexgile/agent-spec/content-rules'
import { checkTemplate, checkValue, evaluateTemplate, evaluateValue, type ExprType, type ExprValues, fillFromInput, type RunPerson } from '@nexgile/agent-spec/expr'
import { bytesOfWords } from '@nexgile/agent-spec/files'
import { freeNames, htmlRules, type HtmlRules, readTemplate, withTexts } from '@nexgile/agent-spec/file-templates'
import { placeOf } from '@nexgile/agent-spec/mcp'
import type { Danger } from '@nexgile/agent-spec/danger'
import { sayRate } from '@nexgile/agent-spec/meanings'
import { typesForFilesOf } from '@nexgile/agent-spec/places'
import { filesBeside } from '@nexgile/agent-spec/skills'
import { checkRule } from '@nexgile/agent-spec/tables'
import { answeredBy, ANSWERS_QUESTION, ANSWERS_QUESTION_SCHEMA } from '@nexgile/agent-spec/a2a'
import type { Decimal, FitRules, Json, JsonObject, RunScope, SeenBy, SentencesRule, Time } from '../contracts/index.ts'
import type { SameLetter } from '../came-again/before.ts'
import { spelled } from '../ledger/key.ts'
import { dayOf } from '../ledger/window.ts'
import { formProblem } from '../people/form.ts'
import { whoOf } from '../people/who.ts'
import { holdsFile } from './file-step.ts'
import type { StepHelper } from './helper-step.ts'
import { filesOf } from './input-files.ts'
import { reachesPhones } from '../night-rest/reaches.ts'
import { namesInMap } from '../own-tables/index.ts'
import { askableAtStart, asksGiven, QUERY_INPUT } from './asked-step.ts'
import { asMoney, type LimitHit, moneyToBillionths, type StepLimits } from './limits.ts'
import type { StepMemory } from './memory-step.ts'
import type { RuleStanding, RunTime, StepRule } from './own-tools.ts'
import type { KnowledgeEntry, WithheldEntry } from './prompt.ts'
import type { AgentStepRequest, StepPrompt, StepTool } from './types.ts'
import type { StepData, StepTemplate } from './write-step.ts'
import type { PromisedInWork } from '../promises/told.ts'
import type { LetterAsk } from '../store/index.ts'
import { repositoriesOfWork, type RepositoryOfWork } from '../workbenches/work.ts'

/** What counts when the agent's file says nothing. The descriptions in `agents.ts` of the package format name the same numbers. */
export const DEFAULTS = { answerTokens: 4_096, toolCalls: 50, activeMs: 600_000, helpersAtOnce: 4 } as const

/** The longest name that every provider of models takes. */
export const LONGEST_TOOL_NAME = 64
/** The largest limit that the arithmetic of the step takes, in US dollars. Nobody means more for one step. */
const MOST_DOLLARS = 999_999n

export interface AgentRequestInput {
  pkg: AgentPackage
  agentId: string
  /** Unique in the run. */
  key: string
  /** Of the step of the workflow, for people. */
  stepTitle?: string
  scope: RunScope
  workflowId: string
  forPerson: string | null
  input: JsonObject
  observationIds: readonly string[]
  seenBy?: SeenBy
  /** For a helper: the input of the agent of the workflow. */
  about?: JsonObject
  /** When the run was started. Its day decides which entries of the business map hold. */
  startedAt: Time
  /** As in `RunStart`. */
  happenedAt?: Time
  /** The person for whom the run works, when a rule or a template of the package speaks of them. */
  person?: RunPerson
  /** `run.id` for a rule, when the run repeats another one. */
  origin?: string
  /** The role of a model in place of the one in the file, for this agent and its helpers: somebody tries another one. */
  model?: string
  /** For a helper: the labels that the models of the agent that asks it need. What it reads goes to its helper too. */
  modelLabels?: readonly string[]
  /** `ActionRequest.pinned`, for the agent and its helpers. */
  pinned?: Readonly<Record<string, Json>>
  /** Somebody tries a draft. */
  isTrial?: true
  /** `AgentStepRequest.decides`, for the agent and its helpers. */
  decides?: true
  /** What the step of the workflow says about the sources of the answer. It holds in place of what the file of the agent says. */
  sources?: AnswerSources
  /** What the rules of the area and of the organisation ask of each answer. What a helper says goes to the agent that asks it, and not on: so not of helpers. */
  sourcesRule?: SentencesRule | null
  /** What the text of a person has to be. Not for helpers: an agent writes to them. */
  fitRules?: FitRules | null
  /** `AgentStepRequest.ownData`. Not for helpers: they answer an agent. */
  ownData?: readonly LetterAsk[]
  /** `AgentStepRequest.promised`. Not for helpers. */
  promised?: PromisedInWork
  /** `AgentStepRequest.danger`. Not for helpers. */
  danger?: readonly Danger[]
  /** `AgentStepRequest.onlyThanks`. Not for helpers. */
  onlyThanks?: true
  /** `AgentStepRequest.mailInCopy`. Not for helpers. */
  mailInCopy?: true
  /** `AgentStepRequest.sameLetter`. Not for helpers. */
  sameLetter?: SameLetter
}

export interface AgentRequestOptions {
  /** What one unit of a currency is worth in US dollars, in which models have their prices. Null: nobody wrote it down. */
  dollarsFor: (currency: string) => Decimal | null
}

type Budget = Agent['budget']

/** What a budget of a package holds, in the money of the models. */
export type BudgetLimits = Pick<StepLimits, 'costUsd' | 'tokens' | 'blocked'>

export function agentRequests({ dollarsFor }: AgentRequestOptions): { requestFor(input: AgentRequestInput): AgentStepRequest; budgetOf(budget: Budget): BudgetLimits } {
  return { requestFor: (input) => requestFor(input, dollarsFor), budgetOf: (budget) => budgetOf(budget, dollarsFor) }
}

function requestFor(input: AgentRequestInput, dollarsFor: AgentRequestOptions['dollarsFor']): AgentStepRequest {
  const { pkg, agentId, workflowId, startedAt, origin } = input
  const problem = agentProblem(pkg, agentId)
  if (problem) throw new Error(problem)
  const agent = pkg.agents[agentId]!
  const time: RunTime = { startedAt, timeZone: pkg.workflows[workflowId]!.time_zone, ...(origin !== undefined && { id: origin }) }
  const about = input.about ?? input.input
  const day = dayOf(new Date(startedAt), time.timeZone)
  const helpers = (agent.team?.helpers ?? []).map((helper) => ({ helper, ref: `agent:${nameOfHelper(helper)}` }))
  const names = toolNames([...agent.tools, ...helpers.map(({ ref }) => ref)])
  const skillOf = (id: string) => ({ ...pkg.skills[id]!, files: filesBeside(pkg.skillFiles, id) })
  const always = agent.always_read ?? []
  const skills = [...always.map((id) => ({ ...skillOf(id), isAlwaysRead: true as const })), ...(agent.skills ?? []).filter((id) => !always.includes(id)).map(skillOf)]
  const { knowledge, withheld } = knowledgeOf(pkg, agent.knows ?? [], day)
  const words = [agent.role, agent.instructions, ...skills.flatMap(({ body, files }) => [body, ...files.flatMap(({ path, content }) => (/\.md$/i.test(path) ? [content] : []))])].join('\n')
  const valuesOfRun: ExprValues = { input: input.input, run: { id: origin ?? input.scope.runId, caseId: input.scope.caseId, startedAt, timeZone: time.timeZone, ...(input.person && { person: input.person }) } }
  const modelLabels = modelLabelsOf([{ model_labels: [...(input.modelLabels ?? [])] }, agent])
  return {
    key: input.key,
    ...(input.stepTitle !== undefined && { stepTitle: input.stepTitle }),
    scope: input.scope,
    workflowId,
    packageName: pkg.manifest.name,
    forPerson: input.forPerson,
    ...(input.person && { person: input.person }),
    ...(input.fitRules && { fit: input.fitRules }),
    ...(input.ownData && { ownData: input.ownData }),
    ...(input.promised && { promised: input.promised }),
    ...(input.danger && { danger: input.danger }),
    ...(input.mailInCopy && { mailInCopy: input.mailInCopy }),
    ...(input.onlyThanks && { onlyThanks: input.onlyThanks }),
    ...(input.sameLetter && { sameLetter: input.sameLetter }),
    input: input.input,
    about,
    observationIds: input.observationIds,
    ...(input.seenBy && { seenBy: input.seenBy }),
    ...(input.pinned && { pinned: input.pinned }),
    ...(input.isTrial && { isTrial: input.isTrial }),
    ...(input.decides && { decides: input.decides }),
    hasDecisions: Object.values(pkg.reads).some((read) => useOf(read) === 'decide'),
    documents: [],
    files: filesOf(agent.input, input.input),
    knowledge,
    withheld,
    time,
    ...(input.happenedAt !== undefined && { happenedAt: input.happenedAt }),
    agent: {
      id: agentId,
      title: agent.title,
      role: agent.role,
      instructions: agent.instructions,
      ...(agent.prompts && { prompts: agent.prompts.map((prompt) => promptOf(pkg, prompt, input.input)) }),
      model: input.model ?? agent.model,
      ...(modelLabels.length > 0 && { modelLabels }),
      ...(agent.temperature !== undefined && { temperature: Number(agent.temperature) }),
      ...(agent.top_p !== undefined && { topP: Number(agent.top_p) }),
      ...toolsOf(pkg, agent, names, day),
      ...(getsFiles(pkg, agent) && { opensFiles: true }),
      skills,
      ...(agent.memory && { memory: memoryOf(pkg, agent, agent.memory, about) }),
      ...(agent.calculate && { calculate: { seconds: agent.calculate.seconds, ...(agent.calculate.memory_mb !== undefined && { memoryMb: agent.calculate.memory_mb }) } }),
      ...(agent.workbench && { workbench: agent.workbench }),
      ...(agent.workbench?.repositories && { repositories: repositoriesOf(agent, agent.workbench.repositories, valuesOfRun) }),
      ...(agent.write_files && {
        writes: {
          kinds: (agent.write_files.kinds ?? []).filter((kind) => kind !== PICTURE_KIND),
          ...(agent.write_files.data && { data: agent.write_files.data.map((one) => dataOf(agent, one, valuesOfRun)) }),
          ...(agent.write_files.kinds?.includes(PICTURE_KIND) && { pictures: true }),
          templates: (agent.write_files.templates ?? []).map((one) => templateOf(pkg, agent, one, valuesOfRun, input.isTrial === true)),
          ...(agent.write_files.language !== undefined && { language: agent.write_files.language }),
        },
      }),
      ...(agent.chat?.sheets && { sheets: agent.chat.sheets }),
      ...(agent.chat?.public && { isPublic: { proof: agent.chat.public.tools.some(({ proof }) => proof !== undefined), handsOver: agent.chat.public.hand_over !== undefined } }),
      ...sourcesOf(agent, input),
      ...(agent.team && {
        team: {
          helpers: helpers.map(({ helper, ref }) => helper.package === undefined
            ? helperOf(pkg, pkg.agents[helper.agent]!, names.get(ref)!, helper.hands_over ?? [], (call) => requestFor({ ...input, sources: undefined, sourcesRule: null, fitRules: null, ownData: undefined, promised: undefined, danger: undefined, onlyThanks: undefined, mailInCopy: undefined, sameLetter: undefined, about, ...call, agentId: helper.agent, modelLabels }, dollarsFor))
            : otherHelperOf(helper, names.get(ref)!)),
          atOnce: agent.team.at_once ?? DEFAULTS.helpersAtOnce,
        },
      }),
      writtenNames: [...names].filter(([written]) => mentions(words, written)).map(([written, name]) => ({ written, name })),
      output: agent.output,
      outputSchema: jsonSchemaOf(agent.output),
      ...(agent.lists && { lists: agent.lists }),
      ...(agent.languages && { languages: agent.languages }),
      ...(reachesPhones(pkg) && { phones: true }),
      maxOutputTokens: agent.max_answer_tokens ?? DEFAULTS.answerTokens,
      limits: limitsOf(agent, dollarsFor),
    },
  }
}

/** What the package says, and never less than the rules of the area do. `every_sentence: false` alone in a step switches off what the agent says, and no rule. */
function sourcesOf({ model, sources: ofAgent }: Agent, { sources: said = ofAgent, sourcesRule: rule = null, model: tried }: Pick<AgentRequestInput, 'sources' | 'sourcesRule' | 'model'>): Pick<AgentStepRequest['agent'], 'sources'> {
  const own = said ? rulesOfAnswer(said) : null
  const holds = own ? underSourcesRule(own, rule) : rule
  return holds ? { sources: { ...holds, model: said?.model ?? tried ?? model } } : {}
}

/** The server is asked with a sign for each value, and the agent gets the values beside the text. */
function promptOf(pkg: AgentPackage, { read, with: given = {} }: NonNullable<Agent['prompts']>[number], input: JsonObject): StepPrompt {
  const values = fillFromInput(given, input)
  return {
    ref: { kind: 'read', id: read },
    title: pkg.reads[read]!.title,
    signs: Object.fromEntries(Object.keys(given).map((name) => [name, placeOf(name)])),
    values: values.ok ? (values.value as JsonObject) : values.message,
  }
}

/** Whose memory it is says the input of the agent of the workflow, also for a helper: the helper's own input comes from a model. Null: it says nothing. */
function subjectIn(about: JsonObject, field: string): string | null {
  const value = Object.hasOwn(about, field) ? about[field] : null
  return (typeof value === 'string' || typeof value === 'number') && spelled(String(value)) !== '' ? String(value) : null
}

/** Why this input does not say whose memory the agent and its helpers have, or null. An empty number of a customer would else be a memory that many share. */
export function memoryProblem(pkg: AgentPackage, agentId: string, about: JsonObject): string | null {
  for (const id of agentsOfTeam(pkg.agents, agentId)) {
    const field = pkg.agents[id]!.memory?.about
    if (field !== undefined && subjectIn(about, field) === null) return `The input of the agent "${agentId}" has nothing in "${field}", so nobody can say whose memory ${id === agentId ? 'it is' : `its helper "${id}" would have`}.`
  }
  return null
}

/** The reads that use the own access of a person: what they give is for this person. */
export function personalReadsOf(pkg: Pick<AgentPackage, 'reads' | 'connections'>): string[] {
  const connections = pkg.connections?.connections ?? {}
  return Object.values(pkg.reads).filter((read) => connectionsOfRead(read).some((name) => Object.hasOwn(connections, name) && connections[name]!.access === 'person')).map(({ id }) => id)
}

function memoryOf(pkg: AgentPackage, { id: agentId, model }: Pick<Agent, 'id' | 'model'>, { about: field, what, keep, propose }: Memory, about: JsonObject): StepMemory {
  const value = field === undefined ? null : subjectIn(about, field)
  if (field !== undefined && value === null) throw new Error(`${filePath('agents', agentId)}: the input has no "${field}", so nobody can say whose memory it is.`)
  return {
    about: field === undefined ? null : { field, value: value! },
    what,
    keepMs: durationMs(keep)!,
    personalReads: personalReadsOf(pkg),
    ...(propose && { propose: { kinds: propose.kinds, asks: propose.ask ?? true, model: propose.model ?? model } }),
  }
}

type TemplateInFile = NonNullable<NonNullable<Agent['write_files']>['templates']>[number]

/** A template that the agent fills: what a program puts in out of the input of the agent and the run, and what is left for the agent. */
function templateOf(pkg: AgentPackage, agent: Agent, given: TemplateInFile, values: ExprValues, isTrial: boolean): StepTemplate {
  const { template: id, as, html } = given
  const kind = kindOfTemplate(id)!
  const { type, free } = placesFor(pkg, agent, given)
  return { id, kind, words: pkg.templates[id]!, as: as ?? kind, free, given: filledWith(agent, given, type, values), ...(html && { html: rulesOfPage(html, isTrial) }) }
}

/** Nobody has said yes to the scripts of a draft, so a page of a try has none. */
export const rulesOfPage = (html: PageRules, isTrial: boolean): HtmlRules => htmlRules(isTrial ? { ...html, scripts: undefined } : html)

/** A file of JSON that the agent fills. */
function dataOf(agent: Agent, { id, description, shape, name, with: written = {}, as = 'json', amounts, layout }: DataOfAgent, values: ExprValues): StepData {
  const given = filledWith(agent, { name, with: written }, UNKNOWN, values)
  return {
    id, ...(description !== undefined && { description }), as, shape, filled: Object.keys(written), given: typeof given === 'string' ? given : { name: given.name, data: given.data },
    ...((amounts !== undefined || layout !== undefined) && { how: { ...(amounts !== undefined && { amounts }), ...(layout !== undefined && { layout }) } }),
  }
}
const UNKNOWN: ExprType = { kind: 'unknown' }

/** The repositories on its own workbench, out of its input. */
function repositoriesOf(agent: Agent, named: NonNullable<Workbench['repositories']>, values: ExprValues): RepositoryOfWork[] | { problem: string } {
  const types = typesForFilesOf(agent)
  let problem: string | null = null
  const all = repositoriesOfWork(named, (index, field) => {
    const { template } = checkTemplate(named[index]![field]!, types)
    const read = template === null ? null : evaluateTemplate(template, values)
    if (read?.ok) return read.value
    // the main branch, or a name that the agent finds
    if (field === 'repository' || read?.problem.code !== 'missing') problem ??= `The name in "${field}" of its repositories cannot be read: ${read?.problem.message ?? 'the package has a mistake there.'}`
    return field === 'repository' ? 'unknown' : null
  })
  return problem === null ? all : { problem }
}

function filledWith(agent: Agent, { name, with: written = {} }: Pick<TemplateInFile, 'name' | 'with'>, type: ExprType, values: ExprValues): StepTemplate['given'] {
  const types = typesForFilesOf(agent)
  const [checkedName, checkedValues] = [checkTemplate(name, types).template, checkValue(written, types).value]
  if (!checkedName || !checkedValues) return 'What the package gives to it has a mistake.'
  const called = evaluateTemplate(checkedName, values)
  if (!called.ok) return `Its name cannot be written: ${called.problem.message}`
  const data = evaluateValue(checkedValues, values)
  return data.ok ? { name: String(called.value), data: data.value as JsonObject, type } : `What a program puts in cannot be read: ${data.problem.message}`
}

/** What does not depend on the case. A template is read once for each release, because an agent with a loop around it is asked again and again. */
const readBefore = new WeakMap<AgentPackage, Map<string, { type: ExprType; free: string[] }>>()
function placesFor(pkg: AgentPackage, agent: Agent, { template, with: values = {} }: TemplateInFile): { type: ExprType; free: string[] } {
  const ofPackage = readBefore.get(pkg) ?? new Map<string, { type: ExprType; free: string[] }>()
  readBefore.set(pkg, ofPackage)
  const key = JSON.stringify([agent.id, template])
  const known = ofPackage.get(key)
  if (known) return known
  const { type } = checkValue(values, typesForFilesOf(agent))
  const free = freeNames(readTemplate(kindOfTemplate(template)!, bytesOfWords(pkg.templates[template]!)).places, type)
  const read = { type: withTexts(type, free), free }
  ofPackage.set(key, read)
  return read
}

/** How the agent that asks sees a helper: what stands in the helper's own file, and that it is one. */
function helperOf(pkg: AgentPackage, agent: Agent, name: string, handsOver: readonly string[], requestFor: NonNullable<StepHelper['requestFor']>): StepHelper {
  const writes = canChange(pkg, agent.id)
  return {
    agentId: agent.id, name, title: agent.title, writes, handsOver,
    ...(holdsAnswer(agent.sources) && { needsSources: true as const }), ...(agent.sources?.what_was_done && { needsDeeds: true as const }),
    description: sentences(agent.title, agent.description, 'This is a helper: another agent, which knows only what you give it.', does(writes)),
    input: jsonSchemaOf(agent.input!), takes: agent.input!,
    requestFor,
  }
}

/** Nothing of its release is told to the model, because nobody has read that for this package: only what this package expects. */
function otherHelperOf({ package: other, release, agent, expects }: Extract<Helper, { package: string }>, name: string): StepHelper {
  const writes = expects.changes === true
  return {
    agentId: nameOfHelper({ package: other, agent }), name, title: agent, writes, handsOver: [],
    description: sentences(`The agent "${agent}" of "${other}"`, 'This is a helper: an agent of another team, with rules and rights of its own, which knows only what you give it.', does(writes)),
    input: jsonSchemaOf(expects.input), takes: expects.input,
    other: { package: other, release, agent, expects },
  }
}

const does = (writes: boolean): string => (writes ? 'It can change something in a business system.' : 'It changes nothing.')

/** Whether an agent or one of those that work for it has an action, or asks an agent of another package that may change something. */
function canChange(pkg: AgentPackage, agentId: string): boolean {
  return agentsOfTeam(pkg.agents, agentId).some((id) => {
    const { mode, tools, team } = pkg.agents[id]!
    return mode === 'act' && (tools.some((ref) => toolOf(ref).kind === 'action') || (team?.helpers ?? []).some(({ expects }) => expects?.changes === true))
  })
}

/** Why this agent cannot run, or null. The check of the package finds the same before a release; the Runtime does not rely on it. */
/** `above`: the agents of the team that ask this one, the first of them first. */
export function agentProblem(pkg: AgentPackage, agentId: string, above: readonly string[] = []): string | null {
  const file = filePath('agents', agentId)
  const has = (all: Record<string, unknown>, id: string) => Object.hasOwn(all, id)
  if (!has(pkg.agents, agentId)) return `The release has no agent "${agentId}".`
  const agent = pkg.agents[agentId]!
  const parts = { read: pkg.reads, action: pkg.actions, rule: pkg.rules, object: pkg.objects }
  for (const ref of [...agent.tools, ...(agent.knows ?? [])]) {
    const { kind, id } = partOf(ref)
    if (!has(parts[kind], id)) return `${file}: the release has no ${kind} "${id}".`
  }
  for (const { read } of agent.prompts ?? []) {
    if (!has(pkg.reads, read)) return `${file}: the release has no read "${read}".`
    if (!('prompt' in pkg.reads[read]!.call)) return `${file}: the read "${read}" gives no prompt.`
  }
  for (const id of [...(agent.always_read ?? []), ...(agent.skills ?? [])]) if (!has(pkg.skills, id)) return `${file}: the release has no skill "${id}".`
  for (const { template } of agent.write_files?.templates ?? []) if (!has(pkg.templates, template)) return `${file}: the release has no template "${template}".`
  for (const ref of agent.tools) {
    const { kind, id } = toolOf(ref)
    if (kind === 'action' && agent.mode === 'read') return `${file}: this agent only reads ("mode: read"), and "${ref}" changes something.`
    if (kind === 'rule' && !checkRule(pkg.rules[id]!).checked) return `${filePath('rules', id)}: this rule has mistakes.`
  }
  if (agent.timeout !== undefined && durationMs(agent.timeout) === null) return `${file}: "${agent.timeout}" is no duration.`
  return agent.team ? teamProblem(pkg, agent, file, above) : null
}

function teamProblem(pkg: AgentPackage, { id, team }: Agent, file: string, above: readonly string[] = []): string | null {
  if (above.length + 2 > PACKAGE_LIMITS.teamLevels) return `${filePath('agents', above[0]!)}: its team has more than ${PACKAGE_LIMITS.teamLevels} levels.`
  const around = [...above, id]
  for (const { agent, package: other } of team!.helpers) {
    // one of another package is looked for when the run begins
    if (other !== undefined) continue
    if (around.includes(agent)) return `${file}: ${agent === id ? 'an agent cannot be its own helper' : `the helper "${agent}" would ask itself in a circle`}.`
    const problem = agentProblem(pkg, agent, around)
    if (problem) return problem
    if (!pkg.agents[agent]!.input) return `${filePath('agents', agent)}: a helper needs an "input", so that whoever asks it knows what to give it.`
  }
  return null
}

const partOf = (ref: string) => toolOf(ref) as { kind: 'read' | 'action' | 'rule' | 'object'; id: string }

/** Whether a text names a tool as a package writes it. `read:get-invoice` is not named by `read:get-invoice-lines`. */
function mentions(text: string, written: string): boolean {
  for (let at = text.indexOf(written); at >= 0; at = text.indexOf(written, at + 1)) {
    if (!/[a-z0-9-]/.test(text[at + written.length] ?? '')) return true
  }
  return false
}

/**
 * The name by which the model calls each tool. Providers take no ":" in it, so it is the id of the file, with the kind in front
 * of it when two tools of the agent have the same id, and when the id begins with a digit: Google wants a letter there.
 */
export function toolNames(refs: readonly string[]): Map<string, string> {
  const uses = new Map<string, number>()
  // an agent of another package is called as in its own one: no provider takes a "/"
  const idOf = (ref: string): string => toolOf(ref).id.split('/').at(-1)!
  for (const ref of refs) uses.set(idOf(ref), (uses.get(idOf(ref)) ?? 0) + 1)
  const names = new Map<string, string>()
  const taken = new Set<string>()
  const take = (ref: string, wanted: string) => {
    let name = wanted.slice(0, LONGEST_TOOL_NAME)
    for (let number = 2; taken.has(name); number++) name = `${wanted.slice(0, LONGEST_TOOL_NAME - 1 - String(number).length)}-${number}`
    taken.add(name)
    names.set(ref, name)
  }
  // First those that keep their own id: nobody else may take it.
  for (const ref of refs) if (uses.get(idOf(ref)) === 1 && !/^[0-9]/.test(idOf(ref))) take(ref, idOf(ref))
  for (const ref of refs) if (!names.has(ref)) take(ref, `${toolOf(ref).kind}-${idOf(ref)}`)
  return names
}

/** Else it asks the person who they are, and that is what it cannot use. */
const TELLS_PERSON = 'It is done for the person for whom you work. The system hears by itself who that is, so never ask for it.'

/** Between the writing and the yes of a person "tomorrow" becomes another day. What is written like this is right whenever it goes out (docs/agents/days-that-move.md). */
const WRITE_DATES = 'A person may have to say yes first, which can take days. In its text, write each day with its date, and not “tomorrow” or “next week”.'

/** Whether an action takes sentences of the agent, and not only numbers and names: the name of a field says it, or that it can be long. */
const SENTENCES = /text|body|message|note|comment|content|letter|nachricht|brief|notiz|kommentar/iu
const takesSentences = (schema: DataSchema, name = ''): boolean =>
  schema.type === 'object' ? Object.entries(schema.properties).some(([field, inside]) => takesSentences(inside, field))
  : schema.type === 'array' ? takesSentences(schema.items, name)
  : schema.type === 'string' && schema.format === undefined && schema.enum === undefined && (SENTENCES.test(name) || (schema.maxLength ?? 0) >= 200)

function toolsOf(pkg: AgentPackage, agent: Agent, names: ReadonlyMap<string, string>, day: string): { tools: StepTool[]; rules: StepRule[] } {
  const tools: StepTool[] = []
  const rules: StepRule[] = []
  for (const ref of agent.tools) {
    const { kind, id } = toolOf(ref)
    const name = names.get(ref)!
    if (kind === 'rule') {
      rules.push(ruleOf(pkg.rules[id]!, name, day))
      continue
    }
    const entry = kind === 'read' ? pkg.reads[id]! : pkg.actions[id]!
    const place = pkg.connections?.connections[entry.connection]?.title
    const does = kind === 'read' ? 'It only reads.' : 'It changes something in a business system.'
    const use = kind === 'read' ? useOf(pkg.reads[id]!) : null
    const answersQuestions = kind === 'read' && pkg.connections?.connections[entry.connection]?.kind === 'a2a' && answeredBy({ kind, input: entry.input, call: entry.call }) === 'agent'
    const input = jsonSchemaOf(withoutPerson(entry.input))
    const isForPerson = personFieldsOf(entry.input).length > 0 || personIn(entry.call).length > 0
    const asks = kind === 'read' ? askableAtStart(pkg, pkg.reads[id]!, day) : null
    if (asks) input.properties = { ...(input.properties as JsonObject), query: { ...((input.properties as JsonObject).query as JsonObject), description: QUERY_INPUT } }
    if (answersQuestions) input.properties = { ...(input.properties as JsonObject), [ANSWERS_QUESTION]: ANSWERS_QUESTION_SCHEMA }
    const git = kind === 'action' && isGitCall(entry.call) ? { does: entry.call.git as GitAction, connection: entry.connection } : null
    tools.push({ ref: { kind, id }, name, title: entry.title, ...(git && { git }), ...(place !== undefined && { place }), description: sentences(entry.title, entry.description, does, isForPerson ? TELLS_PERSON : undefined, kind === 'action' && needsApproval(pkg.actions[id]!.approval) && takesSentences(entry.input) ? WRITE_DATES : undefined), input, ...(answersQuestions && { answersQuestions }), ...(use && { documents: { use, connection: entry.connection } }), ...(asks && { asks }), ...(asks && asksGiven(pkg.reads[id]!) && { asksGiven: { taken: namesInMap(pkg) } }) })
  }
  return { tools, rules }
}

/** Whether a tool or a helper of this agent can give a file: then the agent may open it. */
function getsFiles(pkg: AgentPackage, { tools, team }: Agent): boolean {
  const outputs = [
    ...tools.map(toolOf).map(({ kind, id }) => (kind === 'read' ? pkg.reads[id]!.output : kind === 'action' ? pkg.actions[id]!.output : undefined)),
    ...(team?.helpers ?? []).map(({ agent, package: other, expects }) => (other === undefined ? pkg.agents[agent]!.output : expects?.output)),
  ]
  return outputs.some((output) => output !== undefined && holdsFile(output))
}

function ruleOf(rule: Rule, name: string, day: string): StepRule {
  const decides = checkRule(rule).checked!
  const byPerson = decides.way.by === 'person'
  const does = byPerson ? 'A person decides, which can take days.' : 'A rule of the company decides.'
  return {
    id: rule.id,
    name,
    title: rule.title,
    description: sentences(rule.title, rule.description, does, 'It changes nothing.'),
    question: rule.description ?? rule.title,
    input: jsonSchemaOf(rule.input),
    decides,
    standing: standingOf(rule),
    closed: rule.state === 'approved' ? (byPerson ? formProblem(rule.output) : null) : whyNotInUse(rule, day),
  }
}

const sentences = (...parts: Array<string | undefined>): string =>
  parts.flatMap((part) => (part === undefined ? [] : [/[.!?。？！]$/.test(part.trim()) ? part.trim() : `${part.trim()}.`])).join(' ')

const standingOf = ({ id, state, valid, approved }: Rule): RuleStanding => ({ id, state, valid, ...(approved && { approved }) })

function knowledgeOf(pkg: AgentPackage, refs: readonly string[], day: string): { knowledge: KnowledgeEntry[]; withheld: WithheldEntry[] } {
  const knowledge: KnowledgeEntry[] = []
  const withheld: WithheldEntry[] = []
  for (const ref of refs) {
    const { kind, id } = partOf(ref) as { kind: 'object' | 'rule'; id: string }
    const entry = kind === 'object' ? pkg.objects[id]! : pkg.rules[id]!
    const why = whyNotInUse(entry, day)
    const named = { kind, id, title: entry.title }
    if (why !== null) withheld.push({ ...named, why })
    else knowledge.push({ ...named, owner: whoOf(entry.owner), until: entry.valid.until, ...(kind === 'rule' && { standing: standingOf(entry as Rule) }), content: kind === 'object' ? tellObject(entry as BusinessObject) : tellRule(entry as Rule) })
  }
  return { knowledge, withheld }
}

/** What these agents know from the business map, for whoever looks at their work later: every entry that is approved, on whichever day it holds. */
export function knowledgeOfAgents(pkg: AgentPackage, agents: readonly string[]): KnowledgeEntry[] {
  const refs = new Set(agents.flatMap((id) => (Object.hasOwn(pkg.agents, id) ? (pkg.agents[id]!.knows ?? []) : [])))
  return [...refs].flatMap((ref) => {
    const { kind, id } = partOf(ref) as { kind: 'object' | 'rule'; id: string }
    const entry = kind === 'object' ? pkg.objects[id] : pkg.rules[id]
    return entry ? knowledgeOf(pkg, [ref], entry.valid.from).knowledge : []
  })
}

/** What an object is. Where it lies in its source and who answers for it does not help a model. */
function tellObject({ description, key, fields }: BusinessObject): Json {
  const shape = (name: string, field: ObjectField) => {
    const { column: _, personal: __, ignore_changes: ___, written: ____, tax: _____, unit: ______, unit_field: _______, kept_in: kept, rate: ________, ...rest } = field as typeof field & { unit?: string; unit_field?: string; kept_in?: KeptIn; rate?: Rate }
    // an agent reads what stands in the source, and only a question over the map has it in full
    const inSource = kept && `Its source keeps it in ${kept === 'minor_units' ? 'the smallest coin of its currency' : kept.replaceAll('_', ' ')}, and a read gives it like that.`
    const worth = sayRate(name, fields)
    const more = [inSource, worth && `The exchange rate of this row: ${worth}. Where both are the same currency it is 1, also when 0 or nothing stands here.`].filter(Boolean)
    return jsonSchemaOf(more.length === 0 ? rest : { ...rest, description: [rest.description, ...more].filter(Boolean).join(' ') })
  }
  return withoutGaps({ description, key, fields: Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, shape(name, field)])) })
}

function tellRule({ description, input, output, expressions, table, decided_by }: Rule): Json {
  return withoutGaps({ description, input: jsonSchemaOf(input), output: jsonSchemaOf(output), expressions, table, decided_by })
}

const withoutGaps = (fields: Record<string, unknown>): JsonObject =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as JsonObject

function limitsOf(agent: Agent, dollarsFor: AgentRequestOptions['dollarsFor']): StepLimits {
  return {
    ...budgetOf(agent.budget, dollarsFor),
    modelCalls: agent.max_model_calls,
    toolCalls: agent.max_tool_calls ?? DEFAULTS.toolCalls,
    activeMs: agent.timeout === undefined ? DEFAULTS.activeMs : durationMs(agent.timeout)!,
  }
}

function budgetOf({ money, tokens }: Budget, dollarsFor: AgentRequestOptions['dollarsFor']): BudgetLimits {
  const { amount, currency } = money
  const rate = currency === 'USD' ? '1' : dollarsFor(currency)
  const blocked: LimitHit | null = rate === null
    ? {
        code: 'price_unknown',
        message:
          `The budget is in ${currency}, and models have their prices in US dollars. ` +
          `Write into the settings what one ${currency} is worth in US dollars: models.exchangeRates.${currency}.`,
      }
    : null
  return {
    costUsd: inDollars(amount, rate ?? '0'),
    tokens: tokens ?? null,
    ...(blocked && { blocked }),
  }
}

/** Exact, and rounded down to a billionth of a dollar: a limit never grows by its conversion. */
export function inDollars(amount: Decimal, rate: Decimal): Decimal {
  const [whole = '0', part = ''] = amount.split('.')
  const millionths = BigInt(whole) * 1_000_000n + BigInt(part.padEnd(6, '0').slice(0, 6))
  const billionths = (millionths * BigInt(moneyToBillionths(rate))) / 1_000_000n
  const most = MOST_DOLLARS * 1_000_000_000n
  return asMoney(Number(billionths < most ? billionths : most))
}
