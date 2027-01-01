/**
 * The collaboration socket's messages (SPC-02 step 4): the `y-protocols` sync and awareness messages, framed as
 * y-websocket frames them (a varUint message type first), and this service's access message. Decoding never
 * trusts the client: a frame that cannot be read is `malformed` and closes the socket.
 */
import { SPECS_COLLAB_MESSAGE } from '@nexgile/platform-client'
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import * as Y from 'yjs'

export const MESSAGE = SPECS_COLLAB_MESSAGE

/** y-protocols' sync message kinds. */
export const SYNC_STEP1 = 0
export const SYNC_STEP2 = 1
export const SYNC_UPDATE = 2

/** The longest awareness state of one client the server keeps (larger ones are dropped). */
export const MAX_AWARENESS_STATE_BYTES = 8192

export type ClientMessage =
  | { type: 'sync-step1'; stateVector: Uint8Array }
  | { type: 'sync-update'; update: Uint8Array; step: 'step2' | 'update' }
  | { type: 'awareness'; update: Uint8Array }
  | { type: 'query-awareness' }
  | { type: 'malformed'; reason: string }

/** Reads one binary frame from a client. */
export function decodeClientMessage(data: Uint8Array): ClientMessage {
  try {
    const decoder = decoding.createDecoder(data)
    const type = decoding.readVarUint(decoder)
    switch (type) {
      case MESSAGE.sync: {
        const kind = decoding.readVarUint(decoder)
        const payload = decoding.readVarUint8Array(decoder)
        if (kind === SYNC_STEP1) return { type: 'sync-step1', stateVector: payload }
        if (kind === SYNC_STEP2) return { type: 'sync-update', update: payload, step: 'step2' }
        if (kind === SYNC_UPDATE) return { type: 'sync-update', update: payload, step: 'update' }
        return { type: 'malformed', reason: 'sync_kind' }
      }
      case MESSAGE.awareness:
        return { type: 'awareness', update: decoding.readVarUint8Array(decoder) }
      case MESSAGE.queryAwareness:
        return { type: 'query-awareness' }
      default:
        return { type: 'malformed', reason: 'type' }
    }
  } catch {
    return { type: 'malformed', reason: 'decode' }
  }
}

function frame(write: (e: encoding.Encoder) => void): Uint8Array {
  const e = encoding.createEncoder()
  write(e)
  return encoding.toUint8Array(e)
}

/** Sync step 1: the server's state vector (the client answers with what the server lacks). */
export function encodeSyncStep1(doc: Y.Doc): Uint8Array {
  return frame((e) => {
    encoding.writeVarUint(e, MESSAGE.sync)
    encoding.writeVarUint(e, SYNC_STEP1)
    encoding.writeVarUint8Array(e, Y.encodeStateVector(doc))
  })
}

/** Sync step 2: what the client lacks, given its state vector. */
export function encodeSyncStep2(doc: Y.Doc, stateVector?: Uint8Array): Uint8Array {
  return frame((e) => {
    encoding.writeVarUint(e, MESSAGE.sync)
    encoding.writeVarUint(e, SYNC_STEP2)
    encoding.writeVarUint8Array(e, Y.encodeStateAsUpdate(doc, stateVector))
  })
}

export function encodeSyncUpdate(update: Uint8Array): Uint8Array {
  return frame((e) => {
    encoding.writeVarUint(e, MESSAGE.sync)
    encoding.writeVarUint(e, SYNC_UPDATE)
    encoding.writeVarUint8Array(e, update)
  })
}

export function encodeAwareness(update: Uint8Array): Uint8Array {
  return frame((e) => {
    encoding.writeVarUint(e, MESSAGE.awareness)
    encoding.writeVarUint8Array(e, update)
  })
}

export type AccessReason = 'role' | 'locked' | 'feature_disabled' | 'rights_changed' | 'granted'

/** The connection's access: `write`, or `read-only` with why (an update of a read connection is never applied). */
export function encodeAccess(access: 'write' | 'read-only', reason: AccessReason): Uint8Array {
  return frame((e) => {
    encoding.writeVarUint(e, MESSAGE.access)
    encoding.writeVarString(e, access)
    encoding.writeVarString(e, reason)
  })
}

/** Whether what was written is stored, or held here until it can be (the client then no longer says that it is saved). */
export function encodeStored(isStored: boolean): Uint8Array {
  return frame((e) => {
    encoding.writeVarUint(e, MESSAGE.stored)
    encoding.writeVarUint(e, isStored ? 1 : 0)
  })
}

/** True when an update holds no change at all (no structs, no deletions): an empty step 2 of a read client. */
export function isEmptyUpdate(update: Uint8Array): boolean {
  try {
    const { structs, ds } = Y.decodeUpdate(update)
    return structs.length === 0 && ds.clients.size === 0
  } catch {
    return false
  }
}

/** An update that only deletes (no new content): still taken while the document is over its size limit. */
export function isDeletionOnly(update: Uint8Array): boolean {
  try {
    return Y.decodeUpdate(update).structs.length === 0
  } catch {
    return false
  }
}

/** The CRDT client ids that wrote the structs of an update (for `spec_doc_clients`). */
export function clientIdsOf(update: Uint8Array): number[] {
  try {
    const ids = new Set<number>()
    for (const s of Y.decodeUpdate(update).structs) ids.add(s.id.client)
    return [...ids]
  } catch {
    return []
  }
}

export interface AwarenessEntry {
  clientId: number
  clock: number
  /** null: the client left. */
  state: Record<string, unknown> | null
}

/** Reads an awareness update; null when it is not one, has more than 64 states or a state over 8 KB. */
export function decodeAwareness(update: Uint8Array): AwarenessEntry[] | null {
  try {
    const d = decoding.createDecoder(update)
    const n = decoding.readVarUint(d)
    if (n > 64) return null
    const out: AwarenessEntry[] = []
    for (let i = 0; i < n; i++) {
      const clientId = decoding.readVarUint(d)
      const clock = decoding.readVarUint(d)
      const raw = decoding.readVarString(d)
      if (Buffer.byteLength(raw) > MAX_AWARENESS_STATE_BYTES) return null
      const state = JSON.parse(raw) as unknown
      if (state !== null && (typeof state !== 'object' || Array.isArray(state))) return null
      out.push({ clientId, clock, state: state as Record<string, unknown> | null })
    }
    return out
  } catch {
    return null
  }
}

export function encodeAwarenessEntries(entries: readonly AwarenessEntry[]): Uint8Array {
  return frame((e) => {
    encoding.writeVarUint(e, entries.length)
    for (const entry of entries) {
      encoding.writeVarUint(e, entry.clientId)
      encoding.writeVarUint(e, entry.clock)
      encoding.writeVarString(e, JSON.stringify(entry.state))
    }
  })
}
