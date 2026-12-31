/**
 * MCH-12 (#2337): one end of a connection that is at another copy of this service. The load balancer gives the relay's line to whichever
 * copy is free, and the relay asks again when it came to the wrong one; a balancer that always chooses the same one would keep the two ends
 * apart for good. So after some tries the bytes go through the database: encrypted with the organisation's key, for milliseconds, in rows
 * that are deleted when they are read (`relay_tunnel_parts`, as `relay_parts` for a clone).
 *
 * Nobody writes more than the two ends have room for (`TUNNEL_LIMITS.windowBytes` in each direction), because their words for that go
 * the same way.
 */
import type { Db } from '@nexgile/db'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../../notifications/email-data.ts'
import type { Logger } from '../../observability/logger.ts'
import { RELAY_ANSWERS_CHANNEL, type RelaySignals } from '../signals.ts'
import { TUNNEL_LIMITS } from '@nexgile/tunnel'
import { SYSTEM_LIMITS } from './rules.ts'

const PART_LABEL = 'relay-tunnel-part'
const PART_BYTES = 2 * 1024 * 1024
const PARTS_AT_ONCE = 4
const LOOK_MS = 1_000
/** What was sent before the end is read by then. */
const DRAIN_MS = 10_000

/** What carries the messages of one end. */
export interface Line {
  send(message: string | Uint8Array): void
  /** After what was sent. */
  close(): void
}
export interface LineEvents {
  heard(message: string | Uint8Array): void
  /** Nothing comes any more. Once. */
  lost(): void
}
export type End = 'program' | 'relay'

const WORD = 0
const BYTES = 1
const CLOSE = 2
type Frame = { kind: number; body: Uint8Array }
const HEAD = 5

function pack(frames: readonly Frame[]): Uint8Array {
  const out = new Uint8Array(frames.reduce((n, f) => n + HEAD + f.body.byteLength, 0))
  const view = new DataView(out.buffer)
  let at = 0
  for (const { kind, body } of frames) {
    out[at] = kind
    view.setUint32(at + 1, body.byteLength)
    out.set(body, at + HEAD)
    at += HEAD + body.byteLength
  }
  return out
}
function* unpack(part: Uint8Array): Generator<Frame> {
  const view = new DataView(part.buffer, part.byteOffset, part.byteLength)
  for (let at = 0; at + HEAD <= part.byteLength; ) {
    const length = view.getUint32(at + 1)
    yield { kind: part[at]!, body: part.subarray(at + HEAD, at + HEAD + length) }
    at += HEAD + length
  }
}

export interface CrossingDeps {
  db: Db
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
  signals: RelaySignals
  logger: Logger
  now(): number
}

/** What wakes the reader of what goes to this end. */
export const crossingKey = (tunnelId: string, to: End): string => `tunnel:${tunnelId}:${to}`

export class CrossingLine implements Line {
  private readonly out: Frame[] = []
  private outBytes = 0
  private isSending = false
  private nextOut = 0
  private nextIn = 0
  private isOver = false
  private readonly stop = new AbortController()
  private sent: Promise<void> = Promise.resolve()

  /** `to`: the end that is at the other copy. What comes from there goes to `events`. */
  constructor(
    private readonly deps: CrossingDeps,
    private readonly tunnel: { orgId: string; id: string },
    private readonly to: End,
    private readonly events: LineEvents,
  ) {
    void this.readAll()
  }

  send(message: string | Uint8Array): void {
    this.push(typeof message === 'string' ? { kind: WORD, body: new TextEncoder().encode(message) } : { kind: BYTES, body: message })
  }
  close(): void {
    this.push({ kind: CLOSE, body: new Uint8Array() })
  }

  /** What was sent is written, and was read at the other copy, or that one is gone. */
  async drained(): Promise<void> {
    await this.sent
    for (const until = Date.now() + DRAIN_MS; Date.now() < until; await Bun.sleep(100)) {
      const left = await this.deps.db.withOrg(this.tunnel.orgId, (tx) => tx.named('systems.parts_left')`select 1 from relay_tunnel_parts where org_id = ${tx.orgId} and tunnel_id = ${this.tunnel.id} and goes_to = ${this.to} limit 1`, { name: 'systems.parts_left' }).catch(() => [])
      if (left.length === 0) return
    }
  }

  private push(frame: Frame): void {
    if (this.isOver) return
    this.outBytes += frame.body.byteLength
    // no end that keeps to its window is so far ahead
    if (this.outBytes > 2 * TUNNEL_LIMITS.windowBytes) return this.over()
    this.out.push(frame)
    if (!this.isSending) this.sent = this.writeAll()
  }

  private async writeAll(): Promise<void> {
    this.isSending = true
    try {
      while (this.out.length > 0 && !this.isOver) {
        const frames: Frame[] = []
        for (let bytes = 0; this.out.length > 0 && (frames.length === 0 || bytes + this.out[0]!.body.byteLength <= PART_BYTES); ) {
          const frame = this.out.shift()!
          bytes += frame.body.byteLength
          frames.push(frame)
        }
        this.outBytes -= frames.reduce((n, f) => n + f.body.byteLength, 0)
        const part = this.nextOut++
        const { db, encryptForOrg } = this.deps
        const { orgId, id } = this.tunnel
        await db.withOrg(
          orgId,
          async (tx) => {
            const body = packEncrypted(await encryptForOrg(tx, { label: PART_LABEL, id: `${id}:${this.to}:${part}` }, pack(frames)))
            await tx.named('systems.part')`insert into relay_tunnel_parts (org_id, tunnel_id, goes_to, part, body_encrypted) values (${tx.orgId}, ${id}, ${this.to}, ${part}, ${body})`
            await tx.named('systems.part_there')`select pg_notify(${RELAY_ANSWERS_CHANNEL}, ${crossingKey(id, this.to)})`
          },
          { name: 'systems.part' },
        )
      }
    } catch (err) {
      // the connection is over, and its row is gone; or the database is
      if (!this.isOver) this.deps.logger.info('What goes to the other copy of the service could not be written', { event: 'systems.crossing_lost', org_id: this.tunnel.orgId, tunnel_id: this.tunnel.id, err })
      this.over()
    } finally {
      this.isSending = false
    }
  }

  private async readAll(): Promise<void> {
    const { db, decryptForOrg, signals, now } = this.deps
    const { orgId, id } = this.tunnel
    const mine: End = this.to === 'relay' ? 'program' : 'relay'
    try {
      while (!this.isOver) {
        const woken = signals.next(crossingKey(id, mine), LOOK_MS, this.stop.signal)
        try {
          const parts = await db.withOrg(
            orgId,
            async (tx) => {
              const rows = await tx.named('systems.part_read')<{ part: number; body: Uint8Array }>`
                delete from relay_tunnel_parts where org_id = ${tx.orgId} and tunnel_id = ${id} and goes_to = ${mine} and part >= ${this.nextIn} and part < ${this.nextIn + PARTS_AT_ONCE} returning part, body_encrypted as body`
              const read: Uint8Array[] = []
              for (const row of [...rows].sort((a, b) => a.part - b.part)) read.push(await decryptForOrg(tx, { label: PART_LABEL, id: `${id}:${mine}:${row.part}` }, unpackEncrypted(new Uint8Array(row.body))))
              if (read.length > 0) return read
              const there = await tx.named('systems.part_tunnel')`select 1 from relay_tunnels where org_id = ${tx.orgId} and id = ${id} and seen_at > ${new Date(now() - SYSTEM_LIMITS.staleMs)}`
              return there.length > 0 ? [] : null
            },
            { name: 'systems.part_read' },
          )
          if (!parts) return this.over()
          this.nextIn += parts.length
          for (const part of parts) {
            for (const { kind, body } of unpack(part)) {
              if (kind === CLOSE) return this.over()
              this.events.heard(kind === WORD ? new TextDecoder().decode(body) : body)
            }
          }
          if (parts.length > 0) continue
          await woken
          if (signals.isClosed) return this.over()
        } finally {
          woken.cancel()
        }
      }
    } catch (err) {
      this.deps.logger.info('What comes from the other copy of the service could not be read', { event: 'systems.crossing_lost', org_id: orgId, tunnel_id: id, err })
      this.over()
    }
  }

  private over(): void {
    if (this.isOver) return
    this.isOver = true
    this.stop.abort()
    this.events.lost()
  }
}
