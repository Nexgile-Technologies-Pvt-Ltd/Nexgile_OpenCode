/**
 * Cases of the tenant-isolation suites (OPS-12 step 1): each one is a `bun:test` test that records its outcome, one JSON
 * line, in the file `NEXGILE_ISOLATION_RESULTS` names (the runner, `scripts/run-isolation-tests.ts`, sets it and builds
 * the result file from the lines). A case skips only when the running system says what it needs is missing: its route
 * is not in the live route list (`/api/v1/openapi.json`) or a fixture's call answers 404. It then records
 * `skipped: waits for <ID>` and passes, so it starts running on the day its issue lands. Never a hard-coded switch.
 *
 * The route list is PLT-13's route table (`ROUTES`) of the running commit: from outside, a route that does not exist
 * and one of another organisation both answer 404 `not_found` (by design), and the OpenAPI document lists only the
 * public API (PLT-14), so the table is the one complete list.
 */
import { test } from 'bun:test'
import { appendFileSync } from 'node:fs'
import { ROUTES } from '@nexgile/platform-client'

export const RESULTS_VAR = 'NEXGILE_ISOLATION_RESULTS'

export type Outcome = 'passed' | 'failed' | 'skipped'

export interface CaseLine {
  suite: string
  case: string
  outcome: Outcome
  /** Why it was skipped (`waits for PLT-14`), or the first line of the failure. */
  reason?: string
  ms: number
}

/** A line about the routes a suite called (the result file counts the routes tested). */
export interface RoutesLine {
  suite: string
  routes: string[]
}

export class SkipCase extends Error {
  constructor(readonly reason: string) {
    super(reason)
    this.name = 'SkipCase'
  }
}

/** Ends the running case as skipped, with its reason. */
export function skipCase(reason: string): never {
  throw new SkipCase(reason)
}

/** Ends the running case as skipped until issue `id` lands (`waits for SPC-14: search`). */
export function waitsFor(id: string, what?: string): never {
  throw new SkipCase(`waits for ${id}${what ? `: ${what}` : ''}`)
}

function writeLine(line: CaseLine | RoutesLine): void {
  const file = process.env[RESULTS_VAR]
  if (file) appendFileSync(file, `${JSON.stringify(line)}\n`)
}

export function recordRoutes(suite: string, routes: Iterable<string>): void {
  writeLine({ suite, routes: [...new Set(routes)].sort() })
}

/** The `isolationCase` of one suite: `const it = suiteCases('gateway')`, then `it('…', async () => …)`. */
export function suiteCases(suite: string) {
  return (name: string, fn: () => Promise<void>, timeoutMs = 60_000) =>
    test(
      name,
      async () => {
        const started = performance.now()
        const ms = () => Math.round(performance.now() - started)
        try {
          await fn()
          writeLine({ suite, case: name, outcome: 'passed', ms: ms() })
        } catch (error) {
          if (error instanceof SkipCase) {
            writeLine({ suite, case: name, outcome: 'skipped', reason: error.reason, ms: ms() })
            console.log(`skipped (${suite}): ${name}: ${error.reason}`)
            return
          }
          const first = (error instanceof Error ? error.message : String(error)).split('\n')[0]!.slice(0, 300)
          writeLine({ suite, case: name, outcome: 'failed', reason: first, ms: ms() })
          throw error
        }
      },
      timeoutMs,
    )
}

/** The routes of PLT-13's route table, as `METHOD /api/v1/path/:param` keys. */
export function routeTable(routes: Record<string, { method: string; path: string }> = ROUTES as Record<string, { method: string; path: string }>): Set<string> {
  return new Set(Object.values(routes).map((r) => `${r.method.toUpperCase()} ${r.path}`))
}

/** Skips the running case unless `route` (`GET /api/v1/...`) is in the route table; `id` is the issue that adds it. */
export function needRoute(routes: Set<string>, route: string, id: string, what?: string): void {
  if (!routes.has(route)) waitsFor(id, what ?? route)
}

/**
 * A case whose feature has no route yet: skips with `waits for <id>: <what>` while no route of the table matches
 * `pattern`, and fails once one does, so a case whose route exists is never reported as skipped (it must be written).
 */
export function waitsForRoute(routes: Set<string>, pattern: RegExp, id: string, what: string): never {
  const found = [...routes].filter((r) => pattern.test(r))
  if (found.length === 0) waitsFor(id, what)
  throw new Error(`${id} has landed (${found.slice(0, 3).join(', ')}): write this case (${what})`)
}
