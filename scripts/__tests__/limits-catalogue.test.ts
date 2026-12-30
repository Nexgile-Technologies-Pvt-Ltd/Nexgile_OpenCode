/**
 * OPS-13 step 1: docs/cloud/limits.md is exactly what scripts/limits/catalogue.ts writes from the code, so a changed
 * rule fails here until the page is written again; every route has an owner and a row; and every configuration
 * variable that looks like a limit is in the page or excluded below with a reason, so a new limit cannot go
 * uncatalogued.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { ROUTES } from '@nexgile/platform-client'
import { CONFIG_VARIABLES, testConfig } from '../../apps/platform-api/src/config.ts'
import { HAND_COUNTED_LIMITS, routeLimits } from '../../apps/platform-api/src/limits/catalogue.ts'
import { LIMIT_KEYS } from '../../apps/platform-api/src/modules/usage/limits.ts'
import { bytes, defaultPlanLimits, driftLines, duration, edgeDefaults, LIMITS_DOC, limitAreas, matchesVariable, NOT_ON_MAIN, renderLimits, routeOwner } from '../limits/catalogue.ts'

/** Configuration variables named like limits that no client meets. */
const NOT_CLIENT_LIMITS: Readonly<Record<string, string>> = {
  DATABASE_POOL_MAX: 'connections one platform-api instance opens to PostgreSQL; no request is refused by it',
  DATABASE_STORAGE_LIMIT_BYTES: "the database server's disk size, which the storage alerts (OPS-04) compare its size with; no request is refused by it",
  PLATFORM_RATE_LIMIT_STORE: 'where the rate limit counters are kept (memory or PostgreSQL), not a limit',
  PLATFORM_RATE_LIMIT_FACTOR: 'multiplies every rate limit in development and test only; the page says so above its first table',
  SPECS_VERSIONS_AUTO_MAX_SECONDS: 'how often an open document that keeps changing gets an automatic version (SPC-02); a schedule, not a limit anyone meets',
}

const LIMIT_LIKE = /(^|_)(MAX|LIMIT)(_|$)|_PER_/

const routes = routeLimits()
const areas = limitAreas(routes)
const committed = readFileSync(LIMITS_DOC, 'utf8')
const catalogued = new Set(areas.flatMap((a) => a.limits.flatMap((l) => l.variables ?? [])))

describe('docs/cloud/limits.md', () => {
  test('is what scripts/limits/catalogue.ts writes (run `bun scripts/limits/catalogue.ts` after changing a limit)', () => {
    expect(driftLines(committed, renderLimits(areas))).toEqual([])
  })

  test("a route's rule changed without writing the page again fails, naming the route", () => {
    const changed = routes.map((r) => (r.id === 'orgs.create' ? { ...r, rules: [{ key: 'user' as const, limit: 11, windowSeconds: 3600 }] } : r))
    expect(driftLines(committed, renderLimits(limitAreas(changed)))).toEqual([
      'missing: | `orgs.create` (POST /api/v1/orgs) | person | 11 | 1 hour | 429 `rate_limited` with `Retry-After` | PLT-04 |',
      'stale: | `orgs.create` (POST /api/v1/orgs) | person | 10 | 1 hour | 429 `rate_limited` with `Retry-After` | PLT-04 |',
    ])
    // A hand-counted limit and a configuration default are read from the code the same way.
    const counted = HAND_COUNTED_LIMITS.map((c) => (c.route === 'workspaces.create' ? { ...c, limit: 21 } : c))
    expect(driftLines(committed, renderLimits(limitAreas(routes, counted)))).toEqual([
      "missing: | `workspaces.create`: workspaces created, people's own left out (as many as it may have, when its plan gives it more than the default) | organisation | 21 | 1 hour | 429 `rate_limited` with `Retry-After` | PLT-07 |",
      "stale: | `workspaces.create`: workspaces created, people's own left out (as many as it may have, when its plan gives it more than the default) | organisation | 20 | 1 hour | 429 `rate_limited` with `Retry-After` | PLT-07 |",
    ])
    const config = testConfig()
    expect(driftLines(committed, renderLimits(limitAreas(routes, HAND_COUNTED_LIMITS, { ...config, runners: { ...config.runners, maxRunning: 4 } })))).toEqual([
      'missing: | Workspaces running (`runners.running.max`) | organisation | 4 (`PLATFORM_DEFAULT_MAX_RUNNING`) | at once | 402 `quota_exceeded` (`details.limitKey`: `runners.running.max`); a scheduled wake is tried again 5 min later; with `specs.full_depth` on it waits in [the line](workspaces-and-runners.md#the-line) instead | PLT-07, PLT-11 |',
      'stale: | Workspaces running (`runners.running.max`) | organisation | 3 (`PLATFORM_DEFAULT_MAX_RUNNING`) | at once | 402 `quota_exceeded` (`details.limitKey`: `runners.running.max`); a scheduled wake is tried again 5 min later; with `specs.full_depth` on it waits in [the line](workspaces-and-runners.md#the-line) instead | PLT-07, PLT-11 |',
    ])
    // Rows in another order are a difference too.
    expect(driftLines('a\nb\n', 'b\na\n')).toEqual(['the same lines in another order or count'])
  })

  test('reads only defaults: the environment of the machine that writes it changes nothing, and no URL or secret is in it', () => {
    const saved = { ...process.env }
    try {
      Object.assign(process.env, { PLATFORM_DEFAULT_MAX_WORKSPACES: '77', PLATFORM_PUBLIC_URL: 'https://leak.example', PLATFORM_OPERATOR_TOKEN: 'op-token-must-not-show' })
      const generated = renderLimits(limitAreas())
      expect(generated).toBe(committed)
      expect([generated.includes('leak.example'), generated.includes('op-token-must-not-show'), generated.includes('://')]).toEqual([false, false, false])
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
      Object.assign(process.env, saved)
    }
  })

  test('every route has an owner and a row; every hand-counted limit is on a route', () => {
    expect(Object.keys(ROUTES).filter((id) => routeOwner(id) === null)).toEqual([])
    expect(Object.keys(ROUTES).filter((id) => !committed.includes(`| \`${id}\` (`))).toEqual([])
    expect(HAND_COUNTED_LIMITS.map((c) => c.route).filter((id) => !(id in ROUTES))).toEqual([])
    expect(routeOwner('workspaces.rpc')).toBe('PLT-08')
    expect(routeOwner('workspaces.start')).toBe('PLT-07')
    expect(routeOwner('orgs.egress.set')).toBe('RUN-09')
    expect(routeOwner('nothing.here')).toBeNull()
  })

  test('every configuration variable named like a limit is in the page or excluded with a reason', () => {
    const missing = CONFIG_VARIABLES.filter((v) => LIMIT_LIKE.test(v) && !(v in NOT_CLIENT_LIMITS) && !catalogued.has(v))
    expect(missing).toEqual([])
    expect([...catalogued].filter((v) => !CONFIG_VARIABLES.includes(v))).toEqual([])
    for (const [name, reason] of Object.entries(NOT_CLIENT_LIMITS)) expect([name, CONFIG_VARIABLES.includes(name), reason.length > 20]).toEqual([name, true, true])
  })

  test("every plan limit key (PLT-11) has a row with the default plan's value; the seed is read from the migration", () => {
    expect(LIMIT_KEYS.filter((k) => !committed.includes(`(\`${k}\`)`))).toEqual([])
    expect(defaultPlanLimits()).toMatchObject({ 'api_tokens.service.max': 50, 'quota.grace_percent': 10, 'runner.seconds.monthly': null })
    expect(Object.keys(defaultPlanLimits()).sort()).toEqual([...LIMIT_KEYS].sort())
    expect(committed).toContain('| Active service tokens (`api_tokens.service.max`) | organisation | 50 on `default` |')
    expect(() => defaultPlanLimits('create table plans (id text);')).toThrow('does not seed the default plan')
  })

  test('the limits of later issues are not on main yet (move one into its area when it lands)', () => {
    expect(CONFIG_VARIABLES.filter((v) => NOT_ON_MAIN.some((p) => matchesVariable(v, p.variables)))).toEqual([])
    // the part of the page is there with a limit in it only (a spec attachment's stood there long after SPC-17 landed)
    expect([NOT_ON_MAIN.length, committed.includes('## Not on main yet')]).toEqual([0, false])
    expect(renderLimits([], [{ what: 'One day of it', variables: ['A_DAY'], owner: 'OPS-13' }])).toContain('## Not on main yet')
    expect(matchesVariable('MCP_CALLS_PER_HOUR_PER_USER', ['MCP_*_PER_HOUR_*'])).toBe(true)
    expect(matchesVariable('SPECS_COLLAB_MAX_EDITORS', ['SPECS_COLLAB_*'])).toBe(true)
    expect(matchesVariable('HND_CLOUD_RUNS_PER_DAY', ['HND_CLOUD_RUN*'])).toBe(true)
    expect(matchesVariable('SPECS_MAX_TITLE_CHARS', ['SPECS_COLLAB_*', 'SPECS_ATTACHMENT_MAX_BYTES'])).toBe(false)
  })

  test('reads the edge defaults from the api-service module and writes sizes and windows plainly', () => {
    expect(edgeDefaults()).toEqual({ perMinute: 1200, maxBodyMb: 50 })
    expect(() => edgeDefaults('variable "other" {}')).toThrow('no default for edge_rate_limit_per_minute')
    expect([bytes(1024 * 1024), bytes(524_288), bytes(5 * 1024 ** 3), bytes(1000)]).toEqual(['1 MiB', '512 KiB', '5 GiB', '1,000 bytes'])
    expect([duration(1), duration(60), duration(600), duration(3600), duration(7200), duration(86_400), duration(90)]).toEqual(['1 s', '1 min', '10 min', '1 hour', '2 hours', '1 day', '90 s'])
  })
})
