/**
 * One of the system's key stores, asked for the key with which the desktop app encrypts the saved keys (`credentials.enc`). The app gets it
 * through Chromium (Electron's `safeStorage`): the names of its entries here are Chromium's, so that both programs read one file.
 */
import { randomBytes } from 'node:crypto'

/** As the app calls itself (`apps/electron/src/main/index.ts`): the entry of the key bears this name. */
export const appName = (env: NodeJS.ProcessEnv): string => env.NEXGILE_APP_NAME || 'Nexgile Code'

export interface KeyStore {
  /** As the app names it in its settings */
  readonly name: string
  readonly cipher: 'cbc' | 'gcm'
  /** The first three signs of what is encrypted */
  readonly version: 'v10' | 'v11'
  /**
   * The key, or null when the store has none yet. `mayAsk`: the store may show the person a window (it is locked, or asks whether this
   * program may read the entry). Throws a `StoreClosedError` when it gives no answer without one.
   */
  find(mayAsk: boolean): Promise<Buffer | null>
  /** Makes the key as the app would do at its first start. Only after `find` said that there is none. */
  make(): Promise<Buffer>
  close?(): void
}

/** The store is there, and does not open. */
export class StoreClosedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StoreClosedError'
  }
}

/** As Chromium makes the password of its key */
export const newPassword = (): string => randomBytes(16).toString('base64')
