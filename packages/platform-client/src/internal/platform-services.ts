/**
 * The platform services that may call a cloud runner, and what each may do there (PLT-15 step 8).
 *
 * A platform service (for example the specs agent) calls a runner with PLT-15's `callRunner`, which
 * refuses a channel outside the service's entry before any network call. The runner (RUN-01) checks
 * the same map: a `platform:<service>` token whose service is not here is refused at the handshake,
 * and a known service may call only its `channels` and receives only its `pushes`.
 *
 * Each issue that needs a platform call adds or extends its own entry in its own change:
 * `specs-agent` (SAG-01, SAG-08, SAG-09), `skills` (SAG-03), `code-index` (SAG-07), `handoff`
 * (HND-02), `privacy-export` (OPS-07) and `source-oauth` (WEB-16). Only the `test` entry ships now.
 *
 * Browser-safe: no Node imports.
 */

export interface PlatformServiceEntry {
  /** Runner channels the service may call. */
  readonly channels: readonly string[]
  /** Runner pushes the service may receive. */
  readonly pushes: readonly string[]
}

export const PLATFORM_SERVICES = {
  /** Used only by tests (PLT-15 step 8, RUN-01). */
  test: { channels: ['test:echo'], pushes: ['test:tick'] },
} as const satisfies Record<string, PlatformServiceEntry>

export type PlatformService = keyof typeof PLATFORM_SERVICES

/**
 * The entry of a service, or undefined when there is none. Looks at the map's own keys only, so a
 * name such as `constructor` or `__proto__` never matches something inherited from `Object`.
 */
export function platformServiceEntry(service: string): PlatformServiceEntry | undefined {
  return Object.prototype.hasOwnProperty.call(PLATFORM_SERVICES, service)
    ? (PLATFORM_SERVICES as Record<string, PlatformServiceEntry>)[service]
    : undefined
}
