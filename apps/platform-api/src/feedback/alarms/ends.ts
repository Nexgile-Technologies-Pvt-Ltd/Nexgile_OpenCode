/**
 * The ends of alarms a project has heard of lately (BTN-4), so that a beginning that comes after its own end is known for what it is.
 *
 * A monitoring tool sends a message again when this service did not answer, and what it says next may be here before that: "over"
 * first, and then "it began". Taken as it comes, the alarm would stand open for ever, because its end was already told.
 *
 * Who decides the order is the sender alone: both times are its own, and both messages name the same incident, or the same monitor
 * with the same scope (`run`, read.ts). Whatever says less than that is a new alarm: one too many costs a look, one too few hides
 * a problem. Alertmanager and Grafana have no such time, and send one thing after the other.
 *
 * Kept on the row of the project's address, which each call holds: a digest and a time, 100 of them for two days (PagerDuty tries
 * for that long).
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { AlarmTool } from '@nexgile/platform-client'
import type { Alarm } from './read.ts'

/** A digest of what ended, and when the sender says it did (ms). */
export interface EndHeard {
  r: string
  at: number
}

const KEPT = 100
export const ENDS_KEPT_MS = 2 * 86_400_000

const digestOf = (tool: AlarmTool, run: string): string => createHash('sha256').update(`${tool}\n${run}`).digest('hex').slice(0, 24)

export class EndsHeard {
  private changed = false
  constructor(private ends: EndHeard[]) {}

  /** An end that came: the latest one counts. */
  add(tool: AlarmTool, a: Alarm): void {
    if (!a.run || !a.saidAt) return
    const r = digestOf(tool, a.run)
    const at = a.saidAt.getTime()
    if (this.ends.some((e) => e.r === r && e.at >= at)) return
    this.ends = [...this.ends.filter((e) => e.r !== r), { r, at }]
    this.changed = true
  }

  /** The end that was told after what this message tells, and came before it; null while nobody heard of one. */
  after(tool: AlarmTool, a: Alarm): Date | null {
    if (!a.run || !a.saidAt) return null
    const r = digestOf(tool, a.run)
    const end = this.ends.find((e) => e.r === r)
    return end && end.at > a.saidAt.getTime() ? new Date(end.at) : null
  }

  /** What is written back; null when nothing came. */
  toWrite(now: number): EndHeard[] | null {
    return this.changed ? this.ends.filter((e) => e.at > now - ENDS_KEPT_MS).slice(-KEPT) : null
  }
}

/** Nothing is asked for messages that could not be put into an order anyway. */
export async function endsHeard(tx: OrgTx, projectId: string, coming: ReadonlyArray<{ alarm: Alarm }>): Promise<EndsHeard> {
  if (!coming.some(({ alarm }) => alarm.run && alarm.saidAt)) return new EndsHeard([])
  const rows = await tx.named('feedback.alarm_ends')<{ ends: EndHeard[] }>`
    select ends_heard as ends from feedback_alarm_addresses where org_id = ${tx.orgId} and project_id = ${projectId}`
  return new EndsHeard(rows[0]?.ends ?? [])
}

export async function keepEnds(tx: OrgTx, projectId: string, ends: EndsHeard, now: number): Promise<void> {
  const kept = ends.toWrite(now)
  if (!kept) return
  await tx.named('feedback.alarm_ends_write')`
    update feedback_alarm_addresses set ends_heard = ${kept as never}::jsonb where org_id = ${tx.orgId} and project_id = ${projectId}`
}
