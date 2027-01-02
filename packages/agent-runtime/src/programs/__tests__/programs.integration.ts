/** Every event once and in one order, and every call signed, in the order of its run, again until it is taken, and never to a place inside. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { RunEvent, RunScope } from '../../contracts/index.ts'
import { type AreaTx, beginNewSeries, beginRecoveries, deleteOldRunNews, deleteOldWebhookCalls, getNewsState, getWebhook, listAreaEvents, listRunNews, listRunWebhooks, listTroubles, listWebhookCalls, listWebhooks, moveRun } from '../../store/index.ts'
import { type Changed, MOST_WEBHOOKS, OLD_SECRET_MS, pauseAfter, TRIED_FOR_MS } from '../index.ts'
import { isSigned, Receiver } from '../testing/index.ts'
import { asked, BY, decided, HOUR, OTTO, type Program, type ProgramsWorld, programsWorld } from './world.ts'

let w: ProgramsWorld
let there: Receiver
let p: Program
beforeAll(async () => {
  w = await programsWorld()
})
afterAll(() => w.drop())
beforeEach(() => {
  there = new Receiver()
  p = w.program()
})
afterEach(async () => {
  await there.stop()
  // what a test leaves behind is not the matter of the next one
  await w.sql`delete from webhook_calls`
  await w.sql`delete from run_webhooks`
  await w.sql`delete from webhook_secrets`
  await w.sql`delete from webhooks`
  await w.sql`delete from troubles`
})

const inFinance = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => w.t.store.inArea('finance', work)
const ALL = ['run.done', 'run.failed', 'run.waits', 'approval.decided']
const add = (given: Partial<Parameters<Program['desk']['add']>[1]> = {}): Promise<Changed> => p.desk.add('finance', { address: there.address(), events: ALL, workflows: null, withOutput: false, secret: null, ...BY, ...given })
const made = (changed: Changed): { id: string; secret: string } => {
  if (changed.kind === 'refused') throw new Error(changed.message)
  return { id: changed.id, secret: changed.secret! }
}
const hook = async (given?: Parameters<typeof add>[0]) => made(await add(given))
const calls = () => inFinance((tx) => listWebhookCalls(tx, {}))
const rowOf = async (id: string) => (await inFinance((tx) => getWebhook(tx, { id })))!
const eventsOfArea = async (...types: string[]) => (await inFinance((tx) => listAreaEvents(tx, { types }))).map(({ type, actor, details }) => ({ type, actor, details }))
const newsState = async () => (await inFinance(getNewsState))!
const newsAfter = (after: number, limit = 10) => inFinance((tx) => listRunNews(tx, { after, limit, filter: { withTries: false } }))

describe('the news of an area', () => {
  test('hold every event once, in the order of its run, however many write and however many number', async () => {
    const before = (await newsState()).last
    const runs = await Promise.all(Array.from({ length: 12 }, () => w.newRun()))
    let isOver = false
    const programs = [w.program(), w.program(), w.program()]
    const numbering = programs.map(async ({ news }) => {
      while (!isOver) await news.round()
    })
    // somebody reads while the others write, and goes on where they stopped
    const read: Array<{ position: number; runId: string; number: number }> = []
    let after = before
    const readOn = async (): Promise<boolean> => {
      const { news, end } = await newsAfter(after, 7)
      read.push(...news)
      const isMore = end > after
      after = end
      return isMore
    }
    const reading = (async () => {
      while (!isOver) await readOn()
    })()
    await Promise.all(runs.map(async (run) => {
      for (let step = 0; step < 15; step++) await w.tell(run, { type: 'step.started', v: 1, step: `s${step}`, kind: 'agent' })
    }))
    isOver = true
    await Promise.all([...numbering, reading])
    while (await programs[0]!.news.round());
    while (await readOn());
    expect(read.map(({ position }) => position)).toEqual(Array.from({ length: 180 }, (_, index) => before + index + 1))
    for (const { runId } of runs) expect(read.filter((one) => one.runId === runId).map(({ number }) => number)).toEqual(Array.from({ length: 15 }, (_, index) => index + 1))
  })

  test('miss nothing of a run whose transaction ends after that of a later one', async () => {
    const [slow, fast] = [await w.newRun(), await w.newRun()]
    const { last } = await newsState()
    const [begun, go] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    const held = w.sql.begin(async (sql) => {
      await sql`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, digest) values ('finance', ${slow.runId}, 1, 'k', now(), 'step.started', 1, 'system', 'x', '{}', ${'a'.repeat(64)})`
      begun.resolve()
      await go.promise
    })
    await begun.promise
    await w.ends(fast)
    await p.news.round()
    const first = await newsAfter(last)
    expect(first.news.map(({ runId }) => runId)).toEqual([fast.runId])
    go.resolve()
    await held
    await p.news.round()
    expect((await newsAfter(first.end)).news.map(({ runId }) => runId)).toEqual([slow.runId])
  })

  test('wake whoever follows, and only for their run', async () => {
    const [mine, other] = [await w.newRun(), await w.newRun()]
    const woken: string[] = []
    const follows = [p.news.follow('finance', mine.runId, () => void woken.push('run')), p.news.follow('finance', null, () => void woken.push('area'))]
    await p.news.round()
    woken.length = 0
    // another program gives the numbers
    await w.ends(other)
    await w.program().news.round()
    await p.news.round()
    expect(woken).toEqual(['area'])
    await w.ends(mine)
    await p.news.round()
    expect(woken).toEqual(['area', 'run', 'area'])
    for (const one of follows) one.close()
    await w.ends(mine)
    await p.news.round()
    expect(woken).toHaveLength(3)
  })

  test('go after 30 days, and say from where on they are kept', async () => {
    await w.ends(await w.newRun())
    await p.news.round()
    const { last } = await newsState()
    expect(await inFinance((tx) => deleteOldRunNews(tx, new Date('2100-01-01')))).toBeGreaterThan(0)
    expect(await newsState()).toMatchObject({ keptFrom: last + 1, last })
  })

  test('begin another series after a restore: an old number means nothing any more', async () => {
    await w.ends(await w.newRun())
    await p.news.round()
    const { last } = await newsState()
    await w.t.store.asAdministrator((tx) => beginNewSeries(tx, 'second'))
    expect(await newsState()).toEqual({ series: 'second', last, keptFrom: last + 1 })
  })
})

describe('a call', () => {
  test('goes out signed when a run waits, is decided and is over, in this order, and says nothing of the case', async () => {
    const { secret, id } = await hook()
    expect(secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/)
    const run = await w.newRun()
    await w.tell(run, asked)
    await w.tell(run, decided)
    await w.ends(run, { output: { iban: 'the account of Ada Example' } })
    await w.settle(p)
    expect(there.said).toEqual(['run.waits', 'approval.decided', 'run.done'])
    for (const got of there.got) expect(isSigned(got, secret, w.clock.now())).toBe('right')
    const link = `https://agents.acme.test/areas/finance/runs/${run.runId}`
    const same = { area: 'finance', run: run.runId, package: 'refunds', workflow: 'refund', parent: null, isTest: false, link }
    expect(there.got.map(({ body }) => body.data)).toEqual([
      { ...same, number: 1, for: 'approval', id: 'approval-1', role: 'finance-lead', until: '2027-01-05T09:00:00.000Z' },
      { ...same, number: 2, id: 'approval-1', result: 'given' },
      { ...same, number: 3, result: 'done' },
    ])
    // the number of a run can have "ada" in it
    expect(there.got.map(({ text }) => text.replaceAll(run.runId, '')).join()).not.toMatch(/Ada|case|otto/i)
    // the clock stands still here, so all three came at the same moment
    expect((await calls()).toSorted((a, b) => b.number! - a.number!)).toMatchObject([{ event: 'run.done', state: 'sent', status: 200, tries: 1, webhookId: id }, { event: 'approval.decided' }, { event: 'run.waits' }])
    // once, also when somebody looks again
    await w.settle(p)
    expect(there.got).toHaveLength(3)
  })

  test('names the role that is asked, and nobody who is asked by name', async () => {
    await hook()
    const run = await w.newRun()
    await w.tell(run, { ...asked, role: 'role:finance-lead' } as RunEvent)
    await w.tell(run, { ...asked, approvalId: 'approval-2', requestKey: 'pay/2', role: 'person:ada@acme.test' } as RunEvent)
    await w.settle(p)
    expect(there.got.map(({ body }) => [body.type, body.data.id, body.data.role])).toEqual([['run.waits', 'approval-1', 'finance-lead'], ['run.waits', 'approval-2', null]])
    expect(there.got[1]!.text).not.toMatch(/\bada\b/)
  })

  test('says why a run failed by its code alone, and brings what it brought out only when an administrator said so', async () => {
    await hook({ address: there.address('with'), withOutput: true })
    await hook({ address: there.address('without') })
    const [failed, done] = [await w.newRun(), await w.newRun()]
    await w.ends(failed, { result: 'overdue' })
    await w.ends(done, { output: { amount: '300.00', who: '[name 1]' } })
    await w.settle(p)
    const of = (path: string, run: RunScope) => there.got.find((got) => got.path === `/${path}` && got.body.data.run === run.runId)!.body
    expect(of('without', failed)).toMatchObject({ type: 'run.failed', data: { result: 'overdue', code: 'model.gone' } })
    expect(of('with', done).data).toMatchObject({ case: expect.any(String), output: { amount: '300.00', who: '[name 1]' } })
    expect(of('without', done).data).not.toHaveProperty('output')
    expect(there.got.map(({ text }) => text).join()).not.toContain('Ada')
  })

  test('leaves out what belongs to one person alone, and what is too large', async () => {
    p = w.program({ outputOf: async () => null })
    await hook({ withOutput: true })
    await w.ends(await w.newRun(), { output: { of: 'one person' } })
    await w.settle(p)
    expect(there.got[0]!.body.data).toMatchObject({ output: null, outputLeftOut: true })
    p = w.program()
    await w.ends(await w.newRun(), { output: { long: 'x'.repeat(1_100_000) } })
    await w.settle(p)
    expect(there.got[1]!.body.data).toMatchObject({ output: null, outputLeftOut: true })
  })

  test('comes only for the events and the workflows that somebody has chosen, and never for the try of a draft', async () => {
    await hook({ address: there.address('failed'), events: ['run.failed'] })
    await hook({ address: there.address('refund'), workflows: ['refunds.refund'] })
    await hook({ address: there.address('other'), workflows: ['refunds.other'] })
    const [one, tried] = [await w.newRun(), await w.newRun()]
    await w.sql`update cases set is_try = true where id = ${tried.caseId}`
    await w.ends(one)
    await w.ends(tried)
    await w.settle(p)
    expect(there.got.map(({ path, body }) => [path, body.data.run])).toEqual([['/refund', one.runId]])
  })

  test('goes to the address that the start of one run named, and to no other host', async () => {
    const run = await w.newRun()
    expect(await p.desk.forRun('finance', { address: there.address('one'), events: undefined })).toMatchObject({ kind: 'refused', reason: 'host_wrong', field: 'webhook.address' })
    made(await p.desk.allowHost('finance', { host: there.host, secret: null, ...BY }))
    for (const [address, events] of [['no address', undefined], [there.address('one'), []], [there.address('one'), ['run.over']], [`${there.address('one')}?token=1`, undefined], ['http://127.0.0.1:1/other', undefined]] as const) {
      expect(await p.desk.forRun('finance', { address, events })).toMatchObject({ kind: 'refused' })
    }
    const taken = await p.desk.forRun('finance', { address: there.address('one'), events: ['run.done'] })
    if (taken.kind !== 'taken') throw new Error(taken.message)
    expect(await inFinance((tx) => taken.add(tx, run.runId))).toBe(true)
    await w.tell(run, asked)
    await w.ends(run)
    await w.ends(await w.newRun())
    await w.settle(p)
    expect(there.got.map(({ path, body }) => [path, body.type, body.data.run])).toEqual([['/one', 'run.done', run.runId]])
    // it can hold the number of a case, so it does not stay for ever
    await inFinance((tx) => moveRun(tx, run.runId, { from: ['queued', 'running'], to: 'done', at: w.clock.now(), output: { inline: null } }))
    const left = async (days: number) => {
      const before = new Date(w.clock.now().getTime() + days * 24 * HOUR)
      await inFinance((tx) => deleteOldWebhookCalls(tx, { before, now: w.clock.now() }))
      return [(await inFinance((tx) => listRunWebhooks(tx, [run.runId]))).length, (await calls()).length]
    }
    expect(await left(-1)).toEqual([1, 1])
    expect(await left(1)).toEqual([0, 0])
  })
})

describe('an address that does not take a call', () => {
  test('gets it again after a while, with the same number, and the next one of the same run waits for it', async () => {
    const { id } = await hook()
    const [run, other] = [await w.newRun(), await w.newRun()]
    let failures = 1
    there.says = ({ body }) => (body.data.run === run.runId && failures-- > 0 ? 500 : 200)
    await w.tell(run, asked)
    await w.ends(run)
    await w.ends(other)
    await w.settle(p)
    expect(there.got.map(({ body }) => [body.data.run === run.runId ? 'run' : 'other', body.type]).toSorted()).toEqual([['other', 'run.done'], ['run', 'run.waits']])
    const ofRun = (await calls()).filter(({ runId }) => runId === run.runId).map(({ event, state, status, tries }) => ({ event, state, status, tries }))
    expect(ofRun).toContainEqual({ event: 'run.done', state: 'waits', status: null, tries: 0 })
    expect(ofRun).toContainEqual({ event: 'run.waits', state: 'waits', status: 500, tries: 1 })
    w.later(6_000)
    await w.settle(p)
    expect(there.said.slice(2)).toEqual(['run.waits', 'run.done'])
    const [first, again] = there.got.filter(({ body }) => body.type === 'run.waits')
    expect(again!.id).toBe(first!.id)
    // the time in the signature is that of the try, else a receiver would take it for a copy
    expect(again!.at - first!.at).toBe(6)
    expect(await rowOf(id)).toMatchObject({ fails: 0, failingSince: null })
  })

  test('gets one call at a time after three failures, and all that waits as soon as it takes one', async () => {
    const { id } = await hook()
    there.says = 503
    for (const run of await Promise.all(Array.from({ length: 30 }, () => w.newRun()))) await w.ends(run)
    await w.settle(p)
    // those that were on their way together
    const first = there.got.length
    expect(first).toBeLessThanOrEqual(10)
    expect((await rowOf(id)).restUntil).not.toBeNull()
    w.later(20 * 60_000)
    await w.settle(p)
    expect(there.got).toHaveLength(first + 1)
    there.says = 200
    w.later(20 * 60_000)
    await w.settle(p)
    expect(new Set(there.got.slice(first + 1).map((got) => got.id)).size).toBe(30)
    expect((await calls()).every(({ state }) => state === 'sent')).toBe(true)
  })

  test('is asked again when it says so', async () => {
    await hook()
    there.says = new Response(null, { status: 429, headers: { 'retry-after': '120' } })
    await w.ends(await w.newRun())
    await w.settle(p)
    w.later(110_000)
    await w.settle(p)
    expect(there.got).toHaveLength(1)
    there.says = 200
    w.later(11_000)
    await w.settle(p)
    expect(there.got).toHaveLength(2)
  })

  test('that says 410 is called no more, and the area hears it', async () => {
    const { id } = await hook()
    there.says = 410
    const run = await w.newRun()
    await w.tell(run, asked)
    await w.ends(run)
    await w.settle(p)
    await w.ends(await w.newRun())
    await w.settle(p)
    expect(there.got).toHaveLength(1)
    expect(await rowOf(id)).toMatchObject({ offWhy: 'gone' })
    expect(await eventsOfArea('webhook.switched_off')).toMatchObject([{ actor: { kind: 'system' }, details: { webhook: id, why: 'gone', status: 410 } }])
    const told = async () => (await inFinance((tx) => listTroubles(tx))).map(({ code, about }) => [code, about.webhook])
    expect(await told()).toEqual([['webhook.off', id]])
    // whoever takes it away has read it
    expect(await p.desk.remove('finance', id, BY)).toMatchObject({ kind: 'done' })
    expect(await told()).toEqual([])
  })

  test('that says 410 for one run at an allowed host ends this run alone', async () => {
    const host = made(await p.desk.allowHost('finance', { host: there.host, secret: null, ...BY }))
    const [gone, other] = [await w.newRun(), await w.newRun()]
    for (const [run, path] of [[gone, 'gone'], [other, 'other']] as const) {
      const taken = await p.desk.forRun('finance', { address: there.address(path), events: undefined })
      if (taken.kind === 'taken') await inFinance((tx) => taken.add(tx, run.runId))
    }
    there.says = ({ path }) => (path === '/gone' ? 410 : 200)
    await w.tell(gone, asked)
    await w.ends(gone)
    await w.settle(p)
    await w.tell(gone, decided)
    await w.ends(other)
    await w.settle(p)
    expect(there.got.map(({ path }) => path)).toEqual(['/gone', '/other'])
    expect((await rowOf(host.id)).offAt).toBeNull()
  })

  test('for a whole day is switched off, and gets what waited when somebody switches it on again', async () => {
    const { id } = await hook()
    there.says = 500
    const [first, late] = [await w.newRun(), await w.newRun()]
    await w.ends(first)
    for (let halves = 0; halves < 60; halves++) {
      await w.settle(p)
      w.later(HOUR / 2)
      // this one has not been tried for a day when the address is switched off
      if (halves === 40) await w.ends(late)
    }
    const row = await rowOf(id)
    expect(row).toMatchObject({ offWhy: 'failed' })
    expect(await inFinance((tx) => listTroubles(tx))).toMatchObject([{ code: 'webhook.off', about: { webhook: id, why: 'failed' } }])
    const before = there.got.length
    expect(before).toBeGreaterThan(8)
    expect(before).toBeLessThan(40)
    // what happens meanwhile is not kept for it
    await w.ends(await w.newRun())
    await w.settle(p)
    there.says = 200
    expect(await p.desk.switch('finance', id, { on: true, seen: row.version, ...BY })).toMatchObject({ kind: 'done' })
    expect(await inFinance((tx) => listTroubles(tx))).toEqual([])
    await w.settle(p)
    expect(there.got.slice(before).map(({ body }) => body.data.run)).toContain(late.runId)
    const states = new Map((await calls()).map((call) => [call.runId, call]))
    expect(states.size).toBe(2)
    const given = states.get(first.runId)!
    if (given.state === 'given_up') {
      expect(await p.desk.again('finance', given.id, OTTO)).toMatchObject({ kind: 'done' })
      await w.settle(p)
    }
    expect((await calls()).map(({ state }) => state)).toEqual(['sent', 'sent'])
  })

  test('is not followed to another place, and one that says nothing is not waited for', async () => {
    const other = new Receiver()
    p = w.program({ withinMs: 150 })
    const { id } = await hook()
    there.says = Response.redirect(other.address('inside'), 307)
    await w.ends(await w.newRun())
    await w.settle(p)
    expect([other.got.length, (await calls())[0]]).toMatchObject([0, { status: 307, code: 'redirect', state: 'waits' }])
    there.says = async () => (await Bun.sleep(600), 200)
    w.later(10_000)
    const began = performance.now()
    await w.settle(p)
    expect(performance.now() - began).toBeLessThan(550)
    expect((await calls())[0]).toMatchObject({ status: null, code: 'timeout', state: 'waits' })
    await there.stop()
    w.later(60_000)
    await w.settle(p)
    expect((await calls())[0]).toMatchObject({ status: null, code: 'connection', tries: 3 })
    expect((await rowOf(id)).fails).toBe(3)
    await other.stop()
  })

  test('waits longer and longer, for a day in all', () => {
    const waits = Array.from({ length: 12 }, (_, index) => pauseAfter(index + 1, 0.5))
    expect(waits.slice(0, 4)).toEqual([5_000, 15_000, 45_000, 135_000])
    expect(Math.max(...waits)).toBe(3 * HOUR)
    expect([pauseAfter(1, 0), pauseAfter(1, 1)]).toEqual([4_500, 5_500])
    let [tries, at] = [0, 0]
    while (at < TRIED_FOR_MS) at += pauseAfter(++tries, 0.5)
    expect(tries).toBeGreaterThan(12)
  })
})

describe('an address in the own network', () => {
  afterEach(() => void delete w.inside.lookup)

  test('is refused when somebody writes it down, unless the settings name it', async () => {
    const known: Record<string, string[]> = { 'erp.acme.test': ['10.0.0.7'], 'both.acme.test': ['93.184.215.14', '10.0.0.7'], 'meta.acme.test': ['169.254.169.254'], 'out.acme.test': ['93.184.215.14'] }
    w.inside.lookup = async (host) => known[host] ?? []
    const reasonOf = async (address: string) => {
      const changed = await add({ address })
      return changed.kind === 'refused' ? changed.reason : changed.kind
    }
    expect(await reasonOf('https://erp.acme.test/x')).toBe('host_inside')
    expect(await reasonOf('https://both.acme.test/x')).toBe('host_inside')
    expect(await reasonOf('https://10.1.2.3/x')).toBe('host_inside')
    expect(await reasonOf('https://[::ffff:10.0.0.7]/x')).toBe('host_inside')
    expect(await reasonOf('https://meta.acme.test/x')).toBe('host_never')
    expect(await reasonOf('https://out.acme.test/x')).toBe('done')
    expect(await reasonOf('https://nobody-knows-it-yet.acme.test/x')).toBe('done')
    expect(await p.desk.allowHost('finance', { host: 'erp.acme.test', secret: null, ...BY })).toMatchObject({ kind: 'refused', reason: 'host_inside', field: 'host' })
  })

  test('is not called when its name leads there later', async () => {
    w.inside.lookup = async () => ['93.184.215.14']
    await hook({ address: `http://receiver.acme.test:${there.host.split(':')[1]}/x` })
    w.inside.lookup = async () => ['127.0.0.1']
    await w.ends(await w.newRun())
    await w.settle(p)
    expect([there.got.length, (await calls())[0]]).toMatchObject([0, { code: 'host_inside', status: null }])
  })
})

describe('the secret', () => {
  test('of before holds for a day beside the new one', async () => {
    const { id, secret } = await hook()
    const { secret: next } = made(await p.desk.renew('finance', id, { secret: null, seen: 1, ...BY }))
    expect(next).not.toBe(secret)
    const signs = (got: Receiver['got'][number]) => [secret, next].map((one) => isSigned(got, one, w.clock.now()))
    await w.ends(await w.newRun())
    await w.settle(p)
    expect(signs(there.got[0]!)).toEqual(['right', 'right'])
    expect((await inFinance((tx) => listWebhooks(tx, w.clock.now()))).map(({ oldSecretUntil }) => oldSecretUntil?.getTime())).toEqual([w.clock.at + OLD_SECRET_MS])
    w.later(OLD_SECRET_MS)
    await w.ends(await w.newRun())
    await w.settle(p)
    expect(signs(there.got[1]!)).toEqual(['wrong', 'right'])
  })

  test('lies in a key service when somebody says so, and nothing is sent while it cannot be read', async () => {
    const secret = { service: 'vault', reference: 'secret/data/agents#webhook' } as const
    expect(await add({ secret })).toMatchObject({ kind: 'refused', reason: 'secret_wrong', field: 'secret' })
    w.vault.set(secret.reference, 'short')
    expect(await add({ secret })).toMatchObject({ kind: 'refused', reason: 'secret_wrong' })
    const kept = 'a text of the customer that is long enough'
    w.vault.set(secret.reference, kept)
    expect(await add({ secret })).toEqual({ kind: 'done', id: expect.any(String), secret: null })
    w.vault.clear()
    await w.ends(await w.newRun())
    await w.settle(p)
    expect([there.got.length, (await calls())[0]]).toMatchObject([0, { code: 'secret', state: 'waits' }])
    w.vault.set(secret.reference, kept)
    w.later(10_000)
    await w.settle(p)
    expect(isSigned(there.got[0]!, kept, w.clock.now())).toBe('right')
  })

  test('stands nowhere in clear: not in the database, the record or the log, and neither does what a receiver says', async () => {
    const { secret } = await hook()
    there.says = 500
    await w.ends(await w.newRun())
    await w.settle(p)
    const rows = [await w.sql`select w.*, encode(s.ciphertext, 'escape') as sealed from webhooks w join webhook_secrets s on s.webhook_id = w.id`, await w.sql`select * from webhook_calls`, await w.sql`select details::text from area_events`]
    expect(rows.map((some) => some.length > 0)).toEqual([true, true, true])
    const dump = JSON.stringify([...rows, p.log])
    expect(dump).toContain('webhooks.not_sent')
    expect(dump).not.toContain(secret.slice('whsec_'.length))
    expect(dump).not.toContain('the words of a stranger')
  })
})

describe('an administrator', () => {
  test('changes, switches off and removes an address, each with a reason in the record', async () => {
    const { id } = await hook()
    expect(await p.desk.change('finance', id, { events: ['run.failed'], workflows: ['refunds.refund'], withOutput: true, seen: 1, ...BY })).toMatchObject({ kind: 'done' })
    // somebody else has the page of before
    expect(await p.desk.change('finance', id, { events: ['run.done'], workflows: null, withOutput: false, seen: 1, ...BY })).toMatchObject({ kind: 'refused', reason: 'changed' })
    expect(await rowOf(id)).toMatchObject({ events: ['run.failed'], workflows: ['refunds.refund'], withOutput: true, version: 2 })
    expect(await p.desk.switch('finance', id, { on: false, seen: 2, ...BY })).toMatchObject({ kind: 'done' })
    await w.ends(await w.newRun(), { result: 'failed' })
    await w.settle(p)
    expect(there.got).toEqual([])
    expect(await p.desk.remove('finance', id, BY)).toMatchObject({ kind: 'done' })
    expect(await p.desk.remove('finance', id, BY)).toMatchObject({ kind: 'refused', reason: 'not_there' })
    expect(await w.sql`select 1 from webhook_secrets where webhook_id = ${id}`).toHaveLength(0)
    const types = ['webhook.removed', 'webhook.switched_off', 'webhook.changed', 'webhook.added']
    const told = (await eventsOfArea(...types)).filter(({ details }) => (details as { webhook?: string }).webhook === id)
    expect(told.map(({ type, actor, details }) => [type, actor, (details as { reason: string }).reason])).toEqual(types.map((type) => [type, OTTO, BY.reason]))
  })

  test('hears what is wrong with what they wrote', async () => {
    await hook()
    const wrong = async (given: Parameters<typeof add>[0]) => {
      const changed = await add({ address: there.address('new'), ...given })
      return changed.kind === 'refused' ? [changed.reason, changed.field] : changed.kind
    }
    expect(await wrong({ address: there.address() })).toEqual(['there_already', 'address'])
    expect(await wrong({ events: [] })).toEqual(['events_wrong', 'events'])
    expect(await wrong({ events: ['run.over'] })).toEqual(['events_wrong', 'events'])
    for (const address of ['erp', 'ftp://erp.acme.test/x', 'https://a:b@erp.acme.test/x', 'https://erp.acme.test/x?token=1', 'https://erp.acme.test/x#y', `https://erp.acme.test/${'x'.repeat(2_000)}`]) expect(await wrong({ address })).toEqual(['address_wrong', 'address'])
    await w.sql`insert into webhooks (area_id, id, kind, address, created_at, created_by, changed_at) select 'finance', 'many-' || n, 'address', 'https://many.test/' || n, now(), 'otto', now() from generate_series(1, ${MOST_WEBHOOKS}::int) n`
    await w.sql`insert into webhook_secrets (area_id, webhook_id, number, source, reference, made_at) select 'finance', 'many-' || n, 1, 'vault', 'x', now() from generate_series(1, ${MOST_WEBHOOKS}::int) n`
    expect(await wrong({})).toEqual(['too_many', null])
  })

  test('and another one add the same address at the same moment: it is there once', async () => {
    expect((await Promise.all([add(), add()])).map(({ kind }) => kind).toSorted()).toEqual(['done', 'refused'])
  })

  test('sends a test and hears what the other side said, and a test is never tried again', async () => {
    const { id, secret } = await hook()
    there.says = 401
    expect(await p.desk.test('finance', id, { actor: OTTO })).toMatchObject({ kind: 'answered', status: 401, isTaken: false })
    expect(isSigned(there.got[0]!, secret, w.clock.now())).toBe('right')
    expect(there.got[0]!.body).toMatchObject({ type: 'test', data: { area: 'finance' } })
    w.later(HOUR)
    await w.settle(p)
    expect(there.got).toHaveLength(1)
    const [sent] = await calls()
    expect(sent).toMatchObject({ event: 'test', runId: null, state: 'given_up', status: 401 })
    expect(await p.desk.again('finance', sent!.id, OTTO)).toMatchObject({ kind: 'refused', reason: 'not_again' })
    // it says nothing about the address itself
    expect((await rowOf(id)).fails).toBe(0)
  })

  test('sends a call again, with the same number', async () => {
    await hook()
    await w.ends(await w.newRun())
    await w.settle(p)
    const [call] = await calls()
    expect(await p.desk.again('finance', call!.id, OTTO)).toMatchObject({ kind: 'done' })
    expect(await p.desk.again('finance', call!.id, OTTO)).toMatchObject({ kind: 'refused', reason: 'not_again' })
    await w.settle(p)
    expect(there.got.map((got) => got.id)).toEqual([call!.id, call!.id])
    expect((await eventsOfArea('webhook.sent_again')).filter(({ details }) => (details as { call: string }).call === call!.id)).toMatchObject([{ actor: OTTO }])
  })
})

describe('several programs, and one that is gone', () => {
  test('send each call once', async () => {
    await hook()
    const programs = [w.program(), w.program(), w.program()]
    const runs = await Promise.all(Array.from({ length: 60 }, () => w.newRun()))
    await Promise.all([...runs.map((run) => w.ends(run)), ...programs.map((one) => w.settle(one))])
    await Promise.all(programs.map((one) => w.settle(one)))
    await w.settle(p)
    expect(there.got.map(({ body }) => body.data.run).toSorted()).toEqual(runs.map(({ runId }) => runId).toSorted())
  })

  test('what a program was at when it was killed goes out again after a minute, with the same number', async () => {
    await hook()
    await w.ends(await w.newRun())
    while (await p.news.round());
    // it takes the call and is gone
    await w.sql`update webhook_calls set taken_until = ${new Date(w.clock.at + 60_000)}, tries = 1, tried_at = ${w.clock.now()}`
    const next = w.program()
    await w.settle(next)
    expect(there.got).toHaveLength(0)
    w.later(60_001)
    await w.settle(next)
    expect(there.got).toHaveLength(1)
  })

  test('nothing leaves after a restore until the area is open again, and then the same event has the same number', async () => {
    await hook()
    const run = await w.newRun()
    await w.ends(run)
    const [unnumbered] = await w.sql`select area_id, run_id, number, type, at, digest, result from run_news_unnumbered where run_id = ${run.runId}`
    await w.settle(p)
    // the backup is from before the call: the event waits for its number, and nobody was called
    await w.sql`delete from webhook_calls`
    await w.sql`insert into run_news_unnumbered ${w.sql(unnumbered)}`
    await w.t.store.asAdministrator((tx) => beginRecoveries(tx, { id: 'recovery-1', why: 'by_hand', at: w.clock.now(), backTo: null }))
    await w.settle(p)
    expect(there.got).toHaveLength(1)
    await w.sql`update recoveries set opened_at = now(), opened_by = 'otto', look_until = now()`
    await w.settle(p)
    expect(there.got.map(({ body }) => body.data.run)).toEqual([run.runId, run.runId])
    expect(there.got[1]!.id).toBe(there.got[0]!.id)
  })
})
