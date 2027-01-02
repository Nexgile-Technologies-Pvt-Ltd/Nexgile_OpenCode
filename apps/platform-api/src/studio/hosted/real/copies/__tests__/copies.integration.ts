/**
 * The copies of a hosted Runtime as the service keeps them (RDY-7), on a real PostgreSQL, the platform's fake of a place for machines and a made-up second place: one a day, each tried, what is too old deleted; back to a moment, with a second
 * person; the volume lost; the export while it works. updates.integration.ts has its versions, and copies.real.integration.ts the real program.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { STUDIO_HOSTED_COPIES as C, STUDIO_HOSTED_LIMITS as L } from '@nexgile/platform-client'
import { type HostedWorld, hostedWorld } from '../../__tests__/hosted-world.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
let all: HostedWorld
beforeAll(async () => {
  all = await hostedWorld({ hasCopies: true, config: { watch: { places: [], promise: null, operators: ['operator@nexgile.test'], support: [] } } })
}, 120_000)
afterAll(() => all?.close())
afterEach(async () => {
  await all.clear()
  await all.w.t.admin`delete from email_outbox`
  await all.w.t.admin`delete from notifications`
})

const rowOf = async (id: string) => (await all.w.t.admin`select * from studio_hosted where id = ${id}`)[0]!
type Restore = Record<'kind' | 'state' | 'copy_id' | 'to_kind', string> & Record<'problem' | 'old_space' | 'machine_id', string | null>
const restoresOf = (id: string): Promise<Restore[]> => all.w.t.admin`select kind, state, problem, copy_id, point_id, to_kind, old_space, space_gone_at, machine_id from studio_hosted_restores where hosted_id = ${id} order by asked_at, id`
/** Until this is so. */
const until = (id: string, isSo: () => Promise<boolean>) => all.run(id, '', all.env, isSo)
const made = (id: string) => until(id, async () => (await all.copies()).whole !== null && all.volumes.get(id)!.copies!.base?.id === (await all.copies()).whole!.id)
/** The machines and volumes at the place. */
const there = () => [all.host.sandboxes.size, all.host.volumes.size]
/** So long nothing happens; then what is due is done. */
async function passes(id: string, ms: number): Promise<void> {
  await all.later(ms)
  await calm(id)
}
/** Until nothing is under way any more: neither a copy nor a machine beside it. */
const calm = (id: string) =>
  until(id, async () => {
    const [copy] = await all.w.t.admin`select 1 from studio_hosted_copies where hosted_id = ${id} and state = 'making'`
    const [beside] = await all.w.t.admin`select 1 from studio_hosted_restores where hosted_id = ${id} and kind <> 'asked' and (ended_at is null or machine_id is not null or (begun_at is not null and space_gone_at is null and old_space is null and id <> ${(await rowOf(id)).space_id}))`
    const { next_at: next, state } = await rowOf(id)
    return !copy && !beside && state === 'ready' && next.getTime() > all.w.clock.now + 30_000
  })
const actionsOf = async (id: string): Promise<string[]> => (await all.w.t.admin`select action from audit_events where target_id = ${id} order by occurred_at, id`).map(({ action }: { action: string }) => action)
type Told = { what?: string; problem?: string | null; name?: string | null; moment?: string | null }
/** What the operators heard. */
const operatorsHeard = async (): Promise<Told[]> => (await all.w.t.admin`select data from email_outbox where template = 'studio.hosted.operators' order by created_at, id`).map(({ data }: { data: { payload: Told } }) => data.payload ?? data)
/** What this person found in Studio about the copies. */
const heardBy = async ({ userId }: { userId: string }): Promise<string[]> =>
  (await all.w.t.admin`select type, payload from notifications where user_id = ${userId} and type like 'studio.hosted.%' order by created_at, id`).map(({ type, payload }: { type: string; payload: Told }) => `${type.slice(14)} ${payload.what ?? ''}`.trim())
const reasonOf = ({ status, body }: { status: number; body: { error?: { code: string; details?: { reason?: string } } } }) => [status, body.error?.details?.reason ?? body.error?.code]
const again = () => all.w.t.admin`update user_sessions set authenticated_at = ${new Date(all.w.clock.now)}`

test('a whole copy at once and then one a day, each moment in between, what is too old goes, and each month one is tried by itself', async () => {
  const id = await all.ready()
  const began = all.w.clock.now
  await made(id)
  const first = await all.copies()
  expect(first).toMatchObject({ hostedId: id, hasPlace: true, problem: null, update: null, export: null, restore: null, others: 1, window: { day: 0, hour: 2, timeZone: 'Europe/Berlin' }, whole: { why: 'daily', state: 'made', rows: 1_200, bytes: 5_000_000 } })
  expect(Date.parse(first.whole!.at!) - began).toBeLessThan(2 * MINUTE)
  await until(id, async () => (await all.copies()).tried !== null)
  expect((await all.copies()).tried).toMatchObject({ kind: 'tried', state: 'done', problem: null, askedBy: null, found: { rows: 1_200, runs: 12, openRuns: 2, files: 2 }, mayAnswer: false })
  // nothing is left of the machine that tried it
  await calm(id)
  expect(there()).toEqual([1, 1])
  // its machine writes with one key and the ones beside it only read with another. Each has its own user in the second place
  expect([...all.second.users.keys()].sort()).toEqual([`nexgile-copies-${id.replaceAll('-', '')}`, `nexgile-copies-${id.replaceAll('-', '')}-reader`])

  for (let day = 0; day < 3; day++) await passes(id, DAY)
  const some = await all.copies()
  expect(some.days).toHaveLength(4)
  expect(some.moments).toEqual([{ from: first.whole!.at!, to: some.copiedUntil! }])
  expect(all.w.clock.now - Date.parse(some.copiedUntil!)).toBeLessThan(2 * MINUTE)

  for (let day = 3; day < 39; day++) await passes(id, DAY)
  const late = await all.copies()
  // 35 days, and the one of today
  expect(late.days.length).toBeGreaterThanOrEqual(C.days)
  expect(late.days.length).toBeLessThanOrEqual(C.days + 1)
  expect(all.w.clock.now - Date.parse(late.days.at(-1)!.at)).toBeLessThanOrEqual(C.days * DAY + 6 * HOUR)
  expect(Math.round((all.w.clock.now - Date.parse(late.moments[0]!.from)) / HOUR)).toBe(C.everyMomentDays * 24)
  // the place has the same as the page: of one that is deleted, nothing
  const files = [...all.second.buckets.values()].flatMap((files) => [...files.keys()])
  const bases = new Set(files.filter((key) => key.startsWith('base/')).map((key) => key.split('/')[1]))
  const states = await all.w.t.admin`select id::text as id, state, deleted_at from studio_hosted_copies where hosted_id = ${id}`
  expect(new Set(states.filter(({ state }: { state: string }) => state === 'made').map((one: { id: string }) => one.id))).toEqual(bases)
  expect(states.filter(({ state }: { state: string }) => state === 'deleted').every((one: { deleted_at: Date | null }) => one.deleted_at !== null)).toBe(true)
  expect(states.some(({ state }: { state: string }) => state === 'deleted')).toBe(true)
  // tried twice by now, a month apart
  const tried = (await restoresOf(id)).filter(({ kind }) => kind === 'tried')
  expect(tried.map(({ state }) => state)).toEqual(['done', 'done'])
  expect(await actionsOf(id)).toEqual(['studio.hosted.ordered', 'studio.hosted.sign_in_changed', 'studio.hosted.tried', 'studio.hosted.tried'])
  expect(there()).toEqual([1, 1])

  // a place that says "deleted" and keeps the file, as one with a hold on it does: it counts as there until nothing of it is
  const oldest = (await all.copies()).days.at(-1)!.id
  const stateOf = async () => (await all.w.t.admin`select state from studio_hosted_copies where id = ${oldest}`)[0]!.state as string
  const holding = [...all.second.buckets.values()].filter((bucket) => [...bucket.keys()].some((key) => key.startsWith('base/')))
  for (const bucket of holding) bucket.delete = () => true
  await passes(id, 2 * DAY)
  expect(await stateOf()).toBe('made')
  for (const bucket of holding) Reflect.deleteProperty(bucket, 'delete')
  await passes(id, DAY)
  expect(await stateOf()).toBe('deleted')
}, 110_000)

describe('what goes wrong with them', () => {
  test('the second place is away: the Runtime works on, the page says since when, and the operators hear of it once a day', async () => {
    const id = await all.ready()
    await made(id)
    await calm(id)
    // once a day is once in a day of UTC: the two hours that follow lie in one, whenever this runs
    const ofToday = DAY - (all.w.clock.now % DAY)
    if (ofToday < 3 * HOUR) await passes(id, ofToday)
    const volume = all.volumes.get(id)!
    const before = (await all.copies()).copiedUntil!
    Object.assign(volume.copies!, { until: before, problem: 'away' })
    await passes(id, 10 * MINUTE)
    expect(await all.copies()).toMatchObject({ problem: 'away', copiedUntil: before })
    expect(await operatorsHeard()).toEqual([])
    await passes(id, 30 * MINUTE)
    await passes(id, HOUR)
    expect(await operatorsHeard()).toMatchObject([{ what: 'not_copied', problem: 'away', region: 'eu' }])
    expect((await all.look()).hosted).toMatchObject({ state: 'ready', problem: null })
    Object.assign(volume.copies!, { until: undefined, problem: null })
    await passes(id, MINUTE)
    expect((await all.copies()).problem).toBeNull()
    // a full place gets no better by itself: that is said at once
    Object.assign(volume.copies!, { problem: 'full' })
    await passes(id, 2 * MINUTE)
    expect((await operatorsHeard()).filter(({ problem }) => problem === 'full')).toMatchObject([{ what: 'not_copied', region: 'eu' }])
  })

  test('one that cannot be tried without a fault: the page says it, an operator hears of it, and it is tried again the next day', async () => {
    all.brings.push({ fails: 'record' }, { isBroken: true }, {})
    const id = await all.ready()
    await made(id)
    await calm(id)
    expect((await all.copies()).tried).toMatchObject({ state: 'failed', problem: 'record' })
    expect(await operatorsHeard()).toMatchObject([{ what: 'not_whole', problem: 'record' }])
    expect(await heardBy(all.c.members.A.owner)).toEqual([])
    await passes(id, 25 * HOUR)
    expect((await all.copies()).tried).toMatchObject({ state: 'failed', problem: 'copy' })
    await passes(id, 25 * HOUR)
    expect((await all.copies()).tried).toMatchObject({ state: 'done', problem: null })
    expect(there()).toEqual([1, 1])
  })
})

describe('back to a moment', () => {
  const REASON = 'The flow of the support deleted the wrong orders'
  /** One that worked for a day, and has a copy of the day before too. */
  async function worked(): Promise<{ id: string; at: string }> {
    const id = await all.ready()
    await made(id)
    await calm(id)
    await passes(id, DAY)
    await again()
    return { id, at: new Date(all.w.clock.now - 3 * HOUR).toISOString() }
  }
  const ask = (id: string, at: string, who = all.c.members.A.owner) => all.call('POST', '/restores', { hostedId: id, to: { at }, reason: REASON }, who)

  test('an Owner asks, somebody else says yes, people look at it beside the Runtime, and it takes its place with what was done since written down', async () => {
    const { owner, admin, viewer } = all.c.members.A
    const { id, at } = await worked()
    const asked = await all.change('POST', '/restores', { hostedId: id, to: { at }, reason: REASON })
    const { restore } = asked
    expect(restore).toMatchObject({ kind: 'asked', state: 'asked', moment: at, askedBy: { id: owner.userId }, reason: REASON, answeredBy: null, address: null, mayAnswer: false, progress: null, found: null })
    expect(Date.parse(restore!.until!) - all.w.clock.now).toBe(C.answerHours * HOUR)
    expect((await all.copies(admin)).restore!.mayAnswer).toBe(true)
    expect((await all.copies(viewer)).restore!.mayAnswer).toBe(false)
    await passes(id, 10 * MINUTE)
    // nothing begins before the second person
    expect(there()).toEqual([1, 1])
    expect(await heardBy(admin)).toEqual(['restore asked'])
    // the one who asked is not the second person, whatever their role is
    expect(reasonOf(await all.call('POST', `/restores/${restore!.id}/answer`, { yes: true }))).toEqual([409, 'same_person'])

    all.brings.push({ isSlow: true })
    const yes = await all.change('POST', `/restores/${restore!.id}/answer`, { yes: true }, admin)
    expect(yes.restore).toMatchObject({ state: 'making', answeredBy: { id: admin.userId }, until: null, mayAnswer: false })
    await until(id, async () => (await all.copies()).restore!.progress !== null)
    expect((await all.copies()).restore!.progress).toEqual({ phase: 'copy', done: 40, all: 100 })
    expect((await all.look()).hosted!.state).toBe('ready')
    const beside = all.volumes.get(restore!.id)!
    expect(beside.told).toHaveLength(1)
    const [spec] = beside.told
    const main = (await all.look()).hosted!
    // it knows the sign-in and the keys, and has no code for Studio, no key that writes, and an address of its own
    expect(spec).toMatchObject({ use: 'look', begin: { kind: 'copy', id: restore!.id, to: { kind: 'at', at } }, signInBack: main.redirectAddress, studio: { code: null }, isPaused: false })
    expect(spec!.address).not.toBe(main.address)
    expect([...all.second.users.get(`nexgile-copies-${id.replaceAll('-', '')}-reader`)!]).toEqual([(spec!.copies!.place as { bucket: { accessKeyId: string } }).bucket.accessKeyId])
    expect([...all.s3.users.get(`nexgile-hosted-${id.replaceAll('-', '')}-reader`)!]).toEqual([spec!.bucket!.accessKeyId])
    // the machine ends, and the next one goes on with the volume
    for (const [name, { request }] of all.host.sandboxes) if (request.labels['nexgile.workspace'] === restore!.id) all.host.crash(name, 1, 'made up')
    await until(id, async () => (await all.copies()).restore!.state === 'ready')
    const ready = (await all.copies()).restore!
    expect(ready).toMatchObject({ state: 'ready', address: spec!.address, moment: at, progress: null })
    expect(Date.parse(ready.until!) - Date.parse(ready.readyAt!)).toBe(C.lookDays * DAY)
    expect(await heardBy(admin)).toEqual(['restore asked', 'restore ready'])

    // people come to it by its own address, and sign in with the service of before, which knows the one of the Runtime alone
    await Bun.sleep(1_100)
    const page = { headers: { accept: 'text/html', 'sec-fetch-dest': 'document' } }
    all.came.length = 0
    expect((await all.front(`${ready.address}/areas`, page)!).status).toBe(200)
    expect(all.came[0]!.machine).not.toBe((await rowOf(id)).machine_id)
    const to = new URL((await all.front(`${ready.address}/sign-in`, page)!).headers.get('location')!)
    const label = new URL(ready.address!).hostname.split('.')[0]!
    expect([to.host, to.searchParams.get('redirect_uri'), to.searchParams.get('state')]).toEqual(['login.customer.test', main.redirectAddress, `look_${label}_s-1/ä`])
    const back = await all.front(`${main.redirectAddress}?${new URLSearchParams({ code: 'c 1', state: to.searchParams.get('state')! })}`, page)!
    expect([back.status, back.headers.get('location')]).toEqual([303, `${ready.address}/sign-in/callback?code=c+1&state=s-1%2F%C3%A4`])
    // nobody is sent anywhere with a word that names no copy of this Runtime
    const strange = await all.front(`${main.redirectAddress}?code=c&state=look_${'a'.repeat(20)}_s`, page)!
    expect([strange.status, strange.headers.get('location'), all.came.at(-1)!.path]).toEqual([303, '/areas', `/sign-in/callback?code=c&state=look_${'a'.repeat(20)}_s`])
    // the one of before is told as always
    expect(new URL((await all.front(`${main.address}/sign-in`, page)!).headers.get('location')!).searchParams.get('state')).toBe('s-1/ä')

    // from now on nobody but an Owner does more with it
    expect(reasonOf(await all.call('POST', `/restores/${restore!.id}/use`, {}, admin))).toEqual([403, 'forbidden'])
    const volume = all.volumes.get(id)!
    volume.doneSince = 7
    await again()
    const [besideName] = [...all.host.sandboxes].find(([, { request }]) => request.labels['nexgile.workspace'] === restore!.id)!
    all.host.requests.length = 0
    expect((await all.change('POST', `/restores/${restore!.id}/use`, {})).restore!.state).toBe('using')
    await until(id, async () => (await all.look()).hosted!.state === 'changing')
    // whoever comes waits
    expect((await all.look()).hosted!.state).toBe('changing')
    await all.run(id, 'ready')
    expect(volume.since).toEqual([{ id: restore!.id, after: at }])
    // the database beside it ends in peace before another machine gets its volume
    const beforeIt = all.host.requests.filter(({ op, payload }) => ['stopSandbox', 'deleteSandbox'].includes(op) && (payload as { name: string }).name === besideName)
    expect(beforeIt.slice(0, 2)).toEqual([{ op: 'stopSandbox', payload: { name: besideName, graceSeconds: 45 } }, { op: 'deleteSandbox', payload: { name: besideName } }])
    const startsAt = all.host.requests.findIndex(({ op, payload }) => op === 'createSandbox' && JSON.stringify(payload).includes(restore!.id))
    expect(startsAt).toBeGreaterThan(all.host.requests.findIndex(({ op, payload }) => op === 'deleteSandbox' && (payload as { name: string }).name === besideName))
    const row = await rowOf(id)
    expect(row.space_id).toBe(restore!.id)
    // it is its own from now on: the next machine finds it there
    expect(row.begins).toBeNull()
    const told = beside.told.at(-1)!
    expect(told).toMatchObject({ use: 'work', address: main.address, begin: { kind: 'copy', id: restore!.id } })
    // its address of before leads nowhere now
    await Bun.sleep(1_100)
    expect((await all.front(`${ready.address}/areas`, page)!).status).toBe(404)
    const over = (await all.copies()).restore!
    expect(over).toMatchObject({ state: 'done', address: null, found: { doneSince: 7, files: 2 }, endedBy: { id: owner.userId } })
    expect(await heardBy(admin)).toEqual(['restore asked', 'restore ready', 'restore used'])
    await calm(id)
    // the volume of before stays for a week
    expect(there()).toEqual([1, 2])
    expect(await actionsOf(id)).toEqual(expect.arrayContaining(['studio.hosted.restore_asked', 'studio.hosted.restore_answered', 'studio.hosted.restore_used', 'studio.hosted.restored']))
    for (let day = 0; day < C.oldDays; day++) await passes(id, DAY)
    await passes(id, HOUR)
    expect(there()).toEqual([1, 1])
    // and the Runtime goes on being copied from its new place
    expect(all.w.clock.now - Date.parse((await all.copies()).copiedUntil!)).toBeLessThan(5 * MINUTE)

    // its end finds everything of it, also what it is not on any more
    await again()
    await all.ok('POST', '/leave', { was: (await all.look()).hosted!.edits })
    await all.ok('POST', '/end', { hostedId: id })
    await all.run(id, 'ended')
    expect(all.left()).toEqual([])
    expect((await all.copies()).days).toEqual([])
  }, 60_000)

  test('what is refused', async () => {
    const { owner, admin, editor } = all.c.members.A
    const { id, at } = await worked()
    const { days, moments } = await all.copies()
    for (const who of [admin, editor]) expect(reasonOf(await ask(id, at, who))).toEqual([403, 'forbidden'])
    const outside = [new Date(Date.parse(moments[0]!.from) - MINUTE), new Date(all.w.clock.now + HOUR)]
    for (const one of outside) expect((await ask(id, one.toISOString())).status).toBe(400)
    expect((await all.call('POST', '/restores', { hostedId: id, to: { copyId: crypto.randomUUID() }, reason: REASON })).status).toBe(400)
    expect(reasonOf(await all.call('POST', '/restores', { hostedId: crypto.randomUUID(), to: { copyId: days[0]!.id }, reason: REASON }))).toEqual([409, 'changed'])
    await all.w.t.admin`update user_sessions set authenticated_at = ${new Date(all.w.clock.now - (L.recentMinutes + 1) * MINUTE)}`
    expect(reasonOf(await ask(id, at))).toEqual([401, 'reauth_required'])
    await again()
    // with nobody who could say yes
    await all.w.t.admin`update memberships set role = 'editor' where user_id = ${admin.userId}`
    expect(reasonOf(await ask(id, at))).toEqual([409, 'nobody_else'])
    expect((await all.copies()).others).toBe(0)
    await all.w.t.admin`update memberships set role = 'admin' where user_id = ${admin.userId}`

    // one at a time, and no is no
    const { restore } = await all.change('POST', '/restores', { hostedId: id, to: { copyId: days[0]!.id }, reason: REASON })
    expect(restore!.moment).toBe(days[0]!.at)
    expect(reasonOf(await ask(id, at))).toEqual([409, 'is_asked'])
    expect(reasonOf(await all.call('POST', `/restores/${restore!.id}/use`, {}))).toEqual([409, 'not_there'])
    expect((await all.call('POST', `/restores/${restore!.id}/answer`, { yes: true }, editor)).status).toBe(403)
    expect((await all.change('POST', `/restores/${restore!.id}/answer`, { yes: false }, admin)).restore).toMatchObject({ state: 'refused', endedBy: { id: admin.userId } })
    expect(reasonOf(await all.call('POST', `/restores/${restore!.id}/answer`, { yes: true }, admin))).toEqual([409, 'answered'])

    // the one who asked takes it back
    const second = (await all.change('POST', '/restores', { hostedId: id, to: { at }, reason: REASON })).restore!
    expect((await all.change('POST', `/restores/${second.id}/drop`, {})).restore!.state).toBe('withdrawn')
    // nobody answers: it is over after a day, and people hear of it
    const third = (await all.change('POST', '/restores', { hostedId: id, to: { at }, reason: REASON })).restore!
    // also in the moments before anybody has looked at the clock
    await all.later(C.answerHours * HOUR + MINUTE)
    expect(reasonOf(await all.call('POST', `/restores/${third.id}/answer`, { yes: true }, admin))).toEqual([409, 'answered'])
    await passes(id, MINUTE)
    expect((await all.copies()).restore).toMatchObject({ id: third.id, state: 'expired' })
    await again()
    expect(reasonOf(await all.call('POST', `/restores/${third.id}/answer`, { yes: true }, admin))).toEqual([409, 'answered'])
    expect(await heardBy(owner)).toEqual(['restore asked', 'restore asked', 'restore asked', 'restore unanswered'])
    expect(there()).toEqual([1, 1])
  })

  test('a copy to look at is thrown away by an Owner, or after three days, and nothing is left of it', async () => {
    const { admin } = all.c.members.A
    const { id, at } = await worked()
    for (const isDropped of [true, false]) {
      await again()
      const { restore } = await all.change('POST', '/restores', { hostedId: id, to: { at: isDropped ? at : new Date(all.w.clock.now - HOUR).toISOString() }, reason: REASON })
      await all.change('POST', `/restores/${restore!.id}/answer`, { yes: true }, admin)
      await until(id, async () => (await all.copies()).restore!.state === 'ready')
      expect(there()).toEqual([2, 2])
      if (isDropped) await all.change('POST', `/restores/${restore!.id}/drop`, {})
      else {
        await all.later(C.lookDays * DAY + MINUTE)
        expect(reasonOf(await all.call('POST', `/restores/${restore!.id}/use`, {}))).toEqual([409, 'not_there'])
        await passes(id, MINUTE)
      }
      await calm(id)
      await until(id, async () => all.host.volumes.size === 1)
      expect((await all.copies()).restore).toMatchObject({ state: 'thrown', address: null })
      expect(there()).toEqual([1, 1])
    }
    expect((await all.look()).hosted!.state).toBe('ready')
  })

  test('one that cannot be brought back: the Runtime is as it was, and people and operators hear of it', async () => {
    const { owner, admin } = all.c.members.A
    const { id, at } = await worked()
    const { restore } = await all.change('POST', '/restores', { hostedId: id, to: { at }, reason: REASON })
    all.brings.push({ isBroken: true })
    await all.change('POST', `/restores/${restore!.id}/answer`, { yes: true }, admin)
    await until(id, async () => (await all.copies()).restore!.state === 'failed')
    expect((await all.copies()).restore).toMatchObject({ state: 'failed', problem: 'copy' })
    expect(await heardBy(owner)).toEqual(['restore asked', 'restore failed'])
    expect(await operatorsHeard()).toMatchObject([{ what: 'not_restored', problem: 'copy' }])
    await calm(id)
    expect(there()).toEqual([1, 1])
  })

  test('two at the same moment: one ask, one answer', async () => {
    const { admin } = all.c.members.A
    const { id, at } = await worked()
    const asks = await Promise.all([ask(id, at), ask(id, at)])
    expect(asks.map(({ status }) => status).sort()).toEqual([201, 409])
    const { restore } = await all.copies()
    const answers = await Promise.all([true, false].map((yes) => all.call('POST', `/restores/${restore!.id}/answer`, { yes }, admin)))
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
  })
})

describe('the volume is lost', () => {
  test('the newest copy comes back by itself, on a new volume, with everything that was copied', async () => {
    const id = await all.ready()
    await made(id)
    await calm(id)
    await passes(id, DAY)
    all.volumes.get(id)!.lost = 'gone'
    for (const name of [...all.host.sandboxes.keys()]) all.host.crash(name, 1, 'the disk is gone')
    await until(id, async () => (await all.copies()).restore !== null)
    expect((await all.look()).hosted!.state).toBe('changing')
    await all.run(id, 'ready')
    const { restore } = await all.copies()
    expect(restore).toMatchObject({ kind: 'lost', state: 'done', askedBy: null })
    expect((await restoresOf(id)).at(-1)).toMatchObject({ kind: 'lost', to_kind: 'end', old_space: id })
    expect(await heardBy(all.c.members.A.owner)).toEqual(['restore came_back'])
    expect(await operatorsHeard()).toMatchObject([{ what: 'lost', problem: 'gone' }])
    expect((await rowOf(id)).space_id).toBe(restore!.id)
    // the time of it counts: nobody asked for it
    const windows = await all.w.t.admin`select kind from studio_hosted_windows where hosted_id = ${id} order by from_at`
    expect(windows.filter(({ kind }: { kind: string }) => kind === 'asked')).toEqual([])
  })

  test('its machine ends each time before it is done: another one takes over, later each time, and the operators hear of it once', async () => {
    const id = await all.ready()
    await made(id)
    await calm(id)
    all.volumes.get(id)!.lost = 'gone'
    const crash = () => {
      for (const name of [...all.host.sandboxes.keys()]) all.host.crash(name, 137, 'no memory')
    }
    crash()
    await until(id, async () => (await all.copies()).restore !== null)
    const pauses: number[] = []
    for (let nth = 0; nth < 6; nth++) {
      // it says how far it is, as a machine does that still has everything before it
      all.brings.push({ isSlow: true })
      const from = all.w.clock.now
      const { machine_id: before } = await rowOf(id)
      await until(id, async () => (await rowOf(id)).machine_id !== before && (await all.copies()).restore!.progress !== null && (await rowOf(id)).machine_url !== null)
      pauses.push(all.w.clock.now - from)
      crash()
    }
    expect(pauses).toEqual(pauses.toSorted((a, b) => a - b))
    expect(pauses.at(-1)!).toBeGreaterThanOrEqual(MINUTE)
    expect((await operatorsHeard()).map(({ what }) => what)).toEqual(['lost', 'falls_over'])
    await until(id, async () => (await all.look()).hosted!.state === 'ready')
    expect(await rowOf(id)).toMatchObject({ tries: 0, problem: null })
  }, 60_000)

  test('that one is broken too: the next ways are tried, and the one before brings it back', async () => {
    const id = await all.ready()
    await made(id)
    await calm(id)
    await passes(id, DAY)
    const [newest, before] = (await all.copies()).days
    all.volumes.get(id)!.lost = 'broken'
    all.brings.push({ isBroken: true }, { isBroken: true })
    for (const name of [...all.host.sandboxes.keys()]) all.host.crash(name, 1, 'the disk is gone')
    await until(id, async () => (await all.copies()).restore !== null)
    await all.run(id, 'ready')
    expect((await restoresOf(id)).filter(({ kind }) => kind === 'lost').map(({ copy_id: copy, to_kind: to, state }) => [copy, to, state])).toEqual([[newest!.id, 'end', 'failed'], [newest!.id, 'point', 'failed'], [before!.id, 'point', 'done']])
    await calm(id)
    // the volumes of those that did not work are gone; the first one stays a week
    expect(there()).toEqual([1, 2])
  })

  test('nothing leads back: it says so, tries again each hour, and comes back as soon as the second place has it', async () => {
    const id = await all.ready()
    await made(id)
    await calm(id)
    all.volumes.get(id)!.lost = 'gone'
    all.brings.push({ isBroken: true }, { isBroken: true })
    for (const name of [...all.host.sandboxes.keys()]) all.host.crash(name, 1, 'the disk is gone')
    await until(id, async () => (await all.look()).hosted!.problem === 'lost')
    expect((await operatorsHeard()).map(({ what }) => what)).toEqual(['lost', 'lost_for_good'])
    expect(there()[0]).toBe(0)
    await all.later(61 * MINUTE)
    await all.run(id, 'ready')
    expect((await all.look()).hosted).toMatchObject({ state: 'ready', problem: null })
  })
})

describe('everything in one file while it works', () => {
  test('made, taken for a week, and a new one takes its place', async () => {
    const { admin, owner } = all.c.members.A
    const id = await all.ready()
    await made(id)
    await calm(id)
    await again()
    expect(reasonOf(await all.call('POST', '/exports', { hostedId: id }, admin))).toEqual([403, 'forbidden'])
    expect((await all.call('GET', '/export/keys')).status).toBe(409)
    const asked = await all.change('POST', '/exports', { hostedId: id })
    expect(asked.export).toMatchObject({ state: 'making', askedBy: { id: owner.userId }, madeAt: null })
    expect(reasonOf(await all.call('POST', '/exports', { hostedId: id }))).toEqual([409, 'is_made'])
    expect(reasonOf(await all.call('GET', `/exports/${asked.export!.id}`))).toEqual([409, 'not_made'])
    await until(id, async () => (await all.copies()).export!.state === 'made')
    expect((await all.look()).hosted!.state).toBe('ready')
    const first = (await all.copies()).export!
    expect(first).toMatchObject({ files: 3, sha256: 'ab'.repeat(32) })
    expect(Date.parse(first.deletesAt!) - Date.parse(first.madeAt!)).toBe(C.exportDays * DAY)
    expect(await heardBy(admin)).toEqual(['takeaway'])
    const file = await all.call('GET', `/exports/${first.id}`)
    expect(await (await fetch(file.body.address)).text()).toBe(`everything of ${id}`)
    expect((await all.call('GET', '/export/keys')).body.keys).toHaveLength(1)
    expect((await all.call('GET', `/exports/${first.id}`, undefined, admin)).status).toBe(403)

    const second = (await all.change('POST', '/exports', { hostedId: id })).export!
    await until(id, async () => (await all.copies()).export!.state === 'made')
    const exportsThere = () => [...all.s3.buckets.values()].flatMap((files) => [...files.keys()]).filter((key) => key.startsWith('exports/'))
    expect(exportsThere()).toEqual([`exports/${second.id}.tar`])
    expect(reasonOf(await all.call('GET', `/exports/${first.id}`))).toEqual([409, 'not_made'])
    await passes(id, C.exportDays * DAY + MINUTE)
    expect(exportsThere()).toEqual([])
    expect((await all.copies()).export).toBeNull()
  })
})

test('the history: each list with the newest first, searched, and a page of it at a time', async () => {
  const id = await all.ready()
  await made(id)
  await calm(id)
  const db = all.w.t.admin
  const day = (n: number) => new Date(Date.UTC(2020, 0, 1 + n, 3))
  for (let i = 0; i < 1_000; i += 100)
    await db`insert into studio_hosted_copies ${db(Array.from({ length: 100 }, (_, j) => ({ id: Bun.randomUUIDv7(), org_id: all.c.orgA.id, hosted_id: id, why: 'daily', state: 'deleted', began_at: day(i + j), made_at: day(i + j), moment: day(i + j), deleted_at: day(i + j + 35), bytes: 5, rows: 7, version: '1.7.0' })))}`
  const began = performance.now()
  const first = (await all.call('GET', '/copies/history?of=copies')).body
  expect(performance.now() - began).toBeLessThan(1_000)
  expect([first.total, first.copies.length, first.restores.length]).toEqual([1_001, C.list, 0])
  expect(first.copies[0].state).toBe('made')
  const seen = new Set<string>(first.copies.map((one: { id: string }) => one.id))
  for (let next = first.next; next; ) {
    const page = (await all.call('GET', `/copies/history?of=copies&after=${encodeURIComponent(next)}`)).body
    for (const one of page.copies) seen.add(one.id)
    next = page.next
  }
  expect(seen.size).toBe(1_001)
  // a day finds what was made then and what was deleted then, because a line shows both: 29 and 25 of them in this month
  const found = (await all.call('GET', '/copies/history?of=copies&find=2020-02-')).body
  expect([found.total, found.copies.length, found.next === null]).toEqual([29 + 25, C.list, false])
  const ofDay = (await all.call('GET', '/copies/history?of=copies&find=2020-03-01')).body
  expect([ofDay.total, ofDay.next, ofDay.copies.map(({ beganAt, deletedAt }: { beganAt: string; deletedAt: string }) => [beganAt.slice(0, 10), deletedAt.slice(0, 10)])]).toEqual([2, null, [['2020-03-01', '2020-04-05'], ['2020-01-26', '2020-03-01']]])
  // at 3 o'clock in the morning in London it is still the day before in Los Angeles: a day is that of the clock on the page
  const there = (await all.call('GET', '/copies/history?of=copies&find=2020-03-01&timeZone=America/Los_Angeles')).body
  expect(there.copies.map(({ beganAt, deletedAt }: { beganAt: string; deletedAt: string }) => [beganAt.slice(0, 10), deletedAt.slice(0, 10)])).toEqual([['2020-03-02', '2020-04-06'], ['2020-01-27', '2020-03-02']])
  // the words of the page find a line, and those of the database do not
  const totalOf = async (words: string) => (await all.call('GET', `/copies/history?of=copies&find=${encodeURIComponent(words)}`)).body.total
  expect([await totalOf('the one of the DAY'), await totalOf('daily'), await totalOf('deleted'), await totalOf('before an update')]).toEqual([1_001, 0, 1_000, 0])
  expect((await all.call('GET', '/copies/history?of=copies&find=%25')).body.total).toBe(0)
  expect((await all.call('GET', '/copies/history?of=restores')).body.restores).toMatchObject([{ kind: 'tried' }])
  expect((await all.call('GET', '/copies/history?of=copies&after=x')).status).toBe(400)
  // the page itself is as fast
  const page = performance.now()
  await all.copies()
  expect(performance.now() - page).toBeLessThan(1_000)
})
