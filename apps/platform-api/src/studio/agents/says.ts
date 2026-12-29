/**
 * What the list of agents says about one of them (#1770), out of its file. A draft can have any mistake that a person makes while they write,
 * so this takes what is there and asks for nothing. Pure: it runs on a thread too (`../reading`).
 */
import { bytesOfWords, valueOfFile } from '@nexgile/agent-spec/files'
import { STUDIO_AGENTS_LIMITS as L, type StudioAgentDoes, type StudioAgentItem } from '@nexgile/platform-client'
import type { Texts } from '../reading/tasks.ts'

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
}

const TITLE_CHARS = 200
const DESCRIPTION_CHARS = 600
const NAME_CHARS = 100
const TOOL = /^(read|action|rule):(.+)$/
const HELPERS = 50

const text = (value: unknown, most: number): string => (typeof value === 'string' ? value.trim().slice(0, most).replace(/[\uD800-\uDBFF]$/, '') : '')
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
  }
}

export const agentsSay = (files: Texts): Array<AgentSays | null> => files.map(([path, content]) => agentSays(valueOfFile(path, bytesOfWords(content))))
