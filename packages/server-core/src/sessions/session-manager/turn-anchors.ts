/**
 * Per-session turn-anchor indexes (Pi and Claude) that map message ids to backend turn ids for branching and rewind.
 *
 * Split out of SessionManager.ts (issue #90); SessionManager.ts re-exports the public names.
 */

import { join } from 'path'
import { readFileSync } from 'fs'
import { readFile } from 'fs/promises'
import { makeProjectFolder, writeProjectFile } from '@nexgile/shared/agent/project-files'

// validateSpawnAttachmentPath removed — use shared validateFilePath from @nexgile/server-core/handlers

export const PI_TURN_ANCHORS_VERSION = 1

export const PI_TURN_ANCHORS_FILE = 'pi-turn-anchors.json'

export interface PiTurnAnchorsIndex {
  version: number
  anchors: Record<string, string>
}

export function getPiTurnAnchorsPath(sessionPath: string): string {
  return join(sessionPath, 'meta', PI_TURN_ANCHORS_FILE)
}

export async function loadPiTurnAnchors(sessionPath: string): Promise<PiTurnAnchorsIndex> {
  const filePath = getPiTurnAnchorsPath(sessionPath)
  try {
    const raw = await readFile(filePath, 'utf-8')
    const parsed = JSON.parse(raw) as Partial<PiTurnAnchorsIndex>
    const anchors = (parsed.anchors && typeof parsed.anchors === 'object') ? parsed.anchors : {}
    const normalized: Record<string, string> = {}
    for (const [messageId, anchor] of Object.entries(anchors)) {
      if (typeof messageId === 'string' && typeof anchor === 'string' && messageId && anchor) {
        normalized[messageId] = anchor
      }
    }
    return {
      version: PI_TURN_ANCHORS_VERSION,
      anchors: normalized,
    }
  } catch {
    return {
      version: PI_TURN_ANCHORS_VERSION,
      anchors: {},
    }
  }
}

export async function getPiTurnAnchor(sessionPath: string, messageId: string): Promise<string | undefined> {
  if (!messageId) return undefined
  const index = await loadPiTurnAnchors(sessionPath)
  return index.anchors[messageId]
}

export async function savePiTurnAnchor(sessionPath: string, messageId: string, anchorId: string): Promise<void> {
  if (!messageId || !anchorId) return

  const index = await loadPiTurnAnchors(sessionPath)
  if (index.anchors[messageId] === anchorId) return

  index.anchors[messageId] = anchorId

  const filePath = getPiTurnAnchorsPath(sessionPath)
  makeProjectFolder(join(sessionPath, 'meta'))
  writeProjectFile(filePath, JSON.stringify(index))
}

/**
 * Copy Pi turn anchors from the source session into the branch session,
 * filtered to the messages actually carried into the branch.
 *
 * Without this, branching a branch is silently lossy: the source branch's
 * sidecar contains no anchors for messages copied from its own parent, so a
 * downstream branch falls back to "full-history fork" — discarding the
 * branch cutoff and producing a session whose visible history doesn't match
 * what the LLM sees. See craft-agents-oss#782.
 */
export async function copyPiTurnAnchorsForBranch(
  sourceSessionPath: string,
  branchSessionPath: string,
  branchedMessageIds: Iterable<string>,
): Promise<void> {
  const index = await loadPiTurnAnchors(sourceSessionPath)
  if (Object.keys(index.anchors).length === 0) return
  const idSet = new Set(branchedMessageIds)
  const filtered: Record<string, string> = {}
  for (const [messageId, anchor] of Object.entries(index.anchors)) {
    if (idSet.has(messageId)) {
      filtered[messageId] = anchor
    }
  }
  if (Object.keys(filtered).length === 0) return
  makeProjectFolder(join(branchSessionPath, 'meta'))
  writeProjectFile(getPiTurnAnchorsPath(branchSessionPath), JSON.stringify({ version: PI_TURN_ANCHORS_VERSION, anchors: filtered }))
}

export const CLAUDE_TURN_ANCHORS_VERSION = 1

export const CLAUDE_TURN_ANCHORS_FILE = 'claude-turn-anchors.json'

export interface ClaudeTurnAnchorRecord {
  sdkSessionId: string
  sdkMessageUuid: string
}

export interface ClaudeTurnAnchorsIndex {
  version: number
  anchors: Record<string, ClaudeTurnAnchorRecord>
}

export function getClaudeTurnAnchorsPath(sessionPath: string): string {
  return join(sessionPath, 'meta', CLAUDE_TURN_ANCHORS_FILE)
}

/** Whether the program finds its transcript's place by this. Up to January 2027 the model's own id (`msg_…`) was kept, which the program knows nothing of. */
export function isClaudeMessageUuid(id: string): boolean {
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
}

export function loadClaudeTurnAnchors(sessionPath: string): ClaudeTurnAnchorsIndex {
  const filePath = getClaudeTurnAnchorsPath(sessionPath)
  try {
    const raw = readFileSync(filePath, 'utf-8')
    const parsed = JSON.parse(raw) as Partial<ClaudeTurnAnchorsIndex>
    const anchors = (parsed.anchors && typeof parsed.anchors === 'object') ? parsed.anchors : {}
    const normalized: Record<string, ClaudeTurnAnchorRecord> = {}

    for (const [messageId, value] of Object.entries(anchors)) {
      if (!messageId || typeof messageId !== 'string') continue
      if (!value || typeof value !== 'object') continue
      const sdkSessionId = (value as { sdkSessionId?: unknown }).sdkSessionId
      const sdkMessageUuid = (value as { sdkMessageUuid?: unknown }).sdkMessageUuid
      if (typeof sdkSessionId === 'string' && sdkSessionId && typeof sdkMessageUuid === 'string' && sdkMessageUuid) {
        normalized[messageId] = { sdkSessionId, sdkMessageUuid }
      }
    }

    return {
      version: CLAUDE_TURN_ANCHORS_VERSION,
      anchors: normalized,
    }
  } catch {
    return {
      version: CLAUDE_TURN_ANCHORS_VERSION,
      anchors: {},
    }
  }
}

export async function getClaudeTurnAnchor(sessionPath: string, messageId: string): Promise<ClaudeTurnAnchorRecord | undefined> {
  if (!messageId) return undefined
  return loadClaudeTurnAnchors(sessionPath).anchors[messageId]
}

export async function saveClaudeTurnAnchor(
  sessionPath: string,
  messageId: string,
  sdkSessionId: string,
  sdkMessageUuid: string,
): Promise<void> {
  if (!messageId || !sdkSessionId || !sdkMessageUuid) return

  const index = loadClaudeTurnAnchors(sessionPath)
  const previous = index.anchors[messageId]
  if (previous && previous.sdkSessionId === sdkSessionId && previous.sdkMessageUuid === sdkMessageUuid) return

  index.anchors[messageId] = {
    sdkSessionId,
    sdkMessageUuid,
  }

  const filePath = getClaudeTurnAnchorsPath(sessionPath)
  makeProjectFolder(join(sessionPath, 'meta'))
  writeProjectFile(filePath, JSON.stringify(index))
}

/**
 * A chat of the program that began as a copy of another one, cut at a place, holds the same messages at the same places. Without this only the first change of
 * a message, or the first branch, was cut in the program's own history: the next one at an earlier reply got a transcript in words, without what the tools said.
 */
export function carryClaudeTurnAnchors(from: string, to: string, parentSdkSessionId: string, sdkSessionId: string, messageIds: ReadonlySet<string>): void {
  const carried = Object.entries(loadClaudeTurnAnchors(from).anchors)
    .flatMap(([id, anchor]) => (anchor.sdkSessionId === parentSdkSessionId && messageIds.has(id) ? [[id, { ...anchor, sdkSessionId }] as const] : []))
  if (carried.length === 0) return
  makeProjectFolder(join(to, 'meta'))
  writeProjectFile(getClaudeTurnAnchorsPath(to), JSON.stringify({ version: CLAUDE_TURN_ANCHORS_VERSION, anchors: { ...loadClaudeTurnAnchors(to).anchors, ...Object.fromEntries(carried) } }))
}
