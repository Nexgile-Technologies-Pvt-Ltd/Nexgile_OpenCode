/**
 * LIV-1: what an Ask the agent answer did while it was written: its steps (one for each thing the agent did with a tool: a
 * document read, a search, a file of the code, a suggestion) and its to-do list, when the agent made one.
 *
 * - A step's `name` is made by the platform from the tool and the target ("Read Saved basket › Requirements"), never from
 *   what the agent passed to the tool. The target is kept as an id; its title and its link are read again for whoever asks,
 *   with their rights now. Somebody who may not open it reads "Read a document", and `target` is null.
 * - `position` is the step's place in the answer, from 1. The first `steps` of an answer are kept, and every one is counted
 *   (`AgentChatMessage.stepCount`).
 * - The to-do list is the agent's own, in its words, at most `todoLines` lines; `more` says how many are left out.
 */
import { z } from 'zod'
import { Id, Timestamp } from './common.ts'
import { AgentChatHelperId } from './specs-agent-chat-helpers.ts'
import { SPEC_DOCUMENT_NAME_CHARS } from './specs.ts'

export const AGENT_CHAT_STEP_LIMITS = {
  /** Steps kept of one answer; the ones after it are counted. */
  steps: 400,
  /** Lines of an answer's to-do list, and characters of one. */
  todoLines: 30,
  todoLineChars: 300,
  /** Steps of one page of the list. */
  page: 100,
  /** Steps kept with a chat that is shared, all its answers together (the first ones; the rest is counted). */
  shared: 2000,
} as const

/** What a step did: read something of the project, searched, looked into the code, wrote a suggestion or a proposal, asked the person. */
export const AGENT_CHAT_STEP_KINDS = ['read', 'search', 'code', 'write', 'ask', 'other'] as const
export type AgentChatStepKind = (typeof AGENT_CHAT_STEP_KINDS)[number]

/** `stopped`: the answer ended while the step still went on (the person stopped it, or its runner was gone). */
export const AGENT_CHAT_STEP_STATES = ['running', 'done', 'failed', 'stopped'] as const
export type AgentChatStepState = (typeof AGENT_CHAT_STEP_STATES)[number]

/** `left_out`: a line the agent took off its list without doing it. */
export const AGENT_CHAT_TODO_STATES = ['open', 'doing', 'done', 'left_out'] as const
export type AgentChatTodoState = (typeof AGENT_CHAT_TODO_STATES)[number]

const Title = z.string().max(300)
/** A page of a Git host, or of the web app for an import. */
const CodeUrl = z.url({ protocol: /^https?$/ }).max(2048)

/** What a step was about, as the person who asks may see it now. */
export const AgentChatStepTarget = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('document'),
    id: Id,
    title: Title,
    documentKind: z.string().max(40),
    /** The key of its project, which may be another one than the chat's. */
    projectKey: z.string().max(40),
    /** The spec, its slug and name, for the link; null for a project document (product, steering, system design). */
    specSlug: z.string().max(200).nullable(),
    specName: z.string().max(200).nullable(),
    /** A project document's name (its file); null for a spec's document. */
    documentName: z.string().max(SPEC_DOCUMENT_NAME_CHARS).nullable(),
  }),
  z.strictObject({ kind: z.literal('workItem'), id: Id, key: z.string().max(40), title: Title }),
  z.strictObject({ kind: z.literal('feedbackItem'), id: Id, number: z.number().int().min(1), title: Title }),
  z.strictObject({ kind: z.literal('theme'), id: Id, number: z.number().int().min(1), title: Title }),
  z.strictObject({ kind: z.literal('knowledgeFile'), id: Id, name: Title }),
  z.strictObject({ kind: z.literal('skill'), id: Id, name: z.string().max(200), title: Title }),
  z.strictObject({ kind: z.literal('testCase'), id: Id, key: z.string().max(40), title: Title }),
  /** A file of a connected repository, at the line the agent read from; `url` is its page on the Git host. */
  z.strictObject({ kind: z.literal('code'), repository: z.string().max(200), path: z.string().max(1000), line: z.number().int().min(1).nullable(), url: CodeUrl.nullable() }),
  z.strictObject({ kind: z.literal('repository'), repository: z.string().max(200), url: CodeUrl.nullable() }),
])
export type AgentChatStepTarget = z.infer<typeof AgentChatStepTarget>
export type AgentChatStepTargetKind = AgentChatStepTarget['kind']

export const AgentChatStep = z.strictObject({
  position: z.number().int().min(1),
  kind: z.enum(AGENT_CHAT_STEP_KINDS),
  /** "Reading Saved basket › Requirements" while it goes on, "Read Saved basket › Requirements" once it ended. */
  name: z.string().min(1).max(1500),
  /** Null: the step had none that can be opened, or the reader may not open it. */
  target: AgentChatStepTarget.nullable(),
  state: z.enum(AGENT_CHAT_STEP_STATES),
  /** LIV-3: the helper whose step it is (specs-agent-chat-helpers.ts). Absent for the agent's own. */
  helper: AgentChatHelperId.optional(),
  startedAt: Timestamp,
  endedAt: Timestamp.nullable(),
})
export type AgentChatStep = z.infer<typeof AgentChatStep>

export const AgentChatTodoLine = z.strictObject({
  /** The same line keeps its id while the agent changes its list. */
  id: z.string().regex(/^t[1-9][0-9]{0,4}$/),
  words: z.string().min(1).max(AGENT_CHAT_STEP_LIMITS.todoLineChars),
  state: z.enum(AGENT_CHAT_TODO_STATES),
})
export type AgentChatTodoLine = z.infer<typeof AgentChatTodoLine>

export const AgentChatTodo = z.strictObject({
  lines: z.array(AgentChatTodoLine).min(1).max(AGENT_CHAT_STEP_LIMITS.todoLines),
  /** Lines of the agent's list beyond those. */
  more: z.number().int().min(0),
})
export type AgentChatTodo = z.infer<typeof AgentChatTodo>

/**
 * The events `step` and `todo` of `specs.agentChats.events`, in the same stream and with the same count (`seq`) as the text: a
 * step is sent when it starts and when it ends, the list as it is now whenever it changed.
 */
export const AgentChatStepEvent = z.strictObject({ messageId: Id, seq: z.number().int().min(0), step: AgentChatStep })
export type AgentChatStepEvent = z.infer<typeof AgentChatStepEvent>
export const AgentChatTodoEvent = z.strictObject({ messageId: Id, seq: z.number().int().min(0), todo: AgentChatTodo })
export type AgentChatTodoEvent = z.infer<typeof AgentChatTodoEvent>

/** A page of an answer's steps, in their order: `cursor` is the `nextCursor` of the page before. */
export const AgentChatStepsQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(AGENT_CHAT_STEP_LIMITS.page).default(AGENT_CHAT_STEP_LIMITS.page),
  cursor: z.string().regex(/^[1-9][0-9]{0,5}$/).optional(),
})
export type AgentChatStepsQuery = z.input<typeof AgentChatStepsQuery>
