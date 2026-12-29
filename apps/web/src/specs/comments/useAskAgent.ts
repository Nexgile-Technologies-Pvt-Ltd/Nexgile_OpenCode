/** RVW-6: the agent beside the comments of the document on the page: who may ask it, and its answers as they come. */
import { useEffect, useSyncExternalStore } from 'react'
import type { PlatformClient, SpecCommentThread } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import type { AgentProblem } from '../agent/model'
import type { SpecDocumentContext } from '../editor/registries'
import { useNewScreens } from '../hooks/useNewScreens'
import { createAskDesk, isLookedAt, type AskDesk, type AskedAll } from './ask-agent'
import type { CommentStore } from './store'

const desks = new WeakMap<CommentStore, AskDesk>()

/** The page's presses of a document: a refusal stays at its comment while the person looks at another tab beside the text. */
export function askDeskFor(client: Pick<PlatformClient, 'call'>, store: CommentStore): AskDesk {
  let desk = desks.get(store)
  if (!desk) {
    desk = createAskDesk({ client, store })
    desks.set(store, desk)
  }
  return desk
}

/** The agent reads the project for whoever asks: a member who may comment, with a role on all of it. */
export const mayAskAgent = (ctx: Pick<SpecDocumentContext, 'allowed' | 'shared' | 'guest' | 'part'>): boolean => ctx.allowed.includes('document.comment') && !ctx.shared && !ctx.guest && !ctx.part

/** While the agent looks at a comment, the comments are read again so often, should its event get lost. */
export const LOOKING_POLL_MS = 5000

export interface AskAgent {
  /** The project whose AI connection the agent works with. */
  projectId: string
  /** A press on it does nothing now: one is under way, or the agent looks at the comment. */
  isBusy(thread: SpecCommentThread): boolean
  /** Why the last press was refused. */
  problemOf(thread: SpecCommentThread): AgentProblem | null
  onAsk(threadId: string): void
  all: { isBusy: boolean; asked: AskedAll | null; problem: AgentProblem | null }
  onAskAll(): void
}

/** Null for whom there is no button. */
export function useAskAgent(client: Pick<PlatformClient, 'call'>, ctx: SpecDocumentContext, store: CommentStore): AskAgent | null {
  const desk = askDeskFor(client, store)
  useSyncExternalStore(desk.subscribe, desk.version, desk.version)
  const isNew = useNewScreens()
  const isOn = useFlag('specs.agent_drafting', ctx.guest ? null : ctx.orgId)
  const isLooking = store.list().some(isLookedAt)
  useEffect(() => {
    if (!isLooking) return
    const timer = setInterval(() => void store.refresh(), LOOKING_POLL_MS)
    return () => clearInterval(timer)
  }, [isLooking, store])
  if (!isNew || !isOn || !mayAskAgent(ctx)) return null
  return {
    projectId: ctx.projectId,
    isBusy: (thread) => desk.isAsking(thread.id) || isLookedAt(thread),
    problemOf: (thread) => desk.problemOf(thread.id),
    onAsk: (threadId) => void desk.ask(threadId),
    all: { isBusy: desk.isAskingAll(), asked: desk.askedAll(), problem: desk.problemOfAll() },
    onAskAll: () => void desk.askAll(),
  }
}
