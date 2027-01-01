/**
 * A new version and a way back of a hosted Runtime while something around them fails (RDY-7), on a real PostgreSQL, the platform's fake of a place for machines and a made-up second place: at a random step the database of Studio is away
 * for 30 seconds, or the program that does the work is stopped. It is done once all the same, and nothing stays beside the Runtime.
 *
 * For more rounds: `TEST_COPIES_FAILURES=100 bun test ./<this file>`. `HOSTED_SEED` has the moments of another run.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { through } from '../../../../../../test/helpers/through.ts'
import { type HostedWorld, hostedWorld, IMAGE } from '../../__tests__/hosted-world.ts'
import { type HostedPlace, workOnHosted } from '../../steps.ts'

const MINUTE = 60_000
const ROUNDS = Number(process.env.TEST_COPIES_FAILURES ?? 24)
const WAYS = ['the database is away', 'it is stopped before', 'it is stopped after'] as const
const WHAT = ['update', 'restore'] as const
let all: HostedWorld
beforeAll(async () => {
  all = await hostedWorld({ hasCopies: true, config: { version: '1.0.0', watch: { places: [], promise: null, operators: ['operator@nexgile.test'], support: [] } } })
}, 120_000)
afterAll(() => all?.close())

const rowOf = async (id: string) => (await all.w.t.admin`select * from studio_hosted where id = ${id}`)[0]!
const until = (id: string, isSo: () => Promise<boolean>) => all.run(id, '', all.env, isSo)
const again = () => all.w.t.admin`update user_sessions set authenticated_at = ${new Date(all.w.clock.now)}`
/** Until nothing is under way any more, beside the volume of before. */
const calm = (id: string) =>
  until(id, async () => {
    const [copy] = await all.w.t.admin`select 1 from studio_hosted_copies where hosted_id = ${id} and state = 'making'`
    const [beside] = await all.w.t.admin`select 1 from studio_hosted_restores where hosted_id = ${id} and (ended_at is null or machine_id is not null)`
    const { next_at: next, state } = await rowOf(id)
    return !copy && !beside && state === 'ready' && next.getTime() > all.w.clock.now + 30_000
  })
function release(version: string): void {
  const image = `${IMAGE.slice(0, IMAGE.indexOf('@'))}@sha256:${Bun.hash(version).toString(16).padStart(16, '0').repeat(4)}`
  for (const config of [all.config, all.env.config, all.w.deps.config.hosted!]) Object.assign(config, { image, version })
  all.versions.set(image, version)
}

test(`${ROUNDS} failures at random steps: each new version and each way back is done once, and nothing stays beside the Runtime`, async () => {
  const { w, c: { members: { A: { owner, admin } } }, env } = all
  const seed = Number(process.env.HOSTED_SEED ?? Math.floor(Math.random() * 1e9))
  let at = seed
  const random = (below: number): number => {
    at = (Math.imul(at, 1_103_515_245) + 12_345) & 0x7fffffff
    return Math.floor((at / 0x80000000) * below)
  }
  const id = await all.ready()
  await until(id, async () => (await all.copies()).tried !== null)
  await calm(id)
  const told: string[] = []
  const wrongs: string[] = []
  let failed = 0
  for (let round = 0; round < ROUNDS; round++) {
    await all.later(MINUTE)
    await calm(id)
    const [what, way, moment] = [WHAT[round % 2]!, WAYS[random(WAYS.length)]!, random(24)]
    const wrong = (words: string): void => void wrongs.push(`${round}: ${words}`)
    await w.t.admin`delete from notifications`
    await again()
    const version = `1.0.${round + 1}`
    let asked: string
    if (what === 'update') {
      release(version)
      await until(id, async () => (await all.copies()).update?.to === version)
      asked = (await all.copies()).update!.id
      await all.change('POST', `/updates/${asked}/now`, {})
    } else {
      asked = (await all.change('POST', '/restores', { hostedId: id, to: { at: (await all.copies()).copiedUntil! }, reason: 'A wrong import.' })).restore!.id
      await all.change('POST', `/restores/${asked}/answer`, { yes: true }, admin)
    }
    const isOver = async (): Promise<boolean> => {
      const now = await all.copies()
      // as soon as people can look at it, an Owner puts it in place
      if (now.restore?.id === asked && now.restore.state === 'ready') {
        await again()
        await all.change('POST', `/restores/${asked}/use`, {})
      }
      return what === 'update' ? now.lastUpdate?.id === asked && now.update === null : now.restore?.id === asked && now.restore.state === 'done'
    }

    let calls = 0
    let isStopped = false
    let isBackAt = 0
    const alive = <T extends object>(one: T, counts: boolean, except: readonly (keyof T)[] = []): T =>
      through(one, async (call) => {
        if (isStopped) throw new Error('this program was stopped')
        if (!counts && w.clock.now < isBackAt) throw new Error('the database does not answer')
        const isMoment = counts && calls++ === moment
        if (isMoment) {
          failed++
          if (way === 'it is stopped before') isStopped = true
        }
        if (isStopped) throw new Error('this program was stopped')
        const answer = await call()
        if (isMoment && way === 'the database is away') isBackAt = w.clock.now + 30_000
        if (isMoment && way === 'it is stopped after') isStopped = true
        if (isStopped) throw new Error('this program was stopped')
        return answer
      }, except)
    const places = new Map([...env.places].map(([code, place]): [string, HostedPlace] => [code, { ...place, machines: alive(place.machines, true, ['refOf']) }]))
    const first = all.another({ places, db: alive(env.db, false) })
    for (let turn = 0; turn < 400 && !isStopped && !(await isOver()); turn++) {
      await workOnHosted(first, id, 0).catch(() => null)
      await all.later(Math.max(w.clock.now < isBackAt ? 5_000 : 0, ((await rowOf(id)).next_at?.getTime() ?? 0) - w.clock.now))
      await Bun.sleep(1)
    }
    // another program goes on with what the stopped one left
    await until(id, isOver)
    await all.run(id, 'ready')
    await calm(id)
    told.push(`${round}: ${what}, ${way}, after ${moment} of ${calls}`)

    const now = await all.copies()
    if (what === 'update') {
      if (now.lastUpdate!.state !== 'done' || now.version !== version) wrong(`the update is ${now.lastUpdate!.state} (${now.lastUpdate!.problem}), and it has ${now.version}`)
      const [{ n }] = (await w.t.admin`select count(*)::int as n from studio_hosted_updates where hosted_id = ${id} and to_version = ${version}`) as unknown as [{ n: number }]
      if (n !== 1) wrong(`${n} updates to ${version}`)
    } else if ((await rowOf(id)).space_id !== asked && (await rowOf(id)).begins !== null) wrong('it does not work with the volume of the copy')
    const heard = (await w.t.admin`select payload ->> 'what' as what from notifications where user_id = ${what === 'update' ? owner.userId : admin.userId} and type in ('studio.hosted.update', 'studio.hosted.restore') order by created_at, id`).map((one: { what: string }) => one.what)
    const wanted = what === 'update' ? ['planned', 'done'] : ['asked', 'ready', 'used']
    if (heard.join() !== wanted.join()) wrong(`people heard ${heard.join(', ')}`)
    const machines = [...all.host.sandboxes.values()].filter(({ phase }) => phase === 'running')
    if (machines.length !== 1 || all.host.sandboxes.size !== 1) wrong(`${all.host.sandboxes.size} machines`)
    // the volume of before stays for a week after a way back
    const [{ kept }] = (await w.t.admin`select count(*)::int as kept from studio_hosted_restores where hosted_id = ${id} and old_space is not null and space_gone_at is null`) as unknown as [{ kept: number }]
    if (all.host.volumes.size > 1 + kept) wrong(`${all.host.volumes.size} volumes, and ${kept} of them are kept`)
  }
  if (wrongs.length > 0) console.log(`HOSTED_SEED=${seed}\n${told.join('\n')}`)
  expect(wrongs).toEqual([])
  // each moment came while it was at work: a round has 24 to 26 steps at the place
  expect(failed).toBe(ROUNDS)
}, 60_000 + ROUNDS * 20_000)
