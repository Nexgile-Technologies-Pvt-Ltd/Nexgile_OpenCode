/**
 * Pull requests bound to a session and their auto-fix monitors.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import { prEntryId } from '@nexgile/shared/pr-watch'
import type { BoundPr, PrMonitorState } from '@nexgile/shared/protocol'
import type { RenamedRepository } from '@nexgile/shared/threads/renamed-repository'
import { sessionLog } from './runtime'
import { sameBoundPr } from './managed-session'
import type { SessionManager } from '../SessionManager'

/** Coding mode: PRs pinned to a session (chat-header PR carousel), in addedAt order. */
export function getSessionBoundPrs(this: SessionManager, sessionId: string): BoundPr[] {
  return this.sessions.get(sessionId)?.boundPrs ?? []
}

/**
 * Pin a PR to a session (pr_bind). Deduped by host/owner/repo#number — re-binding an existing PR
 * refreshes its position — then persisted. Returns the new list (addedAt order).
 */
export function bindPrToSession(this: SessionManager, sessionId: string, pr: BoundPr): BoundPr[] {
  const managed = this.sessions.get(sessionId)
  if (!managed) throw new Error(`Session ${sessionId} not found`)
  const next = [...(managed.boundPrs ?? []).filter(p => !sameBoundPr(p, pr)), pr].sort((a, b) => a.addedAt - b.addedAt)
  managed.boundPrs = next
  sessionLog.info(`Session ${sessionId}: bound PR ${pr.owner}/${pr.repo}#${pr.number} (${next.length} total)`)
  this.persistSession(managed)
  return next
}

/** Remove a pinned PR from a session (pr_unbind); persists and returns the new list. */
export function unbindPrFromSession(this: SessionManager, sessionId: string, pr: { host: string; owner: string; repo: string; number: number }): BoundPr[] {
  const managed = this.sessions.get(sessionId)
  if (!managed) throw new Error(`Session ${sessionId} not found`)
  const next = (managed.boundPrs ?? []).filter(p => !sameBoundPr(p, pr))
  // Stored only when non-empty, so sessions that never bind keep an unchanged header (like codingMode)
  managed.boundPrs = next.length ? next : undefined
  // An unbound PR's auto-fix goes with it
  const monitorId = prEntryId(pr)
  if (managed.prMonitors?.[monitorId]) {
    const { [monitorId]: _dropped, ...rest } = managed.prMonitors
    managed.prMonitors = Object.keys(rest).length ? rest : undefined
  }
  sessionLog.info(`Session ${sessionId}: unbound PR ${pr.owner}/${pr.repo}#${pr.number} (${next.length} left)`)
  this.persistSession(managed)
  return next
}

/** LST (#2305): a repository got another name or place: the PRs pinned to sessions, and their auto-fix, follow it. */
export function renameBoundPrs(this: SessionManager, { was, now }: RenamedRepository): void {
  const partsOf = (fullName: string) => ({ owner: fullName.slice(0, fullName.lastIndexOf('/')), repo: fullName.slice(fullName.lastIndexOf('/') + 1) })
  /** What the ids of its PRs begin with. */
  const idsOf = (fullName: string) => prEntryId({ host: was.host, ...partsOf(fullName), number: 0 }).slice(0, -1)
  const [before, after] = [idsOf(was.fullName), idsOf(now.fullName)]
  const isIt = (pr: BoundPr) => prEntryId(pr).startsWith(before)
  for (const managed of this.sessions.values()) {
    const monitors = Object.entries(managed.prMonitors ?? {})
    const hasMonitor = monitors.some(([id]) => id.startsWith(before))
    if (!hasMonitor && !managed.boundPrs?.some(isIt)) continue
    managed.boundPrs = managed.boundPrs?.map(pr => (isIt(pr) ? { ...pr, ...partsOf(now.fullName) } : pr))
    if (hasMonitor) managed.prMonitors = Object.fromEntries(monitors.map(([id, monitor]) => [id.startsWith(before) ? after + id.slice(before.length) : id, monitor]))
    this.persistSession(managed)
  }
}

/** Coding mode: per-PR monitor state (auto-fix), keyed by PR id. */
export function getSessionPrMonitors(this: SessionManager, sessionId: string): Record<string, PrMonitorState> {
  return this.sessions.get(sessionId)?.prMonitors ?? {}
}

/**
 * Turn auto-fix (the PR card's Fix toggle) on or off for one PR of a session; persists and returns
 * the monitors. Turning it off keeps what the last run acted on, so turning it back on only fixes
 * feedback that is new since then.
 */
export function setSessionPrAutoFix(this: SessionManager, sessionId: string, prId: string, enabled: boolean): Record<string, PrMonitorState> {
  const managed = this.sessions.get(sessionId)
  if (!managed) throw new Error(`Session ${sessionId} not found`)
  const monitors = { ...(managed.prMonitors ?? {}) }
  const entry: PrMonitorState = { ...(monitors[prId] ?? {}), autoFix: enabled || undefined }
  if (entry.autoFix || entry.lastFixAt) monitors[prId] = entry
  else delete monitors[prId]
  managed.prMonitors = Object.keys(monitors).length ? monitors : undefined
  sessionLog.info(`Session ${sessionId}: auto-fix ${enabled ? 'on' : 'off'} for ${prId}`)
  this.persistSession(managed)
  return managed.prMonitors ?? {}
}

/** Record an auto-fix run: when, and the review feedback (signature) it acted on. */
export function recordPrAutoFixRun(this: SessionManager, sessionId: string, prId: string, signature: string[], at: number): void {
  const managed = this.sessions.get(sessionId)
  if (!managed) return
  managed.prMonitors = { ...(managed.prMonitors ?? {}), [prId]: { ...(managed.prMonitors?.[prId] ?? {}), lastFixAt: at, lastFixSignature: signature } }
  this.persistSession(managed)
}
