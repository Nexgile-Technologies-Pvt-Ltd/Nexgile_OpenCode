/**
 * An agent that people talk with without an account (TLK-2, docs/agents/public-agents.md), as one switch in the form of an agent. In the files
 * that is `chat.public`, and `open_to` names the role of a visitor alone. The package names each tool a second time for them, and says how somebody
 * proves that a thing is theirs: here that stands beside the tool. The switch opens nothing: an administrator of the area does that in the Console.
 */
import type { Command } from '@nexgile/agent-spec/edit'
import type { AgentPackage, Json, Read, StepPath } from '@nexgile/agent-spec/schema'
import { filePath, toolOf } from '@nexgile/agent-spec/schema'
import { personalIn, proofFieldsOf, PUBLIC_LANGUAGES, VISITOR_ROLE, type PublicLanguage } from '@nexgile/agent-spec/public-agents'

type Fields = { [field: string]: Json }
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What a visitor may have of a tool. `not_named`: the package does not say it, and the check refuses the release as long as the agent has the tool. */
export type VisitorWay = 'not_named' | 'everybody' | 'email' | 'number'
export interface VisitorTool {
  /** As it stands in the list of the agent: `read:get-order`. */
  use: string
  /** Its place in the list of the agent, and in the one for visitors. Null: it is not there. */
  inAgent: number | null
  at: number | null
  /** An action, or a rule that a person decides: no visitor may have it, whatever is chosen. */
  isNever: boolean
  way: VisitorWay
  /** With a proof: the field of the result that is compared, and what stands above the field for a number. */
  field: string
  asks: Partial<Record<PublicLanguage, string>>
  /** The fields that can be compared. Both empty for a rule, for a list and for what is not written yet: there is nothing to prove. */
  can: Record<'email' | 'number', string[]>
  /** What it says about people, for the choice. */
  personal: string[]
}

type Model = Partial<Pick<AgentPackage, 'reads' | 'rules' | 'objects'>>
const readOf = ({ reads }: Model, use: string): Read | undefined => {
  const { kind, id } = toolOf(use)
  return kind === 'read' && reads !== undefined && Object.hasOwn(reads, id) ? reads[id] : undefined
}
const isNeverFor = ({ rules }: Model, use: string): boolean => {
  const { kind, id } = toolOf(use)
  return kind === 'action' || (kind === 'rule' && rules !== undefined && Object.hasOwn(rules, id) && rules[id]!.decided_by !== undefined)
}
const NO_FIELDS = { email: [], number: [] }

/** `public` as it stands in the file, which may be half written. Undefined: the agent is for people with an account, or for nobody. */
export const publicIn = (agent: unknown): Json | undefined => (isFields(agent) && isFields(agent.chat) ? agent.chat.public : undefined)

const named = (value: Json | undefined): Fields[] => (isFields(value) && Array.isArray(value.tools) ? value.tools.map((one) => (isFields(one) ? one : {})) : [])
/** The languages in which the window has words. */
export const languagesIn = (value: Json | undefined): PublicLanguage[] => PUBLIC_LANGUAGES.filter((language) => isFields(value) && isFields(value.texts) && value.texts[language] !== undefined)

/** Every tool of the agent, and behind them what is named for visitors and the agent has no more. */
export function visitorTools(model: Model, agent: unknown): VisitorTool[] {
  const own = isFields(agent) && Array.isArray(agent.tools) ? agent.tools.filter((one): one is string => typeof one === 'string' && one.includes(':')) : []
  const entries = named(publicIn(agent))
  const toolFor = (use: string, inAgent: number | null, at: number | null): VisitorTool => {
    const read = readOf(model, use)
    const proof = at === null ? undefined : entries[at]!.proof
    const way = at === null ? 'not_named' : isFields(proof) ? (proof.number !== undefined ? 'number' : 'email') : 'everybody'
    const given = isFields(proof) ? proof[way] : undefined
    const asks = isFields(proof) && isFields(proof.asks) ? proof.asks : {}
    return {
      use, inAgent, at, isNever: isNeverFor(model, use), way, field: typeof given === 'string' ? given : '',
      asks: Object.fromEntries(PUBLIC_LANGUAGES.flatMap((language) => (typeof asks[language] === 'string' ? [[language, asks[language]]] : []))),
      can: read ? proofFieldsOf(read) : NO_FIELDS,
      personal: read ? (personalIn({ objects: model.objects ?? {} }, read)?.fields ?? []) : [],
    }
  }
  return [
    ...own.map((use, index) => { const at = entries.findIndex((one) => one.use === use); return toolFor(use, index, at < 0 ? null : at) }),
    ...entries.flatMap(({ use }, at) => (typeof use === 'string' && use.includes(':') && !own.includes(use) ? [toolFor(use, null, at)] : [])),
  ]
}

/** What the entry says when somebody chooses this way: the field that fits best is chosen with it, and can be changed. */
export function entryFor(tool: Pick<VisitorTool, 'use' | 'can' | 'field' | 'asks'>, way: Exclude<VisitorWay, 'not_named'>, languages: readonly PublicLanguage[], ask: (language: PublicLanguage) => string): Fields {
  if (way === 'everybody') return { use: tool.use }
  const field = tool.can[way].includes(tool.field) ? tool.field : (tool.can[way][0] ?? '')
  return { use: tool.use, proof: way === 'email' ? { email: field } : { number: field, asks: Object.fromEntries((languages.length > 0 ? languages : (['en'] as const)).map((language) => [language, tool.asks[language] ?? ask(language)])) } }
}

/** With what the window begins. Everything can be changed below the switch. */
export interface FirstWords {
  name: string
  greeting: string
  data: string
}

const AT: StepPath = ['chat', 'public']
/** What a talk may cost, and how long it may be, when nobody has said it: enough for some dozens of answers of a small model. */
const TALK = { keep: '30d', max_turns: 40, amount: '0.50' } as const

/** Without a word about a tool that says something about people and has no address to compare: the person says what holds. */
function firstEntries(model: Model, agent: Fields): Fields[] {
  return visitorTools(model, agent).flatMap((tool) => {
    const read = readOf(model, tool.use)
    const found = read && personalIn({ objects: model.objects ?? {} }, read)
    if (tool.isNever || (toolOf(tool.use).kind === 'read' && !read)) return []
    if (!found) return [{ use: tool.use }]
    return found.address !== null && tool.can.email.includes(found.address) ? [{ use: tool.use, proof: { email: found.address } }] : []
  })
}

const talkOf = (agent: unknown): Fields | null => (isFields(agent) && isFields(agent.chat) ? agent.chat : null)
/** What a talk has to say, in the order of the format. */
function firstTalk(agent: unknown, timeZone: string): Fields {
  const money = isFields(agent) && isFields(agent.budget) && isFields(agent.budget.money) ? agent.budget.money.currency : undefined
  return { time_zone: timeZone, keep: TALK.keep, max_turns: TALK.max_turns, budget: { money: { amount: TALK.amount, currency: typeof money === 'string' ? money : 'EUR' } } }
}

/** The agent is made for people without an account. What a talk with it has already, such as its budget, stays. */
export function openForVisitors(model: Model, id: string, agent: unknown, words: FirstWords, timeZone: string): Command[] {
  const [file, chat, first] = [filePath('agents', id), talkOf(agent), firstTalk(agent, timeZone)]
  const visitors: Json = { tools: firstEntries(model, isFields(agent) ? agent : {}), texts: { en: { ...words } } }
  if (chat === null) return [{ do: 'setField', file, path: ['chat'], value: { open_to: [VISITOR_ROLE], ...first, public: visitors } }]
  const missing = Object.entries(first).filter(([field]) => chat[field] === undefined)
  return [{ do: 'setField', file, path: ['chat', 'open_to'], value: [VISITOR_ROLE] }, ...missing.map(([field, value]): Command => ({ do: 'setField', file, path: ['chat', field], value })), { do: 'setField', file, path: AT, value: visitors }]
}

/**
 * The agent is for no visitor any more. A talk that is as the switch has made it goes with it. One of which somebody has made more stays without
 * `open_to`, and the check asks who may have it: to guess would let people of the company in, or keep them out.
 */
export function closeForVisitors(id: string, agent: unknown): Command[] {
  const [file, chat] = [filePath('agents', id), talkOf(agent) ?? {}]
  const { open_to, public: _, time_zone, ...rest } = chat
  const { time_zone: __, ...first } = firstTalk(agent, '')
  if (JSON.stringify(rest) === JSON.stringify(first) && time_zone !== undefined) return [{ do: 'setField', file, path: ['chat'] }]
  const isTheirs = Array.isArray(open_to) && open_to.every((role) => role === VISITOR_ROLE)
  return [{ do: 'setField', file, path: AT }, ...(isTheirs ? [{ do: 'setField' as const, file, path: ['chat', 'open_to'] }] : [])]
}

/** One tool, from now on this way. What the agent has no more goes out of the list for visitors with it. */
export function nameTool(id: string, agent: unknown, tool: VisitorTool, entry: Fields | null): Command[] {
  const file = filePath('agents', id)
  const list: Json[] = named(publicIn(agent))
  const next = entry === null ? list.filter((_, at) => at !== tool.at) : tool.at === null ? [...list, entry] : list.map((one, at) => (at === tool.at ? entry : one))
  return [{ do: 'setField', file, path: [...AT, 'tools'], value: next }]
}
