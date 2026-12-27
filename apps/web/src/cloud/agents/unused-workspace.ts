import type { Workspace } from '@nexgile/platform-client'

/** Nobody had a chat in it yet: it was only made. Apart from the rest because the shell reads it (`chat-start.ts`), and loads no route for it. */
export const isUnused = (ws: Workspace): boolean => ws.lastActiveAt === null
