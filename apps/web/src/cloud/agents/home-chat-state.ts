/** The chat that starts from the home page, as the first paint shows it: `chat-launch.ts` tells it, so the app's first load does not carry what starts a chat. */
import { useSyncExternalStore } from 'react'
import type { ChatStartState } from './chat-start'

let state: ChatStartState | null = null
const listeners = new Set<() => void>()
const getSnapshot = () => state
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function tellHomeChat(next: ChatStartState | null): void {
  state = next
  for (const listener of [...listeners]) listener()
}

export function useHomeChat(orgId: string, userId: string | undefined) {
  const chat = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return chat?.request.fromHome && chat.request.owner === `${userId}/${orgId}` ? chat : null
}
