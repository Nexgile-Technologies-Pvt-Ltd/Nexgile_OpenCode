/**
 * The last words of chats whose messages are not loaded (CLI-8): read from the end of the chat's file, once for each last message.
 */
import { open } from 'node:fs/promises'
import { getSessionFilePath } from '@nexgile/shared/sessions'
import { WORK_LIMITS } from '@nexgile/shared/all-work/types'
import type { ChatNow } from '../sessions/session-manager/all-work'
import { ownFileFlags } from '@nexgile/shared/sandbox/own-files'

const TAIL_BYTES = 128 * 1024
const AT_ONCE = 8

/** More than is shown, so that a secret at its end is still seen as one. */
const cut = (text: string): string => text.slice(0, WORK_LIMITS.question * 2)

type Kept = { of: string | null; text: string | null }

async function readTail(path: string): Promise<string> {
  const file = await open(path, ownFileFlags())
  try {
    const { size } = await file.stat()
    const length = Math.min(size, TAIL_BYTES)
    const { bytesRead, buffer } = await file.read(Buffer.alloc(length), 0, length, size - length)
    return buffer.toString('utf8', 0, bytesRead)
  } finally {
    await file.close()
  }
}

/** The text of the message `id` in the last lines of a chat's file; of the last error when the chat ended with one. */
function findWords(tail: string, id: string | null, isError: boolean): string | null {
  for (const line of tail.split('\n').reverse()) {
    if (!line.startsWith('{')) continue
    try {
      const { id: at, type, content } = JSON.parse(line) as { id?: unknown; type?: unknown; content?: unknown }
      if (typeof content === 'string' && (isError ? type === 'error' : at === id || type === 'plan')) return content
    } catch {
      // The first line is cut in the middle
    }
  }
  return null
}

export class LastWords {
  /** By the folder of the workspace, then by the chat. */
  private readonly kept = new Map<string, Map<string, Kept>>()

  /** The words of each of these chats, or null where nobody knows them. */
  async of(root: string, chats: readonly ChatNow[]): Promise<Map<string, string | null>> {
    const before = this.kept.get(root)
    const now = new Map<string, Kept>()
    const toRead: ChatNow[] = []
    for (const chat of chats) {
      const { id, last, endedWith } = chat
      const of = `${last.id}:${endedWith}`
      const kept = last.text !== null ? { of, text: cut(last.text) } : before?.get(id)
      if (kept?.of === of) now.set(id, kept)
      else toRead.push(chat)
    }
    const next = async (): Promise<void> => {
      for (let chat = toRead.pop(); chat; chat = toRead.pop()) {
        const { id, last, endedWith } = chat
        const text = await readTail(getSessionFilePath(root, id)).then(tail => findWords(tail, last.id, endedWith === 'error'), () => null)
        now.set(id, { of: `${last.id}:${endedWith}`, text: text && cut(text) })
      }
    }
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, toRead.length) }, next))
    // Those of chats that are gone go too
    this.kept.set(root, now)
    return new Map([...now].map(([id, { text }]) => [id, text]))
  }
}
