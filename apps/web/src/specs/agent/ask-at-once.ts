/**
 * QAL-1: the buttons whose press is the question itself, as **Draft with agent** on a page that nobody wrote yet and **One-page summary**:
 * whoever presses them wants the page, so the request goes to the agent at once, in a new chat of the drawer. The other buttons of
 * `openChatWithSkill` leave their request in the box, because the person has something to add to it.
 *
 * It waits in the box, with nothing sent, where something of the person's would go with it unseen (their own words, chips, a skill they
 * chose), where they closed the drawer meanwhile, and where the agent has no AI connection (the setup card says so).
 */
import type { AgentChat, AgentChatMessageContext } from '@nexgile/platform-client'
import { platform } from '../../shell/platform'
import { openChatWithSkill, watchDrawerClose, type DrawerCloseWatch } from '../tests/draft-with-agent'
import { chatStoreFor, chatTitleOf, type ChatClient, type ChatState, type ChatStore } from './chat/store'
import { agentMayBeAsked } from './readiness'
import { openForQuestion } from './setup-wanted'

/** What a press came to: sent; the chat opened that is at it already; left in the box; or nothing (the drawer was closed first). */
export type AskOutcome = 'sent' | 'goesOn' | 'filled' | 'closed'

export interface AskAtOnceInput {
  orgId: string
  projectId: string
  request: string
  /** The built-in skill whose project copy goes with it (its catalogue source); null: none. */
  source: string | null
  /** What the question is about, as the drawer's chip would say; null: nothing in particular. */
  context: AgentChatMessageContext | null
  from?: Element | null
  watch?: DrawerCloseWatch
  client?: ChatClient
}

const documentOf = (context: AgentChat['context'] | AgentChatMessageContext | null): string | null => (context?.kind === 'document' ? context.documentId : null)

/** The chat in which the agent writes the answer to this very request, or waits for the person's answers to its questions. */
export function chatAtIt(chats: readonly AgentChat[] | undefined, { request, context }: Pick<AskAtOnceInput, 'request' | 'context'>): string | null {
  const title = chatTitleOf(request)
  return chats?.find((chat) => (chat.streaming || chat.needsInput) && chat.title === title && documentOf(chat.context) === documentOf(context))?.id ?? null
}

/** Whether nothing but the request, and the skill that belongs to it, would go. */
export function holdsOnly({ draft, references, files, skill, busy }: Pick<ChatState, 'draft' | 'references' | 'files' | 'skill' | 'busy'>, { request, source }: Pick<AskAtOnceInput, 'request' | 'source'>): boolean {
  return !busy && draft === request && references.length === 0 && files.length === 0 && (skill === null || (source !== null && skill.source === source))
}

const underWay = new Map<string, Promise<AskOutcome>>()

export function askAtOnce(input: AskAtOnceInput): Promise<AskOutcome> {
  const key = `${input.orgId}/${input.projectId}/${documentOf(input.context) ?? ''}/${input.request}`
  const same = underWay.get(key)
  if (same) return same
  const watch = input.watch ?? watchDrawerClose()
  const run = askWith(input, watch).finally(() => {
    underWay.delete(key)
    if (!input.watch) watch.stop()
  })
  underWay.set(key, run)
  return run
}

async function askWith(input: AskAtOnceInput, watch: DrawerCloseWatch): Promise<AskOutcome> {
  const { orgId, projectId, request, source, context, from } = input
  const client = input.client ?? platform
  const store: ChatStore = chatStoreFor(client, { orgId, projectId })
  if (store.snapshot().chats === undefined) await store.load()
  const atIt = chatAtIt(store.snapshot().chats, input)
  if (atIt) {
    if (watch.closed()) return 'closed'
    openForQuestion(from !== undefined ? { from } : {})
    if (store.snapshot().chatId !== atIt) await store.open(atIt)
    return 'goesOn'
  }
  const mayAsk = agentMayBeAsked(client, orgId, projectId)
  if ((await openChatWithSkill({ client, orgId, projectId, request, source, watch, ...(from !== undefined ? { from } : {}) })) === 'closed') return 'closed'
  if (!(await mayAsk) || watch.closed() || !holdsOnly(store.snapshot(), input)) return 'filled'
  return (await store.send({ context })) ? 'sent' : 'filled'
}
