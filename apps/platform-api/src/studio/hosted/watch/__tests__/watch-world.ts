/** The hosted Runtimes of `../../real/__tests__/hosted-world.ts`, with two places that measure them (RDY-8), and an https address of the customer that writes down what it gets. */
import { expect } from 'bun:test'
import { HOSTED_OPERATOR_ROUTES, STUDIO_HOSTED_WATCH_ROUTES, type StudioHostedBreaks, StudioHostedWatch } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { Answer, Person } from '../../../../../test/helpers/two-orgs.ts'
import { type HostedWorld, hostedWorld } from '../../real/__tests__/hosted-world.ts'
import { hostedWatchEnv } from '../../real/index.ts'
import type { HostedConfig } from '../../real/settings.ts'
import type { WatchJobsEnv } from '../jobs.ts'
import { floor, MINUTE } from '../rule.ts'
import { keyHashOf } from '../settings.ts'

export const KEYS = { fra: 'the-key-of-the-place-in-frankfurt-1', par: 'the-key-of-the-place-in-paris-1234567' }
export type Place = keyof typeof KEYS
export const OPERATOR = 'operator@nexgile.test'
export const SUPPORT = 'kim@nexgile.test'

export interface Taken {
  headers: Headers
  body: string
}

export interface WatchWorld {
  all: HostedWorld
  env: WatchJobsEnv
  /** The minute of now. */
  minute(): number
  list(place: Place): Promise<Answer['body']>
  report(place: Place, body: unknown): Promise<Response>
  /** What both places saw of each minute from now on, one report a minute as they come in. The clock goes with it. `fra` and `par` have one letter for each minute; a space is a report that never comes. */
  minutes(id: string, fra: string, par?: string): Promise<void>
  state(who?: Person): Promise<StudioHostedWatch>
  breaks(query?: string): Promise<StudioHostedBreaks>
  csv(month: string): Promise<string>
  /** Types of the messages to the people of the organisation about breaks, and to the address outside, the oldest first. */
  told(): Promise<Array<{ type: string; until: string | null; minutes: number; who: number }>>
  shop: { url: string; got: Taken[]; status: number }
  clear(): Promise<void>
  close(): Promise<void>
}

const orgOf = (id: string) => `/api/v1/orgs/${id}/studio/hosted`
/** The answer, when it is what the contract says of this route. */
export function asPromised(method: string, path: string, answer: Answer): Answer {
  if (answer.status >= 300) return answer
  const route = Object.values({ ...STUDIO_HOSTED_WATCH_ROUTES, ...HOSTED_OPERATOR_ROUTES }).find((one) => one.method === method && new RegExp(`^${one.path.replace(/:\w+/g, '[^/]+')}$`).test(path.replace(/\?.*$/, '')))
  if (route && !('kind' in route.response)) (route.response as z.ZodType).parse(answer.body)
  return answer
}

export async function watchWorld(more: Partial<HostedConfig> = {}): Promise<WatchWorld> {
  const all = await hostedWorld({
    hasBuckets: false,
    config: {
      watch: { places: [{ code: 'fra', name: 'Frankfurt', keyHash: keyHashOf(KEYS.fra) }, { code: 'par', name: 'Paris', keyHash: keyHashOf(KEYS.par) }], promise: 9_990, operators: [OPERATOR], support: [SUPPORT, 'lee@nexgile.test'] }, ...more,
    },
  })
  const shop: WatchWorld['shop'] = { url: '', got: [], status: 204 }
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(request) {
      shop.got.push({ headers: request.headers, body: await request.text() })
      return new Response(null, { status: shop.status })
    },
  })
  shop.url = `http://127.0.0.1:${server.port}/nexgile`
  const { call } = all
  all.call = async (method, rest, body, who, org) => asPromised(method, `${orgOf(org ?? all.c.orgA.id)}${rest}`, await call(method, rest, body, who, org))
  const env = hostedWatchEnv(all.w.deps, all.config)
  const at = (path: string, place: Place, init: RequestInit = {}) => all.front(`http://studio.localhost/api/studio-hosted/places${path}`, { ...init, headers: { authorization: `Bearer ${KEYS[place]}` } })!
  const world: WatchWorld = {
    all, env, shop,
    minute: () => floor(all.w.clock.now),
    async list(place) {
      const answer = await at('/list', place)
      expect(answer.status).toBe(200)
      return answer.json()
    },
    report: (place, body) => at('/results', place, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }),
    async minutes(id, fra, par = fra) {
      if (fra.length !== par.length) throw new Error('as many letters for both')
      for (let i = 0; i < fra.length; i++) {
        const from = world.minute()
        await all.later(20_000)
        for (const [place, looks] of [['fra', fra[i]!], ['par', par[i]!]] as const) {
          if (looks === ' ') continue
          const { status } = await world.report(place, { runtimes: [{ id, from: new Date(from).toISOString(), looks, ms: [40] }] })
          expect(status).toBe(200)
        }
        await all.later(from + MINUTE - all.w.clock.now)
      }
    },
    async state(who) {
      const { status, body, text } = await all.call('GET', '/state', undefined, who)
      if (status !== 200) throw new Error(`${status} ${text}`)
      return StudioHostedWatch.parse(body)
    },
    breaks: async (query = '') => (await all.call('GET', `/state/breaks${query}`)).body,
    csv: async (month) => (await all.w.call(all.c.members.A.viewer, 'GET', `${orgOf(all.c.orgA.id)}/state/months/${month}`)).text,
    told: async () =>
      (await all.w.t.admin`
        select type, payload ->> 'until' as until, (payload ->> 'minutes')::int as minutes, count(distinct user_id)::int as who, min(created_at) as at from notifications where type = 'studio.hosted.break' group by type, payload order by payload ->> 'from', payload ->> 'until' nulls first`)
        .map(({ type, until, minutes, who }: { type: string; until: string | null; minutes: number; who: number }) => ({ type, until, minutes, who })),
    async clear() {
      await all.w.t.admin`delete from notifications where type like 'studio.hosted.%'`
      await all.w.t.admin`delete from email_outbox where template like 'studio.hosted.%'`
      await all.clear()
      shop.got.length = 0
      shop.status = 204
    },
    async close() {
      server.stop(true)
      await all.close()
    },
  }
  return world
}
