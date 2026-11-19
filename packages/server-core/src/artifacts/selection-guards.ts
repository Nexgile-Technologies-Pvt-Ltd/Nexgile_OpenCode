/**
 * Ask to change a part (ART-49, #282): the selected part a session was asked to change, held
 * while it works on the request. `update_artifact` in that session refuses a version of that
 * artifact that changes anything outside the part (`checkSelectionGuard`); a version it writes
 * moves the guard on, so a second edit in the same request is held to the same part.
 *
 * A guard lasts until the session's next message from the person (one sent without its id), the
 * next Ask to change, or `SELECTION_GUARD_TTL_MS` (a coordinator's, which gets every message as a
 * wake, until its shorter `ttlMs` or the next Ask to change). In memory only: after a restart the agent is
 * no longer held, and the request's note still tells it to change only that part.
 */

import { randomUUID } from 'node:crypto'
import type { SelectionGuard } from '@nexgile/shared/artifacts/selection'

export const SELECTION_GUARD_TTL_MS = 60 * 60 * 1000

export interface ArtifactSelectionGuard {
  id: string
  sessionId: string
  workspaceRootPath: string
  artifactId: string
  /** The version the guard applies to (the selection's, then each version the session wrote under it). */
  version: number
  guard: SelectionGuard
  /** The part in words ("line 3", "slide 2 (id \"s2\")"), for the refusal. */
  where: string
  /**
   * Kept through other messages until it expires (`ttlMs`) or the next Ask to change: the project
   * chat's coordinator, which every message reaches as a wake without the guard's id.
   */
  holdsThroughMessages?: boolean
  /** How long it lasts (default `SELECTION_GUARD_TTL_MS`). */
  ttlMs?: number
  at: number
}

const guards = new Map<string, ArtifactSelectionGuard>()

/** Holds `sessionId` to the part; replaces what it held before. Returns the guard's id. */
export function setSelectionGuard(input: Omit<ArtifactSelectionGuard, 'id' | 'at'>, now = Date.now()): string {
  const id = randomUUID()
  guards.set(input.sessionId, { ...input, id, at: now })
  return id
}

/** The guard on `artifactId` that `sessionId` works under, or null. */
export function selectionGuardFor(sessionId: string, workspaceRootPath: string, artifactId: string, now = Date.now()): ArtifactSelectionGuard | null {
  const held = guards.get(sessionId)
  if (!held) return null
  if (now - held.at > (held.ttlMs ?? SELECTION_GUARD_TTL_MS)) {
    guards.delete(sessionId)
    return null
  }
  return held.artifactId === artifactId && held.workspaceRootPath === workspaceRootPath ? held : null
}

/** After a version written under the guard: it applies to that version from now on. */
export function moveSelectionGuard(sessionId: string, id: string, version: number, guard: SelectionGuard): void {
  const held = guards.get(sessionId)
  if (held?.id === id) guards.set(sessionId, { ...held, version, guard })
}

/** A message from the person that is not this Ask to change ends the guard. */
export function releaseSelectionGuardUnless(sessionId: string, keepId: string | undefined): void {
  const held = guards.get(sessionId)
  if (held && held.id !== keepId && !held.holdsThroughMessages) guards.delete(sessionId)
}

/** Tests: forget every guard. */
export function clearSelectionGuards(): void {
  guards.clear()
}
