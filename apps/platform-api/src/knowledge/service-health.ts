/** What the extract service says of itself on `/healthz`: whether it can read old Office files (DRD-11) and recordings (DRD-14). */

/** How long an answer holds, and how long one is waited for. */
const FRESH_MS = 60_000
const TIMEOUT_MS = 3_000

/**
 * Whether the service says `field`, or null while it never answered. It is asked once a minute at most; only the first
 * caller waits for the answer.
 */
export function serviceSays(service: { url: string; fetch: typeof fetch }, field: 'oldOffice' | 'recordings'): () => Promise<boolean | null> {
  let said: boolean | null = null
  let askedAt = -Infinity
  let asking: Promise<void> | null = null
  async function ask(): Promise<void> {
    askedAt = performance.now()
    try {
      const res = await service.fetch(new URL('/healthz', service.url).toString(), { signal: AbortSignal.timeout(TIMEOUT_MS) })
      // a service older than this API does not say, and cannot
      if (res.ok) said = ((await res.json()) as Record<string, unknown>)[field] === true
    } catch {
      // it is starting or gone: a file sent now waits for it like any other
    }
  }
  return async () => {
    if (performance.now() - askedAt >= FRESH_MS) asking ??= ask().finally(() => (asking = null))
    if (said === null) await asking
    return said
  }
}
