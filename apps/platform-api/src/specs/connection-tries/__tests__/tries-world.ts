/**
 * What the tests of the tries share (SWI-2, #2272): the world of the arriving meetings with the made-up Teams, Zoom and Google Meet, the
 * switches of the database in place of ones that are on for all, and Olivia of the one organisation, Grace of the other and Eddie, an Editor
 * only, as the people who run the product.
 */
import { ConnectionTries, ConnectionTryDetail, TRY_SWITCHES, type TryPlace } from '@nexgile/platform-client'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import type { PlatformConfig } from '../../../config.ts'
import { FlagService } from '../../../flags/flags.ts'
import { dbFlagSource } from '../../../flags/store.ts'
import { A, B, log, P, w } from '../../../knowledge/__tests__/sync-world.ts'
import { app, nothingThere, ok, openMeetingsWorld } from '../../../knowledge/meetings/__tests__/meetings-world.ts'
import { TRY_CODE } from '../code.ts'

export let flags: FlagService
export const slugs = { A: '', B: '' }

export async function openTriesWorld(slug: string, config: Partial<PlatformConfig> = {}): Promise<void> {
  await openMeetingsWorld(slug, {
    flags: () => (flags = new FlagService({ env: 'test', source: dbFlagSource(w.t.db), logger: log.logger })),
    config: () => ({ ...config, operators: [P.owner, P.outsider, P.editor].map((who) => who.email.toLowerCase()) }),
  })
  for (const row of (await w.t.admin`select id, slug from organizations where id in (${A}, ${B})`) as Array<{ id: string; slug: string }>) slugs[row.id === A ? 'A' : 'B'] = row.slug
}
export async function noTries(): Promise<void> {
  await nothingThere()
  for (const table of ['connection_try_steps', 'connection_tries', 'connection_proofs', 'connection_refusals', 'feature_flags', 'feature_flag_changes']) await w.t.admin`delete from ${w.t.admin(table)}`
  await flags.reread()
}

export const api = (who: Person | null, method: string, path = '', body?: unknown): Promise<Answer> => app.call(who, method, `/api/v1/me/connection-tries${path}`, body)
export const detail = (a: Answer): ConnectionTryDetail => ConnectionTryDetail.parse(ok(a))
export const list = async (who = P.owner): Promise<ConnectionTries> => ConnectionTries.parse(ok(await api(who, 'GET')))
export const get = async (place: TryPlace, who = P.owner) => detail(await api(who, 'GET', `/${place}`))
export const begin = async (place: TryPlace, orgId = A, who = P.owner) => detail(await api(who, 'POST', `/${place}/start`, { orgId }))
export const end = async (place: TryPlace, who = P.owner) => detail(await api(who, 'POST', `/${place}/end`))
export const turn = (place: TryPlace, body: { on: boolean; orgSlug?: string }, who = P.owner) => api(who, 'POST', `/${place}/switch`, body)
/** One step: how it is afterwards, why, and what was seen. */
export async function check(place: TryPlace, step: string, answer?: 'yes' | 'no', who = P.owner) {
  // thirty looks of one person in a minute
  w.clock.now += 2_500
  const now = detail(await api(who, 'POST', `/${place}/steps/${step}`, answer ? { answer } : {}))
  const one = now.list.find((s) => s.id === step)!
  return { state: one.state, wrong: one.wrong, seen: Object.fromEntries(one.seen.map((s) => [s.what, s.n])) as Record<string, number>, now }
}
/** The status, the code and why. */
export const why = (a: Answer) => [a.status, a.body.error?.code, a.body.error?.details?.reason ?? null]
export const isOpen = (place: TryPlace, orgId: string) => flags.isPlaceOn(TRY_SWITCHES[place], place, { orgId })
/** Every step that checks itself was seen, by the code that runs or by an older one. */
export const seeAll = (place: TryPlace, ids: readonly string[], code = TRY_CODE[place].version) =>
  Promise.all(ids.map((id) => w.t.admin`insert into connection_try_steps (org_id, try_id, step, state, seen, times, at, version, code_version) select org_id, id, ${id}, 'passed', '[]'::jsonb, 1, ${new Date(w.clock.now)}, 'test', ${code} from connection_tries where place = ${place} and ended_at is null`))
/** The whole try, without another system: only the question is answered by hand. */
export async function prove(place: TryPlace): Promise<ConnectionTryDetail> {
  await begin(place)
  const steps = (await get(place)).list
  await seeAll(place, steps.filter((s) => !s.isQuestion).map((s) => s.id))
  return (await check(place, steps.find((s) => s.isQuestion)!.id, 'yes')).now
}
