/**
 * The development connection (WEB-01): the page talks to the internal headless server
 * (`bun run server:dev`) through the web app's own development server, which proxies the
 * WebSocket `/__dev/runner` to it (`build/dev-proxy.ts`). The server's token is typed on the
 * page and kept in this tab's `sessionStorage` only.
 *
 * Only `/__dev/runner`'s page imports this module, and that route exists only in a development
 * build (`shell/routes.tsx`). The build fails when the marker below reaches a production chunk
 * (`build/guards.ts`).
 */
import type { RunnerConnection } from '../create-web-host'

export const DEV_RUNNER_MARKER = 'nexgile-dev-runner'

/** Where the token is kept (the tab's session storage, never local storage). */
export const DEV_RUNNER_TOKEN_KEY = `${DEV_RUNNER_MARKER}:token`

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function tabStorage(): StorageLike | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

export function readDevRunnerToken(storage: StorageLike | null = tabStorage()): string | null {
  try {
    return storage?.getItem(DEV_RUNNER_TOKEN_KEY)?.trim() || null
  } catch {
    return null
  }
}

export function saveDevRunnerToken(token: string, storage: StorageLike | null = tabStorage()): void {
  try {
    storage?.setItem(DEV_RUNNER_TOKEN_KEY, token.trim())
  } catch {
    // A tab that refuses storage asks for the token again after a reload
  }
}

export function clearDevRunnerToken(storage: StorageLike | null = tabStorage()): void {
  try {
    storage?.removeItem(DEV_RUNNER_TOKEN_KEY)
  } catch {
    // nothing kept
  }
}

/** `ws://<page host>/__dev/runner`, or `wss://` on an https page. */
export function devRunnerUrl(location: Pick<Location, 'protocol' | 'host'> = window.location, path = '/__dev/runner'): string {
  return `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}${path}`
}

export function devRunnerConnection(token: string, location?: Pick<Location, 'protocol' | 'host'>): RunnerConnection {
  return { url: devRunnerUrl(location), token: token.trim(), label: 'development server', kind: 'dev-runner' }
}
