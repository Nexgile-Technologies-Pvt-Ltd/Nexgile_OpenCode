/**
 * LIV-4: where the agent's panel is folded or closed, its button says that the agent works: a ring turns around the icon while an
 * answer of the open chat is written, and the button's words say it. An answer goes on when its panel is closed (store.ts), so
 * nobody has to keep it open to know.
 */
import type { AgentWrittenPage } from '@nexgile/platform-client'
import { Bot, LoaderCircle } from 'lucide-react'
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { PageBarState } from '../../components/PageBar'
import { RingAround } from '../../components/RingAround'
import { isAgentAnswering, isDraftedInChat, isProposalWaiting, pageOfAgent, subscribeToChatStores } from './store'
import { hereWords } from './work'

/** Whether the agent writes an answer in the project's open chat, as far as this page follows it. */
export function useAgentWorks(project: { orgId: string; projectId: string } | null): boolean {
  const [orgId, projectId] = [project?.orgId ?? null, project?.projectId ?? null]
  const read = useCallback(() => orgId !== null && projectId !== null && isAgentAnswering(orgId, projectId), [orgId, projectId])
  return useSyncExternalStore(subscribeToChatStores, read, () => false)
}

/** QAL-1: whether what the agent proposed last in the project's open chat waits for the person, who reads it now. */
export function useProposalWaits(project: { orgId: string; projectId: string } | null): boolean {
  const [orgId, projectId] = [project?.orgId ?? null, project?.projectId ?? null]
  const read = useCallback(() => orgId !== null && projectId !== null && isProposalWaiting(orgId, projectId), [orgId, projectId])
  return useSyncExternalStore(subscribeToChatStores, read, () => false)
}

/** HLP-2: whether the first draft of a new page comes from the project's open chat, so that nobody has it written twice. */
export function useDraftedInChat({ orgId, projectId, documentId }: { orgId: string; projectId: string; documentId: string }): boolean {
  const read = useCallback(() => isDraftedInChat(orgId, projectId, documentId), [orgId, projectId, documentId])
  return useSyncExternalStore(subscribeToChatStores, read, () => false)
}

/** The agent's icon while it works out of sight. */
export function WorkingAgentIcon({ className }: { className?: string }) {
  return <RingAround><Bot className={className} /></RingAround>
}

// ── the page that the agent writes in (TIM-1) ───────────────────────────────

interface Document {
  orgId: string
  projectId: string
  documentId: string
}

/** How far the agent is with this document, while an answer of the project's open chat writes in it; null otherwise. */
function useWrittenHere(of: Document | null): AgentWrittenPage | null {
  const [orgId, projectId, documentId] = [of?.orgId ?? null, of?.projectId ?? null, of?.documentId ?? null]
  const read = useCallback(() => (orgId !== null && projectId !== null && documentId !== null ? pageOfAgent(orgId, projectId, documentId) : null), [orgId, projectId, documentId])
  return useSyncExternalStore(subscribeToChatStores, read, () => null)
}

/** The ring in the bar of the page; for somebody who wants less motion it stands still. */
const Writes = ({ className = '' }: { className?: string }) => <LoaderCircle aria-hidden="true" className={`${className} motion-safe:animate-spin`} data-agent-writes="" />

/** What the bar of a document says while the agent writes in it: "The agent writes here, 9 of 14 requirements". */
export function useAgentWritesHere(of: Document | null): PageBarState | null {
  const { t } = useTranslation()
  const page = useWrittenHere(of)
  return page && { label: hereWords(page, t), tone: 'accent', icon: Writes, isLong: true }
}

let notesOnPage = 0
const noteListeners = new Set<() => void>()
const noteCount = (by: number) => {
  notesOnPage += by
  for (const listener of [...noteListeners]) listener()
}
const onNotes = (listener: () => void) => {
  noteListeners.add(listener)
  return () => noteListeners.delete(listener)
}
/** Whether the page in the middle says already that the person can leave: the card in the chat does not say it twice. */
export const useIsSaidOnPage = (): boolean => useSyncExternalStore(onNotes, () => notesOnPage > 0, () => false)

/** Under the name of the document, while the agent writes in it. */
export function AgentWritesNote(of: Document) {
  const { t } = useTranslation()
  const isWriting = useWrittenHere(of) !== null
  useEffect(() => {
    if (!isWriting) return
    noteCount(1)
    return () => noteCount(-1)
  }, [isWriting])
  return isWriting ? <p className="text-label-sm text-foreground/70" contentEditable={false} data-agent-writes-note="">{t('specs.agent.chat.work.leave')}</p> : null
}
