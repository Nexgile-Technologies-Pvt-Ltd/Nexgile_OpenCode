/**
 * The way in for the programs that measure from outside (RDY-8; `infra/hosted/measure`): below `/api/studio-hosted/places`, each with the key of its place. A key opens the list of the addresses to measure, takes what was
 * measured, and asks a Runtime for its small run (`../real/door.ts`). It opens nothing else. No name of an organisation leaves this way.
 */
import { timingSafeEqual } from 'node:crypto'
import type { Db } from '@nexgile/db'
import { z } from 'zod'
import type { RateLimitStore } from '../../../http/middleware/rate-limit.ts'
import type { Logger } from '../../../observability/logger.ts'
import { addressIn, type HostedConfig, regionOf } from '../real/settings.ts'
import { floor, MINUTE } from './rule.ts'
import { settle, type WatchEnv } from './settle.ts'
import { keyHashOf, type MeasuringPlace, type WatchConfig } from './settings.ts'
import { networkOf } from '../../../http/middleware/client-ip.ts'

export const PLACES_PATH = '/api/studio-hosted/places'
/** Of one address of the net: keys that open nothing. */
export const PLACES_WRONG_KEYS = { limit: 60, windowSeconds: 60 }
const MOST_BYTES = 4 * 1024 * 1024
/** Runtimes that are worked out at once. */
const AT_ONCE = 8
/** So many minutes in one report about a Runtime: a day. A place that was cut off sends one after the other. */
export const MOST_MINUTES = 1_440

export const PlaceReport = z.strictObject({
  runtimes: z
    .array(
      z
        .strictObject({ id: z.uuid(), from: z.iso.datetime(), looks: z.string().regex(/^[unphcx.]+$/).max(MOST_MINUTES), ms: z.array(z.number().int().min(0).max(600_000)).max(MOST_MINUTES) })
        .refine(({ looks, ms }) => looks.length === ms.length, 'has as many letters as times')
        .refine(({ from }) => Date.parse(from) % MINUTE === 0, 'begins at a full minute'),
    )
    .max(1_000),
})
export type PlaceReport = z.infer<typeof PlaceReport>
export interface PlaceList {
  place: string
  /** What time it is here: a place whose clock is wrong stops, and says so. */
  at: string
  runtimes: Array<{ id: string; address: string }>
}

/** The place whose key it is. */
export function placeOf({ places }: Pick<WatchConfig, 'places'>, authorization: string | null): MeasuringPlace | null {
  const [, key] = /^Bearer ([\w-]{32,200})$/.exec(authorization ?? '') ?? []
  if (key === undefined) return null
  const hash = Buffer.from(keyHashOf(key), 'hex')
  return places.find(({ keyHash }) => timingSafeEqual(Buffer.from(keyHash, 'hex'), hash)) ?? null
}

export interface HostedPlacesOf extends Omit<WatchEnv, 'config'> {
  db: Db
  config: Pick<HostedConfig, 'regions' | 'watch'>
  limits: Pick<RateLimitStore, 'hit'>
  logger: Logger
}

export class HostedPlaces {
  constructor(private readonly o: HostedPlacesOf) {}

  /** Null: this request is for somebody else. */
  answer(request: Request, clientIp: string): Promise<Response> | null {
    const { pathname } = new URL(request.url)
    return pathname === PLACES_PATH || pathname.startsWith(`${PLACES_PATH}/`) ? this.of(request, pathname.slice(PLACES_PATH.length), clientIp) : null
  }

  private async of(request: Request, path: string, clientIp: string): Promise<Response> {
    const headers = { 'cache-control': 'no-store' }
    const say = (status: number, message: string) => Response.json({ error: { message } }, { status, headers })
    const place = placeOf(this.o.config.watch, request.headers.get('authorization'))
    if (!place) {
      const { allowed } = await this.o.limits.hit(`hosted-place:${networkOf(clientIp)}`, PLACES_WRONG_KEYS.limit, PLACES_WRONG_KEYS.windowSeconds).catch(() => ({ allowed: true }))
      return new Response(null, { status: allowed ? 401 : 429, headers })
    }
    if (path === '/list') return request.method === 'GET' ? Response.json(await this.list(place), { headers }) : new Response(null, { status: 405, headers: { ...headers, allow: 'GET' } })
    if (path !== '/results') return say(404, 'There is nothing here.')
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { ...headers, allow: 'POST' } })
    const text = await readUpTo(request, MOST_BYTES)
    if (text === null) return say(413, 'The report is too large. Send it in parts.')
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch {
      return say(400, 'The report is no JSON.')
    }
    const report = PlaceReport.safeParse(body)
    if (!report.success) return say(422, report.error.issues.slice(0, 5).map(({ path, message }) => `${path.join('.') || 'the report'}: ${message}`).join('; '))
    const { taken, failed } = await this.take(place, report.data)
    // what was taken is not taken twice, so the place sends all of it again
    return failed > 0 ? say(503, 'Not all of it could be written down. Send it again.') : Response.json({ taken }, { headers })
  }

  private async list({ code }: MeasuringPlace): Promise<PlaceList> {
    const rows = await this.o.db.system(
      'studio.hosted',
      (tx) => tx.named('studio.hosted.places_list')<{ id: string; label: string; region: string }>`select id, label, region from studio_hosted where state in ('ready', 'changing') and ready_at is not null order by id`,
      { name: 'studio.hosted.places_list' },
    )
    return {
      place: code, at: new Date(this.o.now()).toISOString(),
      runtimes: rows.flatMap(({ id, label, region }) => {
        const at = regionOf(this.o.config, region)
        return at ? [{ id, address: addressIn(at, label) }] : []
      }),
    }
  }

  private async take({ code }: MeasuringPlace, { runtimes }: PlaceReport): Promise<{ taken: number; failed: number }> {
    const { db, logger } = this.o
    const ids = JSON.stringify([...new Set(runtimes.map(({ id }) => id))])
    const known = new Map(
      (await db.system('studio.hosted', (tx) => tx.named('studio.hosted.places_whose')<{ id: string; orgId: string }>`select id, org_id as "orgId" from studio_hosted where id = any(array(select jsonb_array_elements_text(${ids}::text::jsonb)::uuid))`, { name: 'studio.hosted.places_whose' }))
        .map(({ id, orgId }) => [id, orgId]),
    )
    const work = runtimes.filter(({ id }) => known.has(id))
    let [taken, failed] = [0, 0]
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let one = work.shift(); one; one = work.shift()) {
          const { id, from, looks, ms } = one
          const first = floor(Date.parse(from))
          const all = [...looks].flatMap((look, i) => (look === '.' ? [] : [{ at: first + i * MINUTE, look, ms: ms[i]! }]))
          try {
            taken += (await db.withOrg(known.get(id)!, (tx) => settle(tx, this.o, id, { place: code, looks: all }), { name: 'studio.hosted.settle' })) ?? 0
          } catch (err) {
            failed++
            logger.warn('What was measured of a hosted Runtime could not be written down', { event: 'studio_hosted_not_measured', hosted_id: id, org_id: known.get(id)!, place: code, err })
          }
        }
      }),
    )
    return { taken, failed }
  }
}

/** Null: it is longer. */
async function readUpTo(request: Request, most: number): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? 0) > most) return null
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of request.body ?? []) {
    size += part.byteLength
    if (size > most) return null
    parts.push(part)
  }
  return Buffer.concat(parts).toString('utf8')
}
