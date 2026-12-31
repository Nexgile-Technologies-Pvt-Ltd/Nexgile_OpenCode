/** What several agents have, given to one. */
import { type Agent, type DataSchema, durationMs, modelLabelsOf, PACKAGE_LIMITS, promptReadsOf } from '../schema/index.ts'
import { Impossible } from './impossible.ts'

/** What counts when the file of an agent says nothing (docs/agents/agent-step.md). */
const WITHOUT = { answerTokens: 4_096, toolCalls: 50, timeout: '10m' } as const

/** An agent, and how often it may be asked in one case at most. */
export interface Share {
  agent: Agent
  times: number
}

const once = <T>(lists: ReadonlyArray<readonly T[] | undefined>): T[] => [...new Set(lists.flatMap((list) => list ?? []))]

/** `more`: tools that no agent has, because a step of the workflow used them. `first`: the agent that does the work of all, when its input stays as it is. */
export function toolsOf(agents: readonly Agent[], more: readonly string[], first?: Agent): Pick<Agent, 'tools' | 'mode' | 'knows' | 'skills' | 'always_read' | 'lists' | 'calculate' | 'workbench' | 'write_files'> {
  // the values of a prompt come from the input of its own agent, which this one does not have. So it reads the prompt with a tool
  const tools = once([...agents.map((agent) => agent.tools), more, ...agents.map(promptReadsOf)])
  const knows = once(agents.map((agent) => agent.knows))
  // a text that one of them always reads is always there for this one too
  const always = once(agents.map((agent) => agent.always_read))
  const skills = once(agents.map((agent) => agent.skills)).filter((id) => !always.includes(id))
  if (tools.length > PACKAGE_LIMITS.tools) throw new Impossible('too_many_tools', `Together they use ${tools.length} tools, and one agent has at most ${PACKAGE_LIMITS.tools}.`)
  if (always.length > PACKAGE_LIMITS.alwaysRead) throw new Impossible('too_long', `Together they always read ${always.length} texts, and one agent at most ${PACKAGE_LIMITS.alwaysRead}.`)
  if (knows.length > PACKAGE_LIMITS.tools) throw new Impossible('too_long', `Together they are told about ${knows.length} entries of the business map, and one agent about at most ${PACKAGE_LIMITS.tools}.`)
  return { tools, mode: tools.some((ref) => ref.startsWith('action:')) ? 'act' : 'read', ...(knows.length > 0 && { knows }), ...(skills.length > 0 && { skills }), ...(always.length > 0 && { always_read: always }), ...readsLists(agents), ...calculatesOf(agents), ...worksOn(agents), ...writesOf(agents, first) }
}
/** One of them reads long lists in a short form, so this one does, as the first of those. Its answer is another one, so nothing is said about that. */
function readsLists(agents: readonly Agent[]): Pick<Agent, 'lists'> {
  const { answer: _, ...lists } = agents.find(({ lists: one }) => one && Object.keys(one).some((place) => place !== 'answer'))?.lists ?? {}
  return Object.keys(lists).length === 0 ? {} : { lists }
}

/** One of them calculates with code, so this one does, with the largest limits. Without a limit for the memory, that of the server holds. */
function calculatesOf(agents: readonly Agent[]): Pick<Agent, 'calculate'> {
  const all = agents.flatMap(({ calculate }) => calculate ?? [])
  if (all.length === 0) return {}
  const memory = all.flatMap(({ memory_mb }) => memory_mb ?? [])
  return { calculate: { seconds: Math.max(...all.map(({ seconds }) => seconds)), ...(memory.length === all.length && { memory_mb: Math.max(...memory) }) } }
}

/** Two of them can have one only when it is the same: nobody can say of two what one workbench would be like. */
function worksOn(agents: readonly Agent[]): Pick<Agent, 'workbench'> {
  const all = agents.flatMap(({ workbench }) => workbench ?? [])
  if (new Set(all.map((one) => JSON.stringify(one))).size > 1) throw new Impossible('computer', 'More than one of them has a workbench, and they are not alike.')
  return all.length === 0 ? {} : { workbench: all[0]! }
}

/** All files that one of them writes. A template that is filled from the input of its own agent cannot be: another one has another input. */
function writesOf(agents: readonly Agent[], first: Agent | undefined): Pick<Agent, 'write_files'> {
  const all = agents.flatMap(({ write_files }) => write_files ?? [])
  if (all.length === 0) return {}
  const templates = agents.flatMap((agent) => (agent.write_files?.templates ?? []).map((one) => ({ agent, one })))
  const foreign = templates.find(({ agent, one }) => agent !== first && JSON.stringify([one.name, one.with ?? {}]).includes('${'))
  if (foreign) throw new Impossible('own_code', `The agent "${foreign.agent.id}" fills the template "${foreign.one.template}" from its own input, and one agent for all has another input.`)
  const twice = templates.find(({ one }, index) => templates.findIndex((other) => other.one.template === one.template) < index)
  if (twice) throw new Impossible('own_code', `Several agents fill the template "${twice.one.template}", each in its own way.`)
  const data = agents.flatMap((agent) => (agent.write_files?.data ?? []).map((one) => ({ agent, one })))
  const fromInput = data.find(({ agent, one }) => agent !== first && JSON.stringify([one.name, one.with ?? {}]).includes('${'))
  if (fromInput) throw new Impossible('own_code', `The agent "${fromInput.agent.id}" writes the file "${fromInput.one.id}" with values of its own input, and one agent for all has another input.`)
  const same = data.find(({ one }, index) => data.findIndex((other) => other.one.id === one.id) < index)
  if (same) throw new Impossible('own_code', `Several agents write a file "${same.one.id}", each in its own shape.`)
  const [kinds, language] = [once(all.map((one) => one.kinds)), all.find((one) => one.language !== undefined)?.language]
  return { write_files: { ...(kinds.length > 0 && { kinds }), ...(templates.length > 0 && { templates: templates.map(({ one }) => one) }), ...(data.length > 0 && { data: data.map(({ one }) => one) }), ...(language !== undefined && { language }) } }
}

/** The limits of all of them together. `calls`: how many calls of tools come from steps. */
export function limitsOf(shares: readonly Share[], calls: number): Pick<Agent, 'max_model_calls' | 'max_tool_calls' | 'max_answer_tokens' | 'timeout'> {
  const sum = (of: (agent: Agent) => number) => shares.reduce((all, { agent, times }) => all + of(agent) * times, 0)
  const minutes = Math.ceil(sum(({ timeout }) => durationMs(timeout ?? WITHOUT.timeout) ?? 0) / 60_000)
  return {
    max_model_calls: Math.min(PACKAGE_LIMITS.modelCalls, sum((agent) => agent.max_model_calls) + calls),
    max_tool_calls: Math.min(PACKAGE_LIMITS.toolCalls, sum((agent) => agent.max_tool_calls ?? WITHOUT.toolCalls) + calls),
    max_answer_tokens: Math.min(LONGEST_ANSWER, sum((agent) => agent.max_answer_tokens ?? WITHOUT.answerTokens)),
    timeout: `${Math.min(LONGEST_MINUTES, Math.max(1, minutes))}m`,
  }
}
/** Most models write no longer answer, and the budget has to hold for one of this length. */
const LONGEST_ANSWER = 32_000
/** A day: nobody waits longer for a test. */
const LONGEST_MINUTES = 24 * 60

/** The instructions of one agent as a part of those of another one. */
export function partFor(agent: Agent): string {
  const finds = Object.entries(agent.output.properties).map(([name, field]) => `- ${name}${field.description === undefined ? '' : `: ${field.description}`}${choicesOf(field)}`)
  return [`## ${agent.id}: ${agent.title}`, agent.role.trim(), agent.instructions.trim(), ...promptReadsOf(agent).map((ref) => `More about what to do stands in what "${ref}" gives.`), `What has to come out of it:\n${finds.join('\n')}`].join('\n\n')
}
const choicesOf = (field: DataSchema): string => (field.type === 'string' && field.enum ? ` (${field.enum.join(', ')})` : '')

/** Refuses what the format would refuse, with the reason. */
export function words(role: string, instructions: string): Pick<Agent, 'role' | 'instructions'> {
  const length = [...instructions].length
  if (length > PACKAGE_LIMITS.instructions) throw new Impossible('too_long', `Together their instructions have ${length} characters, and one agent takes at most ${PACKAGE_LIMITS.instructions}.`)
  return { role, instructions }
}

/** The role of the models that this work needs, and how they answer: that of the agent with the most to spend. */
export function modelOf(agents: readonly Agent[]): Pick<Agent, 'model' | 'temperature' | 'top_p'> {
  const { model, temperature, top_p } = [...agents].sort((a, b) => Number(b.budget.money.amount) - Number(a.budget.money.amount))[0]!
  return { model, ...(temperature !== undefined && { temperature }), ...(top_p !== undefined && { top_p }) }
}

/** The one agent reads what each of them read, so its models need the labels of all. */
export function labelsOf(agents: readonly Agent[]): Pick<Agent, 'model_labels'> {
  const labels = modelLabelsOf(agents)
  if (labels.length > PACKAGE_LIMITS.modelLabels) throw new Impossible('too_long', `Together their models need ${labels.length} labels, and one agent asks for at most ${PACKAGE_LIMITS.modelLabels}.`)
  return labels.length === 0 ? {} : { model_labels: labels }
}

/** What to say when the others work with another model than the one agent. */
export function notesOnModel(model: string, agents: readonly Agent[]): string[] {
  const others = [...new Set(agents.map((agent) => agent.model))].filter((other) => other !== model)
  return others.length === 0 ? [] : [`The one agent works with the model "${model}" alone. In the team, ${others.map((other) => `"${other}"`).join(' and ')} did a part of the work.`]
}
