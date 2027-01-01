/**
 * The copies of platform-api share the files of the code index (WIS-1): each repository belongs to the copy whose number goes with it best (rendezvous hashing), so a file
 * lies on one disk and is open once. Whoever is asked by a person asks the others for theirs over the internal listener, all at the same time, and puts the answers
 * together. A copy that comes takes its part of the repositories, one that goes gives its part to the others, and no other repository moves.
 *
 * - A copy is there while it says so every 10 seconds (`code_index_copies`), from its first question on until nobody asked it for half an hour.
 * - One that does not answer is left out for a while, and its part is answered here: that takes as long as fetching the files, and no question fails.
 * - Who knocks shows a token that the platform's own key signed a moment ago for this purpose, as between the copies for the machines of customers (own-machines/peers.ts).
 *   The copy that is asked looks the files up itself: no key and no address of a file goes from one to the other.
 */
import { createLocalJWKSet, jwtVerify } from 'jose'
import type { Db } from '@nexgile/db'
import { z } from 'zod'
import type { PlatformConfig } from '../../../config.ts'
import { bearerToken } from '../../../http/middleware/authenticate.ts'
import type { KeyServices } from '../../../modules/keys/index.ts'
import { peerAddress, tlsOf } from '../../../modules/own-machines/peers.ts'
import type { Logger } from '../../../observability/logger.ts'
import type { CodeCopy, CopyAnswer, CopyAsk } from './copy.ts'
import { numberOf } from './threads.ts'

export const CODE_COPIES_PATH = '/internal/v1/code-index/ask'
const TYP = 'nexgile-code-index-copy+jwt'
const AUDIENCE = 'nexgile-code-index-copy'
const TOKEN_SECONDS = 60
const BEAT_MS = 10_000
const SILENT_MS = 30_000
const UNUSED_MS = 30 * 60_000
const LEFT_OUT_MS = 10_000
/** The other copy may answer so long after the time it was given. */
const ROAD_MS = 1_000
const BODY_BYTES = 256 * 1024

const Uuid = z.uuid()
const WordOptions = z.strictObject({ maxHits: z.number().int().min(1).max(50), excerpt: z.number().int().min(1).max(100).optional(), maxChars: z.number().int().min(1).max(100_000).optional() })
const Base = { orgId: Uuid, repositoryIds: z.array(Uuid).min(1).max(5_000), withinMs: z.number().int().min(0).max(120_000) }
const Text = z.string().max(4_000)
const Ask = z.discriminatedUnion('do', [
  z.strictObject({ ...Base, do: z.literal('rank'), query: Text, options: WordOptions }),
  z.strictObject({ ...Base, do: z.literal('words'), query: Text, options: WordOptions }),
  z.strictObject({ ...Base, do: z.literal('names'), text: Text, limit: z.number().int().min(1).max(200) }),
  z.strictObject({ ...Base, do: z.literal('file'), path: Text }),
  z.strictObject({ ...Base, do: z.literal('paths'), question: z.strictObject({ folder: Text.optional(), contains: Text.optional(), limit: z.number().int().min(1).max(500) }) }),
  z.strictObject({ ...Base, do: z.literal('uses'), question: z.strictObject({ symbol: Text, match: Text.optional(), column: Text.optional(), steps: z.number().int().min(1).max(10).optional() }) }),
])

interface Copy {
  id: string
  address: string
}

export interface CopiesOptions {
  config: Pick<PlatformConfig, 'internalHost' | 'internalTls' | 'ownMachines' | 'publicUrl'>
  db: Db
  keys: Pick<KeyServices, 'signWithPlatformKey' | 'signing'>
  logger: Logger
  now(): number
  copy: CodeCopy
}

/** The copy that a repository belongs to. Pure. */
export function ownerOf(copies: readonly string[], repositoryId: string): string | null {
  let best: { id: string; number: number } | null = null
  for (const id of copies) {
    const number = numberOf(`${id}:${repositoryId}`)
    if (!best || number > best.number || (number === best.number && id < best.id)) best = { id, number }
  }
  return best?.id ?? null
}

export class CodeCopies {
  readonly id = Bun.randomUUIDv7()
  private port: number | null = null
  private others: Copy[] = []
  private readonly leftOut = new Map<string, number>()
  private timer: ReturnType<typeof setInterval> | null = null
  private joined: Promise<void> | null = null
  private usedAt = 0
  private tidiedAt = 0

  constructor(private readonly o: CopiesOptions) {}

  /** The internal listener runs: from the next question on the others can ask here. */
  serve(port: number): void {
    this.port = port
  }

  async ask<A extends CopyAsk>(ask: A): Promise<CopyAnswer<A['do']>> {
    this.usedAt = Date.now()
    await this.join()
    const until = Date.now() + ask.withinMs
    const others = this.others.filter(({ id }) => (this.leftOut.get(id) ?? 0) < Date.now())
    const parts = new Map<string, string[]>()
    for (const repositoryId of ask.repositoryIds) {
      const owner = ownerOf([this.id, ...others.map(({ id }) => id)], repositoryId)!
      parts.set(owner, [...(parts.get(owner) ?? []), repositoryId])
    }
    const answers = await Promise.all([...parts].map(async ([owner, repositoryIds]): Promise<CopyAnswer> => {
      const part = { ...ask, repositoryIds }
      const other = others.find(({ id }) => id === owner)
      const said = other && (await this.askOther(other, part))
      return said ?? this.o.copy.answer({ ...part, withinMs: Math.max(0, until - Date.now()) })
    }))
    return new Map(answers.flatMap((answer) => [...answer])) as CopyAnswer<A['do']>
  }

  /** Files of repositories that are not searched any more go from the disk; answers how many. */
  tidy(): Promise<number> {
    return this.o.copy.tidy()
  }

  /** The other copies that are asked now. */
  get known(): number {
    return this.others.length
  }

  async close(): Promise<void> {
    const wasIn = this.timer !== null
    this.leave()
    this.o.copy.close()
    if (wasIn) await this.o.db.system('code_index.hosted', (tx) => tx.named('hosted_code.copy_gone')`delete from code_index_copies where id = ${this.id}`, { name: 'hosted_code.copy_gone' }).catch(() => undefined)
  }

  // ---- being asked ----

  async answer(request: Request): Promise<Response> {
    if (request.method !== 'POST' || !(await this.mayEnter(request))) return new Response(null, { status: request.method === 'POST' ? 401 : 405 })
    const text = await request.text()
    const read = text.length <= BODY_BYTES ? Ask.safeParse(jsonOf(text)) : null
    if (!read?.success) return new Response(null, { status: 400 })
    return Response.json([...(await this.o.copy.answer(read.data))], { headers: { 'cache-control': 'no-store' } })
  }

  private async mayEnter(request: Request): Promise<boolean> {
    const token = bearerToken(request.headers.get('authorization'))
    if (!token || token.length > 2_048) return false
    try {
      await jwtVerify(token, createLocalJWKSet(await this.o.keys.signing.jwks()), {
        issuer: this.o.config.publicUrl, audience: AUDIENCE, typ: TYP, algorithms: ['EdDSA'], currentDate: new Date(this.o.now()), clockTolerance: 5,
      })
      return true
    } catch {
      return false
    }
  }

  // ---- asking ----

  private async askOther(other: Copy, ask: CopyAsk): Promise<CopyAnswer | null> {
    const { config, keys, logger } = this.o
    try {
      const iat = Math.floor(this.o.now() / 1000)
      const token = await keys.signWithPlatformKey({ iss: config.publicUrl, aud: AUDIENCE, iat, exp: iat + TOKEN_SECONDS }, { typ: TYP, maxLifetimeSeconds: TOKEN_SECONDS })
      const tls = config.internalTls && other.address.startsWith('https:') ? tlsOf(config.internalTls.certFile) : undefined
      const response = await fetch(`${other.address}${CODE_COPIES_PATH}`, {
        method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(ask), redirect: 'error', signal: AbortSignal.timeout(ask.withinMs + ROAD_MS),
        // Another copy of this service is in this network: no proxy stands between
        proxy: '', ...(tls ? { tls } : {}),
      } as RequestInit)
      if (!response.ok) throw new Error(`answered ${response.status}`)
      const said = new Map((await response.json()) as Array<[string, never]>)
      return new Map(ask.repositoryIds.map((id) => [id, said.get(id) ?? { problem: 'not_available' as const }]))
    } catch (error) {
      this.leftOut.set(other.id, Date.now() + LEFT_OUT_MS)
      logger.warn('Another copy of the service does not answer for its code indexes', { event: 'hosted_code.copy_silent', copy: other.id, detail: error instanceof Error ? error.name : 'error' })
      return null
    }
  }

  // ---- who is there ----

  private join(): Promise<void> {
    if (this.port === null) return Promise.resolve()
    return (this.joined ??= this.beat().then(() => {
      this.timer = setInterval(() => void this.beat(), BEAT_MS)
      this.timer.unref?.()
    }))
  }

  private leave(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.joined = null
    this.others = []
  }

  private async beat(): Promise<void> {
    const at = new Date(this.o.now())
    try {
      if (Date.now() - this.usedAt > UNUSED_MS) return await this.close()
      const address = peerAddress(this.o.config, this.port!).replace(/^ws/, 'http')
      const rows = await this.o.db.system(
        'code_index.hosted',
        async (tx) => {
          await tx.named('hosted_code.copy_here')`insert into code_index_copies (id, address, seen_at) values (${this.id}, ${address}, ${at}) on conflict (id) do update set address = excluded.address, seen_at = excluded.seen_at`
          await tx.named('hosted_code.copies_old')`delete from code_index_copies where seen_at < ${new Date(at.getTime() - 100 * SILENT_MS)}`
          return tx.named('hosted_code.copies')<Copy>`select id, address from code_index_copies where id <> ${this.id} and seen_at > ${new Date(at.getTime() - SILENT_MS)} order by id`
        },
        { name: 'hosted_code.copies' },
      )
      this.others = [...rows]
      if (Date.now() - this.tidiedAt > UNUSED_MS / 3) {
        this.tidiedAt = Date.now()
        await this.tidy()
      }
    } catch (error) {
      // The database is away for a moment: whoever was there is asked, and is left out when it does not answer
      this.o.logger.warn('The copies of the service for the code index could not be read', { event: 'hosted_code.copies_failed', detail: error instanceof Error ? error.name : 'error' })
    }
  }
}

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
