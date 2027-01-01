/**
 * What the files beside an agent say about it (BLD-3): what begins the workflows in which it works, and what the reads and actions in its list
 * reach. A draft can have any mistake, so this takes what is there. Pure: it runs on a thread too (`../reading`).
 */
import { bytesOfWords, valueOfFile } from '@nexgile/agent-spec/files'
import type { StudioAgentCan, StudioAgentStart } from '@nexgile/platform-client'
import type { Texts } from '../reading/tasks.ts'

export interface PartSays {
  /** Of a workflow: how a person, a time, an event or a program begins it. */
  starts: StudioAgentStart[]
  /** The agents of its steps, each with what such a step gives to it: a workbench, or a browser of its own. */
  agents: Array<{ id: string; can: StudioAgentCan[] }>
  /** The workflows of the same package that it begins. */
  calls: string[]
  /** Of a read or an action: what an agent with this tool can do. */
  can: StudioAgentCan[]
}

/** The folders whose files have something to say about agents. */
export const PART = /^(?:workflows|ontology\/reads|ontology\/actions)\/[^/]+\.yaml$/
const ID_CHARS = 200
const MOST = 1_000
const DEEP = 60

const STARTS: Record<string, StudioAgentStart> = { manual: 'hand', api: 'program', event: 'event', app: 'event', schedule: 'schedule' }
/** By the field that no other kind of call has (`schema/calls.ts`, `file-calls.ts`, `web.ts`). */
const CALLS: Record<string, StudioAgentCan> = { files_in: 'files', fetch: 'files', search: 'search', facts: 'search', ask_facts: 'search', ask_web: 'search', page: 'search', browse: 'browser', put: 'write_files' }

const record = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const id = (value: unknown): string | null => (typeof value === 'string' && value !== '' && value.length <= ID_CHARS ? value : null)

/** The kinds of steps in which a model works as one of the agents of the package. */
const AGENT_STEPS = new Set(['agent', 'improve', 'plan', 'computer', 'workbench'])
/** The agent of a step, or null for every other step. */
export const agentOfStep = (step: Record<string, unknown>): string | null => (typeof step.kind === 'string' && AGENT_STEPS.has(step.kind) ? id(step.agent) : null)

/** What a workbench gives, also one of an agent's own file. */
export const ofWorkbench = (workbench: unknown): StudioAgentCan[] => ['code', 'shell', ...(Array.isArray(record(workbench).repositories) ? ['repositories' as const] : [])]

function ofStep(step: Record<string, unknown>): StudioAgentCan[] {
  if (step.kind === 'workbench') return ofWorkbench(step.workbench)
  if (step.kind !== 'computer') return []
  return ['browser', ...(step.files ? ['files' as const, 'write_files' as const] : []), ...(step.commands ? ['code' as const, 'shell' as const] : [])]
}

function workflowSays(workflow: Record<string, unknown>): PartSays {
  const agents = new Map<string, Set<StudioAgentCan>>()
  const calls = new Set<string>()
  // a step can lie in a branch, a loop or a part that runs beside others
  const look = (value: unknown, depth: number): void => {
    if (depth > DEEP || value === null || typeof value !== 'object') return
    if (Array.isArray(value)) return value.forEach((one) => look(one, depth + 1))
    const step = value as Record<string, unknown>
    const agent = agentOfStep(step)
    if (agent && (agents.has(agent) || agents.size < MOST)) agents.set(agent, new Set([...(agents.get(agent) ?? []), ...ofStep(step)]))
    const called = step.kind === 'workflow' && step.package === undefined ? id(step.workflow) : null
    if (called && calls.size < MOST) calls.add(called)
    for (const one of Object.values(step)) look(one, depth + 1)
  }
  look([workflow.steps, workflow.on_failure], 0)
  const triggers = Array.isArray(workflow.triggers) ? workflow.triggers.map((one) => STARTS[String(record(one).kind)]) : []
  return { starts: [...new Set(triggers.flatMap((one) => one ?? []))], agents: [...agents].map(([agent, can]) => ({ id: agent, can: [...can] })), calls: [...calls], can: [] }
}

export function partSays(path: string, value: unknown): PartSays | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  if (path.startsWith('workflows/')) return workflowSays(value as Record<string, unknown>)
  const call = record((value as Record<string, unknown>).call)
  return { starts: [], agents: [], calls: [], can: [...new Set(Object.keys(call).flatMap((key) => (Object.hasOwn(CALLS, key) ? [CALLS[key]!] : [])))] }
}

export const partsSay = (files: Texts): Array<PartSays | null> => files.map(([path, content]) => partSays(path, valueOfFile(path, bytesOfWords(content))))
