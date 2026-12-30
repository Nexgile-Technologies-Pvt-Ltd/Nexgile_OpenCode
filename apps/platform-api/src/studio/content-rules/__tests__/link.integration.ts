/**
 * SAF-1 on PostgreSQL: what connected Runtimes hear of the organisation's content rules, and how it stands with each of them on the page. The
 * Runtimes are made up; studio/runtimes/__tests__/real-runtime.integration.ts does it with the real program.
 * Run by `bun run test:platform studio/content-rules/__tests__/link`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type OrganizationRules, verifyRules } from '@nexgile/agent-spec/content-rules'
import { STUDIO_RUNTIME_LIMITS } from '@nexgile/platform-client'
import { closePackageReading } from '../../reading/index.ts'
import { REAL_AREA, TEST_AREA, type MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { StudioLinkService } from '../../runtimes/link-service.ts'
import { contentRulesForRuntimes } from '../for-runtimes.ts'
import { NOTHING_YET, rulesWorld, type RulesWorld, type SaysOfRules } from './rules-world.ts'

setDefaultTimeout(120_000)

let s: RulesWorld
beforeAll(async () => {
  s = await rulesWorld('rules-link')
  await s.r.haveKey()
})
beforeEach(() => s.empty())
afterAll(async () => {
  closePackageReading()
  await s?.r.m.w.deps.studioLink.close()
  await s?.r.m.w.close()
})

const only = (iban: 'hide' | 'refuse' | 'note'): OrganizationRules => ({ content: { places: { to_model: { iban } } } })
const digestOf = (at: { version: { signed: { digest: string } | null } }) => at.version.signed!.digest
const says = (contentRules: SaysOfRules) => ({ contentRules })
/** What it hears now, and that it takes it: the next question says so. */
async function takes(runtime: MadeUpRuntime, before: SaysOfRules): Promise<SaysOfRules> {
  const { contentRules: news } = (await runtime.news(says(before))) as { contentRules?: { number: number; digest: string } | null }
  if (!news) throw new Error('it hears of nothing')
  const file = await runtime.send('GET', `/content-rules/${news.digest}`)
  expect([file.status, file.headers.get('cache-control')]).toEqual([200, 'no-store'])
  const { key } = await s.r.key()
  const read = await verifyRules(file.bytes, { keys: [{ name: 'Acme', public_key: key!.publicKey, state: 'active' }], now: new Date(s.r.m.w.clock.now), has: null })
  expect(read).toMatchObject({ ok: true, version: { number: news.number, digest: news.digest } })
  const now = { ...before, holds: news, heard: news.digest }
  await runtime.news(says(now))
  return now
}

test('two Runtimes hear of each new version at once, take the signed file, and the page says where it works', async () => {
  const [kiel, trier] = [await s.runtime('Kiel'), await s.runtime('Trier')]
  let [inKiel, inTrier] = [NOTHING_YET, NOTHING_YET]
  // nobody has written anything yet: what they hear is the key of the organisation, and from then on they say that they have it
  const heard = await kiel.news(says(inKiel))
  expect(heard as object).not.toHaveProperty('contentRules')
  const releases = heard.releases!.digest
  expect((await trier.news(says(inTrier))).releases!.digest).toBe(releases)
  // both wait for something new
  const waiting = [kiel.news({ ...says(inKiel), releases, wait: true }), trier.news({ ...says(inTrier), releases, wait: true })]
  await Bun.sleep(100)
  const first = await s.signed(only('hide'))
  const started = performance.now()
  for (const news of await Promise.all(waiting)) expect(news).toMatchObject({ contentRules: { number: 1, digest: digestOf(first) }, orders: [], releases: null })
  expect(performance.now() - started).toBeLessThan(1_500)
  expect(await s.reach(kiel)).toMatchObject({ name: 'Kiel', state: 'connected', reach: 'coming', number: null, areas: [REAL_AREA.id, TEST_AREA.id] })
  ;[inKiel, inTrier] = [await takes(kiel, inKiel), await takes(trier, inTrier)]
  for (const runtime of [kiel, trier]) expect(await s.reach(runtime)).toMatchObject({ reach: 'holds', number: 1, problem: null, notHeld: [] })
  // who has heard of it is not told again
  expect(await kiel.news(says(inKiel))).not.toHaveProperty('contentRules')

  // two versions within a minute, while Trier is away: it hears of the newest one only
  await s.signed(only('refuse'))
  const third = await s.signed(only('note'))
  inKiel = await takes(kiel, inKiel)
  expect(await s.reach(kiel)).toMatchObject({ reach: 'holds', number: 3 })
  expect(await s.reach(trier)).toMatchObject({ reach: 'coming', number: 1 })
  s.r.m.w.clock.now += (STUDIO_RUNTIME_LIMITS.silentMinutes + 1) * 60_000
  await kiel.news(says(inKiel))
  expect(await s.reach(trier)).toMatchObject({ state: 'silent', reach: 'silent', number: 1, lastSeenAt: expect.any(String) })
  // one that is away and has the newest version goes on with it
  s.r.m.w.clock.now += 2 * 86_400_000
  expect(await s.reach(kiel)).toMatchObject({ state: 'silent', reach: 'holds', number: 3 })
  inTrier = await takes(trier, inTrier)
  expect(inTrier.holds).toEqual({ number: 3, digest: digestOf(third) })
  // an older version is still there for whoever asks by its digest
  expect((await trier.send('GET', `/content-rules/${digestOf(first)}`)).status).toBe(200)
})

test('what a Runtime says of itself: it asks somebody first, does not want them, cannot take one, or does not know a part', async () => {
  const runtime = await s.runtime('Kiel')
  const { version } = await s.signed(only('hide'))
  const { digest } = version.signed!
  const said = async (over: Partial<SaysOfRules>) => {
    await runtime.news(says({ ...NOTHING_YET, heard: digest, ...over }))
    const { reach, number, problem, notHeld } = (await s.reach(runtime))!
    return { reach, number, problem, notHeld }
  }
  const none = { number: null, problem: null, notHeld: [] }
  expect(await said({ takes: null })).toEqual({ ...none, reach: 'undecided' })
  expect(await said({ takes: false })).toEqual({ ...none, reach: 'not_wanted' })
  expect(await said({ problem: 'signature' })).toEqual({ ...none, reach: 'refused', problem: 'signature' })
  // what it did not take was the version before: it has not looked at this one yet
  expect(await said({ heard: '0'.repeat(64), problem: 'signature' })).toEqual({ ...none, reach: 'coming', problem: 'signature' })
  // it could not load it, and tries again by itself
  expect(await said({ problem: 'away' })).toEqual({ ...none, reach: 'coming', problem: 'away' })
  const notHeld = [{ what: 'sources', why: 'not_known' }, { what: 'azure-content-safety', why: 'no_server', area: 'finance' }]
  expect(await said({ holds: { number: 1, digest }, notHeld })).toEqual({ reach: 'holds', number: 1, problem: null, notHeld })
  // a problem with the version before says nothing about the newest one
  await s.signed(only('refuse'))
  expect((await s.reach(runtime))!.reach).toBe('coming')
})

test('a program that is older than these rules hears nothing of them, and the page says so', async () => {
  const old = await s.runtime('Old')
  await s.signed(only('hide'))
  expect(await s.reach(old)).toMatchObject({ reach: 'coming' })
  expect(await old.news()).not.toHaveProperty('contentRules')
  expect(await s.reach(old)).toMatchObject({ reach: 'too_old', number: null })
})

test('a place without a Runtime is not in the list, and neither is one whose key was taken back', async () => {
  const runtime = await s.runtime('Kiel')
  await s.r.m.w.call(s.A.owner, 'POST', `/api/v1/orgs/${s.r.m.c.orgA.id}/studio/runtimes`, { name: 'Not there yet' })
  await runtime.news(says(NOTHING_YET))
  expect((await s.page()).runtimes.map(({ name }) => name)).toEqual(['Kiel'])
  const first = await s.signed(only('hide'))
  await s.r.m.w.call(s.A.owner, 'POST', `/api/v1/orgs/${s.r.m.c.orgA.id}/studio/runtimes/${runtime.id}/take-back`)
  expect((await s.page()).runtimes).toEqual([])
  expect((await runtime.send('GET', `/content-rules/${digestOf(first)}`)).status).toBe(401)
})

test('the Runtime of another organisation hears nothing, and gets no file, even with the digest', async () => {
  const { orgB, members } = s.r.m.c
  const other = await s.runtime('Of B', { id: orgB.id, who: members.B.owner })
  const first = await s.signed(only('hide'))
  expect(await other.news(says(NOTHING_YET))).not.toHaveProperty('contentRules')
  const answer = await other.send('GET', `/content-rules/${digestOf(first)}`)
  expect([answer.status, answer.body.error.code]).toEqual([404, 'not_found'])
  const mine = await s.runtime('Of A')
  for (const [digest, status] of [['0'.repeat(64), 404], ['x', 400]] as const) expect([digest, (await mine.send('GET', `/content-rules/${digest}`)).status]).toEqual([digest, status])
  // signed for another path, or not at all
  expect((await mine.send('GET', `/content-rules/${digestOf(first)}`, '', { signed: { path: '/content-rules/x' } })).status).toBe(401)
})

test('a version that is not signed yet goes nowhere', async () => {
  const runtime = await s.runtime('Kiel')
  await s.save(only('hide'))
  expect(await runtime.news(says(NOTHING_YET))).not.toHaveProperty('contentRules')
  await s.step(s.A.admin, 'ask')
  expect(await runtime.news(says(NOTHING_YET))).not.toHaveProperty('contentRules')
  // and while there is one before it, that one holds
  for (const step of ['withdraw', 'discard'] as const) await s.step(s.A.admin, step)
  const first = await s.signed(only('hide'))
  await s.save(only('refuse'))
  expect(await runtime.news(says(NOTHING_YET))).toMatchObject({ contentRules: { number: 1, digest: digestOf(first) } })
  expect(await runtime.news(says({ ...NOTHING_YET, heard: digestOf(first) }))).not.toHaveProperty('contentRules')
})

describe('while the switch is off', () => {
  test('no Runtime hears of a version, and none is told to let go of the one it has', async () => {
    const { w } = s.r.m
    const runtime = await s.runtime('Kiel')
    const first = await s.signed(only('hide'))
    let isOn = false
    const link = new StudioLinkService({
      db: w.t.db, auditSink: w.deps.auditSink, places: w.deps.packagePlaces, objects: () => w.deps.objects, logger: w.deps.logger, now: () => w.clock.now, keepers: {}, enabled: () => true,
      encryptForOrg: (tx, ctx, plain) => w.deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => w.deps.keys.decryptForOrg(tx, ctx, value),
      contentRules: contentRulesForRuntimes({ decryptForOrg: (tx, ctx, value) => w.deps.keys.decryptForOrg(tx, ctx, value), isOn: () => isOn }),
    })
    try {
      runtime.at(w.app({ deps: { studioLink: link } }))
      expect(await runtime.news(says(NOTHING_YET))).not.toHaveProperty('contentRules')
      const digest = digestOf(first)
      expect(await runtime.news(says({ ...NOTHING_YET, holds: { number: 1, digest }, heard: digest }))).not.toHaveProperty('contentRules')
      expect((await runtime.send('GET', `/content-rules/${digest}`)).status).toBe(404)
      isOn = true
      expect(await runtime.news(says(NOTHING_YET))).toMatchObject({ contentRules: { number: 1, digest } })
    } finally {
      await link.close()
    }
  })
})

test('fifty Runtimes on the page answer within a second', async () => {
  const { orgA } = s.r.m.c
  const { version } = await s.signed(only('hide'))
  const said = { takes: [], health: { ready: true, parts: [], troubles: [] }, releases: null, areas: Array.from({ length: 50 }, (_, i) => ({ ...REAL_AREA, id: `area-${i}` })), contentRules: { ...NOTHING_YET, holds: { number: 1, digest: version.signed!.digest }, heard: version.signed!.digest } }
  await s.r.m.w.t.admin`
    insert into studio_runtimes (id, org_id, name, public_key, paired_at, version, last_seen_at, said)
    select gen_random_uuid(), ${orgA.id}, 'Plant ' || n, lpad(n::text, 43, 'A'), ${new Date(s.r.m.w.clock.now)}, '1.0.0', ${new Date(s.r.m.w.clock.now)}, ${JSON.stringify(said)}::text::jsonb from generate_series(1, 50) n`
  await s.page()
  const started = performance.now()
  const { runtimes } = await s.page()
  expect(performance.now() - started).toBeLessThan(1_000)
  expect([runtimes.length, runtimes.every((one) => one.reach === 'holds' && one.areas.length === 50)]).toEqual([50, true])
})
