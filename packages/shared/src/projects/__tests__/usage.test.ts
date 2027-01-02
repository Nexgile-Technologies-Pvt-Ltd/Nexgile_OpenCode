/**
 * PRJ-10 (issue #212): a project's usage (spend = the sum of its sessions' cost; by session,
 * model and day from its ledger) and its cost limit.
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test'
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  PROJECT_COST_LIMIT_MAX_USD,
  costLimitProblem,
  costLimitRefusal,
  formatUsd,
  hasNoPrice,
  isCostLimitReached,
  parseTypedDollars,
  projectSpentUsd,
  summarizeProjectUsage,
  usageDay,
  type ProjectUsageRecord,
} from '../usage.ts'
import { appendProjectUsageRecord, getProjectUsageLedgerPath, keepOneProjectUsageRecord, readProjectUsageRecords } from '../usage-ledger.ts'
import { createProject, getProjectPath, loadProject, updateProject } from '../storage.ts'

let tempDir: string
let root: string

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'project-usage-'))
  root = join(tempDir, 'workspace')
})

afterEach(() => {
  if (existsSync(tempDir)) rmSync(tempDir, { recursive: true, force: true })
})

const day1 = new Date(2026, 10, 9, 10, 0).getTime()
const day2 = new Date(2026, 10, 10, 15, 30).getTime()

function record(partial: Partial<ProjectUsageRecord>): ProjectUsageRecord {
  return { ts: day2, sessionId: 's1', costUsd: 0, inputTokens: 0, outputTokens: 0, ...partial }
}

describe('summarizeProjectUsage', () => {
  it('spends the sum of the project\'s sessions, the same number each session shows', () => {
    const summary = summarizeProjectUsage({
      sessions: [
        { id: 's1', name: 'Draft', costUsd: 1.25, outputTokens: 100 },
        { id: 's2', name: 'Review', costUsd: 0.5, outputTokens: 40, isArchived: true },
        { id: 's3', name: 'Idle', costUsd: 0, outputTokens: 0 },
      ],
      records: [],
    })
    expect(summary.spentUsd).toBeCloseTo(1.75, 10)
    // Sessions without spend are left out of "by session"; the most expensive comes first.
    expect(summary.bySession.map(r => [r.label, r.costUsd])).toEqual([['Draft', 1.25], ['Review', 0.5]])
    expect(summary.reached).toBe(false)
    expect(summary.limitUsd).toBeUndefined()
    // All of it is from before the ledger.
    expect(summary.notBrokenDownUsd).toBeCloseTo(1.75, 10)
  })

  it('breaks the ledger down by session, model and day', () => {
    const summary = summarizeProjectUsage({
      sessions: [
        { id: 's1', name: 'Draft', costUsd: 0.3, outputTokens: 30 },
        { id: 's2', name: 'Review', costUsd: 0.2, outputTokens: 20 },
      ],
      records: [
        record({ ts: day1, sessionId: 's1', model: 'opus', costUsd: 0.1, inputTokens: 1000, outputTokens: 10 }),
        record({ ts: day2, sessionId: 's1', model: 'opus', costUsd: 0.2, inputTokens: 2000, outputTokens: 20 }),
        record({ ts: day2, sessionId: 's2', costUsd: 0.2, inputTokens: 500, outputTokens: 20 }),
      ],
      limitUsd: 1,
    })
    expect(summary.spentUsd).toBeCloseTo(0.5, 10)
    expect(summary.turns).toBe(3)
    expect(summary.inputTokens).toBe(3500)
    expect(summary.outputTokens).toBe(50)
    expect(summary.since).toBe(day1)
    expect(summary.notBrokenDownUsd).toBe(0)
    expect(summary.bySession[0]).toMatchObject({ key: 's1', label: 'Draft', inputTokens: 3000, turns: 2 })
    expect(summary.byModel.map(r => [r.key, +r.costUsd.toFixed(2), r.turns])).toEqual([['opus', 0.3, 2], ['', 0.2, 1]])
    // Newest day first.
    expect(summary.byDay.map(r => [r.key, +r.costUsd.toFixed(2)])).toEqual([[usageDay(day2), 0.4], [usageDay(day1), 0.1]])
    expect(summary.limitUsd).toBe(1)
  })

  it('names what a model without a known price used, which no limit stops', () => {
    const summary = summarizeProjectUsage({
      sessions: [{ id: 's1', name: 'Draft', costUsd: 0, outputTokens: 30 }, { id: 's2', name: 'Review', costUsd: 0.2, outputTokens: 20 }, { id: 's3', name: 'Idle', costUsd: 0, outputTokens: 0 }],
      records: [
        record({ sessionId: 's1', model: 'our-own-model', inputTokens: 90_000, outputTokens: 30 }),
        record({ sessionId: 's2', model: 'opus', costUsd: 0.2, inputTokens: 500, outputTokens: 20 }),
      ],
      limitUsd: 25,
    })
    expect(summary.byModel.filter(hasNoPrice).map(r => r.key)).toEqual(['our-own-model'])
    // The session is listed with what it used, not left out as if it had used nothing
    expect(summary.bySession.map(r => [r.label, hasNoPrice(r)])).toEqual([['Review', false], ['Draft', true]])
    expect(summary.reached).toBe(false)
  })

  it('keeps what a chat spent after the chat is deleted or moved out of the workstream (#1268)', () => {
    const records = [
      record({ sessionId: 's1', sessionName: 'Draft', costUsd: 0.05 }),
      record({ sessionId: 'gone', sessionName: 'Deleted chat', costUsd: 0.02 }),
      record({ sessionId: 'moved', sessionName: 'Thread moved to my folder', costUsd: 0.01, ts: day1 }),
    ]
    const before = summarizeProjectUsage({
      sessions: [{ id: 's1', costUsd: 0.05, outputTokens: 0 }, { id: 'gone', costUsd: 0.02, outputTokens: 0 }, { id: 'moved', costUsd: 0.01, outputTokens: 0 }],
      records,
      limitUsd: 0.08,
    })
    expect(before.spentUsd).toBeCloseTo(0.08, 10)
    expect(before.goneUsd).toBe(0)
    expect(before.reached).toBe(true)

    // The two chats are no longer the workstream's: what they spent is still spent, and the limit still holds.
    const after = summarizeProjectUsage({ sessions: [{ id: 's1', costUsd: 0.05, outputTokens: 0 }], records, limitUsd: 0.08 })
    expect(after.spentUsd).toBeCloseTo(0.08, 10)
    expect(after.goneUsd).toBeCloseTo(0.03, 10)
    expect(after.reached).toBe(true)
    expect(after.bySession.map(r => r.key)).toEqual(['s1'])
    expect(after.byModel.reduce((sum, r) => sum + r.costUsd, 0)).toBeCloseTo(after.spentUsd, 10)
    expect(after.notBrokenDownUsd).toBe(0)
    expect(projectSpentUsd([{ id: 's1', costUsd: 0.05, outputTokens: 0 }], records)).toBeCloseTo(0.08, 10)
    // A chat from before the ledger still counts with what it shows, beside the ones that are gone.
    const mixed = summarizeProjectUsage({ sessions: [{ id: 'old', costUsd: 1, outputTokens: 0 }], records })
    expect(mixed.spentUsd).toBeCloseTo(1.08, 10)
    expect(mixed.goneUsd).toBeCloseTo(0.08, 10)
    expect(mixed.notBrokenDownUsd).toBeCloseTo(1, 10)
  })

  it('reaches the limit once the spend is at or over it', () => {
    const sessions = [{ id: 's1', costUsd: 2, outputTokens: 0 }]
    expect(summarizeProjectUsage({ sessions, records: [], limitUsd: 2 }).reached).toBe(true)
    expect(summarizeProjectUsage({ sessions, records: [], limitUsd: 2.01 }).reached).toBe(false)
    expect(summarizeProjectUsage({ sessions, records: [], limitUsd: null }).reached).toBe(false)
    expect(isCostLimitReached(5, undefined)).toBe(false)
    expect(isCostLimitReached(5, 5)).toBe(true)
    expect(isCostLimitReached(0, 1)).toBe(false)
  })
})

describe('a model with no known price (PRJ-10-12)', () => {
  it('counts its tokens, spends nothing it cannot price, and never reaches the limit by itself', () => {
    const summary = summarizeProjectUsage({
      sessions: [
        { id: 's1', name: 'Local model', costUsd: 0, outputTokens: 900 },
        { id: 's2', name: 'Broken cost', costUsd: Number.NaN, outputTokens: 50 },
      ],
      records: [
        record({ sessionId: 's1', model: 'my-local-model', costUsd: 0, inputTokens: 12_000, outputTokens: 900 }),
        record({ sessionId: 's2', model: 'my-local-model', costUsd: 0, inputTokens: 100, outputTokens: 50 }),
      ],
      limitUsd: 1,
    })
    expect(summary.spentUsd).toBe(0)
    expect(summary.reached).toBe(false)
    expect(summary.inputTokens).toBe(12_100)
    expect(summary.outputTokens).toBe(950)
    expect(summary.turns).toBe(2)
    expect(summary.byModel).toEqual([expect.objectContaining({ key: 'my-local-model', costUsd: 0, turns: 2 })])
  })
})

describe('the ledger', () => {
  it('one record can stand for all of a session, whatever was written of it before', () => {
    createProject(root, { name: 'Ledger' })
    const dir = getProjectPath(root, 'ledger')
    keepOneProjectUsageRecord(dir, record({ sessionId: 'elsewhere', costUsd: 1 }))
    appendProjectUsageRecord(dir, record({ sessionId: 'a', costUsd: 2 }))
    keepOneProjectUsageRecord(dir, record({ sessionId: 'elsewhere', costUsd: 3 }))
    expect(readProjectUsageRecords(dir).map(r => [r.sessionId, r.costUsd])).toEqual([['a', 2], ['elsewhere', 3]])
  })

  it('appends one line per turn and reads them back, skipping torn lines', () => {
    const project = createProject(root, { name: 'Ledger' })
    const dir = getProjectPath(root, project.slug)
    expect(readProjectUsageRecords(dir)).toEqual([])
    expect(appendProjectUsageRecord(dir, record({ sessionId: 'a', sessionName: 'A', model: 'm', costUsd: 0.01, inputTokens: 5, outputTokens: 2 }))).toBe(true)
    appendFileSync(getProjectUsageLedgerPath(dir), '{"torn": \n not json\n')
    appendProjectUsageRecord(dir, record({ sessionId: 'b', costUsd: -3 }))
    const records = readProjectUsageRecords(dir)
    expect(records).toHaveLength(2)
    expect(records[0]).toMatchObject({ sessionId: 'a', sessionName: 'A', model: 'm', costUsd: 0.01 })
    // A negative cost never lowers the spend.
    expect(records[1]!.costUsd).toBe(0)
    expect(readFileSync(getProjectUsageLedgerPath(dir), 'utf-8').split('\n').filter(Boolean)).toHaveLength(4)
  })
})

describe('the cost limit setting', () => {
  it('accepts dollars above 0 up to the maximum, and null removes it', () => {
    expect(costLimitProblem(25)).toBeNull()
    expect(costLimitProblem(null)).toBeNull()
    expect(costLimitProblem(0)).toBe('not-positive')
    expect(costLimitProblem(-1)).toBe('not-positive')
    expect(costLimitProblem(Number.NaN)).toBe('not-a-number')
    expect(costLimitProblem('25')).toBe('not-a-number')
    expect(costLimitProblem(PROJECT_COST_LIMIT_MAX_USD + 1)).toBe('too-high')

    const project = createProject(root, { name: 'Limited' })
    updateProject(root, project.slug, { costLimitUsd: 25 })
    expect(loadProject(root, project.slug)!.config.costLimitUsd).toBe(25)
    expect(() => updateProject(root, project.slug, { costLimitUsd: 0 })).toThrow('Enter an amount of dollars above 0')
    expect(() => updateProject(root, project.slug, { costLimitUsd: 2_000_000 })).toThrow('at most $1,000,000.00')
    expect(loadProject(root, project.slug)!.config.costLimitUsd).toBe(25)
    updateProject(root, project.slug, { costLimitUsd: null })
    const config = JSON.parse(readFileSync(join(getProjectPath(root, project.slug), 'config.json'), 'utf-8'))
    expect('costLimitUsd' in config).toBe(false)
  })

  it('reads typed dollars, with a comma between groups of three digits or before the cents', () => {
    expect(parseTypedDollars('25')).toBe(25)
    expect(parseTypedDollars(' $25.50 ')).toBe(25.5)
    expect(parseTypedDollars('1,000')).toBe(1000)
    expect(parseTypedDollars('1,250,000.75')).toBe(1250000.75)
    // "12,50" is twelve and a half in much of Europe: never 1250
    expect(['12,50', '0,13', '1,00', '$2,5', '1.250,50', '1.250.000,75'].map(parseTypedDollars)).toEqual([12.5, 0.13, 1, 2.5, 1250.5, 1250000.75])
    for (const text of ['1.000', '$25.000', '1,2345', ',5', '1,000,00', '1.25,50', '1,250.000,5', '1,50,5', '12,', '', '   ', 'abc']) expect(Number.isNaN(parseTypedDollars(text))).toBe(true)
    expect(costLimitProblem(parseTypedDollars('1,2345'))).toBe('not-a-number')
  })

  it('says why a turn or a scheduled run is refused, and how to go on', () => {
    expect(formatUsd(2.5)).toBe('$2.50')
    expect(formatUsd(0.0042)).toBe('$0.0042')
    const message = costLimitRefusal('Launch', 2.5, 2)
    expect(message).toContain('"Launch" has reached its $2.00 cost limit ($2.50 spent)')
    expect(message).toContain('Raise or remove the limit')
  })
})
