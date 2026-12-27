/**
 * RPO-9 (#983): requests to a Git server inside a customer's network, through the relay that runs there (docs/adr/0032-git-through-the-relay.md).
 * A request is an order like those for documents (service.ts), with three differences:
 *
 * - **Somebody waits at this moment**: Git in a workspace, or a person who opens a merge request. A relay that is away is said at once,
 *   with since when, and so is one whose places are all taken.
 * - **It is not done twice.** An order that writes (`git_write`: a push, a comment) goes to the relay once. When it gets lost after that,
 *   whoever asked hears that it was cut. One that only reads is given again, until its answer began.
 * - **What is sent along and what comes back can be long.** Up to `gitInlineBytes` it goes with the order and the answer. A longer push lies
 *   in object storage until the relay fetched it; a longer answer comes in parts, straight through (git-stream.ts).
 *
 * The credential is in the relay's file: no order and no answer has it, and a request that brings one of its own is sent without it.
 *
 * **A Jira that the relay names** is asked the same way (`tracker`; tracker.ts says what). It belongs to the relays for documents, so
 * the switch of Git does not count for it.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { RELAY_GIT_HEADERS, RELAY_LIMITS, RelayAnswerBody, RelayOrder, type RelayRepositories } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import type { ObjectsService } from '../modules/storage/objects-service.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../notifications/email-data.ts'
import type { Logger } from '../observability/logger.ts'
import type { GitAnswer, GitAsk, TrackerRelayPort } from './asked.ts'
import { GitRelayError, problemOfFailure } from './git-errors.ts'
import type { GitStreams, Hand } from './git-stream.ts'
import { ANSWER_LABEL, ORDER_LABEL, ORDER_LIVES_MS, TRIES } from './order-rules.ts'
import { RELAY_ORDERS_CHANNEL, type RelaySignals } from './signals.ts'
import { isSilent, relayOfConnection, type RelayRow } from './store.ts'
import { isServed, standingOf } from './versions.ts'

export const GIT_RELAY_FLAG = 'cloud.git_relay'

const LOOK_MS = 1_000
/** An order that is not taken for this long: every place of the relay is taken, or it said nothing meanwhile, and one that works asks at least every `waitMs`. */
const BUSY_MS = 45_000
/** While somebody reads a long answer, its order lives for this much longer, and is told so this often. */
const READING_MS = 2 * 60_000
const READING_BEAT_MS = 30_000

/** What the rest of platform-api needs of it. */
export interface GitRelayPort {
  enabled(orgId: string): boolean
  request(orgId: string, connectionId: string | null, source: string, ask: GitAsk, opts: { signal: AbortSignal }): Promise<GitAnswer>
  repositories(orgId: string, connectionId: string | null, source: string, opts: { signal: AbortSignal }): Promise<RelayRepositories>
}

export interface GitRelayDeps {
  db: Db
  logger: Logger
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
  objects(): Pick<ObjectsService, 'putFromServer' | 'delete'>
  now(): number
  signals: RelaySignals
  streams: GitStreams
  enabled(orgId: string): boolean
  /** The same for a Jira. */
  trackersEnabled(orgId: string): boolean
  count?(kind: string, result: string, seconds: number): void
}

/** The headers that go to a Git server, or that come from one: no other is passed on. */
export function passedHeaders(direction: keyof typeof RELAY_GIT_HEADERS, headers: Headers | Readonly<Record<string, string>>): Record<string, string> {
  const from = headers instanceof Headers ? headers : new Headers(headers)
  return Object.fromEntries(RELAY_GIT_HEADERS[direction].flatMap((name) => {
    const value = from.get(name)
    return value === null || value.length > 8000 ? [] : [[name, value]]
  }))
}

/** The bytes when there are at most `max` of them, or all of them as a stream. */
export async function startOf(body: ReadableStream<Uint8Array>, max: number): Promise<Uint8Array | ReadableStream<Uint8Array>> {
  const reader = body.getReader()
  const read: Uint8Array[] = []
  for (let size = 0; size <= max; ) {
    const { done, value } = await reader.read()
    if (done) return new Uint8Array(Buffer.concat(read))
    read.push(value)
    size += value.byteLength
  }
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const first = read.shift()
      if (first) return controller.enqueue(first)
      const { done, value } = await reader.read()
      if (done) controller.close()
      else controller.enqueue(value)
    },
    cancel: (reason) => reader.cancel(reason),
  })
}

type GitOrder = Extract<RelayOrder, { do: 'git' | 'git_repositories' }>
type Failed = Extract<RelayAnswerBody, { failed: string }>
interface Asked {
  id: string
  orgId: string
  connectionId: string
  writes: boolean
}

export class GitRelay implements GitRelayPort, TrackerRelayPort {
  constructor(private readonly deps: GitRelayDeps) {}

  enabled(orgId: string): boolean {
    return this.deps.enabled(orgId)
  }

  async request(orgId: string, connectionId: string | null, source: string, ask: GitAsk, { signal }: { signal: AbortSignal }): Promise<GitAnswer> {
    return this.passOn(orgId, await this.answering(orgId, connectionId, source, 'gitHosts'), source, ask, ask.writes ? 'git_write' : 'git', signal)
  }

  async tracker(orgId: string, connectionId: string | null, source: string, ask: GitAsk, { signal }: { signal: AbortSignal }): Promise<GitAnswer> {
    return this.passOn(orgId, await this.answering(orgId, connectionId, source, 'trackers'), source, ask, ask.writes ? 'tracker_write' : 'tracker', signal)
  }

  private async passOn(orgId: string, relay: RelayRow, source: string, ask: GitAsk, counts: string, signal: AbortSignal): Promise<GitAnswer> {
    const body = ask.body instanceof ReadableStream ? await startOf(ask.body, RELAY_LIMITS.gitInlineBytes) : ask.body
    const short = body instanceof Uint8Array && body.byteLength <= RELAY_LIMITS.gitInlineBytes ? body : null
    const id = Bun.randomUUIDv7()
    const long = short === null && body !== null ? await this.keepBody(orgId, id, body) : null
    const sent = short ? (short.byteLength > 0 ? { inline: Buffer.from(short).toString('base64') } : null) : long ? { bytes: long.bytes } : null
    const order: GitOrder = { do: 'git', id, source, method: ask.method, path: ask.path, headers: passedHeaders('request', ask.headers), body: sent }
    const asked: Asked = { id, orgId, connectionId: relay.connectionId, writes: ask.writes }
    return this.counted(counts, () => this.placed<GitAnswer>(asked, relay, order, long?.id ?? null, signal, async (hand) => {
      const answer = await this.answerOf(asked, signal)
      if ('failed' in answer) throw problemOfFailure(answer.failed)
      if (!('git' in answer)) throw new GitRelayError('wrong_answer')
      const { status, headers, body: whole } = answer.git
      if (status >= 300 && status < 400 && status !== 304) throw new GitRelayError('sent_on')
      const told = passedHeaders('answer', headers)
      if (whole !== null) return { answer: { status, headers: told, body: new Uint8Array(Buffer.from(whole, 'base64')) }, isOver: true }
      return { answer: { status, headers: told, body: this.streamOf(asked, hand, signal) }, isOver: false }
    }))
  }

  async repositories(orgId: string, connectionId: string | null, source: string, { signal }: { signal: AbortSignal }): Promise<RelayRepositories> {
    const relay = await this.answering(orgId, connectionId, source, 'gitHosts')
    const id = Bun.randomUUIDv7()
    const asked: Asked = { id, orgId, connectionId: relay.connectionId, writes: false }
    return this.counted('git_repositories', () => this.placed(asked, relay, { do: 'git_repositories', id, source }, null, signal, async () => {
      const answer = await this.answerOf(asked, signal)
      if ('failed' in answer) throw problemOfFailure(answer.failed)
      if (!('repositories' in answer)) throw new GitRelayError('wrong_answer')
      return { answer: answer.repositories, isOver: true }
    }))
  }

  private async counted<T>(kind: string, once: () => Promise<T>): Promise<T> {
    const began = performance.now()
    let result = 'ok'
    try {
      return await once()
    } catch (err) {
      result = err instanceof GitRelayError ? err.problem : 'failed'
      throw err
    } finally {
      this.deps.count?.(kind, result, (performance.now() - began) / 1000)
    }
  }

  // ── the relay ──────────────────────────────────────────────────────────────

  /** The relay, which asks for work now and names this server, or this Jira. */
  private async answering(orgId: string, connectionId: string | null, source: string, of: 'gitHosts' | 'trackers'): Promise<RelayRow> {
    if (!(of === 'gitHosts' ? this.deps.enabled(orgId) : this.deps.trackersEnabled(orgId))) throw new GitRelayError('turned_off')
    const relay = connectionId ? await this.deps.db.withOrg(orgId, (tx) => relayOfConnection(tx, connectionId), { name: 'relay.git_relay' }) : null
    const answering = this.requireAnswering(relay)
    if (!answering[of].some((h) => h.ref === source)) throw new GitRelayError('source_not_listed')
    return answering
  }

  private requireAnswering(relay: RelayRow | null): RelayRow {
    if (!relay?.publicKey) throw new GitRelayError('relay_missing')
    if (relay.version && !isServed(standingOf(relay.version), this.deps.now())) throw new GitRelayError('relay_missing')
    if (isSilent(relay, this.deps.now())) throw new GitRelayError('relay_away', relay.lastSeenAt ?? relay.pairedAt)
    return relay
  }

  // ── the order ──────────────────────────────────────────────────────────────

  /** A long push, until the relay fetched it. */
  private async keepBody(orgId: string, orderId: string, body: Uint8Array | ReadableStream<Uint8Array>): Promise<{ id: string; bytes: number }> {
    try {
      const object = await this.deps.objects().putFromServer({ orgId, class: 'relay_file', fileName: 'body', contentType: 'application/octet-stream', body, createdBy: null, ownerRef: `relay_order:${orderId}` })
      return { id: object.id, bytes: object.sizeBytes }
    } catch (err) {
      throw err instanceof ApiError && err.code === 'payload_too_large' ? new GitRelayError('too_long') : err
    }
  }

  /** Writes the order down, and takes it away once `use` has what it asked for, unless its answer is still being read. */
  private async placed<T>(asked: Asked, relay: RelayRow, order: GitOrder, bodyObject: string | null, signal: AbortSignal, use: (hand: Hand) => Promise<{ answer: T; isOver: boolean }>): Promise<T> {
    const { db, now, encryptForOrg, streams } = this.deps
    const { id, orgId } = asked
    const hand = streams.open(id, orgId, relay.id)
    let isOver = true
    try {
      signal.throwIfAborted()
      await db.withOrg(
        orgId,
        async (tx) => {
          const encrypted = packEncrypted(await encryptForOrg(tx, { label: ORDER_LABEL, id }, JSON.stringify(RelayOrder.parse(order))))
          const kind = asked.writes ? 'git_write' : order.do
          await tx.named('relay.git_order')`
            insert into relay_orders (id, org_id, relay_id, kind, order_encrypted, body_object_id, expires_at, created_at)
            values (${id}, ${tx.orgId}, ${relay.id}, ${kind}, ${encrypted}, ${bodyObject}, ${new Date(now() + ORDER_LIVES_MS)}, ${new Date(now())})`
          await tx.named('relay.ordered')`select pg_notify(${RELAY_ORDERS_CHANNEL}, ${relay.id})`
        },
        { name: 'relay.git_order' },
      )
      const used = await use(hand)
      isOver = used.isOver
      return used.answer
    } finally {
      if (isOver) await this.over(asked, bodyObject)
    }
  }

  /** Nobody waits for it any more: the relay hears that with the next thing it says about it. */
  private async over({ id, orgId }: Asked, bodyObject: string | null = null): Promise<void> {
    const { db, logger, streams } = this.deps
    streams.close(id)
    await db
      .withOrg(
        orgId,
        async (tx) => {
          const [row] = await tx.named('relay.git_order_over')<{ body: string | null }>`delete from relay_orders where org_id = ${tx.orgId} and id = ${id} returning body_object_id as body`
          for (const object of new Set([bodyObject, row?.body])) if (object) await this.deps.objects().delete(tx, orgId, object)
        },
        { name: 'relay.git_order_over' },
      )
      // it goes by itself after a while (relay/jobs.ts)
      .catch((err: unknown) => logger.warn('An order of a relay could not be taken away', { event: 'relay.order_left', org_id: orgId, order_id: id, err }))
  }

  /** What the relay says of it: the whole answer, or how a long one begins. */
  private async answerOf(asked: Asked, signal: AbortSignal): Promise<Failed | Exclude<RelayAnswerBody, Failed>> {
    const { db, signals } = this.deps
    for (;;) {
      const woken = signals.next(asked.id, LOOK_MS, signal)
      try {
        const answer = await db.withOrg(asked.orgId, (tx) => this.look(tx, asked), { name: 'relay.git_look' })
        if (answer) return answer
        await woken
        signal.throwIfAborted()
        if (signals.isClosed) throw new GitRelayError('cut')
      } finally {
        woken.cancel()
      }
    }
  }

  private async look(tx: OrgTx, { id, connectionId, writes }: Asked): Promise<RelayAnswerBody | null> {
    const now = this.deps.now()
    const [row] = await tx.named('relay.git_look')<{ state: string; tries: number; takenUntil: Date | null; createdAt: Date; answer: Uint8Array | null }>`
      select state, tries, taken_until as "takenUntil", created_at as "createdAt", answer_encrypted as answer from relay_orders where org_id = ${tx.orgId} and id = ${id}`
    // the connection, and its relay and orders with it, was removed meanwhile
    if (!row) throw new GitRelayError('relay_missing')
    if (row.answer) return RelayAnswerBody.parse(JSON.parse(new TextDecoder().decode(await this.deps.decryptForOrg(tx, { label: ANSWER_LABEL, id }, unpackEncrypted(new Uint8Array(row.answer))))))
    if (row.state === 'taken') {
      const isLost = row.takenUntil !== null && row.takenUntil.getTime() < now
      if (isLost && (writes || row.tries >= TRIES)) throw new GitRelayError('cut')
      if (!isLost) return null
    }
    const { lastSeenAt } = this.requireAnswering(await relayOfConnection(tx, connectionId))
    if (row.state === 'waiting' && row.createdAt.getTime() < now - BUSY_MS) throw lastSeenAt && lastSeenAt >= row.createdAt ? new GitRelayError('busy') : new GitRelayError('relay_away', lastSeenAt)
    return null
  }

  // ── a long answer ──────────────────────────────────────────────────────────

  private streamOf(asked: Asked, hand: Hand, signal: AbortSignal): ReadableStream<Uint8Array> {
    const { db, logger, now, streams } = this.deps
    const ends = new AbortController()
    const reading = AbortSignal.any([signal, ends.signal])
    // whoever reads may be slow; a process that ended does not say this any more, and the relay hears that nobody waits
    const beat = setInterval(() => {
      db.withOrg(asked.orgId, (tx) => tx.named('relay.git_reading')`update relay_orders set expires_at = ${new Date(now() + READING_MS)} where org_id = ${tx.orgId} and id = ${asked.id}`, { name: 'relay.git_reading' })
        .catch((err: unknown) => logger.warn('An answer that is being read could not be kept', { event: 'relay.git_reading_failed', org_id: asked.orgId, order_id: asked.id, err }))
    }, READING_BEAT_MS)
    let isOver = false
    const over = async () => {
      if (isOver) return
      isOver = true
      clearInterval(beat)
      ends.abort()
      await this.over(asked)
    }
    return new ReadableStream<Uint8Array>(
      {
        pull: async (controller) => {
          try {
            const part = await streams.read(hand, asked.id, reading)
            if (part instanceof Uint8Array) return controller.enqueue(part)
            await over()
            if (part.ended === null) controller.close()
            else controller.error(problemOfFailure(part.ended))
          } catch (err) {
            await over()
            controller.error(err instanceof GitRelayError ? err : new GitRelayError('cut'))
          }
        },
        cancel: over,
      },
      { highWaterMark: 0 },
    )
  }
}
