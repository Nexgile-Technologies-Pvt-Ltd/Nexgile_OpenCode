/**
 * HLP-2: what this page sends to the agent beside its own question: the first draft once the person agreed to a card, and the two ways
 * that go on in the agent's panel, from code and from documents. Each is the person's own press, so it is sent at once.
 */
import type { TFunction } from 'i18next'
import type { AgentChatApplied, AgentChatMessageContext } from '@nexgile/platform-client'
import { chatStoreFor, type ChatClient, type ChatStore } from '../agent/chat/store'
import { openAgentDrawer } from '../agent/chat/drawer-state'
import { draftToAskAgain } from '../agent/chat/model'
import type { DraftReference } from '../agent/chat/references'
import { openChatWithSkill } from '../tests/draft-with-agent'
import { isThere, type ChangeProposal } from './change-card'

export interface AgentPlace {
  client: ChatClient
  orgId: string
  projectId: string
}

/** The words that the chat gets once a card was agreed to. */
export const draftWords = (card: ChangeProposal, t: TFunction): string => (isThere(card) ? t('specs.newChange.ask.change') : t('specs.newChange.ask.draft'))

/** Asks `store` for the first draft into the page that was made. False: refused, and the words stand in the box, where the reason shows. */
export async function askForDraft(store: ChatStore, card: ChangeProposal, created: NonNullable<AgentChatApplied['created']>, t: TFunction): Promise<boolean> {
  const words = draftWords(card, t)
  const isAsked = await store.ask(words, { task: 'new_change', context: { kind: 'document', documentId: created.id } })
  if (!isAsked) {
    store.setDraft(draftToAskAgain(words, store.snapshot().draft))
    store.setTask({ task: 'new_change', request: words })
  }
  return isAsked
}

/** The chat of this page in the agent's panel, which goes on beside the page that was made. */
export async function goOnInPanel({ client, orgId, projectId }: AgentPlace, chatId: string): Promise<ChatStore> {
  const store = chatStoreFor(client, { orgId, projectId })
  await store.open(chatId)
  openAgentDrawer({ from: null })
  return store
}

/** What else may stand in the box is the person's: then the request waits there for them. */
export async function askNow({ client, orgId, projectId }: AgentPlace, { request, source, references = [], context = { kind: 'page', page: 'specs' }, from }: { request: string; source: string | null; references?: readonly DraftReference[]; context?: AgentChatMessageContext; from: Element | null }): Promise<boolean> {
  const outcome = await openChatWithSkill({ client, orgId, projectId, request, source, from })
  const store = chatStoreFor(client, { orgId, projectId })
  if (outcome === 'closed' || store.snapshot().draft !== request) return false
  if (references.length > 0) store.addReferences(references)
  return store.send({ context })
}
