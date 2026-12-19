/** Requests one client may make in a window. */
export const REQUESTS_PER_MINUTE = 120

/** Seconds a client waits once it is over the limit. */
export const RETRY_AFTER_SECONDS = 30

export function overLimit(count: number): boolean {
  return count > REQUESTS_PER_MINUTE
}
