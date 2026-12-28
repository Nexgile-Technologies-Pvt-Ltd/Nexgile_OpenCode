/**
 * LIV-4: where the agent's panel is folded or closed, its button says that the agent works: a ring turns around the icon while an
 * answer of the open chat is written, and the button's words say it. An answer goes on when its panel is closed (store.ts), so
 * nobody has to keep it open to know.
 */
import { Bot } from 'lucide-react'
import { useCallback, useSyncExternalStore } from 'react'
import { RingAround } from '../../components/RingAround'
import { isAgentAnswering, subscribeToChatStores } from './store'

/** Whether the agent writes an answer in the project's open chat, as far as this page follows it. */
export function useAgentWorks(project: { orgId: string; projectId: string } | null): boolean {
  const [orgId, projectId] = [project?.orgId ?? null, project?.projectId ?? null]
  const read = useCallback(() => orgId !== null && projectId !== null && isAgentAnswering(orgId, projectId), [orgId, projectId])
  return useSyncExternalStore(subscribeToChatStores, read, () => false)
}

/** The agent's icon while it works out of sight. */
export function WorkingAgentIcon({ className }: { className?: string }) {
  return <RingAround><Bot className={className} /></RingAround>
}
