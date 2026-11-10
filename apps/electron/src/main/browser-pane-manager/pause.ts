/**
 * Pause, Step and Resume (BRW-04): the user holds the agent's browser calls on one of its sessions.
 *
 * Pause in the Browser panel's session bar marks the session paused. The call under way (one that
 * already passed the gate) finishes normally; every call after it asks the gate (`gate` op of
 * `browserTakeover`), is listed as held, and asks again with its hold id until Step releases the
 * oldest one or Resume releases them all and ends the pause. Step with nothing waiting lets the
 * next call through once; either way the session stays paused, so the call after waits again.
 *
 * The agent side polls (the same path as Take over, so it works for remote sessions too); a held
 * call that stops asking (its turn was stopped) goes stale and is dropped, so Pause never names a
 * call nobody waits for.
 */

import {
  BROWSER_PAUSE_HOLD_STALE_MS,
  type BrowserHeldCall,
  type BrowserPauseGate,
  type BrowserPauseState,
} from '@nexgile/shared/protocol'
import { mainLog } from '../logger'
import type { BrowserInstance } from './types'

interface PauseWaiter {
  id: string
  call: BrowserHeldCall
  /** The last time the waiting call asked again. */
  seenAt: number
}

/** One session's Pause state (main process only). */
export interface BrowserPauseRecord {
  paused: boolean
  /** Step was pressed while nothing waited: the next call passes once. */
  stepArmed: boolean
  /** Calls waiting at Pause, oldest first. */
  waiters: PauseWaiter[]
  /** Calls Step or Resume let go, until they ask again and learn it. */
  released: Map<string, 'step' | 'resume'>
}

export function createPauseRecord(): BrowserPauseRecord {
  return { paused: false, stepArmed: false, waiters: [], released: new Map() }
}

let nextHoldId = 1

function dropStale(record: BrowserPauseRecord, now: number): boolean {
  const before = record.waiters.length
  record.waiters = record.waiters.filter(w => now - w.seenAt < BROWSER_PAUSE_HOLD_STALE_MS)
  return record.waiters.length !== before
}

/** What the session bar and the agent see: paused, and the oldest call that waits. */
export function pauseStateOf(instance: BrowserInstance): BrowserPauseState {
  const record = instance.pause
  const held = record.waiters[0]?.call
  return { paused: record.paused, held: held ? { ...held } : null }
}

/**
 * A call asks to pass. Returns the gate's answer and whether the panel's state changed (a call
 * was added to or left the held list).
 */
export function gateCall(
  instance: BrowserInstance,
  call: Omit<BrowserHeldCall, 'since'>,
  holdId: string | undefined,
  now = Date.now(),
): { gate: BrowserPauseGate; changed: boolean } {
  const record = instance.pause
  let changed = dropStale(record, now)

  if (holdId) {
    const how = record.released.get(holdId)
    if (how) {
      record.released.delete(holdId)
      return { gate: { pass: true, how }, changed }
    }
    const waiter = record.waiters.find(w => w.id === holdId)
    if (waiter) {
      waiter.seenAt = now
      return { gate: { pass: false, holdId }, changed }
    }
    // Neither waiting nor released (it went stale, or Resume came before it asked again): it waits
    // again only while the session is still paused.
  }

  if (!record.paused) return { gate: { pass: true }, changed }
  if (record.stepArmed) {
    record.stepArmed = false
    return { gate: { pass: true, how: 'step' }, changed }
  }
  const id = holdId ?? `hold-${nextHoldId++}`
  record.waiters.push({ id, call: { ...call, since: now }, seenAt: now })
  changed = true
  mainLog.info(`[browser-pane] pause holds id=${instance.id} command=${call.command}`)
  return { gate: { pass: false, holdId: id }, changed }
}

/** A held call gave up: it no longer waits. True when the held list changed. */
export function unholdCall(instance: BrowserInstance, holdId: string): boolean {
  const record = instance.pause
  record.released.delete(holdId)
  const before = record.waiters.length
  record.waiters = record.waiters.filter(w => w.id !== holdId)
  return record.waiters.length !== before
}

/** Pause: hold the next call. False when the session was paused already. */
export function pauseSession(instance: BrowserInstance): boolean {
  const record = instance.pause
  if (record.paused) return false
  record.paused = true
  record.stepArmed = false
  mainLog.info(`[browser-pane] paused id=${instance.id}`)
  return true
}

/** Step: exactly one call runs (the oldest waiting, or the next to arrive); the pause stays. */
export function stepSession(instance: BrowserInstance, now = Date.now()): boolean {
  const record = instance.pause
  if (!record.paused) return false
  dropStale(record, now)
  const waiter = record.waiters.shift()
  if (waiter) record.released.set(waiter.id, 'step')
  else record.stepArmed = true
  mainLog.info(`[browser-pane] step id=${instance.id} ${waiter ? `releases ${waiter.call.command}` : 'arms the next call'}`)
  return true
}

/** Resume: every waiting call runs and the pause ends. */
export function resumeSession(instance: BrowserInstance): boolean {
  const record = instance.pause
  if (!record.paused) return false
  record.paused = false
  record.stepArmed = false
  for (const waiter of record.waiters.splice(0)) record.released.set(waiter.id, 'resume')
  mainLog.info(`[browser-pane] resumed id=${instance.id}`)
  return true
}
