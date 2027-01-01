/**
 * Folders of this computer that the person's own chats in the cloud may use (CLI-7, docs/desktop/share-a-folder.md), as far as the program itself has to do with
 * them: the dot and Stop in the bar of the system, a message when a question waits and no window is in front, and the lid. The work is in
 * `packages/server-core/src/local-folders`, the windows show the rest.
 */
import type { LocalFolders } from '@nexgile/server-core/local-folders'
import { type LocalFoldersState, NO_LOCAL_FOLDERS } from '@nexgile/shared/local-folders'
import { agoWords, callWords, untilWords } from '@nexgile/shared/local-folders/words'
import type { TrayLocalFolders } from './tray-menu'

type Words = (key: string, values?: Record<string, unknown>) => string

interface FoldersForTheCloudOptions {
  refreshTray(): void
  /** A window of the app has the focus: the person sees the question there. */
  isInFront(): boolean
  /** Brings a window, or makes one. */
  show(): void
  notify(title: string, body: string, onClick: () => void): { close(): void } | null
  translate: Words
  log: { warn(...said: unknown[]): void }
}

export class FoldersForTheCloud {
  private folders: Pick<LocalFolders, 'stop' | 'sleeps' | 'wakes' | 'close'> | null = null
  private state: LocalFoldersState = NO_LOCAL_FOLDERS
  /** Messages by their question. */
  private readonly told = new Map<string, { close(): void } | null>()
  private shown = ''

  constructor(private readonly o: FoldersForTheCloudOptions) {}

  made(folders: Pick<LocalFolders, 'stop' | 'sleeps' | 'wakes' | 'close'>): void {
    this.folders = folders
  }

  changed(state: LocalFoldersState): void {
    this.state = state
    this.tell()
    // Each call changes the state, and the bar only when it says something else
    const bar = JSON.stringify(this.inTheBar())
    if (bar === this.shown) return
    this.shown = bar
    this.o.refreshTray()
  }

  private tell(): void {
    const { questions } = this.state
    for (const [id, message] of this.told) {
      if (questions.some((one) => one.id === id)) continue
      message?.close()
      this.told.delete(id)
    }
    for (const { id, kind, chat } of questions) {
      if (this.told.has(id)) continue
      const t = this.o.translate
      this.told.set(id, this.o.isInFront() ? null : this.o.notify(t(kind === 'run' ? 'chat.localFolders.notify.run' : 'chat.localFolders.notify.write'),
        t('chat.localFolders.notify.text', { chat: chat || t('chat.localFolders.aChat'), interpolation: { escapeValue: false } }), () => this.o.show()))
    }
  }

  inTheBar(): TrayLocalFolders | null {
    const { share, calls, questions } = this.state
    if (!share) return null
    const t = ((key: string, values?: Record<string, unknown>) => this.o.translate(key, { ...values, interpolation: { escapeValue: false } })) as unknown as Parameters<typeof untilWords>[1]
    const last = calls[0]
    return { until: untilWords(share.until, t), isReached: share.line === 'open', last: last ? { what: callWords(last, t, true), ago: agoWords(last.at, t) } : null, isAsking: questions.length > 0 }
  }

  stop(): void {
    void this.folders?.stop().catch((error: unknown) => this.o.log.warn('[local-folders] stop failed:', error instanceof Error ? error.message : error))
  }

  /** The lid closes: a chat hears at once that the computer is away, and does not wait for it. */
  watchPower(power: { on(event: 'suspend' | 'resume', listener: () => void): unknown }): void {
    power.on('suspend', () => this.folders?.sleeps())
    power.on('resume', () => this.folders?.wakes())
  }

  /** The app ends. What is under way ends with it, and what is shared goes on when it starts again. */
  async close(): Promise<void> {
    await this.folders?.close().catch((error: unknown) => this.o.log.warn('[local-folders] close failed:', error instanceof Error ? error.message : error))
  }
}
