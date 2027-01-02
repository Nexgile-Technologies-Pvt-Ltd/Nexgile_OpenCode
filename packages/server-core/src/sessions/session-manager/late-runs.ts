/**
 * RUN-08: the times of scheduled tasks that passed while the cloud runner was not up. Which of them still run is
 * decided in the runner (`apps/cloud-runner/src/schedules.ts`); here they begin, and the history says what was left out.
 *
 * Part of SessionManager: functions that take `this: SessionManager` are the bodies of its methods.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { appendAutomationHistoryEntry, createPromptHistoryEntry } from '@nexgile/shared/automations'
import { AUTOMATIONS_HISTORY_FILE } from '@nexgile/shared/automations/constants'
import { plainDateTime } from '@nexgile/shared/threads/scheduled-tasks'
import { localTimeZone } from '../../threads/schedule-tool'
import type { SessionManager } from '../SessionManager'
import { sessionLog } from './runtime'
import { limitsOfWorkspace } from './task-limits'

/** How a line begins that says only that a time was left out. */
const LEFT_OUT = 'Left out '

/** When each task had its latest line in the history that is about a start: one that a limit held back at its time was looked at too. */
async function latestLines(root: string): Promise<Map<string, number>> {
  const latest = new Map<string, number>()
  const history = await readFile(join(root, AUTOMATIONS_HISTORY_FILE), 'utf-8').catch(() => '')
  for (const line of history.split('\n')) {
    try {
      const { id, ts, skipped } = JSON.parse(line) as { id?: unknown; ts?: unknown; skipped?: unknown }
      if (typeof skipped === 'string' && skipped.startsWith(LEFT_OUT)) continue
      if (typeof id === 'string' && typeof ts === 'number') latest.set(id, Math.max(ts, latest.get(id) ?? 0))
    } catch { /* a line that cannot be read says nothing */ }
  }
  return latest
}

/**
 * Begins the run of each task for the time `due` (ms) that passed. A runner that was killed just after that time may
 * have begun it already without writing down that it was still up then: what ran since does not run again.
 */
export async function runLate(this: SessionManager, runs: ReadonlyArray<{ matcherId: string; due: number }>): Promise<void> {
  await this.waitForSessionsLoaded()
  for (const [root, system] of this.automationSystems) {
    const tasks = new Set(system.getMatchersForEvent('SchedulerTick').map(({ id }) => id))
    const own = runs.filter(({ matcherId }) => tasks.has(matcherId))
    if (own.length === 0) continue
    const lines = await latestLines(root)
    const limits = await limitsOfWorkspace.call(this, { id: system.workspaceId, rootPath: root })
    const open = own.filter(({ matcherId, due }) => {
      const began = Math.max(lines.get(matcherId) ?? 0, limits.beganAt(matcherId) ?? 0)
      if (began < due) return true
      sessionLog.info(`[Automations] Task ${matcherId} does not run late: it ran at its time`)
      return false
    })
    for (const [due, tasks] of Map.groupBy(open, run => run.due)) await system.runLate(due, tasks.map(({ matcherId }) => matcherId))
  }
}

/** Writes into the history of each task that times of it were left out, because the workspace was not running: `due` is the first of `count`. */
export async function noteLeftOut(this: SessionManager, missed: ReadonlyArray<{ matcherId: string; due: string; count: number }>): Promise<void> {
  for (const [root, system] of this.automationSystems) {
    for (const task of system.getConfig()?.automations.SchedulerTick ?? []) {
      const left = missed.find(({ matcherId }) => matcherId === task.id)
      if (!left || !task.id) continue
      const zone = task.timezone ?? localTimeZone()
      const first = `${plainDateTime(Date.parse(left.due), zone)}${zone ? ` (${zone})` : ''}`
      const skipped = left.count === 1
        ? `${LEFT_OUT}on ${first}: the workspace was not running`
        : `${LEFT_OUT}${left.count} times, from ${first} on: the workspace was not running`
      await appendAutomationHistoryEntry(root, createPromptHistoryEntry({ matcherId: task.id, ok: true, skipped }))
        .catch((error: unknown) => sessionLog.warn('[Automations] Failed to write history:', error))
    }
  }
}
