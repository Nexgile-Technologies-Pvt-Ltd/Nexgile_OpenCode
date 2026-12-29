/**
 * LIV-4: where the agent's panel is folded or closed, its button says that the agent works: a ring turns around the icon while an
 * answer of the open chat is written, and the button's words say it. An answer goes on when its panel is closed (store.ts), so
 * nobody has to keep it open to know.
 */
import { Bot } from 'lucide-react'
import { useCallback, useSyncExternalStore } from 'react'
import { RingAround } from '../../components/RingAround'
import { isAgentAnswering, isDraftedInChat, isProposalWaiting, subscribeToChatStores } from './store'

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
