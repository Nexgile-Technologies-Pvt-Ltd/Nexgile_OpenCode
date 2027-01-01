/**
 * SHW-4: the creations of a chat that is shared alone, each drawn as one page that needs nothing of the workspace (as one that is published, SHW-3).
 * Drawing can take half a minute, and the copy of the chat waits for none: whoever makes it hears when a page is there.
 */
import { createHash } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SHARED_CHAT_LIMITS } from '@nexgile/platform-client/schemas/shared-chats'
import type { PublishedPage } from '../artifacts/published-page.ts'
import type { DrawnCreation } from './entries.ts'
import type { KnownSecrets } from './looks.ts'

export interface CreationsOptions {
  /** Where the pages lie until they are sent, out of the agent's reach. */
  folder: string
  /** Masks the values of the workspace's secrets: a page that holds one stays here. */
  known: KnownSecrets
  draw: (workspaceRoot: string, id: string, version: number) => Promise<Pick<PublishedPage, 'html' | 'keys' | 'personal'>>
  /** One more is drawn. */
  changed: (chatId: string) => void
  log?: (reason: string) => void
}

/** What says nothing of a person by itself, as in the texts of the chat. */
const NOT_LOOKED_FOR = 'ip_address'

export class SharedCreations {
  private readonly drawn = new Map<string, Map<string, DrawnCreation>>()
  private queue: Promise<unknown> = Promise.resolve()
  private count = 0

  constructor(private readonly o: CreationsOptions) {}

  /** The process before left some. */
  async start(): Promise<void> {
    await rm(this.o.folder, { recursive: true, force: true })
  }

  readonly of = (chat: { id: string; workspaceRoot: string }, id: string, version: number): DrawnCreation => {
    let ofChat = this.drawn.get(chat.id)
    if (!ofChat) this.drawn.set(chat.id, (ofChat = new Map()))
    const key = `${id}/${version}`
    const known = ofChat.get(key)
    if (known) return known
    ofChat.set(key, 'coming')
    // One after another: each may start a browser
    this.queue = this.queue.then(() => this.draw(chat.workspaceRoot, id, version)).then(made => {
      if (this.drawn.get(chat.id) !== ofChat) return dropPage(made)
      ofChat.set(key, made)
      this.o.changed(chat.id)
    })
    return 'coming'
  }

  /** The chat is not shared any more. */
  forget(chatId: string): void {
    const pages = [...this.drawn.get(chatId)?.values() ?? []]
    this.drawn.delete(chatId)
    pages.forEach(dropPage)
  }

  private async draw(workspaceRoot: string, id: string, version: number): Promise<DrawnCreation> {
    try {
      const { html, keys, personal } = await this.o.draw(workspaceRoot, id, version)
      if (keys.length > 0 || this.o.known(html) !== html) return 'held'
      const bytes = Buffer.from(html, 'utf8')
      if (bytes.length > SHARED_CHAT_LIMITS.fileBytes) return 'too_large'
      const key = createHash('sha256').update(bytes).digest('hex')
      await mkdir(this.o.folder, { recursive: true, mode: 0o700 })
      const path = join(this.o.folder, `${++this.count}.html`)
      await writeFile(path, bytes, { mode: 0o600 })
      return { key, path, size: bytes.length, found: personal.map(({ kind }) => kind).filter(kind => kind !== NOT_LOOKED_FOR) }
    } catch (error) {
      this.o.log?.(error instanceof Error ? error.name : 'error')
      return 'gone'
    }
  }
}

function dropPage(page: DrawnCreation): void {
  if (typeof page === 'object') void rm(page.path, { force: true }).catch(() => undefined)
}
