/** A Runtime that was made from a copy of another one, and a Runtime that has moved to another address (#2215, docs/agents/copies.md). */
import { SQL } from 'bun'
import { cpSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { ApprovalRequest } from '@nexgile/agent-runtime/contracts'
import { startMailServer } from '@nexgile/agent-runtime/people/testing'
import { markForACopy, readMark, setApart, writeMark } from '@nexgile/agent-runtime/recovery'
import { addSignIn, getRun, listAreaEvents, openStore, sha256 } from '@nexgile/agent-runtime/store'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { main } from '../main.ts'
import { objectsForCommand } from '../objects-part.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call } from './callers.ts'
import { recordedRun, refundEvents } from './recorded-run.ts'
import { DEVELOPMENT, SOUND } from './sound-settings.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const FIRST = 'https://tools.example.com/agents'
const COPY = 'https://tools-test.example.com/agents'
/** The folder beside the settings. */
let objects = 'objects'
const at = (address: string) => (text: string): string => text.replace(`address: ${FIRST}`, `address: ${address}`).replace('folder: ./objects', `folder: ./${objects}`)

let t: TestInstallation
let ahead = 0
const clock = { now: () => new Date(Date.now() + ahead), waitUntil: systemClock.waitUntil }
const admin = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
afterAll(() => admin.close())
const copies: string[] = []
beforeEach(async () => {
  ahead = 0
  objects = 'objects'
  t = await createInstallation()
}, 30_000)
afterEach(async () => {
  await t.drop()
  for (const name of copies.splice(0)) await admin.unsafe(`drop database if exists ${name} with (force)`)
})

const start = (address = FIRST): Promise<Program> => t.start({ clock }, t.settings(at(address)))
const nameOf = (url: string): string => new URL(url).pathname.slice(1)
async function command(address: string, ...args: string[]) {
  writeFileSync(join(t.folder, 'runtime.yaml'), at(address)(SOUND))
  const out: string[] = []
  const err: string[] = []
  return { code: await main(['recovery', ...args, '--settings', join(t.folder, 'runtime.yaml')], { out: (line) => out.push(line), err: (line) => err.push(line) }, t.env), out: out.join('\n'), err: err.join('\n') }
}
/** The first one worked for a moment, and stands now. */
async function worked(): Promise<void> {
  const first = await start()
  await first.runtime.installation.beat()
  await first.stop()
}
/** From now on `t` is a copy of the database and of the objects, as somebody makes it who tries an update. Gives the way back to the first one. */
async function copy(): Promise<() => void> {
  const [from, to] = [nameOf(t.env.DB_URL!), `agents_copy_${crypto.randomUUID().slice(0, 8)}`]
  await admin`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${from}`
  await admin.unsafe(`create database ${to} template ${from}`)
  copies.push(to)
  const before = { ...t.env }
  for (const name of ['DB_URL', 'DB_OWNER_URL']) t.env[name] = t.env[name]!.replace(from, to)
  cpSync(join(t.folder, 'objects'), join(t.folder, 'objects-of-the-copy'), { recursive: true })
  objects = 'objects-of-the-copy'
  return () => {
    Object.assign(t.env, before)
    objects = 'objects'
  }
}
const whereabouts = async () => {
  const sql = new SQL(t.env.DB_OWNER_URL!, { max: 1 })
  try {
    return (await sql`select address, apart_from as "from", apart_at is not null as "isApart", waits from installation`)[0] as { address: string | null; from: string | null; isApart: boolean; waits: boolean }
  } finally {
    await sql.close()
  }
}

describe('a database that worked somewhere else', () => {
  test('is not started before somebody says what happened, and nothing is changed', async () => {
    await worked()
    await copy()
    expect(await whereabouts()).toEqual({ address: FIRST, from: null, isApart: false, waits: false })
    t.lines.length = 0
    const refused = await start(COPY).catch((err: unknown) => err as Error)
    expect(refused).toBeInstanceOf(Error)
    expect((refused as Error).message).toContain(`address: is not the address at which this Runtime has worked: that was ${FIRST}, until `)
    expect((refused as Error).message).toContain('"recovery moved"')
    expect((refused as Error).message).toContain(`"recovery apart --from ${FIRST}"`)
    expect(t.lines.filter(({ event }) => event === 'part_started')).toEqual([])
    expect(await whereabouts()).toEqual({ address: FIRST, from: null, isApart: false, waits: false })
  }, 60_000)

  test('has moved when somebody says so: it goes on there, and the address of before is refused', async () => {
    await worked()
    expect(await command(COPY, 'moved')).toMatchObject({ code: 0, err: '', out: expect.stringContaining(`From the next start on, this Runtime works at ${COPY}. Before, it was ${FIRST}.`) })
    const there = await start(COPY)
    expect(t.lines.map(({ event }) => event)).not.toContain('runtime_is_a_copy')
    await there.stop()
    expect(((await start().catch((err: unknown) => err)) as Error).message).toContain(`that was ${COPY}`)
    expect(await command(COPY, 'moved')).toMatchObject({ code: 0, out: expect.stringContaining('already') })
  }, 60_000)

  test('is the same place with https, a port that is the usual one, capitals or a stroke at the end', async () => {
    await worked()
    for (const address of ['https://tools.example.com/agents/', 'https://TOOLS.example.com/agents', 'https://tools.example.com:443/agents']) {
      const program = await start(address)
      await program.stop()
    }
    // the same machine at another port or under another path is another one: two Runtimes can stand beside each other there
    for (const address of ['https://tools.example.com:8443/agents', 'https://tools.example.com/agents-test']) expect(((await start(address).catch((err: unknown) => err)) as Error).message).toContain('is not the address')
  }, 60_000)

  test('a copy that was made to be taken elsewhere is not asked, and its areas wait for their operators', async () => {
    await worked()
    const { store } = await openedStore()
    const mark = await store.objects.get('installation/mark.json')
    await store.objects.put('installation/mark.json', markForACopy('installation/mark.json', mark!)!)
    await store.close()
    const there = await start(COPY)
    expect(t.lines.find(({ event }) => event === 'database_came_back')).toMatchObject({ why: 'older' })
    await there.stop()
    expect(await whereabouts()).toMatchObject({ address: COPY, waits: true })
  }, 60_000)

  test('a developer, who has one of each, is asked nothing', async () => {
    const own = (address: string) => t.start({ clock }, t.settings(() => DEVELOPMENT.replace('address: http://127.0.0.1:4170', `address: ${address}`)))
    for (const address of ['http://127.0.0.1:4170', 'http://127.0.0.1:4171']) await (await own(address)).stop()
  }, 60_000)
})

describe('a copy that is set apart', () => {
  const apart = (...more: string[]) => command(COPY, 'apart', '--from', FIRST, '--by', 'Otto from IT', ...more)

  test('only a copy: not the Runtime itself, not one of somebody else, and nothing while one works', async () => {
    await worked()
    expect(await command(FIRST, 'apart', '--from', FIRST)).toMatchObject({ code: 1, err: expect.stringContaining('is the address in these settings, so this is no copy of it. Nothing was changed.') })
    expect(await command(COPY, 'apart', '--from', 'https://other.example.com')).toMatchObject({ code: 1, err: `This database is not from the Runtime at https://other.example.com: it worked at ${FIRST}. Nothing was changed.` })
    for (const wrong of [['apart'], ['apart', '--from', 'tools.example.com'], ['apart', '--from', `${FIRST}?a=b`], ['moved', '--from', FIRST]]) expect(await command(COPY, ...wrong)).toMatchObject({ code: 2 })
    const first = await start()
    let isOver = false
    const beats = (async () => {
      for (let n = 0; n < 30 && !isOver; n++) {
        await first.runtime.installation.beat()
        await Bun.sleep(1_000)
      }
    })()
    expect(await apart()).toMatchObject({ code: 1, err: 'A Runtime works with this database at this moment, so this is no copy. Nothing was changed.' })
    isOver = true
    await beats
    await first.stop()
    expect(await whereabouts()).toEqual({ address: FIRST, from: null, isApart: false, waits: false })
  }, 90_000)

  test('a copy of a copy is a new one, and an object store belongs to one of them', async () => {
    await worked()
    await copy()
    const quick = { clock: { now: () => new Date(), waitUntil: async () => {} }, by: 'Otto' }
    const { store } = await openedStore()
    const place = { address: COPY, objects: null }
    try {
      expect((await setApart({ store, ...quick, place, from: FIRST })).kind).toBe('apart')
      expect(await setApart({ store, ...quick, place, from: FIRST })).toMatchObject({ kind: 'is_apart', from: FIRST })
      const second = { address: 'https://second.example.com', objects: 's3 https://objects.example.com copies' }
      expect(await setApart({ store, ...quick, place: second, from: FIRST })).toEqual({ kind: 'another', address: COPY })
      expect((await setApart({ store, ...quick, place: second, from: COPY })).kind).toBe('apart')
      // the third one names the bucket of the second one
      expect((await setApart({ store, ...quick, place: { ...second, address: 'https://third.example.com' }, from: second.address })).kind).toBe('same_objects')
      // and a bucket in which somebody works at this moment is not that of a copy, whatever the database says
      const { beat, ...mark } = (await readMark(store.objects))!
      const clock = { now: () => new Date(), waitUntil: async () => await writeMark(store.objects, { ...mark, beat: beat + 1 }) }
      expect(await setApart({ store, clock, by: 'Otto', place: { address: 'https://third.example.com', objects: null }, from: second.address })).toEqual({ kind: 'still_works', where: 'objects' })
    } finally {
      await store.close()
    }
  }, 60_000)

  test('has the work and the people of the first one and none of its keys, ends what was open, holds everything, and the first one goes on', async () => {
    const first = await start()
    await first.runtime.installation.beat()
    const run = await recordedRun(first, { isOver: false, events: refundEvents({ kind: 'person', id: 'person-1' }, 'person-2').slice(0, 4) })
    const lena = await addPerson(first, 'lena', { finance: ['operator'] })
    const key = await addKey(first, 'finance', 'operator')
    expect((await call(first, lena, 'GET', '/api/v1/areas/finance/runs')).status).toBe(200)
    await first.stop()
    const back = await copy()

    const done = await apart()
    expect(done).toMatchObject({ code: 0, err: '' })
    expect(done.out).toContain('finance: 1 access key of a program.')
    expect(done.out).toContain('This is a Runtime of its own from now on.')
    expect(await whereabouts()).toEqual({ address: COPY, from: FIRST, isApart: true, waits: false })
    expect(await apart()).toMatchObject({ code: 0, out: expect.stringContaining(`from the one at ${FIRST}. Nothing was changed.`) })

    t.lines.length = 0
    const there = await start(COPY)
    expect(t.lines.find(({ event }) => event === 'runtime_is_a_copy')).toMatchObject({ level: 'warn', from: FIRST })
    expect(t.lines.map(({ event }) => event)).not.toContain('database_came_back')
    // whoever was signed in at the first one signs in again, and its key is no key here
    expect((await call(there, lena, 'GET', '/api/v1/areas/finance/runs')).status).toBe(401)
    expect((await call(there, key, 'GET', '/api/v1/areas/finance/runs')).status).toBe(401)
    const { store } = there.runtime
    expect(await store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['area.apart'], limit: 5 }))).toMatchObject([{ details: { from: FIRST, by: 'server:Otto from IT', programs: 1 } }])
    await until('the run of the first one ends here', async () => (await store.inArea('finance', (tx) => getRun(tx, run)))?.state === 'canceled')
    const tester = await addPerson(there, 'tess', { finance: ['operator'] })
    // its settings do not trust the key of the first one's release, so a moment later that release is stopped too
    const { stops } = (await call(there, tester, 'GET', '/api/v1/areas/finance/stops')).body as { stops: Array<{ covers: string }> }
    expect(stops.filter(({ covers }) => covers === 'runtime')).toMatchObject([{ form: 'end', reason: expect.stringContaining(`made from a copy of ${FIRST}`) }])
    expect((await call(there, tester, 'GET', '/api/v1/areas/finance/recovery')).body).toMatchObject({ recovery: null, copy: { from: FIRST } })
    await there.stop()

    // not one row of the first one has changed
    back()
    const again = await start()
    expect((await call(again, lena, 'GET', '/api/v1/areas/finance/runs')).status).toBe(200)
    expect((await call(again, key, 'GET', '/api/v1/areas/finance/runs')).status).toBe(200)
    expect((await again.runtime.store.inArea('finance', (tx) => getRun(tx, run)))?.state).toBe('running')
    await again.stop()
  }, 90_000)

  test('writes only to people who have signed in there', async () => {
    const mails = await startMailServer()
    try {
      const smtp = (address: string) => t.settings((text) => at(address)(text).replace('  folder: ./mail', "  smtp: { url: { env: SMTP_URL }, from: 'Agents <agents@example.com>', requireTls: false }"))
      t.env.SMTP_URL = mails.url
      const first = await t.start({ clock }, smtp(FIRST))
      await first.runtime.installation.beat()
      await addPerson(first, 'lena', { finance: ['finance-lead'] }, { email: 'lena@acme.test' })
      const tess = await addPerson(first, 'tess', { finance: ['finance-lead'] }, { email: 'tess@acme.test' })
      await first.stop()
      await copy()
      const { store: ofCopy } = await openedStore()
      // without the look of a quarter of a minute whether the first one still works
      await setApart({ store: ofCopy, clock: { now: () => new Date(), waitUntil: async () => {} }, place: { address: COPY, objects: null }, from: FIRST, by: 'Otto' })
      await ofCopy.close()
      // without the engine, which would end a run that it does not know
      const there = await t.start({ clock, parts: ({ inbox }) => [inbox] }, smtp(COPY))
      const { store, approvals } = there.runtime
      await store.asAdministrator((tx) => addSignIn(tx, { id: 'sign-in-tess', personId: tess.id, tokenHash: 'made up', groups: [], refreshToken: null, at: new Date(), endsAt: new Date(Date.now() + 3_600_000) }))
      const run = await recordedRun(there, { isOver: false, events: [] })
      await approvals.ask(requestOf(run))
      await until('the tester gets an email', () => mails.mails.some((mail) => mail.includes('To: tess@acme.test')))
      await until('the log says that the other one gets none', () => t.lines.some((line) => line.event === 'people.mail_failed' && line.error === 'not_signed_in_at_the_copy' && line.ends === 'refused'))
      expect(mails.mails.filter((mail) => mail.includes('lena@acme.test'))).toEqual([])
      await there.stop()
    } finally {
      await mails.stop()
    }
  }, 90_000)
})

const until = async (what: string, look: () => Promise<boolean> | boolean): Promise<void> => {
  for (const end = performance.now() + 30_000; !(await look()); await Bun.sleep(50)) if (performance.now() > end) throw new Error(`It did not happen: ${what}`)
}
const requestOf = (runId: string): ApprovalRequest => ({
  scope: { areaId: 'finance', runId, caseId: 'case-1', releaseDigest: 'a'.repeat(64) },
  requestKey: 'refund/1',
  digest: sha256('800.00'),
  actionId: 'book-refund',
  input: { amount: '800.00' },
  title: 'Book a refund of 800.00 EUR',
  amount: { value: '800.00', currency: 'EUR' },
  effect: 'final',
  observationIds: [],
  askedBy: 'refund-above-500',
  excluded: [],
  twoPeople: false,
  people: { role: 'role:finance-lead', standInRole: 'role:finance-lead', deadline: new Date(Date.now() + 3_600_000).toISOString(), end: new Date(Date.now() + 7_200_000).toISOString() },
})

async function openedStore() {
  const settings = t.settings(at(FIRST))
  const { values: objects } = await objectsForCommand(settings, t.env)
  return { store: await openStore({ url: settings.database.url, objects, connections: 2 }) }
}
