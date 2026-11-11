/**
 * The project's usage ledger (PRJ-10): `projects/{slug}/usage.jsonl`, one line per finished
 * turn of a session in the project. See `usage.ts`.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'fs'
import { dirname, join } from 'path'
import type { ProjectUsageRecord } from './usage.ts'

export function getProjectUsageLedgerPath(projectDir: string): string {
  return join(projectDir, 'usage.jsonl')
}

/** Append one turn to the project's ledger. Never throws: usage must not break a turn. */
export function appendProjectUsageRecord(projectDir: string, record: ProjectUsageRecord): boolean {
  try {
    const path = getProjectUsageLedgerPath(projectDir)
    mkdirSync(dirname(path), { recursive: true })
    appendFileSync(path, JSON.stringify(record) + '\n')
    return true
  } catch {
    return false
  }
}

/** The ledger's records; a torn or hand-edited line is skipped. */
export function readProjectUsageRecords(projectDir: string): ProjectUsageRecord[] {
  const path = getProjectUsageLedgerPath(projectDir)
  if (!existsSync(path)) return []
  const records: ProjectUsageRecord[] = []
  for (const line of readFileSync(path, 'utf-8').split('\n')) {
    if (!line.trim()) continue
    try {
      const r = JSON.parse(line) as Partial<ProjectUsageRecord>
      if (typeof r.ts !== 'number' || typeof r.sessionId !== 'string') continue
      records.push({
        ts: r.ts,
        sessionId: r.sessionId,
        ...(typeof r.sessionName === 'string' ? { sessionName: r.sessionName } : {}),
        ...(typeof r.model === 'string' && r.model ? { model: r.model } : {}),
        costUsd: finite(r.costUsd),
        inputTokens: finite(r.inputTokens),
        outputTokens: finite(r.outputTokens),
      })
    } catch {
      // skip
    }
  }
  return records
}

function finite(n: unknown): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0
}
