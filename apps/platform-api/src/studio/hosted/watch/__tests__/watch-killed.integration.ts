/**
 * RDY-8: the real platform-api is killed (`kill -9`) fifty times while both places send what they saw of a break, and while people and the customer's own address hear of it. A place that got no answer sends the same once more,
 * as infra/hosted/measure does. Every break is there once, every minute is counted once, everybody hears once of each beginning and each end, and no message to the own address is lost.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type StudioHostedBreaks, StudioHostedWatch } from '@nexgile/platform-client'
import { spawnOnDb, within } from '../../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../../test/helpers/process.ts'
import { acceptLegalDocuments, authHeaders } from '../../../../../test/helpers/sign-in.ts'
import { BASE, orgsWorld, type OrgsWorld, twoOrgs, type TwoOrgContext } from '../../../../../test/helpers/two-orgs.ts'
import { ceil, floor, HOUR, MINUTE } from '../rule.ts'

const KILLS = Number(process.env.HOSTED_KILLS ?? 50)
/** What both places see of one round, in two reports: it breaks in the first and is back in the second. */
const [BREAKS, IS_BACK] = ['uupp', 'uuuu']
const ROUND = (BREAKS.length + IS_BACK.length) * MINUTE
const KEYS = { one: 'the-key-of-the-first-place-in-a-test-1', two: 'the-key-of-the-second-place-in-a-test' }
const HOSTED = '01a2273d-97a2-7000-9e62-918f72541c91'
const ENV = {
  PLATFORM_ROLE: 'api,worker', PLATFORM_PUBLIC_URL: BASE, PLATFORM_RATE_LIMIT_FACTOR: '1000', STUDIO_HOSTED_REAL: 'all', STUDIO_HOSTED_REGIONS: 'here', STUDIO_HOSTED_HERE_NAME: 'This computer', STUDIO_HOSTED_HERE_PROVIDER: 'made-up',
  STUDIO_HOSTED_HERE_ADDRESS: 'http://hosted.localhost:4100', STUDIO_HOSTED_PLACES: 'one,two', STUDIO_HOSTED_PLACE_ONE_NAME: 'First', STUDIO_HOSTED_PLACE_ONE_KEY: KEYS.one, STUDIO_HOSTED_PLACE_TWO_NAME: 'Second',
  STUDIO_HOSTED_PLACE_TWO_KEY: KEYS.two, STUDIO_HOSTED_PROMISE: '99.9',
}

interface Process { process: PlatformProcess; port: number }
let w: OrgsWorld
let c: TwoOrgContext
let spare: Promise<Process>
const got: Array<{ id: string; body: string }> = []
const shop = Bun.serve({
  hostname: '127.0.0.1', port: 0,
  async fetch(request) {
    got.push({ id: request.headers.get('webhook-id')!, body: await request.text() })
    return new Response(null, { status: 204 })
  },
})

async function start(): Promise<Process> {
  const process = spawnOnDb(w.t.url, { ...ENV, STUDIO_HOSTED_HERE_DATABASE: w.t.url })
  return { process, port: (await process.waitForListening()).publicPort }
}
/** Null: the process went away before it answered. */
async function ask({ port }: Process, path: string, init: RequestInit): Promise<{ status: number; body: any } | null> {
  try {
    const answer = await fetch(`http://127.0.0.1:${port}${path}`, init)
    return { status: answer.status, body: await answer.json() }
  } catch {
    return null
  }
}
const asOwner = (at: Process, method: string, path: string, body?: unknown) =>
  ask(at, `/api/v1/orgs/${c.orgA.id}/studio/hosted${path}`, { method, headers: { ...authHeaders(c.members.A.owner, BASE), 'content-type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) })
const report = (at: Process, place: keyof typeof KEYS, from: number, looks: string) =>
  ask(at, '/api/studio-hosted/places/results', { method: 'POST', headers: { authorization: `Bearer ${KEYS[place]}` }, body: JSON.stringify({ runtimes: [{ id: HOSTED, from: new Date(from).toISOString(), looks, ms: [...looks].map(() => 40) }] }) })
/** The same numbers in each run of the test (mulberry32). */
function numbers(seed: number): () => number {
  let at = seed
  return () => {
    at = (at + 0x6d2b79f5) | 0
    let t = Math.imul(at ^ (at >>> 15), 1 | at)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const readyAt = ceil(floor(Date.now()) - KILLS * ROUND - HOUR)
beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'watch-killed')
  for (const key of ['studio.enabled', 'studio.gaps.hst']) await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  const ready = new Date(readyAt)
  await w.t.admin`
    insert into studio_hosted (id, org_id, label, region, state, size, image, ordered_by, created_at, key_at, settings, state_at, ready_at, next_at)
    values (${HOSTED}, ${c.orgA.id}, 'aaaaaaaaaaaaaaaaaaaa', 'here', 'ready', 'small', 'made-up', ${c.members.A.owner.userId}, ${ready}, ${ready}, '', ${ready}, ${ready}, ${new Date(Date.now() + 24 * HOUR)})`
  spare = start()
  const { port } = await spare
  await acceptLegalDocuments(`http://127.0.0.1:${port}`, c.members.A.owner.cookie, { headers: { origin: BASE } })
}, 120_000)
afterAll(async () => {
  ;(await spare?.catch(() => null))?.process.kill('SIGKILL')
  shop.stop(true)
  await w?.close()
})

test(`${KILLS} kills: each break is counted and told once, and nothing is lost`, async () => {
  const told = await asOwner(await spare, 'PUT', '/state/told', { was: null, email: 'oncall@acme.test', url: `http://127.0.0.1:${shop.port}/nexgile` })
  expect([told?.status, told?.body.secret]).toEqual([200, expect.stringMatching(/^whsec_/)])
  const next = numbers(2134)
  let cut = 0
  for (let round = 0; round < KILLS; round++) {
    const from = readyAt + round * ROUND
    const now = await spare
    spare = start()
    const sent = (['one', 'two'] as const).map(async (place) => {
      const left: Array<[number, string]> = []
      for (const [at, looks] of [[from, BREAKS], [from + BREAKS.length * MINUTE, IS_BACK]] as const) if (left.length > 0 || (await report(now, place, at, looks))?.status !== 200) left.push([at, looks])
      return { place, left }
    })
    await Bun.sleep(next() * 200)
    now.process.kill('SIGKILL')
    await now.process.exited
    const after = await spare
    for (const { place, left } of await Promise.all(sent)) {
      cut += left.length
      for (const [at, looks] of left) expect([round, place, (await report(after, place, at, looks))?.status]).toEqual([round, place, 200])
    }
  }
  console.info(`[hosted] reports without an answer in ${KILLS} kills: ${cut} of ${KILLS * 4}`)
  // the kills came in the middle, not all before or all after
  expect(cut).toBeGreaterThan(KILLS * 0.4)
  expect(cut).toBeLessThan(KILLS * 3.6)

  const last = await spare
  const began = Array.from({ length: KILLS }, (_, round) => new Date(readyAt + round * ROUND + 2 * MINUTE).toISOString())
  const rows: Array<{ began: Date; ended: Date; minutes: number }> = await w.t.admin`select began_at as began, ended_at as ended, minutes from studio_hosted_breaks where hosted_id = ${HOSTED} order by began_at`
  expect(rows.map((row) => [row.began.toISOString(), row.ended.getTime() - row.began.getTime(), row.minutes])).toEqual(began.map((at) => [at, 2 * MINUTE, 2]))
  const state = StudioHostedWatch.parse((await asOwner(last, 'GET', '/state'))!.body)
  const sum = (what: 'up' | 'down') => state.months.reduce((all, month) => all + month[what], 0)
  expect([sum('up'), sum('down')]).toEqual([KILLS * 6, KILLS * 2])
  expect(((await asOwner(last, 'GET', '/state/breaks'))!.body as StudioHostedBreaks).total).toBe(KILLS)

  // everybody who shall hear of it, once of each beginning and of each end
  const heard: Array<{ who: string; edge: string; times: number }> = await w.t.admin`
    select user_id::text as who, (payload ->> 'from') || ' ' || coalesce(payload ->> 'until', '') as edge, count(*)::int as times from notifications where type = 'studio.hosted.break' and org_id = ${c.orgA.id} group by 1, 2`
  const people = new Set(heard.map(({ who }) => who))
  expect(people).toEqual(new Set([c.members.A.owner.userId, c.members.A.admin.userId]))
  expect([heard.length, heard.filter(({ times }) => times !== 1)]).toEqual([people.size * KILLS * 2, []])
  const mails = await w.t.admin`select count(*)::int as all, count(distinct dedupe_key)::int as different from email_outbox where template = 'studio.hosted.elsewhere'`
  expect(mails[0]).toEqual({ all: KILLS * 2, different: KILLS * 2 })

  // one that was on its way when the program was killed goes again after a minute, with the same id and the same words
  expect(await within(100_000, async () => (await w.t.admin`select count(*)::int as n from studio_hosted_messages where taken_at is null`)[0].n === 0, 500)).not.toBeNull()
  const byId = Map.groupBy(got, ({ id }) => id)
  expect(byId.size).toBe(KILLS * 2)
  for (const [id, sent] of byId) expect([id, new Set(sent.map(({ body }) => body)).size]).toEqual([id, 1])
  const said = [...byId.values()].map(([one]) => JSON.parse(one!.body) as { type: string; data: { began: string } })
  for (const type of ['runtime.break.began', 'runtime.break.ended']) expect(said.filter((one) => one.type === type).map(({ data }) => data.began).sort()).toEqual(began)
  console.info(`[hosted] messages that went out twice with one id: ${got.length - byId.size} of ${byId.size}`)
}, 900_000)
