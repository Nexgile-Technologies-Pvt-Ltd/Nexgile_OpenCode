/**
 * A hosted Runtime for real work from the order to the proof that nothing is left (RDY-6), on a real PostgreSQL and the platform's fake of a place for machines: ordered, made, used, changed, stopped, taken along and
 * ended, and all of it once more with something failing at every step.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { STUDIO_HOSTED_LIMITS as L, STUDIO_HOSTED_PARTS, STUDIO_HOSTED_STEPS } from '@nexgile/platform-client'
import { FlagService } from '../../../../flags/flags.ts'
import { dbFlagSource } from '../../../../flags/store.ts'
import { AFTER_END_MS, DAY } from '../../steps.ts'
import { HOSTED_RUNTIME_NAME } from '../service.ts'
import { REAL_AREA } from '../../../runtimes/__tests__/made-up-runtime.ts'
import { hostedWorld, type HostedWorld, ISSUER, ORDER } from './hosted-world.ts'

const MINUTE = 60_000
let all: HostedWorld
beforeAll(async () => {
  all = await hostedWorld()
}, 120_000)
afterAll(() => all?.close())
afterEach(() => all.clear())

const rowOf = async (id: string) => (await all.w.t.admin`select * from studio_hosted where id = ${id}`)[0]!
const actionsOf = async (id: string): Promise<string[]> => (await all.w.t.admin`select action from audit_events where target_id = ${id} order by occurred_at, id`).map(({ action }: { action: string }) => action)

test('ordered, made, used, taken along and ended, and the page says each of it', async () => {
  const { c, w, host, s3 } = all
  const { owner, admin, viewer } = c.members.A
  expect(await all.look(viewer)).toEqual({
    hosted: null,
    offer: { regions: [{ code: 'eu', name: 'EU, Frankfurt', isFull: false, goesOutFrom: ['203.0.113.14'] }, { code: 'us', name: 'USA, East', isFull: false, goesOutFrom: ['203.0.113.14'] }], keyProviders: [], ownDomains: false },
    may: { order: false, manage: false },
  })
  const { hosted: asked, may } = await all.order({ administrators: { groups: ['agents-admins'], people: ['olivia@acme.test'] } })
  expect(may).toEqual({ order: true, manage: true })
  const { id } = asked!
  expect(asked).toMatchObject({
    state: 'making', region: { code: 'eu', name: 'EU, Frankfurt' }, size: 'small', edits: 0, orderedBy: { id: owner.userId }, readyAt: null, signIn: null, addresses: [], domain: null, problem: null, stopped: null, leaving: null, ended: null, deleted: null,
    key: { kind: 'ours', provider: null, id: null }, ownAddresses: [{ why: 'studio' }, { address: new URL(s3.url).host, why: 'files' }],
  })
  expect(asked!.steps.map(({ step, doneAt }) => [step, doneAt !== null])).toEqual(STUDIO_HOSTED_STEPS.map((step) => [step, step === 'ordered']))
  expect(asked!.address).toMatch(/^http:\/\/[a-z2-7]{20}\.eu\.hosted\.localhost$/)
  expect(asked!.redirectAddress).toBe(`${asked!.address}/sign-in/callback`)

  // everything but the sign-in of people is made without a word more
  await all.run(id, '', all.env, async () => (await rowOf(id)).keys_at !== null)
  const waits = await all.look(admin)
  expect(waits.hosted).toMatchObject({ state: 'making', version: '1.15.0', problem: null })
  expect(waits.hosted!.steps.filter(({ doneAt }) => doneAt).map(({ step }) => step)).toEqual(['ordered', 'machine', 'database', 'keys'])
  expect([...s3.buckets.keys()]).toHaveLength(1)
  const [first] = all.volumes.get(id)!.told
  expect(first).toMatchObject({ generation: 1, isPaused: false, address: asked!.address, signIn: null, bucket: { endpoint: s3.url, region: 'eu', name: [...s3.buckets.keys()][0], accessKeyId: 'key-1' }, studio: { address: w.deps.config.publicOrigin } })
  expect(first!.settings).toContain('administrator: { groups: ["agents-admins"], people: ["olivia@acme.test"] }')

  await all.setSignIn(admin)
  await all.run(id, 'ready')
  await all.settle(id)
  const ready = await all.look(viewer)
  expect(ready.hosted).toMatchObject({ state: 'ready', signIn: { issuer: ISSUER, clientId: 'agents', hasSecret: true, groupsClaim: 'groups' }, problem: null, edits: 1 })
  expect(ready.hosted!.ownAddresses.filter(({ why }) => why === 'sign_in').map(({ address }) => address)).toEqual(['login.acme.test', 'keys.acme.test'])
  expect(ready.hosted!.steps.filter(({ doneAt }) => !doneAt).map(({ step }) => step)).toEqual(['administrator', 'release'])
  // one machine with one volume; what it was told at its start is not at the place any more
  expect([host.sandboxes.size, host.volumes.size]).toEqual([1, 1])
  expect(all.left().filter((name) => host.secrets.has(name) && Object.keys(host.secrets.get(name)!.files).includes('runner-credential'))).toEqual([])
  const list = await w.call(owner, 'GET', `/api/v1/orgs/${c.orgA.id}/studio/runtimes`)
  expect(list.body.runtimes).toMatchObject([{ id: ready.hosted!.runtimeId, name: HOSTED_RUNTIME_NAME, isHosted: true, state: 'connected' }])

  // the first administrator signs in, and nobody has to press anything for the page to know
  expect((await all.front(`${asked!.address}/sign-in/callback?state=x&code=y`)!).status).toBe(303)
  for (let i = 0; i < 100 && (await rowOf(id)).next_at.getTime() > w.clock.now; i++) await Bun.sleep(10)
  await all.run(id, '', all.env, async () => (await rowOf(id)).administrator_at !== null)
  expect((await all.look()).hosted!.steps.find(({ step }) => step === 'administrator')!.doneAt).not.toBeNull()

  // so it is with the first release: the page knows as soon as the Runtime has told Studio, and what the Runtime says afterwards makes no work any more
  const { runtime } = all.volumes.get(id)!
  runtime.areas = [REAL_AREA]
  await runtime.news()
  expect((await rowOf(id)).next_at.getTime()).toBeLessThanOrEqual(w.clock.now)
  await all.run(id, '', all.env, async () => (await rowOf(id)).release_at !== null)
  expect((await all.look()).hosted!.steps.every(({ doneAt }) => doneAt)).toBe(true)
  await all.settle(id)
  const next = (await rowOf(id)).next_at
  await runtime.news()
  expect((await rowOf(id)).next_at).toEqual(next)

  // the end: an export first
  const leaves = await all.ok('POST', '/leave', { was: 1 })
  expect(leaves.hosted).toMatchObject({ state: 'leaving', leaving: { askedBy: { id: owner.userId }, export: null, deletesAt: null } })
  await all.run(id, '', all.env, async () => (await rowOf(id)).export_at !== null && host.sandboxes.size === 0)
  const { hosted: left } = await all.look()
  expect(left!.leaving).toMatchObject({ export: { files: 3, sha256: 'ab'.repeat(32) } })
  expect(Date.parse(left!.leaving!.deletesAt!) - Date.parse(left!.leaving!.export!.madeAt)).toBe(L.leavingDays * DAY)
  // the Runtime works no more, and only an Owner takes the file, from the bucket itself
  expect((await all.front(asked!.address)!).status).toBe(410)
  expect((await all.call('GET', '/export', undefined, admin)).status).toBe(403)
  const file = await all.call('GET', '/export')
  expect(file).toMatchObject({ status: 200 })
  expect(Date.parse(file.body.until)).toBeGreaterThan(w.clock.now)
  expect(await (await fetch(file.body.address)).text()).toBe(`everything of ${id}`)
  const keys = await all.call('GET', '/export/keys')
  expect(keys.body.keys).toEqual(first!.encryptionKeys)

  const ended = await all.ok('POST', '/end', { hostedId: id })
  expect(ended.hosted!.state).toBe('ending')
  await all.run(id, 'ended')
  const over = await all.look()
  expect(over.hosted).toMatchObject({ state: 'ended', ended: { why: 'asked', by: { id: owner.userId } }, address: asked!.address, addresses: [], ownAddresses: [], signIn: null })
  expect(over.hosted!.deleted!.parts.map(({ part }) => part)).toEqual([...STUDIO_HOSTED_PARTS])
  expect(all.left()).toEqual([])
  expect(await rowOf(id)).toMatchObject({ secrets_encrypted: null, door_encrypted: null, list_hash: null, settings: '', sign_in: null, runtime_id: null })
  expect(await actionsOf(id)).toEqual([
    'studio.hosted.ordered', 'studio.hosted.sign_in_changed', 'studio.hosted.leave_asked', 'studio.hosted.exported', 'studio.hosted.export_taken', 'studio.hosted.keys_taken', 'studio.hosted.end_asked', 'studio.hosted.ended',
  ])

  // three looks in the day after find what came too late
  const [machine] = [...host.sandboxes.values()]
  expect(machine).toBeUndefined()
  s3.buckets.set(`nexgile-hosted-${id}`, new Map())
  await all.later(AFTER_END_MS[0]!)
  await all.run(id, '', all.env, async () => (await rowOf(id)).next_at === null)
  expect(Number((await rowOf(id)).tries)).toBe(AFTER_END_MS.length)
}, 60_000)

describe('changes', () => {
  test('another size: another machine with the same data, and whoever comes meanwhile waits', async () => {
    const { host } = all
    const id = await all.ready()
    const { hosted } = await all.look()
    const [before] = [...host.sandboxes.keys()]
    const [volume] = [...host.volumes.keys()]
    const { runtime } = all.volumes.get(id)!
    expect((await all.ok('POST', '/size', { was: hosted!.edits, size: 'small' })).hosted!.edits).toBe(hosted!.edits)
    const asked = await all.ok('POST', '/size', { was: hosted!.edits, size: 'medium' })
    expect(asked.hosted).toMatchObject({ size: 'medium', state: 'ready', edits: hosted!.edits + 1 })
    const began = all.w.clock.now
    await all.run(id, 'changing')
    // the doors know it from now on: this one waits, and is answered by the new machine
    await Bun.sleep(1_100)
    const waiting = all.front(`${hosted!.address}/areas`, { headers: { accept: 'text/html' } })!
    await all.run(id, 'ready')
    expect(all.w.clock.now - began).toBeLessThan(60_000)
    const answer = await waiting
    const [after] = [...host.sandboxes.keys()]
    expect(after).not.toBe(before)
    expect([answer.status, await answer.text()]).toEqual([200, `a page of ${after}`])
    expect([[...host.sandboxes.keys()].length, [...host.volumes.keys()]]).toEqual([1, [volume]])
    expect(host.sandboxes.get(after!)!.request.env.NEXGILE_HOSTED_SIZE).toBe('medium')
    await all.settle(id)
    // the same Runtime, which needs no other code
    expect(all.volumes.get(id)!.runtime).toBe(runtime)
    expect(all.volumes.get(id)!.told.at(-1)!.studio.code).toBeNull()
    expect((await all.look()).hosted).toMatchObject({ state: 'ready', problem: null, readyAt: hosted!.readyAt })
  }, 60_000)

  test('settings: what is wrong is said at once, what is wrong only later goes back to those that work, and nobody reads a secret', async () => {
    const id = await all.ready()
    const read = async () => (await all.call('GET', '/settings', undefined, all.c.members.A.admin)).body
    const first = await read()
    expect(first).toMatchObject({ refusedText: null, secrets: [] })
    const refused = await all.call('PUT', '/settings', { was: first.edits, text: 'NOT-YAML', secrets: {} })
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([400, 'validation_failed', [{ path: 'areas', message: 'cannot be read' }]])
    expect(await read()).toEqual(first)

    const text = `${first.text}\n# one more line\n`
    const set = await all.call('PUT', '/settings', { was: first.edits, text, secrets: { ERP_KEY: 'a-made-up-erp-key', MAIL_KEY: 'a-made-up-mail-key' } })
    expect([set.status, set.body]).toEqual([200, { edits: first.edits + 1, text, refusedText: null, secrets: ['ERP_KEY', 'MAIL_KEY'] }])
    // it works, and takes them over
    expect((await all.look()).hosted).toMatchObject({ state: 'ready', takesOver: true })
    // somebody else had the page of before open
    const late = await all.call('PUT', '/settings', { was: first.edits, text: first.text, secrets: {} })
    expect([late.status, late.body.error.details]).toEqual([409, { reason: 'changed' }])
    await all.settle(id)
    expect(all.volumes.get(id)!.told.at(-1)).toMatchObject({ settings: text, secrets: { ERP_KEY: 'a-made-up-erp-key', MAIL_KEY: 'a-made-up-mail-key' } })
    expect((await all.look()).hosted).toMatchObject({ state: 'ready', takesOver: false })

    // it begins to start with these, and cannot
    const bad = `${text}# BREAKS-LATE\n`
    expect((await all.call('PUT', '/settings', { was: first.edits + 1, text: bad, secrets: { ERP_KEY: null, OTHER_KEY: 'another-made-up-key' } })).status).toBe(200)
    await all.run(id, '', all.env, async () => (await rowOf(id)).refused_settings !== null)
    await all.settle(id)
    expect(await read()).toEqual({ edits: first.edits + 2, text, refusedText: bad, secrets: ['ERP_KEY', 'MAIL_KEY', 'OTHER_KEY'] })
    expect(all.volumes.get(id)!.told.at(-1)).toMatchObject({ settings: text, secrets: { ERP_KEY: 'a-made-up-erp-key' } })
    expect((await all.look()).hosted).toMatchObject({ state: 'ready', problem: 'settings', refused: [{ field: '', message: 'The Runtime did not start with these settings. Its log says why.' }] })
    const told = await all.w.t.admin`select type, payload from notifications where payload ->> 'hostedId' = ${id}`
    expect(new Set(told.map((one: { type: string }) => one.type))).toEqual(new Set(['studio.hosted.needs_you']))
    expect(told[0].payload.why).toBe('settings')

    // the next good ones end it
    expect((await all.call('PUT', '/settings', { was: first.edits + 2, text: `${text}# better\n`, secrets: {} })).status).toBe(200)
    await all.settle(id)
    await all.run(id, '', all.env, async () => (await rowOf(id)).problem === null)
    expect((await all.look()).hosted).toMatchObject({ problem: null, refused: [] })
    // no secret and no key stands anywhere that somebody reads
    const seen = JSON.stringify([await read(), await all.look(), await all.w.t.admin`select details from audit_events where target_id = ${id}`])
    for (const secret of ['a-made-up-erp-key', 'a-made-up-secret', 'another-made-up-key', all.volumes.get(id)!.told[0]!.seed]) expect(seen).not.toContain(secret)
    expect((await all.w.t.admin`select secrets_encrypted from studio_hosted where id = ${id}`)[0].secrets_encrypted.toString()).not.toContain('erp-key')
  }, 60_000)

  test('its settings take as many secrets as the limit says, however they come', async () => {
    await all.ready()
    const { edits, text } = (await all.call('GET', '/settings')).body
    const some = (from: number, to: number) => Object.fromEntries(Array.from({ length: to - from }, (_, at) => [`KEY_${from + at}`, 'a-made-up-key']))
    const put = (was: number, secrets: Record<string, string | null>) => all.call('PUT', '/settings', { was, text, secrets })
    expect((await put(edits, some(0, L.secrets - 1))).status).toBe(200)
    const over = await put(edits + 1, some(500, 502))
    expect([over.status, over.body.error]).toEqual([422, expect.objectContaining({ code: 'limit_reached', message: 'Its settings can have at most 100 secrets.', details: { limit: 'studio_hosted_secrets', max: L.secrets } })])
    expect((await put(edits + 1, some(500, 501))).body.secrets).toHaveLength(L.secrets)
    // in a full list one can be written again, and one can come for one that goes
    expect((await put(edits + 2, some(0, 1))).status).toBe(200)
    expect((await put(edits + 3, { ...some(600, 601), KEY_0: null })).status).toBe(200)
    expect((await put(edits + 4, some(0, 1))).status).toBe(422)
  }, 60_000)

  test('the sign-in service: its own hosts are allowed, its secret goes to no other one, and the page says when it does not answer', async () => {
    const id = await all.ready()
    const told = () => all.volumes.get(id)!.told.at(-1)!
    expect(told().signIn).toEqual({ issuer: ISSUER, clientId: 'agents', clientSecret: 'a-made-up-secret', groupsClaim: 'groups', scopes: ['openid', 'groups'], trustAddresses: false, formerly: null })
    const set = (body: object) => all.ok('PUT', '/sign-in', body, all.c.members.A.admin)
    // left out, the secret of before stays
    let { hosted } = await set({ was: 1, issuer: ISSUER, clientId: 'agents', groupsClaim: 'roles' })
    expect(hosted!.signIn).toEqual({ issuer: ISSUER, clientId: 'agents', hasSecret: true, groupsClaim: 'roles', trustAddresses: false, formerly: [] })
    await all.settle(id)
    expect(told().signIn).toMatchObject({ clientSecret: 'a-made-up-secret', groupsClaim: 'roles' })
    // another service never sees it
    all.signIn.answers = false
    hosted = (await set({ was: hosted!.edits, issuer: 'https://other.acme.test', clientId: 'agents', trustAddresses: true, people: 'others' })).hosted
    expect(hosted!.signIn).toMatchObject({ hasSecret: false, trustAddresses: true })
    expect(hosted!.steps.find(({ step }) => step === 'sign_in')!.doneAt).toBeNull()
    await all.settle(id)
    expect(told().signIn).toEqual({ issuer: 'https://other.acme.test', clientId: 'agents', clientSecret: null, groupsClaim: 'groups', scopes: ['openid', 'profile', 'email'], trustAddresses: true, formerly: [] })
    await all.run(id, '', all.env, async () => (await rowOf(id)).told_problem_at !== null)
    expect((await all.look()).hosted).toMatchObject({ problem: 'sign_in', ownAddresses: [{ why: 'studio' }, { why: 'files' }, { address: 'other.acme.test', why: 'sign_in' }] })
    all.signIn.answers = true
    await all.run(id, '', all.env, async () => (await rowOf(id)).problem === null)
    await all.settle(id)
    expect(told().signIn!.scopes).toEqual(['openid', 'groups'])
    expect((await all.look()).hosted!.ownAddresses.map(({ address }) => address)).toEqual(expect.arrayContaining(['other.acme.test', 'keys.acme.test']))
    for (const issuer of ['http://login.acme.test', 'https://u:p@login.acme.test', 'https://login.acme.test/?a=1', 'login']) expect((await all.call('PUT', '/sign-in', { was: hosted!.edits, issuer, clientId: 'x' })).status).toBe(400)
  }, 60_000)

  test('another sign-in service: the customer says whether its people are the same, and only then somebody is found by their address', async () => {
    const id = await all.ready()
    const told = () => all.volumes.get(id)!.told.at(-1)!.signIn!.formerly
    const day = (days: number) => new Date(all.env.now() + days * 86_400_000).toISOString().slice(0, 10)
    const put = async (issuer: string, people?: string) => all.call('PUT', '/sign-in', { was: (await all.look()).hosted!.edits, issuer, clientId: 'agents', ...(people && { people }) }, all.c.members.A.admin)
    const answers = async () => { await all.run(id, '', all.env, async () => (await rowOf(id)).sign_in_at !== null); await all.settle(id) }
    // the same one, with a slash or another client, is no other service
    expect((await put(`${ISSUER}/`)).status).toBe(200)
    await answers()
    expect(told()).toBeNull()
    expect((await put(ISSUER)).status).toBe(200)
    await answers()
    // another one: nothing is changed before they say it
    const asked = await put('https://new.acme.test')
    expect([asked.status, asked.body.error.details]).toEqual([400, [{ path: 'people', message: 'says whether the people of this service are the same as those of the one before: "same" or "others"' }]])
    expect((await put('https://new.acme.test', 'perhaps')).status).toBe(400)
    expect((await all.look()).hosted!.signIn!.issuer).toBe(ISSUER)
    const first = (await put('https://new.acme.test', 'same')).body.hosted!
    expect(first.signIn!.formerly).toEqual([{ issuer: ISSUER, until: day(90) }])
    // it was written wrong, and never answered: nobody came through it, so nothing is asked again and what was said holds on
    const second = (await put('https://newer.acme.test')).body.hosted!
    expect(second.signIn!.formerly).toEqual(first.signIn!.formerly)
    await answers()
    expect(told()).toEqual([{ issuer: ISSUER, until: day(90) }])
    // and once more another one: those of both before are found
    expect((await put('https://third.acme.test', 'same')).body.hosted!.signIn!.formerly).toEqual([{ issuer: 'https://newer.acme.test', until: day(90) }, { issuer: ISSUER, until: day(90) }])
    await answers()
    // back to the first one: it is none of before any more
    expect((await put(ISSUER, 'same')).body.hosted!.signIn!.formerly.map(({ issuer }: { issuer: string }) => issuer)).toEqual(['https://third.acme.test', 'https://newer.acme.test'])
    await answers()
    // other people: nobody is found, and the machine hears that it was said
    expect((await put('https://sold.acme.test', 'others')).body.hosted!.signIn!.formerly).toEqual([])
    await answers()
    expect(told()).toEqual([])
    const said = (await all.w.t.admin`select details from audit_events where target_id = ${id} and action = 'studio.hosted.sign_in_changed' order by occurred_at desc, id desc limit 2`) as { details: unknown }[]
    expect(said.map(({ details }) => details)).toEqual([{ host: 'sold.acme.test', people: 'others' }, { host: new URL(ISSUER).host, people: 'same' }])
  }, 60_000)

  test('a new key: the ones of before stay, and there is an end to it', async () => {
    const id = await all.ready()
    const [before] = all.volumes.get(id)!.told.at(-1)!.encryptionKeys
    await all.later(MINUTE)
    const { hosted } = await all.ok('POST', '/key/renew', { was: 1 })
    expect(Date.parse(hosted!.key.renewedAt)).toBe(all.w.clock.now)
    await all.settle(id)
    const { encryptionKeys } = all.volumes.get(id)!.told.at(-1)!
    expect(encryptionKeys).toHaveLength(2)
    expect(encryptionKeys[1]).toEqual(before)
    for (let edits = 2; edits < L.keys; edits++) await all.ok('POST', '/key/renew', { was: edits })
    const full = await all.call('POST', '/key/renew', { was: L.keys })
    expect([full.status, full.body.error.code, full.body.error.details]).toEqual([422, 'limit_reached', { limit: 'studio_hosted_keys', max: L.keys }])
  }, 60_000)

  test('it stays after all: it works again, the file is gone, and the next end makes another one', async () => {
    const { s3 } = all
    const id = await all.ready()
    const files = () => [...[...s3.buckets.values()][0]!.keys()]
    let { hosted } = await all.ok('POST', '/leave', { was: 1 })
    expect((await all.call('POST', '/size', { was: hosted!.edits, size: 'medium' })).body.error.details).toEqual({ reason: 'leaving' })
    expect((await all.call('GET', '/export')).body.error.details).toEqual({ reason: 'not_made' })
    await all.run(id, '', all.env, async () => (await rowOf(id)).export_at !== null)
    expect(all.volumes.get(id)!.told.at(-1)!.isPaused).toBe(true)
    expect(files()).toHaveLength(1)
    const [first] = files()
    hosted = (await all.look()).hosted
    hosted = (await all.ok('POST', '/stay', { was: hosted!.edits })).hosted
    expect(hosted).toMatchObject({ state: 'changing', leaving: null })
    await all.run(id, 'ready')
    await all.settle(id)
    expect(files()).toEqual([])
    await Bun.sleep(1_100)
    expect((await all.front(`${hosted!.address}/areas`)!).status).toBe(200)
    await all.ok('POST', '/leave', { was: hosted!.edits })
    await all.run(id, '', all.env, async () => (await rowOf(id)).export_at !== null)
    expect(files()).toHaveLength(1)
    expect(files()).not.toEqual([first])
    // nobody says a word for thirty days
    await all.later(L.leavingDays * DAY - MINUTE)
    await all.run(id, '', all.env, async () => (await rowOf(id)).next_at.getTime() > all.w.clock.now)
    expect((await rowOf(id)).state).toBe('leaving')
    await all.run(id, 'ended')
    expect((await all.look()).hosted!.ended).toEqual({ why: 'over', by: null })
    expect(all.left()).toEqual([])
  }, 60_000)
})

describe('the switches', () => {
  const errorOf = ({ status, body }: { status: number; body: { error?: { code: string } } }) => [status, body.error?.code]
  const OFF = [403, 'feature_disabled']

  test('without a region, for other organisations alone, and with the switch of the organisation off, nobody orders and nothing in the browser leads to it', async () => {
    const { w, c, config } = all
    const { owner } = c.members.A
    const path = `/api/v1/orgs/${c.orgA.id}/studio/hosted`
    const flags = new FlagService({ env: 'test', source: dbFlagSource(w.t.db), logger: w.deps.logger })
    const apps = {
      'no region': w.app({ config: { hosted: null } }), 'nobody yet': w.app({ config: { hosted: { ...config, for: [] } } }), 'somebody else': w.app({ config: { hosted: { ...config, for: ['somebody-else'] } } }),
      'the switch is off': w.app({ config: { hosted: config }, deps: { flags } }),
    }
    for (const [why, app] of Object.entries(apps)) {
      for (const [method, more, body] of [['GET', '', undefined], ['POST', '', ORDER], ['GET', '/settings', undefined], ['POST', '/addresses', { address: 'erp.acme.test' }]] as const) {
        expect([why, method, more, ...errorOf(await app.call(owner, method, path + more, body))]).toEqual([why, method, more, ...OFF])
      }
    }
    expect(await w.t.admin`select 1 from studio_hosted`).toHaveLength(0)
    // with neither trials nor these, the page of the Runtimes does not name them, although the switch is on
    const switchOf = async (app: (typeof apps)['no region']) => (await app.call(owner, 'GET', `/api/v1/orgs/${c.orgA.id}/flags`)).body.flags['studio.gaps.hst']
    expect([await switchOf(w.app({ config: { hosted: null, trials: null } })), await switchOf(w.app({ config: { hosted: config, trials: null } }))]).toEqual([false, true])
    const [{ slug }] = (await w.t.admin`select slug from organizations where id = ${c.orgA.id}`) as unknown as [{ slug: string }]
    const named = w.app({ config: { hosted: { ...config, for: [slug] } } })
    expect((await named.call(owner, 'GET', path)).body.offer.regions).toHaveLength(2)
  }, 60_000)

  test('switched off for new orders, one that is there goes on, can be changed and ended, and no other one follows it', async () => {
    const { w, c, config } = all
    const { owner } = c.members.A
    const id = await all.ready()
    const app = w.app({ config: { hosted: { ...config, for: [] } } })
    const call = (method: string, more: string, body?: object) => app.call(owner, method, `/api/v1/orgs/${c.orgA.id}/studio/hosted${more}`, body)
    const looked = await call('GET', '')
    expect([looked.status, looked.body.hosted.state, looked.body.offer.regions]).toEqual([200, 'ready', []])
    expect((await call('POST', '/size', { was: looked.body.hosted.edits, size: 'medium' })).status).toBe(200)
    await all.settle(id)
    expect((await call('GET', '')).body.hosted).toMatchObject({ state: 'ready', size: 'medium' })
    expect((await call('POST', '/end', { hostedId: id })).status).toBe(200)
    await all.run(id, 'ended')
    // its proof can still be read, and nothing new is made
    expect((await call('GET', '')).body.hosted.deleted.parts).toHaveLength(STUDIO_HOSTED_PARTS.length)
    expect(errorOf(await call('POST', '', ORDER))).toEqual(OFF)
    expect(await w.t.admin`select 1 from studio_hosted where org_id = ${c.orgA.id}`).toHaveLength(1)
  }, 60_000)
})

describe('who may, and how many', () => {
  test('an Owner orders, sizes, takes along and ends; an Owner or Admin says who comes in and what it reaches; everybody of the organisation looks', async () => {
    const { owner, admin, editor, viewer } = all.c.members.A
    const id = await all.ready()
    const asks: Array<[string, string, object | undefined, 'order' | 'manage']> = [
      ['POST', '', ORDER, 'order'], ['POST', '/size', { was: 0, size: 'medium' }, 'order'], ['PUT', '/key', { was: 0, key: { kind: 'ours' } }, 'order'], ['POST', '/key/renew', { was: 0 }, 'order'], ['POST', '/leave', { was: 0 }, 'order'],
      ['POST', '/stay', { was: 0 }, 'order'], ['POST', '/end', { hostedId: Bun.randomUUIDv7() }, 'order'], ['GET', '/export', undefined, 'order'], ['GET', '/export/keys', undefined, 'order'],
      ['PUT', '/sign-in', { was: 99, issuer: ISSUER, clientId: 'x' }, 'manage'], ['POST', '/addresses', { address: 'erp.acme.test' }, 'manage'], ['POST', '/addresses/remove', { address: 'erp.acme.test' }, 'manage'],
      ['PUT', '/domain', { was: 0, domain: 'agents.acme.test' }, 'manage'], ['POST', '/domain/look', {}, 'manage'], ['POST', '/domain/use', { was: 0, use: true }, 'manage'], ['GET', '/settings', undefined, 'manage'], ['PUT', '/settings', { was: 99, text: 'x', secrets: {} }, 'manage'],
    ]
    for (const [method, path, body, right] of asks) {
      const said = async (who: typeof owner) => (await all.call(method, path, body, who)).status
      expect([path, await said(editor), await said(viewer)]).toEqual([path, 403, 403])
      const byAdmin = await said(admin)
      if (right === 'order') expect([path, byAdmin]).toEqual([path, 403])
      else expect([path, byAdmin === 403]).toEqual([path, false])
      expect([path, (await said(owner)) === 403]).toEqual([path, false])
    }
    // somebody of another organisation finds nothing, whatever they ask
    for (const [method, path, body] of asks) expect([path, (await all.call(method, path, body, all.c.members.B.owner)).status]).toEqual([path, 404])
    expect((await all.look(viewer)).hosted!.id).toBe(id)
    expect((await all.look(all.c.members.B.owner, all.c.orgB.id)).hosted).toBeNull()
  }, 60_000)

  test('what an Owner alone does asks for a sign-in of the last minutes', async () => {
    const { w, c } = all
    const id = await all.ready()
    await w.t.admin`update user_sessions set authenticated_at = ${new Date(w.clock.now - (L.recentMinutes + 1) * MINUTE)}`
    for (const [method, path, body] of [['POST', '/size', { was: 1, size: 'medium' }], ['POST', '/leave', { was: 1 }], ['POST', '/end', { hostedId: id }], ['GET', '/export', undefined], ['GET', '/export/keys', undefined], ['POST', '/key/renew', { was: 1 }], ['PUT', '/key', { was: 1, key: { kind: 'ours' } }], ['POST', '', ORDER]] as const) {
      const said = await all.call(method, path, body)
      expect([path, said.status, said.body.error.code]).toEqual([path, 401, 'reauth_required'])
    }
    expect((await all.call('POST', '/addresses', { address: 'erp.acme.test' }, c.members.A.admin)).status).toBe(200)
    await w.t.admin`update user_sessions set authenticated_at = ${new Date(w.clock.now)}`
    expect((await all.call('POST', '/size', { was: 1, size: 'medium' })).status).toBe(200)
  }, 60_000)

  test('one for each organisation, and as many as the region has places', async () => {
    const { c } = all
    const { hosted } = await all.order()
    const again = await all.call('POST', '', ORDER)
    expect([again.status, again.body.error.details]).toEqual([409, { reason: 'is_there' }])
    // two at the same moment
    const two = await Promise.all([1, 2].map(() => all.call('POST', '', ORDER, c.members.B.owner, c.orgB.id)))
    expect(two.map(({ status }) => status).sort()).toEqual([201, 409])
    await all.w.t.admin`delete from studio_hosted where org_id = ${c.orgB.id}`
    // the settings of the region have five places
    const orgs = await all.w.t.admin`insert into organizations (id, name, slug) select gen_random_uuid(), 'Made up ' || i, 'made-up-' || i || '-' || floor(random() * 1e9)::int from generate_series(1, 4) i returning id`
    for (const { id } of orgs) await all.w.t.admin`insert into studio_hosted (id, org_id, label, region, size, image, created_at, key_at, settings, state_at, next_at) values (gen_random_uuid(), ${id}, ${id.replaceAll('-', '').slice(0, 20)}, 'eu', 'small', 'x', now(), now(), '', now(), now() + interval '1 year')`
    const full = await all.call('POST', '', ORDER, c.members.B.owner, c.orgB.id)
    expect([full.status, full.body.error.details]).toEqual([422, { limit: 'studio_hosted', max: 5 }])
    expect((await all.look(c.members.B.owner, c.orgB.id)).offer.regions.map(({ code, isFull }) => [code, isFull])).toEqual([['eu', true], ['us', false]])
    expect((await all.call('POST', '', { ...ORDER, region: 'us' }, c.members.B.owner, c.orgB.id)).status).toBe(201)
    expect((await all.call('POST', '', { ...ORDER, region: 'mars' }, c.members.B.owner, c.orgB.id)).body.error.details).toEqual([{ path: 'region', message: 'is none of those that are offered' }])
    expect(hosted!.state).toBe('making')
    await all.w.t.admin`delete from organizations where slug like 'made-up-%'`
  }, 60_000)

  test('what it reaches: names alone, as the gateway reads them, and with a limit', async () => {
    const id = await all.ready()
    const { admin } = all.c.members.A
    const allow = (address: string, note = '') => all.call('POST', '/addresses', { address, note }, admin)
    let { body } = await allow('https://ERP.Acme.test/', 'orders and parts')
    expect(body.hosted.addresses).toMatchObject([{ address: 'erp.acme.test', note: 'orders and parts', addedBy: { id: admin.userId } }])
    body = (await allow('erp.acme.test')).body
    expect(body.hosted.addresses).toHaveLength(1)
    expect(body.hosted.edits).toBe(1)
    for (const wrong of ['10.0.0.1', '*', '*.test', 'localhost', 'https://a.test/path', 'a.test:99999', '0x7f000001', '']) expect([wrong, (await allow(wrong)).status]).toEqual([wrong, 400])
    await all.w.t.admin`insert into studio_hosted_addresses (org_id, hosted_id, address, added_at) select ${all.c.orgA.id}, ${id}, 'n' || i || '.acme.test', now() from generate_series(1, ${L.addresses - 1}) i`
    expect((await allow('one-more.acme.test')).body.error.details).toEqual({ limit: 'studio_hosted_addresses', max: L.addresses })
    const less = await all.ok('POST', '/addresses/remove', { address: 'erp.acme.test' }, admin)
    expect(less.hosted!.addresses).toHaveLength(L.addresses - 1)
    expect((await allow('one-more.acme.test')).status).toBe(200)
    expect((await actionsOf(id)).filter((action) => action.includes('address'))).toEqual(['studio.hosted.address_allowed', 'studio.hosted.address_closed', 'studio.hosted.address_allowed'])
  }, 60_000)

  test('its row among the Runtimes is changed by nobody', async () => {
    await all.ready()
    const { w, c } = all
    const { hosted } = await all.look()
    for (const [method, rest, body] of [['PATCH', '', { name: 'Mine' }], ['DELETE', '', undefined], ['POST', '/code', {}], ['POST', '/take-back', {}]] as const) {
      const said = await w.call(c.members.A.owner, method, `/api/v1/orgs/${c.orgA.id}/studio/runtimes/${hosted!.runtimeId}${rest}`, body)
      if (said.status === 404 && !said.body.error?.details) continue
      expect([method, rest, said.status, said.body.error.details]).toEqual([method, rest, 409, { reason: 'hosted' }])
    }
    expect((await all.look()).hosted!.runtimeId).toBe(hosted!.runtimeId)
  }, 60_000)
})
