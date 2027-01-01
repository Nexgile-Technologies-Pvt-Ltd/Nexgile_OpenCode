/**
 * What the list of agents says about one of them (#1770), out of its file. A draft can have any mistake that a person makes while they write,
 * so this takes what is there and asks for nothing. Pure: it runs on a thread too (`../reading`).
 */
import { bytesOfWords, valueOfFile } from '@nexgile/agent-spec/files'
import { languageOf } from '@nexgile/agent-spec/judges'
import type { StudioAgentAnswer, StudioAgentCan, StudioAgentDoes, StudioAgentItem, StudioAgentStart } from '@nexgile/platform-client'
import { STUDIO_AGENTS_LIMITS as L } from '@nexgile/platform-client/schemas/studio-agents'
import type { Texts } from '../reading/tasks.ts'
import { ofWorkbench } from './parts.ts'

export interface AgentSays {
  title: string | null
  description: string
  model: string | null
  does: StudioAgentDoes
  tools: StudioAgentItem['tools']
  helpers: string[]
  /** Its package has a harmless question for it, which a Runtime asks to see whether it answers (LIB-1). */
  hasQuestion: boolean
  /** The skills and texts of its project that it reads: always, in its order, and then those that it opens when it needs them. */
  knows: Array<{ name: string; isAlways: boolean }>
  /** What its own file says of the facts by which a list is filtered (BLD-3). The rest stands in the workflows, reads and actions beside it (`parts.ts`). */
  starts: StudioAgentStart[]
  answer: StudioAgentAnswer[]
  can: StudioAgentCan[]
  language: string | null
}

const TITLE_CHARS = 200
const DESCRIPTION_CHARS = 600
const NAME_CHARS = 100
const TOOL = /^(read|action|rule):(.+)$/
const HELPERS = 50

/** Counted as the package counts it: an emoji is one character. */
const text = (value: unknown, most: number): string => (typeof value === 'string' ? [...value.trim().slice(0, 2 * most)].slice(0, most).join('') : '')
const record = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

function toolsOf(value: unknown): AgentSays['tools'] {
  return list(value).flatMap((one) => {
    const [, kind, id] = (typeof one === 'string' && TOOL.exec(one)) || []
    return kind && id ? [{ kind: kind as AgentSays['tools'][number]['kind'], id: id.slice(0, NAME_CHARS) }] : []
  })
}

/** `payments`, or `credit-check/credit-expert` for an agent of another package: it can have the same name as one of this project. */
const helperName = (helper: Record<string, unknown>): string => {
  const [agent, other] = [text(helper.agent, NAME_CHARS), text(helper.package, NAME_CHARS)]
  return agent && other ? `${other}/${agent}` : agent
}

function knownBy({ always_read: always, skills }: Record<string, unknown>): AgentSays['knows'] {
  const names = (value: unknown) => list(value).map((one) => text(one, NAME_CHARS)).filter(Boolean)
  const first = new Set(names(always))
  return [...[...first].map((name) => ({ name, isAlways: true })), ...[...new Set(names(skills))].filter((name) => !first.has(name)).map((name) => ({ name, isAlways: false }))].slice(0, L.knows)
}

/** Whether some field of this shape is a file. */
function hasFile(shape: unknown, depth = 0): boolean {
  if (depth > 12) return false
  const { type, format, properties, items } = record(shape)
  if (type === 'string') return format === 'file'
  return type === 'array' ? hasFile(items, depth + 1) : Object.values(record(properties)).some((one) => hasFile(one, depth + 1))
}

/** One field with free words is a text. A date, an amount, or one of a few words is an answer for a program. */
function answerOf({ output, write_files: files }: Record<string, unknown>): AgentSays['answer'] {
  const fields = Object.values(record(record(output).properties)).map(record)
  const isText = fields.length === 1 && fields[0]!.type === 'string' && fields[0]!.format === undefined && fields[0]!.enum === undefined
  return [...(fields.length === 0 ? [] : [isText ? 'text' as const : 'object' as const]), ...(files ? ['file' as const] : [])]
}

const canOf = ({ input, write_files: files, calculate, workbench, memory }: Record<string, unknown>): AgentSays['can'] =>
  [...(hasFile(input) ? ['files' as const] : []), ...(files ? ['write_files' as const] : []), ...(workbench ? ofWorkbench(workbench) : calculate ? ['code' as const] : []), ...(memory ? ['memory' as const] : [])]

/** Null for a file that says nothing which could be an agent. */
export function agentSays(value: unknown): AgentSays | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const agent = value as Record<string, unknown>
  const team = record(agent.team)
  const tools = [...new Map([...toolsOf(agent.tools), ...toolsOf(team.tools)].map((tool) => [`${tool.kind}:${tool.id}`, tool])).values()]
  return {
    title: text(agent.title, TITLE_CHARS) || null,
    description: text(agent.description, DESCRIPTION_CHARS),
    model: text(agent.model, NAME_CHARS) || null,
    // in the mode "read" no action can be used, whatever the list says
    does: agent.mode === 'act' && tools.some(({ kind }) => kind === 'action') ? 'acts' : tools.length > 0 ? 'looks' : 'answers',
    tools: tools.slice(0, L.tools),
    helpers: list(team.helpers).map((helper) => helperName(record(helper))).filter(Boolean).slice(0, HELPERS),
    hasQuestion: text(record(agent.sign_of_life).question, 1) !== '',
    knows: knownBy(agent),
    starts: [...(agent.chat ? ['chat' as const] : []), ...(list(agent.open_to).length > 0 ? ['agent' as const] : [])],
    answer: answerOf(agent),
    can: canOf(agent),
    language: languageOf([agent.role, agent.instructions].filter((one) => typeof one === 'string').join('\n')),
  }
}

export const agentsSay = (files: Texts): Array<AgentSays | null> => files.map(([path, content]) => agentSays(valueOfFile(path, bytesOfWords(content))))
