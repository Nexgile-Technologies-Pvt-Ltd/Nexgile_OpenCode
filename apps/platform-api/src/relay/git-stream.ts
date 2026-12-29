/**
 * RPO-9 (#983): a Git server's long answer on its way from the relay to a workspace. A clone can have gigabytes, so nothing here holds
 * more of one than a few parts (`RELAY_LIMITS.gitPartsAhead` of `gitPartBytes`), and nothing is kept once it was read.
 *
 * The relay sends the answer in numbered parts, a few at a time. The load balancer gives each to whichever process is free:
 *
 * - **It arrives where the workspace waits**: it goes from the request of the relay into the answer for the workspace, in memory.
 * - **It arrives at another process**: it lies in `relay_parts`, encrypted with the organisation's key, until the one that waits has
 *   read it, which it is told of with `NOTIFY` (signals.ts). That takes milliseconds.
 *
 * **Nobody reads as fast as the relay sends**: a part that is too far ahead waits for `ROOM_MS`, and then the relay is told `full`
 * and sends it again. So a slow workspace slows the relay down, and through it the Git server.
 *
 * **A cut**: the relay says that the answer broke off, or it does not speak of the order any more. Whoever reads gets a
 * `GitRelayError`, never an end that looks like one.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { RELAY_LIMITS } from '@nexgile/platform-client'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../notifications/email-data.ts'
import { GitRelayError } from './git-errors.ts'
import { RELAY_ANSWERS_CHANNEL, type RelaySignals } from './signals.ts'

const PART_LABEL = 'relay-part'
/** A part waits this long for the ones before it to be read. */
const ROOM_MS = 20_000
const LOOK_MS = 1_000

/** What comes next: some bytes, or how it ended. */
export type Part = Uint8Array | { ended: string | null }

/** The parts that arrived in this process for an answer that somebody here reads. */
export class Hand {
  /** The number of the part that is read next. */
  next = 0
  private readonly kept = new Map<number, Part>()
  private readonly waiting = new Set<() => void>()

  constructor(
    readonly orgId: string,
    readonly relayId: string,
  ) {}

  /** Whether there is room for this part. One that was read already is one the relay did not hear about. */
  put(part: number, what: Part): boolean {
    if (part < this.next) return true
    if (part >= this.next + RELAY_LIMITS.gitPartsAhead && what instanceof Uint8Array) return false
    this.kept.set(part, what)
    this.wake()
    return true
  }

  take(): Part | null {
    const found = this.kept.get(this.next)
    if (found === undefined) return null
    this.kept.delete(this.next)
    this.passed()
    return found
  }

  /** The next one was read, here or from the database. */
  passed(): void {
    this.next++
    this.wake()
  }

  /** Until something was put or read, or `ms`, or `signal`. */
  changed(ms: number, signal: AbortSignal): Promise<void> & { cancel(): void } {
    let done!: () => void
    const promise = new Promise<void>((resolve) => {
      const timer = setTimeout(() => done(), ms)
      done = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', done)
        this.waiting.delete(done)
        resolve()
      }
      this.waiting.add(done)
      signal.addEventListener('abort', done, { once: true })
      if (signal.aborted) done()
    }) as Promise<void> & { cancel(): void }
    promise.cancel = () => done()
    return promise
  }

  private wake(): void {
    for (const one of [...this.waiting]) one()
  }
}

export interface GitStreamDeps {
  db: Db
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
  signals: RelaySignals
  now(): number
}

const roomKey = (orderId: string) => `room:${orderId}`

export class GitStreams {
  private readonly hands = new Map<string, Hand>()

  constructor(private readonly deps: GitStreamDeps) {}

  /** Before the order is written: its answer can arrive at once. */
  open(orderId: string, orgId: string, relayId: string): Hand {
    const hand = new Hand(orgId, relayId)
    this.hands.set(orderId, hand)
    return hand
  }
  close(orderId: string): void {
    this.hands.delete(orderId)
  }

  // ── from the relay ─────────────────────────────────────────────────────────

  /** `full`: whoever reads is too far behind. Throws nothing for an order that is gone: `null`. */
  async arrived(from: { orgId: string; relayId: string }, orderId: string, part: number, what: Part, signal: AbortSignal): Promise<'taken' | 'full' | null> {
    const until = performance.now() + ROOM_MS
    for (;;) {
      const left = Math.max(0, until - performance.now())
      const hand = this.hands.get(orderId)
      if (hand) {
        if (hand.orgId !== from.orgId || hand.relayId !== from.relayId) return null
        const changed = hand.changed(left, signal)
        if (hand.put(part, what)) return (changed.cancel(), 'taken')
        if (left === 0 || signal.aborted) return (changed.cancel(), 'full')
        await changed
        continue
      }
      const room = this.deps.signals.next(roomKey(orderId), Math.min(left, LOOK_MS), signal)
      try {
        const kept = await this.keep(from, orderId, part, what)
        if (kept !== 'full' || left === 0 || signal.aborted || this.deps.signals.isClosed) return kept
        await room
      } finally {
        room.cancel()
      }
    }
  }

  private keep(from: { orgId: string; relayId: string }, orderId: string, part: number, what: Part): Promise<'taken' | 'full' | null> {
    const { db, encryptForOrg, now } = this.deps
    return db.withOrg(
      from.orgId,
      async (tx) => {
        // only those before it count: the next one to be read has room whatever came earlier than it. An order lives for as long as somebody reads,
        // and stays until the part is in
        const [order] = await tx.named('relay.part_wanted')<{ before: number }>`
          select (select count(*)::int from relay_parts p where p.org_id = o.org_id and p.order_id = o.id and p.part < ${part}) as before from relay_orders o
          where o.org_id = ${tx.orgId} and o.id = ${orderId} and o.relay_id = ${from.relayId} and o.state = 'taken' and o.answer_encrypted is not null and o.expires_at > ${new Date(now())}
          for key share of o`
        if (!order) return null
        const bytes = what instanceof Uint8Array ? what : null
        if (bytes && order.before >= RELAY_LIMITS.gitPartsAhead) return 'full'
        const encrypted = bytes ? packEncrypted(await encryptForOrg(tx, { label: PART_LABEL, id: `${orderId}:${part}` }, bytes)) : null
        const failed = what instanceof Uint8Array ? null : what.ended
        await tx.named('relay.part')`insert into relay_parts (org_id, order_id, part, body_encrypted, failed) values (${tx.orgId}, ${orderId}, ${part}, ${encrypted}, ${failed}) on conflict do nothing`
        await tx.named('relay.answered')`select pg_notify(${RELAY_ANSWERS_CHANNEL}, ${orderId})`
        return 'taken'
      },
      { name: 'relay.part' },
    )
  }

  // ── to the workspace ───────────────────────────────────────────────────────

  /** The next part, once it is there. Throws a `GitRelayError` when nothing comes any more. */
  async read(hand: Hand, orderId: string, signal: AbortSignal): Promise<Part> {
    for (;;) {
      const here = hand.take()
      if (here) return here
      const put = hand.changed(LOOK_MS, signal)
      const told = this.deps.signals.next(orderId, LOOK_MS, signal)
      try {
        const kept = await this.kept(hand, orderId)
        if (kept) return kept
        await Promise.race([put, told])
        signal.throwIfAborted()
        if (this.deps.signals.isClosed) throw new GitRelayError('cut')
      } finally {
        put.cancel()
        told.cancel()
      }
    }
  }

  private async kept(hand: Hand, orderId: string): Promise<Part | null> {
    const { db, now, decryptForOrg } = this.deps
    const part = hand.next
    const found = await db.withOrg(
      hand.orgId,
      async (tx: OrgTx) => {
        const [row] = await tx.named('relay.part_read')<{ body: Uint8Array | null; failed: string | null }>`
          delete from relay_parts where org_id = ${tx.orgId} and order_id = ${orderId} and part = ${part} returning body_encrypted as body, failed`
        if (row) {
          await tx.named('relay.part_room')`select pg_notify(${RELAY_ANSWERS_CHANNEL}, ${roomKey(orderId)})`
          return row.body ? await decryptForOrg(tx, { label: PART_LABEL, id: `${orderId}:${part}` }, unpackEncrypted(new Uint8Array(row.body))) : { ended: row.failed }
        }
        // the relay does not speak of it any more, or was removed
        const [order] = await tx.named('relay.part_order')<{ takenUntil: Date | null }>`select taken_until as "takenUntil" from relay_orders where org_id = ${tx.orgId} and id = ${orderId}`
        return order?.takenUntil && order.takenUntil.getTime() >= now() ? null : 'gone'
      },
      { name: 'relay.part_read' },
    )
    // it may have come into this process meanwhile
    const here = found === null || found === 'gone' ? hand.take() : null
    if (here) return here
    if (found === 'gone') throw new GitRelayError('cut')
    if (found) hand.passed()
    return found
  }
}
