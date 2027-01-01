/**
 * The addresses that a hosted Runtime may reach, for the gateway in front of its machine (RDY-6; `apps/cloud-runner/src/egress-list.ts` asks every ten seconds). The key opens this one list and nothing else.
 * When the platform's database is away, the last answer holds.
 */
import type { Db } from '@nexgile/db'
import type { RateLimitStore } from '../../../http/middleware/rate-limit.ts'
import { listOf, ownAddresses } from './addresses.ts'
import { hashOf } from './keys.ts'
import { type HostedConfig, regionOf } from './settings.ts'
import { HOSTED_LIST_PATH } from './steps.ts'
import type { HostedSignIn } from './store.ts'
import { networkOf } from '../../../http/middleware/client-ip.ts'

const FRESH_MS = 2_000
const MOST_KNOWN = 10_000
/** Of one address of the net: keys that open nothing. */
export const HOSTED_WRONG_KEYS = { limit: 60, windowSeconds: 60 }

export interface HostedListOf {
  db: Db
  config: Pick<HostedConfig, 'regions'>
  studioAddress: string
  limits: Pick<RateLimitStore, 'hit'>
}

export class HostedLists {
  private readonly known = new Map<string, { at: number; allow: string[] }>()
  constructor(private readonly o: HostedListOf) {}

  /** Null: this request is for somebody else. */
  answer(request: Request, clientIp: string): Promise<Response> | null {
    return new URL(request.url).pathname === HOSTED_LIST_PATH ? this.of(request, clientIp) : null
  }

  private async of(request: Request, clientIp: string): Promise<Response> {
    const headers = { 'cache-control': 'no-store' }
    if (request.method !== 'GET') return new Response(null, { status: 405, headers: { ...headers, allow: 'GET' } })
    const [, key] = /^Bearer ([\w-]{32,200})$/.exec(request.headers.get('authorization') ?? '') ?? []
    const allow = key === undefined ? null : await this.list(key)
    if (allow) return Response.json({ allow }, { headers })
    const { allowed } = await this.o.limits.hit(`hosted-list:${networkOf(clientIp)}`, HOSTED_WRONG_KEYS.limit, HOSTED_WRONG_KEYS.windowSeconds).catch(() => ({ allowed: true }))
    return new Response(null, { status: allowed ? 401 : 429, headers })
  }

  private async list(key: string): Promise<string[] | null> {
    const hash = hashOf(key)
    const name = Buffer.from(hash).toString('hex')
    const before = this.known.get(name)
    const at = performance.now()
    if (before && at - before.at < FRESH_MS) return before.allow
    try {
      const allow = await this.read(hash)
      if (allow) {
        if (this.known.size >= MOST_KNOWN) this.known.clear()
        this.known.set(name, { at, allow })
      } else this.known.delete(name)
      return allow
    } catch (err) {
      if (before) return before.allow
      throw err
    }
  }

  private async read(hash: Uint8Array): Promise<string[] | null> {
    const { db, config, studioAddress } = this.o
    const [row] = await db.system(
      'studio.hosted',
      (tx) => tx.named('studio.hosted.list')<{ region: string; signIn: HostedSignIn | null; allowed: string[] }>`
        select h.region, h.sign_in as "signIn", coalesce((select jsonb_agg(a.address) from studio_hosted_addresses a where a.org_id = h.org_id and a.hosted_id = h.id), '[]') as allowed from studio_hosted h where h.list_hash = ${hash}`,
      { name: 'studio.hosted.list' },
    )
    const region = row && regionOf(config, row.region)
    return region ? listOf(ownAddresses({ studioAddress, region, signIn: row.signIn }), row.allowed) : null
  }
}
