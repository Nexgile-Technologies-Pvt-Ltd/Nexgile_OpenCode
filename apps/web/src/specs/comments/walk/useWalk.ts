/** RVW-5: the walk through the findings of the document on the page, kept as it is on the server while the person looks at it. */
import { useEffect, useSyncExternalStore } from 'react'
import type { PlatformClient } from '@nexgile/platform-client'
import { useFlag } from '../../../shell/flags'
import { sessionStore } from '../../../shell/session'
import { useProjectEventsOf } from '../../design-docs/links-store'
import { eventsProjectOf, type SpecDocumentContext } from '../../editor/registries'
import { sessionDrafts } from '../model'
import { commentStoreFor, type CommentStore } from '../store'
import { offerDeskFor } from '../useOffers'
import { createWalkStore, type WalkState, type WalkStore } from './store'

const walks = new WeakMap<CommentStore, WalkStore>()

/** The page's walk of a document. */
export function walkStoreFor(client: Pick<PlatformClient, 'call'>, comments: CommentStore): WalkStore {
  let walk = walks.get(comments)
  if (!walk) {
    const me = () => {
      const user = sessionStore.snapshot().session?.user
      return { id: user?.id ?? '', name: user?.displayName ?? null }
    }
    walk = createWalkStore({ client, comments, desk: offerDeskFor(client, comments), me, drafts: sessionDrafts() })
    walks.set(comments, walk)
  }
  return walk
}

/** **Start** on another page, such as the project's home: the document that opens next, at `?walk=1`, begins it. */
export const wantWalk = (client: Pick<PlatformClient, 'call'>, orgId: string, documentId: string): void => walkStoreFor(client, commentStoreFor(client, orgId, documentId)).want()

/**
 * Who can go through the findings: a member who may suggest changes in the document. Not somebody with a part of the project: the
 * agent that writes the questions reads all of it.
 */
export const mayWalk = (ctx: Pick<SpecDocumentContext, 'allowed' | 'shared' | 'guest' | 'part'>): boolean => ctx.allowed.includes('document.suggest') && !ctx.shared && !ctx.guest && !ctx.part

/** While the agent writes, the walk is read again so often, should its event get lost. */
export const WRITING_POLL_MS = 5000

const EVENTS = new Set(['comment.changed', 'suggestion.changed', 'agent_job.changed'])

export interface Walk {
  store: WalkStore
  state: WalkState
}

/** Null for whom there is none. `hasFindings`: without any, nothing is read. */
export function useWalk(client: Pick<PlatformClient, 'call'>, ctx: SpecDocumentContext, comments: CommentStore, hasFindings: boolean): Walk | null {
  const store = walkStoreFor(client, comments)
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  // a guest is not of the organisation, whose switches are not theirs to read
  const answersOn = useFlag('specs.suggestion_answers', ctx.guest ? null : ctx.orgId)
  // the agent writes the answers to choose from: where the organisation uses no AI, each finding is decided on its own
  const usesAi = useFlag('cloud.ai', ctx.guest ? null : ctx.orgId)
  const isOn = answersOn && usesAi && mayWalk(ctx)
  const isRead = isOn && (hasFindings || state.isOpen)
  const isWriting = isOn && state.isOpen && state.walk?.writing.state === 'writing'
  useEffect(() => {
    if (isRead && !state.isOpen) void store.load()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- opening reads by itself
  }, [isRead, store])
  // the change of another document can be an answer too
  useProjectEventsOf(ctx.orgId, isRead ? eventsProjectOf(ctx) : null, (event) => EVENTS.has(event.type), () => void store.load())
  useEffect(() => {
    if (!isWriting) return
    const timer = setInterval(() => void store.load(), WRITING_POLL_MS)
    return () => clearInterval(timer)
  }, [isWriting, store])
  return isOn ? { store, state } : null
}
