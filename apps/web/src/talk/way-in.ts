/** The ways to a talk with the agent (EVR-4): its address, and whether the person just asked for it. Small, because pages that only have the button load it. */
import type { TalkAbout } from '@nexgile/platform-client'

export const talkPath = (orgSlug: string, about?: TalkAbout): string => {
  const query = about ? `?${new URLSearchParams({ workspace: about.workspaceId, kind: about.kind, id: about.id })}` : ''
  return `/o/${encodeURIComponent(orgSlug)}/agents/talk${query}`
}

/** What the address says that the talk is about; null when it says nothing that can be meant. */
export function aboutOf(search: string): TalkAbout | null {
  const query = new URLSearchParams(search)
  const [workspaceId, kind, id] = [query.get('workspace'), query.get('kind'), query.get('id')]
  if (!workspaceId || !id || !/^[0-9a-f-]{36}$/i.test(workspaceId) || id.length > 200) return null
  return kind === 'chat' || kind === 'thread' ? { workspaceId, kind, id } : null
}

/** Somebody pressed Talk: the page begins at once. Whoever opens the address by itself presses Start there, as a browser wants it before a page may make a sound. */
let askedAt = -Infinity
const FRESH_MS = 20_000
export const askToTalk = (): void => {
  askedAt = performance.now()
}
export function wasAskedToTalk(): boolean {
  const isFresh = performance.now() - askedAt < FRESH_MS
  askedAt = -Infinity
  return isFresh
}
