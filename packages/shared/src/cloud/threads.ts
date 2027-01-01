/**
 * Threads in the cloud for the program in the terminal (CLI-2, docs/terminal/cloud.md). It asks the engine of its computer, which has the sign-in at
 * Nexgile Cloud, and the engine asks the API for threads (docs/cloud/api-threads.md). So no token leaves the engine.
 */

/** The routes that the terminal may ask for, and no other one. */
export const CLOUD_THREAD_ROUTES = [
  'threads.places', 'threads.list', 'threads.start', 'threads.read', 'threads.messages', 'threads.send', 'threads.changes', 'threads.patch', 'threads.asks', 'threads.answer', 'threads.stop',
] as const
export type CloudThreadRoute = (typeof CLOUD_THREAD_ROUTES)[number]

export interface CloudThreadsCall {
  route: CloudThreadRoute
  params?: Record<string, string>
  query?: Record<string, unknown>
  body?: unknown
  /** The same key twice does the thing once. */
  key?: string
}

/** What the API said no with. `status` 0: the call was wrong before it was sent. */
export interface CloudThreadsRefusal {
  status: number
  code: string
  message: string
  details?: unknown
  requestId?: string
  retryAfterSeconds?: number
}

export type CloudThreadsAnswer =
  | { state: 'ok'; address: string; value: unknown }
  | { state: 'refused'; address: string; refusal: CloudThreadsRefusal }
  /** `address`: where this computer was signed in before; null when it never was. */
  | { state: 'signed_out'; address: string | null }
  /** The sign-in is older than the threads: the person allows them once. */
  | { state: 'sign_in_again'; address: string }
  /** This cloud has no threads for the terminal, or nobody switched them on. */
  | { state: 'not_offered'; address: string }
  | { state: 'unreachable'; address: string }
