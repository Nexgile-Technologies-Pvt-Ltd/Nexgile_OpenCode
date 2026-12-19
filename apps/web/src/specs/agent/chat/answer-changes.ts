/**
 * AGT-2.4: the list under an answer of what it changed, per document (`AgentChatMessage.changes`): each document's
 * name, how many suggestions and comments the answer made there, and a link to it. The link opens the document with
 * the chat's suggestions alone in its Suggestions panel (EDT-1's `?chat=<id>`), or with the answer's first comment
 * thread open (SPC-05's `?thread=<id>`) when it only commented there. The links move within the app: a thread link
 * to the document open beside the drawer tells its comments (`announceThreadJump`), whose address changes only in its
 * query.
 */
import type { AgentChatTurnChange } from '@nexgile/platform-client'
import type { SpecDocKind } from '@nexgile/spec-model/types'
import { designDocPath, featurePath, knowledgeNotePath, projectDocPath, skillPath, specPath, SPEC_DOCUMENT_KINDS } from '../../paths'
import type { ChatPlace } from './answer'

type T = (key: string, values?: Record<string, unknown>) => string

/**
 * The document's page, or null when it cannot be told (a spec without its slug, a project document without its name):
 * a spec's document, a system design (`/design/`), a skill (`/skills/`), a feature (`/features/`), a knowledge note
 * (`/knowledge/<id>`) or another project document (`/product/`).
 * The Agent changes box's links use it too (`changedDocumentHref`).
 */
export function documentPath(change: Pick<AgentChatTurnChange, 'documentId' | 'specSlug' | 'kind' | 'name'>, place: ChatPlace): string | null {
  // KB-3: a knowledge note opens by its document's id
  if (change.kind === 'knowledge') return knowledgeNotePath(place.orgSlug, change.documentId)
  if ((SPEC_DOCUMENT_KINDS as readonly string[]).includes(change.kind)) {
    return change.specSlug ? specPath(place.orgSlug, place.projectKey, change.specSlug, change.kind as SpecDocKind) : null
  }
  if (!change.name) return null
  if (change.kind === 'system_design') return designDocPath(place.orgSlug, place.projectKey, change.name)
  if (change.kind === 'skill') return skillPath(place.orgSlug, place.projectKey, change.name)
  // GRN-1.2: a feature document (DOC-1) is in the Features tab, not the Product area
  if (change.kind === 'feature') return featurePath(place.orgSlug, place.projectKey, change.name)
  return projectDocPath(place.orgSlug, place.projectKey, change.name)
}

/** Where a document of the list leads: its suggestions of this chat, else the answer's first comment thread there. */
export function changeHref(change: AgentChatTurnChange, chatId: string, place: ChatPlace | null): string | null {
  if (!place) return null
  const path = documentPath(change, place)
  if (path === null) return null
  if (change.suggestions > 0) return `${path}?chat=${encodeURIComponent(chatId)}`
  const thread = changeThread(change)
  return thread ? `${path}?thread=${encodeURIComponent(thread)}` : path
}

/** The comment thread the link opens (the answer only commented there), or null when it opens the chat's suggestions. */
export function changeThread(change: Pick<AgentChatTurnChange, 'suggestions' | 'threadId'>): string | null {
  return change.suggestions > 0 ? null : change.threadId
}

/** A plain click, which the app follows itself (not one that opens a new tab or window). */
export function plainClick(event: Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

/** The document's words: the spec and the document's title, or the project document's title. */
export function changeLabel(change: Pick<AgentChatTurnChange, 'specName' | 'title'>): string {
  return change.specName ? `${change.specName} › ${change.title}` : change.title
}

/** "3 suggestions, 1 comment": what the answer made in the document, each count only when there is one. */
export function changeCounts(change: Pick<AgentChatTurnChange, 'suggestions' | 'comments'>, t: T): string {
  const parts: string[] = []
  if (change.suggestions > 0) parts.push(t('specs.agent.chat.answerChanges.suggestions', { count: change.suggestions }))
  if (change.comments > 0) parts.push(t('specs.agent.chat.answerChanges.comments', { count: change.comments }))
  return parts.join(', ')
}
