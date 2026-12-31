/**
 * What the recorder says about the money while it works, and the limit that one program sets for its own run
 * (`bun run specs:depth all --budget=5`, MSR-2). Both are small files beside the recorder's state:
 *
 * - `meter.json`, written with every request: what was spent, what a limit refused, and what the model answered instead
 *   of an answer. The state itself is written every five seconds, which is too late for whoever has to stop in time.
 * - `limit.json`, written by the program: with it the recorder refuses a request that could end above the limit. It counts
 *   for as long as the program lives, so one that was killed leaves no limit behind.
 */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { readJson, writeJson } from './coverage.ts'

export interface ModelTrouble {
  at: string
  model: string
  /** What the provider answered, or 0 when it did not answer until whoever asked gave up. */
  status: number
  seconds: number
}

export interface Meter {
  /** The recorder that writes it */
  pid: number
  spentUsd: number
  /** Requests that the limit of a run refused */
  refused: number
  /** The newest ones */
  trouble: ModelTrouble[]
}

export interface RunLimit {
  /** The program that set it */
  pid: number
  /** The recorder's total at which it ends */
  upToUsd: number
}

const TROUBLE_KEPT = 200
const meterFile = (dataDir: string): string => join(dataDir, 'oss-harness', 'meter.json')
const limitFile = (dataDir: string): string => join(dataDir, 'oss-harness', 'limit.json')

export const isAlive = (pid: number | null | undefined): pid is number => {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export const readMeter = (dataDir: string): Meter | null => readJson<Meter | null>(meterFile(dataDir), null)
export const setRunLimit = (dataDir: string, limit: RunLimit): void => writeJson(limitFile(dataDir), limit)
export const clearRunLimit = (dataDir: string): void => rmSync(limitFile(dataDir), { force: true })
export function readRunLimit(dataDir: string): number | null {
  const limit = readJson<RunLimit | null>(limitFile(dataDir), null)
  return limit && isAlive(limit.pid) ? limit.upToUsd : null
}

/** A request that a purse let through: what it cost once that is known. */
export type Pay = () => void

/**
 * The money of the requests that run at the same moment. Before one starts, the most that it can cost is put aside: only
 * so does a limit hold to the cent, because what an answer costs is known when it is over.
 */
export function purse(o: { dataDir: string; spentUsd: () => number }): { take(atMostUsd: number): Pay | null; trouble(t: Omit<ModelTrouble, 'at'>): void; write(): void } {
  const before = readMeter(o.dataDir)
  let aside = 0
  let refused = before?.refused ?? 0
  const troubles = before?.trouble ?? []
  const write = (): void => {
    try {
      writeJson(meterFile(o.dataDir), { pid: process.pid, spentUsd: o.spentUsd(), refused, trouble: troubles } satisfies Meter)
    } catch (error) {
      // a full disk takes no answer away from whoever asked
      console.error(`[oss-harness] ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return {
    take(atMostUsd) {
      const limit = readRunLimit(o.dataDir)
      if (limit !== null && o.spentUsd() + aside + atMostUsd > limit) {
        refused++
        write()
        return null
      }
      aside += atMostUsd
      let paid = false
      return () => {
        if (paid) return
        paid = true
        aside -= atMostUsd
        write()
      }
    },
    trouble(t) {
      troubles.push({ at: new Date().toISOString(), ...t })
      troubles.splice(0, troubles.length - TROUBLE_KEPT)
      write()
    },
    write,
  }
}
