/**
 * The control plane must never run with the AI fetch interceptor that the repository root's bunfig.toml preloads
 * (packages/shared/src/unified-network-interceptor.ts patches globalThis.fetch). Bun reads bunfig.toml only from the
 * current folder, so the service always starts from apps/platform-api. A module preloaded through bunfig.toml is
 * listed in `require.cache` (checked on Bun 1.3.10); `fetch.toString()` is no test, because the interceptor's Proxy
 * forwards it to the original fetch.
 */
export const INTERCEPTOR_FILE = 'unified-network-interceptor.ts'

/** The path of the loaded interceptor module, or null. */
export function loadedInterceptor(cache: Record<string, unknown> | undefined = typeof require !== 'undefined' ? require.cache : undefined): string | null {
  if (!cache) return null
  return Object.keys(cache).find((key) => key.endsWith(INTERCEPTOR_FILE)) ?? null
}
