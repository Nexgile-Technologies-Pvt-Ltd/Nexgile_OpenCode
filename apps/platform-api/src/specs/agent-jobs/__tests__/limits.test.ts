/**
 * SAG-01 step 7: the limits of agent jobs as pure decisions (no database): the per-person hour, the day's cost with
 * its reservations and the UTC day boundary, and the environment defaults.
 */
import { describe, expect, test } from 'bun:test'
import { loadConfig, ConfigError } from '../../../config.ts'
import { dailyCostDecision, dailyCostRefusedOrgs, DAY_MS, HOUR_MS, noteDailyCostRefusal, personRateDecision, resetDailyCostRefusals, toCents4, utcDay } from '../limits.ts'

const T0 = Date.UTC(2026, 11, 2, 10, 0, 0)
const at = (ms: number) => new Date(ms)

describe('personRateDecision (SPECS_AGENT_PERSON_JOBS_PER_HOUR)', () => {
  test('allows up to the limit in the last hour, refuses the next with Retry-After until the oldest is an hour old', () => {
    const times = Array.from({ length: 29 }, (_, i) => at(T0 - i * 60_000))
    expect(personRateDecision(times, T0, 30)).toEqual({ allowed: true })
    const full = [...times, at(T0 - 30 * 60_000)]
    const d = personRateDecision(full, T0, 30)
    expect(d.allowed).toBe(false)
    if (d.allowed) return
    // the 30th newest was 30 minutes ago: free again in 30 minutes
    expect(d.retryAfterSeconds).toBe(30 * 60)
    expect(d.resetsAt.getTime()).toBe(T0 + 30 * 60_000)
  })

  test('jobs exactly an hour old or older do not count; future times (clock skew) do not count', () => {
    const old = Array.from({ length: 40 }, () => at(T0 - HOUR_MS))
    expect(personRateDecision(old, T0, 30)).toEqual({ allowed: true })
    expect(personRateDecision([at(T0 + 5_000)], T0, 1)).toEqual({ allowed: true })
  })

  test('Retry-After is at least 1 second and rounds up', () => {
    const d = personRateDecision([at(T0 - HOUR_MS + 1)], T0, 1)
    expect(d).toEqual({ allowed: false, retryAfterSeconds: 1, resetsAt: at(T0 + 1) })
    const e = personRateDecision([at(T0 - HOUR_MS + 1500)], T0, 1)
    expect(e.allowed ? 0 : e.retryAfterSeconds).toBe(2)
  })

  test('a limit of 1: the second job within the hour is refused, whatever the order of the rows', () => {
    const d = personRateDecision([at(T0 - 10_000), at(T0 - 50 * 60_000)], T0, 1)
    expect(d.allowed).toBe(false)
    // the newest decides when one slot frees: 10 s ago + 1 h
    expect(d.allowed ? 0 : d.resetsAt.getTime()).toBe(T0 - 10_000 + HOUR_MS)
  })
})

describe('dailyCostDecision (SPECS_AGENT_ORG_DAILY_COST_USD)', () => {
  test('spend plus the new cap at most the limit is allowed; one cent more is refused until the next UTC midnight', () => {
    expect(dailyCostDecision(24, 1, 25, T0)).toEqual({ allowed: true, spentUsd: 24 })
    const d = dailyCostDecision(24.01, 1, 25, T0)
    expect(d).toEqual({ allowed: false, spentUsd: 24.01, limitUsd: 25, resetsAt: new Date(Date.UTC(2026, 11, 3)), held: false })
  })

  test('held: the day has room again when what runs now ends, and it is not said when the day is used up without it, or could never hold the new cap', () => {
    const held = (spent: number, heldUsd: number, cap = 0.5, limit = 25) => {
      const d = dailyCostDecision(spent, cap, limit, T0, heldUsd)
      return d.allowed ? 'allowed' : d.held
    }
    // fifty people ask at the same time: the 51st waits for one of them, not for tomorrow
    expect(held(25, 25)).toBe(true)
    expect(held(25, 0.5)).toBe(true)
    expect(held(25.1, 0.5)).toBe(false)
    expect(held(25, 0)).toBe(false)
    expect(held(24.5, 24)).toBe('allowed')
    expect(held(0.2, 0.2, 0.5, 0.3)).toBe(false)
  })

  test('reservations: with a limit of 3 and a cap of 1, three jobs fit and the fourth does not', () => {
    let spent = 0
    const made: boolean[] = []
    for (let i = 0; i < 10; i++) {
      const d = dailyCostDecision(spent, 1, 3, T0)
      made.push(d.allowed)
      if (d.allowed) spent += 1
    }
    expect(made.filter(Boolean)).toHaveLength(3)
    expect(made.slice(0, 3)).toEqual([true, true, true])
  })

  test('sums of many small costs compare exactly (no floating point drift)', () => {
    let spent = 0
    for (let i = 0; i < 10; i++) spent = (toCents4(spent) + toCents4(0.1)) / 10_000
    expect(spent).toBe(1)
    expect(dailyCostDecision(0.1 + 0.2, 0.7, 1, T0).allowed).toBe(true)
  })
})

describe('dailyCostRefusedOrgs (specs_agent_daily_cost_orgs, the alert on more than 3 organisations an hour)', () => {
  test('each organisation counts once in the last hour; a refusal an hour old drops out', () => {
    resetDailyCostRefusals()
    const MIN = 60_000
    noteDailyCostRefusal('org-a', T0 - 50 * MIN)
    noteDailyCostRefusal('org-b', T0 - 10 * MIN)
    // refused again: still one, now counted from its last refusal
    noteDailyCostRefusal('org-a', T0 - 5 * MIN)
    noteDailyCostRefusal('org-c', T0)
    expect(dailyCostRefusedOrgs(T0)).toBe(3)
    expect(dailyCostRefusedOrgs(T0 + 50 * MIN + 1)).toBe(2)
    expect(dailyCostRefusedOrgs(T0 + 55 * MIN + 1)).toBe(1)
    expect(dailyCostRefusedOrgs(T0 + HOUR_MS)).toBe(0)
  })

  test('a refusal from the future (clock skew between instances) is kept but not counted yet', () => {
    resetDailyCostRefusals()
    noteDailyCostRefusal('org-a', T0 + 5_000)
    expect(dailyCostRefusedOrgs(T0)).toBe(0)
    expect(dailyCostRefusedOrgs(T0 + 5_000)).toBe(1)
    resetDailyCostRefusals()
  })
})

describe('utcDay', () => {
  test('the day boundary is midnight UTC, whatever the local time zone', () => {
    const justBefore = Date.UTC(2026, 11, 2, 23, 59, 59, 999)
    const midnight = Date.UTC(2026, 11, 3)
    expect(utcDay(justBefore)).toEqual({ start: new Date(Date.UTC(2026, 11, 2)), end: new Date(midnight) })
    expect(utcDay(midnight)).toEqual({ start: new Date(midnight), end: new Date(midnight + DAY_MS) })
  })

  test('a refusal just before midnight resets at midnight', () => {
    const d = dailyCostDecision(25, 1, 25, Date.UTC(2026, 11, 2, 23, 59))
    expect(d.allowed ? null : d.resetsAt.toISOString()).toBe('2026-12-03T00:00:00.000Z')
  })
})

describe('the environment', () => {
  const base = { NEXGILE_ENV: 'test', DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db', PLATFORM_MASTER_KEY: Buffer.alloc(32, 7).toString('base64') }

  test('defaults: 1.00 per job, 10 minutes, 25.00 a day, 3 at once, 30 jobs an hour', () => {
    expect(loadConfig(base).specsAgent).toEqual({ jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 25, orgConcurrentJobs: 3, personJobsPerHour: 30, mcpUrl: 'http://localhost:8080/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 180_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 60, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' })
  })

  test('set values; amounts take up to 4 decimals', () => {
    const c = loadConfig({
      ...base,
      SPECS_AGENT_JOB_MAX_COST_USD: '0.2500',
      SPECS_AGENT_JOB_TIMEOUT_MS: '120000',
      SPECS_AGENT_ORG_DAILY_COST_USD: '3',
      SPECS_AGENT_ORG_CONCURRENT_JOBS: '1',
      SPECS_AGENT_PERSON_JOBS_PER_HOUR: '5',
    })
    expect(c.specsAgent).toEqual({ jobMaxCostUsd: 0.25, jobTimeoutMs: 120_000, orgDailyCostUsd: 3, orgConcurrentJobs: 1, personJobsPerHour: 5, mcpUrl: 'http://localhost:8080/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 180_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 60, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' })
  })

  test('refuses amounts and counts out of range, naming the variable', () => {
    for (const [name, value] of [
      ['SPECS_AGENT_JOB_MAX_COST_USD', '0'],
      ['SPECS_AGENT_JOB_MAX_COST_USD', '101'],
      ['SPECS_AGENT_JOB_MAX_COST_USD', '1.23456'],
      ['SPECS_AGENT_JOB_MAX_COST_USD', '-1'],
      ['SPECS_AGENT_JOB_TIMEOUT_MS', '999'],
      ['SPECS_AGENT_JOB_TIMEOUT_MS', '3600001'],
      ['SPECS_AGENT_ORG_DAILY_COST_USD', 'lots'],
      ['SPECS_AGENT_ORG_CONCURRENT_JOBS', '0'],
      ['SPECS_AGENT_PERSON_JOBS_PER_HOUR', '0'],
    ] as const) {
      let message = ''
      try {
        loadConfig({ ...base, [name]: value })
      } catch (err) {
        expect(err).toBeInstanceOf(ConfigError)
        message = (err as Error).message
      }
      expect([name, value, message.includes(name)]).toEqual([name, value, true])
    }
  })
})
