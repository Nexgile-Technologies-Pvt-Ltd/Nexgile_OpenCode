/**
 * What happens to a hosted Runtime for real work when something around it fails (RDY-6): the customer takes their own key away, their organisation is shut or deleted, a machine falls over, and a program is stopped at any
 * step of its work. Nothing of it may be lost while it is wanted, and nothing may be left after its end.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { STUDIO_HOSTED_PARTS } from '@nexgile/platform-client'
import type { MockHostOp } from '../../../../modules/runners/providers/mock-host.ts'
import type { RunnerHostErrorCode } from '../../../../modules/runners/providers/runner-host.ts'
import { type GcpKmsStandIn, startGcpKmsStandIn } from '../../../../../test/helpers/kms-standins.ts'
import { through } from '../../../../../test/helpers/through.ts'
import { AFTER_END_MS } from '../../steps.ts'
import { stepHosted, watchHosted } from '../jobs.ts'
import { KEY_GONE_MS, KEY_SILENT_MS, type HostedPlace, workOnHosted } from '../steps.ts'
import { hostedWorld, type HostedWorld, ORDER } from './hosted-world.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const KEY = 'projects/acme-keys/locations/europe-west3/keyRings/nexgile/cryptoKeys/runtime'
const LOGIN = 'hosted@made-up.iam.gserviceaccount.com'
let all: HostedWorld
let cloud: GcpKmsStandIn
beforeAll(async () => {
  cloud = startGcpKmsStandIn()
  cloud.createKey(KEY)
  all = await hostedWorld({ config: { ownKeys: { providers: ['gcp-kms'], logins: { 'gcp-kms': LOGIN }, endpoint: cloud.url, azure: null, gcpMetadataHost: cloud.host } } })
}, 120_000)
afterAll(async () => {
  await all?.close()
  await cloud?.close()
})
afterEach(() => all.clear())

const rowOf = async (id: string) => (await all.w.t.admin`select * from studio_hosted where id = ${id}`)[0]!
const toldOf = async (id: string): Promise<string[]> => (await all.w.t.admin`select distinct payload ->> 'why' as why from notifications where type = 'studio.hosted.needs_you' and payload ->> 'hostedId' = ${id} order by 1`).map(({ why }: { why: string }) => why)
/** Looks at it as the jobs do, for this long. */
const forAWhile = async (id: string, ms: number, env = all.env) => {
  const until = all.w.clock.now + ms
  await all.run(id, '', env, () => all.w.clock.now >= until)
}

describe("the customer's own key", () => {
  const own = { kind: 'own' as const, provider: 'gcp-kms' as const, id: KEY }

  test('is tried before anything depends on it, and nothing opens without it', async () => {
    expect((await all.look()).offer.keyProviders).toEqual([{ provider: 'gcp-kms', login: LOGIN }])
    for (const [key, message] of [[{ ...own, id: 'my key' }, 'is not the name of a key in that cloud'], [{ ...own, provider: 'aws-kms' as const, id: 'arn:aws:kms:eu-central-1:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab' }, 'is not offered here'], [{ ...own, id: `${KEY}-2` }, 'cannot be used']] as const) {
      const { status, body } = await all.call('POST', '', { ...ORDER, key })
      expect([status, body.error.details[0].message.slice(0, message.length)]).toEqual([400, message])
    }
    expect((await all.look()).hosted).toBeNull()
    const id = await all.ready({ key: own })
    expect((await all.look()).hosted!.key).toMatchObject(own)
    // whoever has the database and the platform's own keys still has nothing
    const { secrets_encrypted: sealed } = await rowOf(id)
    const { unpackEncrypted } = await import('../../../../notifications/email-data.ts')
    const inner = await all.w.t.db.withOrg(all.c.orgA.id, async (tx) => new TextDecoder().decode(await all.env.decryptForOrg(tx, { label: 'studio-hosted', id }, unpackEncrypted(sealed))))
    expect(JSON.parse(inner)).toMatchObject({ v: 1, kek: { kekId: expect.stringContaining(KEY) } })
    expect(inner).not.toContain(all.volumes.get(id)!.told[0]!.seed)
    // ours again: nothing of the cloud is asked any more
    const { hosted } = await all.ok('PUT', '/key', { was: 1, key: { kind: 'ours' } })
    await all.settle(id)
    expect(hosted!.key).toMatchObject({ kind: 'ours', provider: null, id: null })
    expect(all.volumes.get(id)!.told.at(-1)!.encryptionKeys).toHaveLength(2)
    cloud.calls = 0
    await forAWhile(id, HOUR)
    expect(cloud.calls).toBe(0)
    // and theirs once more
    await all.ok('PUT', '/key', { was: hosted!.edits, key: own })
    await all.settle(id)
    expect(all.volumes.get(id)!.told.at(-1)!.encryptionKeys).toHaveLength(3)
  }, 60_000)

  test('taken away, the Runtime is stopped after ten minutes with all its data, and goes on when the key is back', async () => {
    const id = await all.ready({ key: own })
    const { host } = all
    const { administratorAt } = all.volumes.get(id)!
    cloud.disableVersion(`${KEY}/cryptoKeyVersions/1`)
    try {
      const began = all.w.clock.now
      await all.run(id, '', all.env, async () => (await rowOf(id)).problem === 'key_away')
      // it goes on for a while: whoever changes the rights of a key makes mistakes
      expect((await all.look()).hosted).toMatchObject({ state: 'ready', problem: 'key_away' })
      expect(host.sandboxes.size).toBe(1)
      await all.run(id, 'stopped')
      expect(all.w.clock.now - began).toBeGreaterThanOrEqual(KEY_GONE_MS)
      expect(all.w.clock.now - began).toBeLessThan(KEY_GONE_MS + 7 * MINUTE)
      await forAWhile(id, HOUR)
      expect([host.sandboxes.size, host.volumes.size, all.s3.buckets.size]).toEqual([0, 1, 1])
      expect((await all.look()).hosted).toMatchObject({ state: 'stopped', stopped: 'key_away', problem: null })
      expect(await toldOf(id)).toEqual(['key_away'])
      // what needs the secrets is refused with the reason
      const { edits } = await rowOf(id)
      for (const [method, path, body] of [['POST', '/key/renew', { was: edits }], ['PUT', '/key', { was: edits, key: { kind: 'ours' } }], ['PUT', '/settings', { was: edits, text: 'x', secrets: {} }], ['PUT', '/sign-in', { was: edits, issuer: 'https://login.acme.test', clientId: 'x' }], ['POST', '/leave', { was: edits }]] as const) {
        const said = await all.call(method, path, body)
        expect([path, said.status, said.body.error.details]).toEqual([path, 409, { reason: 'key_away' }])
      }
    } finally {
      cloud.enableVersion(`${KEY}/cryptoKeyVersions/1`)
    }
    await all.run(id, 'ready')
    await all.settle(id)
    expect((await all.look()).hosted).toMatchObject({ state: 'ready', problem: null, stopped: null })
    expect(all.volumes.get(id)!.administratorAt).toBe(administratorAt)
    expect(host.volumes.size).toBe(1)
  }, 60_000)

  test('a cloud that is silent for less than an hour stops nothing, and the end needs no key', async () => {
    const id = await all.ready({ key: own })
    cloud.failNext(1_000_000, 503)
    try {
      const began = all.w.clock.now
      await forAWhile(id, KEY_SILENT_MS - 10 * MINUTE)
      expect((await all.look()).hosted).toMatchObject({ state: 'ready', problem: 'key_away' })
      await all.run(id, 'stopped')
      expect(all.w.clock.now - began).toBeGreaterThanOrEqual(KEY_SILENT_MS)
      await all.ok('POST', '/end', { hostedId: id })
      await all.run(id, 'ended')
      expect(all.left()).toEqual([])
    } finally {
      cloud.failNext(0, 503)
    }
  }, 60_000)
})

describe('the organisation', () => {
  test('is shut, and the Runtime rests with its data until it is opened again', async () => {
    const { w, c, host } = all
    const id = await all.ready({}, c.members.B.owner, c.orgB.id)
    const address = (await all.look(c.members.B.owner, c.orgB.id)).hosted!.address
    await w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'test', suspended_by = 'test' where id = ${c.orgB.id}`
    try {
      await all.run(id, 'stopped')
      await all.run(id, '', all.env, () => host.sandboxes.size === 0)
      expect(host.volumes.size).toBe(1)
      await Bun.sleep(1_100)
      const page = await all.front(`${address}/areas`)!
      expect(page.status).toBe(503)
    } finally {
      await w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${c.orgB.id}`
    }
    await all.run(id, 'ready')
    expect((await all.look(c.members.B.owner, c.orgB.id)).hosted).toMatchObject({ state: 'ready', stopped: null })
  }, 60_000)

  test('is deleted and comes back: its Runtime stands still meanwhile, nothing of it is gone, and nobody is told of it', async () => {
    const { w, c, host, s3 } = all
    const id = await all.ready({}, c.members.B.owner, c.orgB.id)
    const kept = () => [host.volumes, s3.buckets, s3.users].map((one) => [...one.keys()])
    const mails = async () => (await w.t.admin`select count(*)::int as many from email_outbox where template like 'studio.hosted%'`)[0].many
    const [before, told] = [kept(), await mails()]
    await w.t.admin`update organizations set deleted_at = now() where id = ${c.orgB.id}`
    try {
      await all.run(id, 'stopped')
      await all.run(id, '', all.env, () => host.sandboxes.size === 0)
      // hours of looks later it is still there: only the job that deletes the organisation ends it (hosted-deletion.integration.ts)
      for (let turn = 0; turn < 5; turn++) {
        await all.later(3_600_000)
        await workOnHosted(all.env, id)
      }
      expect((await rowOf(id)).state).toBe('stopped')
      expect([kept(), before.map((one) => one.length)]).toEqual([before, [1, 1, 1]])
    } finally {
      await w.t.admin`update organizations set deleted_at = null where id = ${c.orgB.id}`
    }
    await all.run(id, 'ready')
    expect((await all.look(c.members.B.owner, c.orgB.id)).hosted).toMatchObject({ state: 'ready', stopped: null })
    expect(await mails()).toBe(told)
  }, 60_000)
})

describe('when something fails', () => {
  test('a machine that falls over is replaced by another one with the same data', async () => {
    const { host, w } = all
    const id = await all.ready()
    const [volume] = host.volumes.keys()
    host.crash([...host.sandboxes.keys()][0]!)
    const began = w.clock.now
    await all.run(id, 'changing')
    await all.run(id, 'ready')
    // it is found with the next look, at the latest a minute later
    expect(w.clock.now - began).toBeLessThan(2 * MINUTE)
    await all.settle(id)
    expect([[...host.volumes.keys()], host.sandboxes.size]).toEqual([[volume!], 1])
    expect(host.requests.filter(({ op }) => op === 'deleteVolume')).toEqual([])
    expect((await all.look()).hosted).toMatchObject({ state: 'ready', problem: null })
  }, 60_000)

  test('a place that is full: the page says so, the same machine waits for its turn, and who asked for a larger one can go back', async () => {
    const { host } = all
    const id = await all.ready()
    host.isFull = true
    await all.ok('POST', '/size', { was: (await all.look()).hosted!.edits, size: 'medium' })
    await all.run(id, '', all.env, async () => (await all.look()).hosted!.problem === 'no_room')
    const waiting = [...host.sandboxes.keys()]
    await forAWhile(id, HOUR)
    expect([[...host.sandboxes.keys()], (await all.look()).hosted]).toMatchObject([waiting, { state: 'changing', size: 'medium', problem: 'no_room' }])
    // the small one finds a place
    await all.ok('POST', '/size', { was: (await all.look()).hosted!.edits, size: 'small' })
    await all.run(id, '', all.env, () => host.sandboxes.size === 0)
    host.isFull = false
    await all.settle(id)
    expect((await all.look()).hosted).toMatchObject({ state: 'ready', size: 'small', problem: null })
    expect(host.sandboxes.size).toBe(1)
  }, 60_000)

  test('one that cannot be made says why, is tried again and again, and can be ended', async () => {
    const { host } = all
    const { hosted } = await all.order()
    host.failNext('createSandbox', 'quota', 10_000)
    await all.run(hosted!.id, '', all.env, async () => (await rowOf(hosted!.id)).tries > 5)
    expect((await all.look()).hosted).toMatchObject({ state: 'making', problem: 'no_room' })
    // it is not given up: whoever paid for it waits for it
    await forAWhile(hosted!.id, 5 * HOUR)
    expect((await all.look()).hosted!.state).toBe('making')
    ;(host as unknown as { failures: Map<string, unknown> }).failures.clear()
    await all.setSignIn()
    await all.run(hosted!.id, 'ready')
    await all.ok('POST', '/end', { hostedId: hosted!.id })
    await all.run(hosted!.id, 'ended')
    expect(all.left()).toEqual([])
  }, 60_000)

  test('its bucket cannot be made, and later it can; at the end the place holds its last things, and later it does not', async () => {
    const { s3, host } = all
    const { hosted } = await all.order()
    s3.fail.push(...Array.from({ length: 3 }, () => ({ what: 'CreateUser', status: 503 })))
    await all.run(hosted!.id, '', all.env, async () => (await rowOf(hosted!.id)).tries > 2)
    expect((await all.look()).hosted).toMatchObject({ state: 'making', problem: 'bucket' })
    expect(host.sandboxes.size).toBe(0)
    await all.setSignIn()
    await all.run(hosted!.id, 'ready')
    await all.settle(hosted!.id)
    host.failNext('deleteVolume', 'unavailable', 2)
    s3.fail.push({ what: 'DeleteUser', status: 503 })
    await all.ok('POST', '/end', { hostedId: hosted!.id })
    await all.run(hosted!.id, '', all.env, async () => (await rowOf(hosted!.id)).tries > 0)
    // what is gone is written down, and the page says it only with all of it
    expect(Object.keys((await rowOf(hosted!.id)).proof)).toEqual(['machine'])
    expect((await all.look()).hosted).toMatchObject({ state: 'ending', deleted: null })
    await all.run(hosted!.id, 'ended')
    expect(all.left()).toEqual([])
    expect((await all.look()).hosted!.deleted!.parts.map(({ part }) => part)).toEqual([...STUDIO_HOSTED_PARTS])
  }, 60_000)

  test('what the place made too late is deleted in the day after, and a machine of nobody at once', async () => {
    const { env, host, config } = all
    const id = await all.ready()
    const { org_id: orgId } = await rowOf(id)
    const { machines } = env.places.get('eu')!
    const strange = { orgId, spaceId: Bun.randomUUIDv7(), machineId: Bun.randomUUIDv7(), secret: '{"door":"d"}', env: {}, image: config.image, size: 'small' as const, volume: 'large' as const }
    await machines.makeSpace(strange)
    await machines.make(strange)
    expect((await watchHosted(env)).strangers).toBe(1)
    expect([...host.sandboxes.values()].map(({ request }) => request.labels['nexgile.workspace'])).toEqual([id])
    await machines.removeSpace(strange.spaceId)
    await all.ok('POST', '/end', { hostedId: id })
    await all.run(id, 'ended')
    await machines.makeSpace({ ...strange, spaceId: id })
    await machines.make({ ...strange, spaceId: id })
    expect(all.left().length).toBeGreaterThan(0)
    await all.later(AFTER_END_MS[0]! + 1)
    await workOnHosted(env, id, 0)
    expect(all.left()).toEqual([])
    for (const wait of AFTER_END_MS.slice(1)) {
      await all.later(wait + 1)
      expect(await workOnHosted(env, id, 0)).toBe(id)
    }
    expect((await rowOf(id)).next_at).toBeNull()
  }, 60_000)

  test('several programs work on the same one: one machine and one bucket are made', async () => {
    const { host, s3 } = all
    const { hosted } = await all.order()
    await all.setSignIn()
    await Promise.all([1, 2, 3].map(() => stepHosted(all.another(), hosted!.id)))
    expect((await rowOf(hosted!.id)).state).toBe('ready')
    expect(host.requests.filter(({ op }) => op === 'createSandbox')).toHaveLength(1)
    expect(s3.asked.filter((what) => what === 'CreateUser')).toHaveLength(1)
  }, 60_000)

  /** Each step of its life, and every way in which it can go wrong. */
  const OPS: MockHostOp[] = ['getVolume', 'createVolume', 'putSecretFiles', 'createSandbox', 'getSandbox', 'startSandbox', 'stopSandbox', 'deleteSandbox', 'deleteSecretFiles', 'listSandboxes', 'listSnapshots', 'deleteVolume']
  const BUCKET = ['PUT bucket', 'CreateUser', 'PutUserPolicy', 'CreateAccessKey', 'ListAccessKeys', 'DeleteAccessKey', 'DeleteUser', 'DELETE bucket', 'GET bucket']
  const CODES: RunnerHostErrorCode[] = ['unavailable', 'quota', 'timeout', 'conflict', 'invalid']
  const WAYS = ['place fails', 'place fails often', 'bucket fails', 'place hangs', 'is stopped before', 'is stopped after', 'is stopped after', 'machine falls over', 'is ended', 'database is away', 'database is away'] as const
  const WISHES = ['works', 'is resized', 'leaves', 'leaves and stays'] as const

  test('it is ready only when it was told what people changed last, at whatever moment they do', async () => {
    let calls = Infinity
    for (let moment = 0; moment < calls; moment++) {
      const { id } = (await all.order()).hosted!
      await all.setSignIn()
      const text = `${(await all.call('GET', '/settings')).body.text}# of moment ${moment}\n`
      let at = 0
      let readyAt = Infinity
      const save = async () => {
        const { edits } = await rowOf(id)
        expect((await all.call('PUT', '/settings', { was: edits, text, secrets: {} })).status).toBe(200)
      }
      const program = all.another({ db: through(all.env.db, async (call) => {
        const n = at++
        if (n === moment) await save()
        const answer = await call()
        if (readyAt === Infinity && (await rowOf(id)).state === 'ready') readyAt = n
        return answer
      }) })
      await all.run(id, 'ready', program)
      const isTold = all.volumes.get(id)!.told.at(-1)!.settings === text
      expect([moment, (await all.look()).hosted!.takesOver]).toEqual([moment, at > moment && !isTold])
      // whatever came before it was called ready stands in what it was told
      expect([moment, isTold]).toEqual([moment, moment <= readyAt && at > moment])
      calls = Math.min(calls, at)
      await all.ok('POST', '/end', { hostedId: id })
      await all.run(id, 'ended')
      await all.clear()
    }
    // it was tried at each of its steps
    expect(calls).toBeGreaterThan(10)
  }, 120_000)

  test('fifty failures at random places lose nothing of one that is wanted, and leave nothing of one that ended', async () => {
    const { w, c, host, s3, env } = all
    const seed = Number(process.env.HOSTED_SEED ?? Math.floor(Math.random() * 1e9))
    let at = seed
    const random = (below: number): number => {
      at = (Math.imul(at, 1_103_515_245) + 12_345) & 0x7fffffff
      return Math.floor((at / 0x80000000) * below)
    }
    const pick = <T>(from: readonly T[]): T => from[random(from.length)]!
    const told: string[] = []
    const wrongs: string[] = []
    let worked = 0
    for (let n = 0; n < 50; n++) {
      await all.later(MINUTE)
      const [way, op, wish, moment] = [pick(WAYS), pick(OPS), pick(WISHES), random(40)]
      told.push(`${n}: it ${wish}, ${way}, ${op}, after ${moment}`)
      const { hosted } = await all.order()
      const { id } = hosted!
      await all.setSignIn()
      // what is wanted of it: with a program that works well, or from the first step on with one that does not
      const isLate = random(2) === 1
      const press = async () => {
        const { edits } = await rowOf(id)
        if (wish === 'is resized') await all.ok('POST', '/size', { was: edits, size: 'medium' })
        if (wish === 'leaves' || wish === 'leaves and stays') await all.ok('POST', '/leave', { was: edits })
      }
      if (isLate) {
        await all.run(id, 'ready')
        await all.settle(id)
        await press()
      }
      // a program that is stopped in the middle: from then on it reaches nothing any more
      let calls = 0
      let isStopped = false
      let isBackAt = 0
      const alive = <T extends object>(what: T, counts: boolean, except: readonly (keyof T)[] = []): T =>
        through(
          what,
          async (call) => {
            if (isStopped) throw new Error('this program was stopped')
            if (!counts && w.clock.now < isBackAt) throw new Error('the database does not answer')
            const isMoment = counts && calls++ === moment
            if (isMoment && way === 'is stopped before') isStopped = true
            if (isStopped) throw new Error('this program was stopped')
            const answer = await call()
            if (isMoment && way === 'is stopped after') isStopped = true
            if (isMoment && way === 'machine falls over') for (const one of host.sandboxes.keys()) host.crash(one)
            if (isMoment && way === 'database is away') isBackAt = w.clock.now + 30_000
            if (isMoment && way === 'is ended') await all.ok('POST', '/end', { hostedId: id })
            if (isStopped) throw new Error('this program was stopped')
            return answer
          },
          except,
        )
      if (way === 'place fails') host.failNext(op, pick(CODES), 1)
      if (way === 'place fails often') for (let more = 0; more < 4; more++) host.failNext(pick(OPS), pick(CODES), 1 + random(3))
      if (way === 'bucket fails') for (let more = 0; more < 3; more++) s3.fail.push({ what: pick(BUCKET), status: pick([500, 503, 403]) })
      if (way === 'place hangs') host.hang(op)
      const places = new Map([...env.places].map(([code, place]): [string, HostedPlace] => [code, { ...place, machines: alive(place.machines, true, ['refOf']), buckets: place.buckets && alive(place.buckets, true) }]))
      const first = all.another({ places, db: alive(env.db, false) })
      const isThere = async () => ['ready', 'leaving', 'ended'].includes((await rowOf(id)).state) && (await rowOf(id)).next_at?.getTime() > w.clock.now + 10_000
      for (let turn = 0; turn < 60 && !isStopped && !(await isThere()); turn++) {
        if ((await workOnHosted(first, id, 0).catch(() => null)) !== null) worked++
        if (way === 'place hangs') host.hang(op, false)
        await all.later(Math.max(w.clock.now < isBackAt ? 5_000 : 0, ((await rowOf(id)).next_at?.getTime() ?? 0) - w.clock.now))
        await Bun.sleep(1)
      }
      // the program that comes after it finishes what was asked, whatever was left
      if (!['ending', 'ended'].includes((await rowOf(id)).state)) {
        if (!isLate) {
          await all.run(id, 'ready')
          await all.settle(id)
          await press()
        }
        const isLeaving = wish === 'leaves' || wish === 'leaves and stays'
        if (isLeaving) await all.run(id, '', env, async () => (await rowOf(id)).export_at !== null)
        if (wish === 'leaves and stays') await all.ok('POST', '/stay', { was: (await rowOf(id)).edits })
        if (wish !== 'leaves') {
          await all.run(id, 'ready')
          await all.settle(id)
          const now = await rowOf(id)
          if (now.machine_size !== (wish === 'is resized' ? 'medium' : 'small')) wrongs.push(`${n}: its size is ${now.machine_size}`)
          if ([host.sandboxes.size, host.volumes.size, s3.buckets.size, s3.users.size].join() !== '1,1,1,1') wrongs.push(`${n}: there is ${all.left().join(', ')}`)
        }
        if (host.requests.some(({ op }) => op === 'deleteVolume')) wrongs.push(`${n}: its data was deleted while it was wanted`)
        if (all.volumes.size !== 1) wrongs.push(`${n}: there were ${all.volumes.size} volumes`)
        if ([...s3.users.values()].some((keys) => keys.size !== 1)) wrongs.push(`${n}: its bucket has several keys`)
        await all.ok('POST', '/end', { hostedId: id })
      }
      await all.run(id, 'ended')
      const row = await rowOf(id)
      const rest = [
        ...all.left(), ...(await w.t.admin`select 1 from studio_runtimes where org_id = ${c.orgA.id}`).map(() => 'a Runtime'),
        ...Object.entries(row).flatMap(([name, value]) => (name.endsWith('_encrypted') && value !== null ? [name] : [])),
      ]
      if (rest.length > 0) wrongs.push(`${n}: left after its end: ${rest.join(', ')}`)
      ;(host as unknown as { failures: Map<string, unknown> }).failures.clear()
      await all.clear()
    }
    if (wrongs.length > 0) console.log(`HOSTED_SEED=${seed}\n${told.join('\n')}`)
    expect(wrongs).toEqual([])
    // the program that is broken did its part, and was not stopped by the test itself
    expect(worked).toBeGreaterThan(100)
  }, 300_000)
})
