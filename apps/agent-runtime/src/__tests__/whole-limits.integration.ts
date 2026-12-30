/** The limits of a whole Runtime that somebody runs for others (RDY-8), in the running program: runs at a time, storage, and the requests of programs. Those of people are in sign-in.integration.ts. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { until } from '@nexgile/agent-runtime/testing'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import type { WholeLimits, WholeUse } from '../whole-part.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { AREA, openPaperShop, type PaperShop } from './paper-shop.ts'

setDefaultTimeout(60_000)
const ROOM = 1_000_000
const limits: WholeLimits = { runs: 2, bytes: ROOM, people: 50, callsInAMinute: 10_000 }
const FULL = { reason: 'runtime_full', message: 'The storage of this Runtime is full, so nothing new begins. What is at work goes on. Whoever looks after the Runtime can delete old runs and files, or order more room.' }

const HELPER: Record<string, string> = {
  'agents/helper.yaml': `id: helper
title: Helper
role: You work in a shop.
instructions: Answer in one sentence.
model: main
mode: read
tools: []
output: { type: object, properties: { answer: { type: string, maxLength: 5000 } }, required: [answer] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 5
chat: { open_to: [role:finance-lead], time_zone: Europe/Berlin, keep: 30d, max_turns: 50, budget: { money: { amount: "0.20", currency: EUR }, tokens: 40000 }, examples: [Are you there?] }
`,
  'models.yaml': 'models:\n  main: { description: Talks. }\n',
  'tests/comes-back.yaml': 'id: comes-back\ntitle: Somebody talks\nagent: helper\nperson: { account: mia, roles: [role:finance-lead] }\ninput: {}\nmust: true\ntalk: [{ says: Hello, answer: { has: ["Yes"] } }]\nexpect: { state: done }\n',
}

let shop: PaperShop
/** What the machine says about the storage. */
let holds = { database: 0, files: 0 }
let counted = 0
/** While it is there, the model does not answer. */
let gate: PromiseWithResolvers<void> | null = null

beforeAll(async () => {
  shop = await openPaperShop({
    features: ['files', 'settings', 'chat', 'flows'],
    program: { whole: { limits, without: ['sales'], measure: { database: async () => holds.database, files: async () => (counted++, holds.files) } } },
  })
  const answers = shop.model.script
  shop.model.script = async (asked) => {
    await gate?.promise
    return asked.system.includes('Answer in one sentence') ? { says: 'Yes.' } : answers(asked)
  }
  const release = await installedRelease(shop.program, { files: packageOf(HELPER, 'helpers') })
  const result = await shop.program.runtime.releases.activate({ areaId: 'finance', releaseId: release, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
}, 60_000)
afterAll(() => shop?.close())
const whole = () => shop.program.runtime.whole!
/** The next look counts the files. */
const countSoon = () => void Object.assign(whole(), { filesAt: Number.NEGATIVE_INFINITY })
const used = (): Promise<WholeUse> => whole().used(shop.program.runtime.settings.signIn!.issuer)
const stateOf = async (run: string): Promise<string> => ((await shop.t.owner`select state from runs where id = ${run}`) as Array<{ state: string }>)[0]!.state
const runsThere = async (): Promise<number> => ((await shop.t.owner`select count(*)::int as n from runs`) as Array<{ n: number }>)[0]!.n
const handIn = (name: string, text = 'Pay within 9 days.', by = shop.shop) => shop.ask('POST', `/files?name=${name}`, new Blob([text], { type: 'application/octet-stream' }), by)
const start = (order: string, file: string, by = shop.shop, headers: Record<string, string> = {}) => call(shop.program, by, 'POST', `${AREA}/workflows/check/runs`, { input: { order, paper: file } }, headers)
beforeEach(async () => {
  gate = null
  holds = { database: 0, files: 0 }
  limits.bytes = ROOM
  countSoon()
  await whole().look()
})

describe('runs at a time', () => {
  test('the third one waits while two are at work, everybody sees it wait, and each of them comes to its end', async () => {
    gate = Promise.withResolvers()
    const runs: string[] = []
    for (const n of [1, 2, 3, 4]) runs.push((await start(`R-${n}`, (await handIn(`r${n}.txt`)).body.id)).body.runId)
    await until('two are at work', async () => (await used()).runs.now === 2)
    await until('the others wait', async () => (await used()).runs.waiting === 2)
    await Bun.sleep(300)
    expect(await Promise.all(runs.map(stateOf))).toEqual(['running', 'running', 'queued', 'queued'])
    expect((await used()).runs).toEqual({ now: 2, most: 2, waiting: 2, limit: 2 })
    expect((await shop.ask('GET', `/runs/${runs[3]}`)).body.state).toBe('queued')
    gate.resolve()
    for (const run of runs) await shop.isOver(run)
    expect(await Promise.all(runs.map(stateOf))).toEqual(['done', 'done', 'done', 'done'])
    await until('nobody is at work', async () => (await used()).runs.now === 0)
    expect((await used()).runs).toMatchObject({ waiting: 0, most: 2 })
  })
})

describe('storage', () => {
  test('when it is full, no run, no message, no repeat and no file begins, each with a sentence, and nothing of them stays', async () => {
    const file = (await handIn('before.txt')).body.id as string
    const ofOlga = (await handIn('hers.txt', 'within 4 days', shop.olga)).body.id as string
    const { run: done } = await shop.paper('S-0', 'done.txt', 'within 3 days')
    const talk = await shop.ask('POST', '/conversations', { package: 'helpers', agent: 'helper', text: 'Hello' }, shop.lea)
    expect(talk.status).toBe(201)
    await shop.isOver(talk.body.run)
    const before = await runsThere()
    holds.database = ROOM
    await whole().look()
    expect((await used()).bytes).toEqual({ now: expect.any(Number), limit: ROOM })

    const refused = [
      await start('S-1', file), await start('S-1', ofOlga, shop.olga),
      await shop.ask('POST', '/conversations', { package: 'helpers', agent: 'helper', text: 'Hello again' }, shop.lea),
      await shop.ask('POST', `/conversations/${talk.body.conversation}/messages`, { text: 'And now?' }, shop.lea),
      await shop.ask('POST', `/runs/${done}/repeat`, { step: 'read', reason: 'Once more' }),
    ]
    for (const { status, body } of refused) expect([status, body.error]).toEqual([503, { code: 'unavailable', ...FULL, requestId: expect.any(String) }])
    const upload = await handIn('new.txt')
    expect([upload.status, upload.body.error]).toEqual([409, { code: 'conflict', ...FULL, requestId: expect.any(String) }])
    expect(await runsThere()).toBe(before)

    // somebody deleted what nobody needs
    holds.database = 0
    await whole().look()
    const again = await start('S-1', file)
    expect(again.status).toBe(201)
    await shop.isOver(again.body.runId)
  })

  test('what is at work goes on to its end, with the file that a person gives and the one that it writes, and the same request again gets its run', async () => {
    const waits = await shop.asked('S-2')
    const file = (await handIn('same.txt')).body.id as string
    const first = await start('S-3', file, shop.shop, { 'idempotency-key': 'S-3' })
    await shop.isOver(first.body.runId)
    holds.files = ROOM + 1
    countSoon()
    await whole().look()
    expect(whole().hasRoom()).toBe(false)
    const added = await shop.ask('POST', `/questions/${waits.question}/files?field=paper&name=late.txt`, new Blob(['within 8 days'], { type: 'application/octet-stream' }), shop.lea)
    expect(added.body.outcome).toBe('taken')
    expect((await shop.ask('POST', `/questions/${waits.question}/answer`, { answer: { paper: added.body.file.id } }, shop.lea)).body.outcome).toBe('taken')
    await shop.isOver(waits.run)
    expect(await stateOf(waits.run)).toBe('done')
    const same = await start('S-3', file, shop.shop, { 'idempotency-key': 'S-3' })
    expect([same.status, same.body.runId, same.body.isNew]).toEqual([200, first.body.runId, false])
  })

  test('what is written since the files were counted is added, and they are counted anew after an hour, or sooner when some went or little is left', async () => {
    const at = counted
    const before = (await used()).bytes.now!
    const size = 50_000
    await handIn('large.txt', 'a'.repeat(size))
    // encrypted, with what belongs to it
    expect((await used()).bytes.now! - before).toBeWithin(size, size + 5_000)
    await whole().look()
    expect(counted).toBe(at)
    // a file larger than what is left is not taken in, and a smaller one is
    limits.bytes = (await used()).bytes.now! + 20_000
    expect([(await handIn('too-large.txt', 'a'.repeat(30_000))).status, (await handIn('small.txt', 'a'.repeat(3_000))).status]).toEqual([409, 201])

    const own = whole() as unknown as { filesAt: number; isLess: boolean }
    const later = (minutes: number) => void (own.filesAt = performance.now() - minutes * 60_000)
    limits.bytes = 100 * ROOM
    holds = { database: 5, files: 5 }
    own.isLess = false
    for (const [minutes, isLess, bytes, counts] of [[59, false, 100 * ROOM, false], [61, false, 100 * ROOM, true], [6, true, 100 * ROOM, true], [4, true, 100 * ROOM, false], [6, false, 10, true], [4, false, 10, false]] as const) {
      const was = counted
      later(minutes)
      Object.assign(own, { isLess })
      limits.bytes = bytes
      await whole().look()
      expect([minutes, isLess, bytes, counted > was]).toEqual([minutes, isLess, bytes, counts])
    }
  })

  test('while nobody can measure it, the last numbers hold', async () => {
    const { measure } = (whole() as unknown as { options: { measure: { database(): Promise<number> } } }).options
    const { database } = measure
    measure.database = async () => Promise.reject(new Error('away'))
    try {
      await expect(whole().look()).rejects.toThrow('away')
      expect((await handIn('meanwhile.txt')).status).toBe(201)
    } finally {
      measure.database = database
    }
  })
})

describe('requests of programs in a minute', () => {
  let worker: TestCaller
  let reader: TestCaller
  beforeAll(async () => {
    worker = await addKey(shop.program, 'finance', 'worker', { worker: { actions: [], codeSteps: [] } as never })
    reader = await addKey(shop.program, 'finance', 'auditor')
  })
  const read = (by: TestCaller) => shop.ask('GET', '/runs?limit=1', undefined, by)
  /** At the beginning of a minute of the clock, so that none goes by in between. */
  const inOneMinute = async (): Promise<void> => {
    const left = 60_000 - (shop.clock.now().getTime() % 60_000)
    if (left < 20_000) shop.pass(left / 86_400_000)
  }

  test('above the limit each program hears when it may come again, over all keys together, and people and action workers go on', async () => {
    await inOneMinute()
    const own = whole() as unknown as { calls: { most: number; went: number } }
    expect((await read(reader)).status).toBe(200)
    own.calls.most = own.calls.went + 2
    expect([(await read(reader)).status, (await read(shop.shop)).status]).toEqual([200, 200])
    const no = await read(reader)
    expect([no.status, no.body.error.code, no.body.error.reason]).toEqual([429, 'too_many', 'runtime_calls'])
    const seconds = Number(no.headers.get('retry-after'))
    expect(seconds).toBeWithin(1, 61)
    expect(no.body.error.message).toBe(`Programs have sent ${own.calls.most} requests to this Runtime in this minute. That is the most that it takes. Ask again in ${seconds} seconds.`)
    expect((await start('C-1', 'file-1')).status).toBe(429)
    expect((await read(shop.olga)).status).toBe(200)
    expect((await call(shop.program, worker, 'POST', '/api/v1/worker/ask', {})).status).not.toBe(429)
    expect((await used()).calls).toMatchObject({ refused: 2 })
    expect(shop.t.lines.filter(({ event }) => event === 'whole_too_many_calls')).toHaveLength(1)
    // the next minute
    shop.pass(1 / 1440)
    expect((await read(reader)).status).toBe(200)
    own.calls.most = 10_000
  })

  test('who shows no key that holds takes nothing away from the others, and hears nothing of the limit', async () => {
    await inOneMinute()
    const own = whole() as unknown as { calls: { most: number; went: number } }
    expect((await read(reader)).status).toBe(200)
    const { went } = own.calls
    const stranger = { id: '', headers: { authorization: `Bearer nxr_${'a'.repeat(43)}` } }
    for (let n = 0; n < 5; n++) expect((await read(stranger)).status).toBe(401)
    for (let n = 0; n < 5; n++) expect((await call(shop.program, { id: '', headers: {} }, 'POST', '/api/v1/events/finance:by-hand', {}, { 'webhook-id': 'e', 'webhook-timestamp': '1', 'webhook-signature': 'v1,x' })).status).toBe(401)
    expect(own.calls.went).toBe(went)
  })
})

test('a Runtime without such limits has none', async () => {
  const { runtime } = await shop.t.start({ parts: () => [], whole: undefined })
  expect(runtime.whole).toBeNull()
})
