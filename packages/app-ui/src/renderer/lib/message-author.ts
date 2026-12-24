/**
 * Whose message a chat shows: the author's name where several people share a workspace and somebody
 * else wrote it. Undefined for one's own message, and for one without an author (the desktop, and
 * messages from before the author was kept).
 */
import type { MessageAuthor } from '@nexgile/core'

export function otherAuthor(author: MessageAuthor | undefined, memberId: string | undefined): string | undefined {
  return author && author.id !== memberId ? author.name : undefined
}
