/**
 * RPO-9 (#983): orders for Git servers, and for the Jiras and the spaces to publish to of the network. Somebody waits for each of them at this moment: Git in a workspace, or a person who opens a merge
 * request. So they are worked on beside the orders for documents, and what cannot be sent for two minutes is given up.
 *
 * - **What is sent along** is fetched to the end before the server is called: a push that broke off on the way to here never reached it.
 *   A long one lies in a file meanwhile.
 * - **An answer** goes along with the order's answer when it is short. A longer one goes in parts of at most `gitPartBytes`, some at a time,
 *   as the server sends it, so a clone of any size takes no more than a few parts of memory here.
 * - **Nobody waits any more** (404 of a part): the request to the server ends.
 */
import { createHash } from 'node:crypto'
import { open, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { RELAY_LIMITS, type RelayAnswerBody, type RelayGitHost, type RelayOrder, type RelayTracker } from '@nexgile/platform-client/schemas/relay'
import type { Identity } from '../identity.ts'
import type { JiraServer } from '../jira/server.ts'
import { errorWords, type Log } from '../log.ts'
import type { SpaceServer } from '../publish/server.ts'
import { Refused, type Server } from '../server.ts'
import { failureOf, GitFailure } from './failure.ts'
import type { GitAnswer, GitServer } from './server.ts'

export interface GitWorkServer extends Pick<RelayGitHost, 'ref'> {
  told: GitServer['told']
  /** Null: the relay's file does not list its host. */
  server: GitServer | null
}

/** The same of a Jira, or of a space that is published to. */
export interface TrackerWorkServer<S extends JiraServer | SpaceServer = JiraServer | SpaceServer> extends Pick<RelayTracker, 'ref'> {
  told: S['told']
  server: S | null
}

export interface GitWorkDeps {
  server: Server
  servers: readonly GitWorkServer[]
  trackers?: readonly TrackerWorkServer[]
  temp: string
  log: Log
  /** Sends again what Nexgile did not hear, for so long. */
  send(once: () => Promise<void>, forMs: number): Promise<void>
}

type AnyGitOrder = Extract<RelayOrder, { do: 'git' | 'git_repositories' }>

const SEND_FOR_MS = 2 * 60_000
/** Bytes that came wait this long for more of them, unless a part is on its way. */
const GATHER_MS = 200
/** The server says nothing for so long in the middle of an answer. */
const SILENCE_MS = 4 * 60_000
const LIST_MS = 110_000

/** Nobody waits for the order any more. */
class NobodyWaits extends Error {
  override readonly name = 'NobodyWaits'
}

export class GitWork {
  private readonly byRef: ReadonlyMap<string, GitWorkServer | TrackerWorkServer>
  private readonly problems = new Map<string, string | null>()

  constructor(private readonly deps: GitWorkDeps) {
    this.byRef = new Map([...deps.servers, ...(deps.trackers ?? [])].map((s) => [s.ref, s]))
  }

  get hasServers(): boolean {
    return this.byRef.size > 0
  }

  private problemOf({ ref, server }: GitWorkServer | TrackerWorkServer): string | null {
    return server ? (this.problems.get(ref) ?? null) : 'host_not_listed'
  }

  told(): RelayGitHost[] {
    return this.deps.servers.map((one) => ({ ...one.told, problem: this.problemOf(one) }))
  }
  toldOfTrackers(): RelayTracker[] {
    return (this.deps.trackers ?? []).map((one) => ({ ...one.told, problem: this.problemOf(one) }))
  }

  /** Looks at each server. Throws nothing. */
  async check(signal: AbortSignal): Promise<void> {
    await Promise.all([...this.byRef.values()].map(async ({ ref, server }) => {
      if (!server) return
      const problem = await server.check(signal).catch(() => 'unreachable')
      if (!this.problems.has(ref) || this.problems.get(ref) !== problem) this.deps.log[problem ? 'warn' : 'info']('git.checked', { source: ref, problem })
      this.problems.set(ref, problem)
    }))
  }

  /** Does an order, and says what came of it. True: its server should be looked at again. */
  async work(me: Identity, order: AnyGitOrder, stopping: AbortSignal): Promise<boolean> {
    const { log } = this.deps
    const began = Date.now()
    const ends = new AbortController()
    const signal = AbortSignal.any([stopping, ends.signal])
    const sent = { bytes: 0 }
    let failure: GitFailure | null = null
    try {
      if (order.do === 'git_repositories') await this.answer(me, order.id, { repositories: await this.gitServerOf(order.source).repositories(AbortSignal.any([signal, AbortSignal.timeout(LIST_MS)])) })
      else await this.withBody(me, order, signal, async (body) => this.passOn(me, order.id, await this.serverOf(order.source).request(order, body, signal), signal, sent))
    } catch (err) {
      if (err instanceof NobodyWaits) {
        log.info('git.left', { order: order.id, source: order.source, bytes: sent.bytes, ms: Date.now() - began })
        return false
      }
      failure = failureOf(err)
      if (!failure) log.warn('order.error', { order: order.id, do: order.do, source: order.source, ...errorWords(err) })
      failure ??= new GitFailure('cut')
      await this.answer(me, order.id, { failed: failure.word }).catch((again: unknown) => log.warn('order.failed', { order: order.id, ...errorWords(again) }))
    } finally {
      // the server's answer ends, however far it was read
      ends.abort()
    }
    // the path of a repository is in no line of the log
    log[failure ? 'warn' : 'info']('order.done', { order: order.id, do: order.do, source: order.source, failed: failure?.word ?? null, ...(failure?.why ? { why: failure.why } : {}), bytes: sent.bytes, ms: Date.now() - began })
    return failure !== null && ['unreachable', 'address_unknown', 'credential_refused'].includes(failure.word)
  }

  private gitServerOf(ref: string): GitServer {
    const server = this.serverOf(ref)
    if (!('repositories' in server)) throw new GitFailure('source_not_listed')
    return server
  }

  private serverOf(ref: string): GitServer | JiraServer | SpaceServer {
    const found = this.byRef.get(ref)
    if (!found) throw new GitFailure('source_not_listed')
    if (!found.server) throw new GitFailure('host_not_listed')
    return found.server
  }

  private async answer(me: Identity, orderId: string, body: RelayAnswerBody): Promise<void> {
    await this.heard(() => this.deps.server.answer(me, orderId, body))
  }

  /** Until Nexgile heard it; `NobodyWaits` when it says so. */
  private async heard(once: () => Promise<void>): Promise<void> {
    let gone = false
    await this.deps.send(async () => {
      try {
        await once()
      } catch (err) {
        if (!(err instanceof Refused) || err.status !== 404) throw err
        gone = true
      }
    }, SEND_FOR_MS)
    if (gone) throw new NobodyWaits()
  }

  // ── what is sent along ─────────────────────────────────────────────────────

  private async withBody(me: Identity, order: Extract<AnyGitOrder, { do: 'git' }>, signal: AbortSignal, use: (body: Uint8Array | Blob | null) => Promise<void>): Promise<void> {
    if (order.body === null) return use(null)
    if ('inline' in order.body) return use(Buffer.from(order.body.inline, 'base64'))
    const { bytes } = order.body
    // a file that does not allow it is not fetched for
    this.serverOf(order.source)
    const path = join(this.deps.temp, order.id)
    try {
      await this.heard(async () => {
        const file = await open(path, 'w', 0o600)
        let size = 0
        try {
          for await (const chunk of await this.deps.server.gitBody(me, order.id, signal)) {
            size += chunk.byteLength
            if (size > bytes) break
            await file.appendFile(chunk)
          }
        } finally {
          await file.close()
        }
        if (size !== bytes) throw new Error('What a request sends along did not come whole.')
      })
      await use(Bun.file(path))
    } finally {
      await rm(path, { force: true })
    }
  }

  // ── the answer ─────────────────────────────────────────────────────────────

  private async passOn(me: Identity, orderId: string, answer: GitAnswer, signal: AbortSignal, sent: { bytes: number }): Promise<void> {
    const { status, headers, search, maxBytes } = answer
    const reader = answer.body.getReader()
    let came = 0
    const next = async (): Promise<Uint8Array | null> => {
      const { done, value } = await withinSilence(reader.read(), signal)
      if (done) return null
      came += value.byteLength
      if (maxBytes !== null && came > maxBytes) throw new GitFailure('too_long')
      return search.pass(value)
    }
    const kept: Uint8Array[] = []
    let size = 0
    while (size <= RELAY_LIMITS.gitInlineBytes) {
      const chunk = await next()
      if (chunk === null) {
        kept.push(search.rest())
        const whole = Buffer.concat(kept)
        if (whole.byteLength > RELAY_LIMITS.gitInlineBytes) break
        sent.bytes = whole.byteLength
        return this.answer(me, orderId, { git: { status, headers, body: whole.toString('base64') } })
      }
      kept.push(chunk)
      size += chunk.byteLength
    }
    await this.answer(me, orderId, { git: { status, headers, body: null } })
    await this.inParts(me, orderId, kept, next, () => search.rest(), signal, sent)
  }

  private async inParts(me: Identity, orderId: string, first: Uint8Array[], next: () => Promise<Uint8Array | null>, rest: () => Uint8Array, signal: AbortSignal, sent: { bytes: number }): Promise<void> {
    const { server } = this.deps
    const onTheWay = new Set<Promise<void>>()
    let parts = 0
    let lost: { err: unknown } | null = null
    let gathered = first
    let size = gathered.reduce((n, chunk) => n + chunk.byteLength, 0)
    const put = async (part: number, bytes: Uint8Array) => {
      // whoever reads is behind: again, for as long as it takes. A 404 says when nobody reads any more
      for (let state = 'full'; state === 'full'; ) await this.heard(async () => void (state = await server.gitPart(me, orderId, part, bytes, signal)))
    }
    const flush = () => {
      const all = Buffer.concat(gathered)
      const bytes = all.subarray(0, RELAY_LIMITS.gitPartBytes)
      gathered = bytes.byteLength < all.byteLength ? [all.subarray(bytes.byteLength)] : []
      size = all.byteLength - bytes.byteLength
      sent.bytes += bytes.byteLength
      const one = put(parts++, bytes).catch((err: unknown) => void (lost ??= { err })).finally(() => onTheWay.delete(one))
      onTheWay.add(one)
    }
    let failed: string | null = null
    let reading: Promise<Uint8Array | null> | null = null
    try {
      for (;;) {
        if (lost) break
        if (onTheWay.size >= RELAY_LIMITS.gitPartsAhead) {
          await Promise.race(onTheWay)
          continue
        }
        if (size >= RELAY_LIMITS.gitPartBytes) {
          flush()
          continue
        }
        reading ??= next()
        // a failure is looked at where it is awaited
        reading.catch(() => undefined)
        const read = await Promise.race<Uint8Array | null | void>([reading, ...onTheWay, ...(size > 0 && onTheWay.size === 0 ? [sleep(GATHER_MS)] : [])])
        if (read === undefined) {
          if (size > 0 && onTheWay.size === 0 && !lost) flush()
          continue
        }
        reading = null
        if (read === null) break
        gathered.push(read)
        size += read.byteLength
      }
      if (!lost) {
        gathered.push(rest())
        size = gathered.reduce((n, chunk) => n + chunk.byteLength, 0)
      }
    } catch (err) {
      if (signal.aborted) throw err
      // what came before this is sent; then the reader hears that it is not the whole
      failed = failureOf(err)?.word ?? 'cut'
      this.deps.log.warn('git.cut', { order: orderId, bytes: sent.bytes, ...(failureOf(err)?.why ? { why: failureOf(err)!.why } : errorWords(err)) })
    }
    while (size > 0 && !lost) {
      if (onTheWay.size >= RELAY_LIMITS.gitPartsAhead) await Promise.race(onTheWay)
      else flush()
    }
    await Promise.all(onTheWay)
    if (lost) throw (lost as { err: unknown }).err
    await this.heard(() => server.gitEnd(me, orderId, { parts, failed }))
  }
}

/** The next bytes, or a failure when the server says nothing for a long time. */
async function withinSilence<T>(read: Promise<T>, signal: AbortSignal): Promise<T> {
  const over = new AbortController()
  try {
    return await Promise.race([
      read,
      sleep(SILENCE_MS, undefined, { signal: AbortSignal.any([signal, over.signal]) }).then(
        () => { throw new GitFailure('cut', 'silent') },
        () => { signal.throwIfAborted(); return read },
      ),
    ])
  } finally {
    over.abort()
  }
}
