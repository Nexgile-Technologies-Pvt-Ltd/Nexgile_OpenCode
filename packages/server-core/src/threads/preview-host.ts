/**
 * SHW-2: who gives a thread's app an address that others can open. Only the cloud runner has one (`setThreadPreviewHost`): it asks the platform. On the
 * desktop there is none, and nothing here happens.
 */
import type { ThreadPreview } from '@nexgile/shared/threads/previews'

export interface ThreadAppToShare {
  /** The chat of the thread. */
  sessionId: string
  /** The owner that its app runs under, and the port that is its own. It need not run: whoever opens the address starts it. */
  owner: string
  port: number
  title: string
  command: string
  branch?: string
}

/** Null: this organisation or this person shares nothing. An error: not now, asked again after the next turn. */
export type ThreadPreviewHost = (app: ThreadAppToShare) => Promise<ThreadPreview | null>

let host: ThreadPreviewHost | null = null
export function setThreadPreviewHost(next: ThreadPreviewHost | null): void {
  host = next
}
export const threadPreviewHost = (): ThreadPreviewHost | null => host
