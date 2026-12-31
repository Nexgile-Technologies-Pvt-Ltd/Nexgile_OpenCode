/** The program after its database came back from a backup: a real copy of the database, beside the object store as it is now (SHP-2, #1438). */
import { SQL } from 'bun'
import { writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { verifyArea } from '@nexgile/agent-runtime/record'
import { dropDoneSince, SILENT_AFTER_MS } from '@nexgile/agent-runtime/recovery'
import { listAreaEvents, listTroubles, sha256, startStep } from '@nexgile/agent-runtime/store'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { main } from '../main.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { recordedRun } from './recorded-run.ts'
import { DEVELOPMENT, SOUND } from './sound-settings.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

let t: TestInstallation
let ahead = 0
const clock = { now: () => new Date(Date.now() + ahead), waitUntil: systemClock.waitUntil }
const admin = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
const copies: string[] = []
beforeEach(async () => {
  ahead = 0
  t = await createInstallation()
  writeFileSync(join(t.folder, 'runtime.yaml'), SOUND)
}, 30_000)
afterEach(async () => {
  await t.drop()
  for (const name of copies.splice(0)) await admin.unsafe(`drop database if exists ${name} with (force)`)
})

const nameOf = (url: string) => new URL(url).pathname.slice(1)
/** Copies the database while no program uses it, as a backup does. Gives what puts the copy in the place of the first one. */
async function backup(): Promise<() => void> {
  const [from, copy] = [nameOf(t.env.DB_URL!), `agents_backup_${crypto.randomUUID().slice(0, 8)}`]
  await admin`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${from}`
  await admin.unsafe(`create database ${copy} template ${from}`)
  copies.push(copy)
  return () => {
    for (const name of ['DB_URL', 'DB_OWNER_URL']) t.env[name] = t.env[name]!.replace(from, copy)
  }
}
const start = () => t.start({ clock }, t.settings())
async function beats(program: Program, times = 1): Promise<void> {
  for (let n = 0; n < times; n++) {
    ahead += 10_000
    await program.runtime.installation.beat()
  }
}
const events = () => t.lines.map(({ event }) => event)
const RECOVERY = '/api/v1/areas/finance/recovery'
const get = async (program: Program, who: TestCaller) => (await call(program, who, 'GET', RECOVERY)).body as { recovery: Record<string, unknown> | null; [name: string]: unknown }
const open = (program: Program, who: TestCaller, body: unknown = { reason: 'Compared the list of refunds.' }) => call(program, who, 'POST', `${RECOVERY}/open`, body)
async function command(...args: string[]) {
  const out: string[] = []
  const err: string[] = []
  return { code: await main(['recovery', ...args, '--settings', join(t.folder, 'runtime.yaml')], { out: (line) => out.push(line), err: (line) => err.push(line) }, t.env), out, err }
}

/** A program that was restored to the moment after its first start. */
async function restored(): Promise<Program> {
  const first = await start()
  await beats(first)
  await first.stop()
  const restore = await backup()
  const again = await start()
  await beats(again, 2)
  await again.stop()
  expect(events()).not.toContain('database_came_back')
  restore()
  t.lines.length = 0
  return start()
}

describe('a database from a backup', () => {
  test('is noticed before anything acts: every area waits, and its operators and its record say why', async () => {
    const program = await restored()
    const order = events()
    expect(order.indexOf('database_came_back')).toBeGreaterThan(-1)
    expect(order.indexOf('database_came_back')).toBeLessThan(t.lines.findIndex(({ event, part }) => event === 'part_started' && part === 'gateway'))
    expect(t.lines.find(({ event }) => event === 'database_came_back')).toMatchObject({ level: 'error', why: 'older', areas: 'finance, sales', backTo: expect.stringMatching(/Z$/) })
    const { store } = program.runtime
    for (const area of ['finance', 'sales']) {
      expect((await store.inArea(area, (tx) => listTroubles(tx))).filter(({ code }) => code === 'area.recovering')).toMatchObject([{ times: 1, message: expect.stringContaining('No action leaves until an operator has opened the area again.') }])
      expect(await store.inArea(area, (tx) => listAreaEvents(tx, { types: ['area.recovering'], limit: 5 }))).toMatchObject([{ actor: { kind: 'system' }, details: { why: 'older', lostLists: null } }])
    }
    // a second start is no second restore
    await program.stop()
    t.lines.length = 0
    const next = await start()
    expect(events()).not.toContain('database_came_back')
    expect(events()).toContain('actions_wait_after_restore')
    expect((await next.runtime.store.inArea('finance', (tx) => listTroubles(tx))).filter(({ code }) => code === 'area.recovering')).toMatchObject([{ times: 1 }])
  }, 60_000)

  test('and once more from a backup that was made while the areas waited: the operators and the record hear of both', async () => {
    const first = await restored()
    await beats(first)
    await first.stop()
    const restore = await backup()
    const second = await start()
    await beats(second, 2)
    await second.stop()
    restore()
    t.lines.length = 0
    const program = await start()
    expect(t.lines.find(({ event }) => event === 'database_came_back')).toMatchObject({ level: 'error', why: 'older', areas: 'finance, sales' })
    const { store } = program.runtime
    expect((await store.inArea('finance', (tx) => listTroubles(tx))).filter(({ code }) => code === 'area.recovering')).toMatchObject([{ times: 2 }])
    expect(await store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['area.recovering'], limit: 5 }))).toHaveLength(2)
    const ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
    expect(await get(program, ada)).toMatchObject({ recovery: { why: 'older', openedAt: null } })
    expect(await verifyArea({ store }, 'finance')).toMatchObject({ problems: [] })
    await program.stop()
    t.lines.length = 0
    await start()
    expect(events()).not.toContain('database_came_back')
  }, 90_000)

  test('an operator opens an area when the other Runtime is silent: not an access key, not another role, and not without a reason', async () => {
    const program = await restored()
    const [otto, ada, key] = [await addPerson(program, 'Otto', { finance: ['operator'], sales: ['auditor'] }), await addPerson(program, 'Ada', { finance: ['approver', 'administrator'] }), await addKey(program, 'finance', 'operator')]
    expect(await get(program, ada)).toMatchObject({ recovery: { why: 'older', openedAt: null, openedBy: null }, otherRuns: 'unknown', waiting: { notThere: 0, unclear: 0 }, actions: [] })
    expect((await open(program, ada)).status).toBe(403)
    expect((await open(program, key)).status).toBe(403)
    expect((await open(program, otto, { reason: ' ' })).status).toBe(400)
    expect(await open(program, otto)).toMatchObject({ status: 409, body: { error: { code: 'conflict', reason: 'not_known_yet' } } })
    ahead += SILENT_AFTER_MS
    await program.runtime.installation.beat()
    expect(await get(program, otto)).toMatchObject({ otherRuns: 'no' })
    expect(await open(program, otto)).toMatchObject({ status: 200, body: { opened: true } })
    expect(await open(program, otto)).toMatchObject({ status: 409, body: { error: { reason: 'not_waiting' } } })
    expect(await get(program, ada)).toMatchObject({ recovery: { openedBy: otto.id, openedByName: 'Otto', reason: 'Compared the list of refunds.', lookUntil: expect.any(String) }, otherRuns: 'no' })
    const { store } = program.runtime
    expect((await store.inArea('finance', (tx) => listTroubles(tx))).filter(({ code }) => code === 'area.recovering')).toEqual([])
    expect(await store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['area.opened'], limit: 5 }))).toMatchObject([{ actor: { kind: 'person', id: otto.id }, details: { reason: 'Compared the list of refunds.', waiting: { not_there: 0, unclear: 0 } } }])
    // the other area still waits
    expect((await call(program, otto, 'GET', '/api/v1/areas/sales/recovery')).body).toMatchObject({ recovery: { openedAt: null } })
    // and the next start goes on from there
    await beats(program)
    await program.stop()
    t.lines.length = 0
    await start()
    expect(events()).not.toContain('database_came_back')
    expect(events()).not.toContain('actions_wait_after_restore')
  }, 60_000)
})

test('the command: what waits, a restore that the Runtime cannot see, and an area that is opened without the Runtime', async () => {
  const first = await start()
  await beats(first)
  expect(await command('status')).toEqual({ code: 0, out: ['finance: nothing was restored.', 'sales: nothing was restored.'], err: [] })
  expect(await command('open', '--area', 'finance', '--reason', 'x')).toEqual({ code: 1, out: [], err: ['This area does not wait.'] })
  await first.stop()

  const said = await command('restored', '--back-to', '2026-12-01T08:00:00Z')
  expect(said).toMatchObject({ code: 0, err: [] })
  expect(said.out[0]).toBe('From now on no action leaves these areas: finance, sales. Everybody has to sign in again.')
  expect((await command('status', '--area', 'sales')).out[0]).toStartWith('sales: no action leaves: somebody said that the database came back from a backup, on ')
  expect((await command('status', '--area', 'sales')).out[0]).toContain('as it was on 2026-12-01T08:00:00.000Z. 0 actions wait that the business system does not show, and 0 of which nobody can tell. It is not known now')
  expect((await command('open', '--area', 'finance', '--reason', 'Compared it.')).err[0]).toContain('It is not known yet')

  const program = await start()
  expect(events()).toContain('actions_wait_after_restore')
  // as if half a minute had passed since then, in which the program has looked
  await t.owner`update installation set other_since = other_since - interval '1 minute'`
  expect(await command('open', '--area', 'finance', '--reason', 'Compared it.', '--by', 'Mia')).toEqual({ code: 0, out: ['The area is open. What its business systems do not show is done now, or when the Runtime starts.'], err: [] })
  expect((await command('status', '--area', 'finance')).out[0]).toMatch(/^finance: open again since .*Z, by server:Mia: "Compared it\."\. Before that, somebody said/)
  await beats(program)
  expect(await command('status', '--area', 'nowhere')).toEqual({ code: 1, out: [], err: ['There is no area "nowhere". There are: finance, sales'] })
}, 60_000)

/** Its list says what the business systems have from the time after the backup. */
test('the database of before, beside the one that came back, is asked what was done outside: the operators find it until a week after the area was opened, and the next restore begins anew', async () => {
  const first = await start()
  const runId = await recordedRun(first, { isOver: false })
  await beats(first)
  await first.stop()
  const [restore, restoreAgain] = [await backup(), await backup()]
  const again = await start()
  await beats(again, 2)
  await again.stop()
  // `t.owner` stays in the database of before
  t.env.BEFORE = t.env.DB_OWNER_URL!
  const names = { ...t.env }
  restore()
  const inCopy = async (change: (sql: SQL) => Promise<unknown>): Promise<void> => {
    const sql = new SQL(t.env.DB_OWNER_URL!, { max: 1 })
    await change(sql).finally(() => sql.close())
  }
  const since = (name = 'BEFORE') => command('since', '--before', name)

  // what is not the database of before says so, and no address with its password is shown
  expect(await since('NOWHERE')).toEqual({ code: 1, out: [], err: ['The environment has no NOWHERE. Put the address of the database of before there, with a login that may read all of it.'] })
  expect((await since('DB_OWNER_URL')).err).toEqual([expect.stringContaining('That database knows nothing that this one does not know')])
  t.env.EMPTY = process.env.TEST_DATABASE_URL!
  expect((await since('EMPTY')).err).toEqual(['There is no Runtime in that database.'])
  t.env.CLOSED = 'postgres://ada:a-secret@127.0.0.1:9/agents'
  const closed = await since('CLOSED')
  expect(closed).toMatchObject({ code: 1, out: [], err: [expect.stringMatching(/^The database at CLOSED does not answer as one of the Runtime: /)] })
  expect(closed.err.join()).not.toContain('a-secret')
  expect((await since()).err).toEqual([expect.stringContaining('still works, or worked half a minute ago')])
  const [{ life }] = (await t.owner`select life from installation`) as [{ life: string }]
  await t.owner`update installation set beat_at = now() - interval '1 minute', life = 'another'`
  await inCopy((sql) => sql`update installation set beat_at = now() - interval '1 hour'`)
  expect((await since()).err).toEqual(['That database belongs to another Runtime.'])
  await t.owner`update installation set life = ${life}`
  expect(await since()).toMatchObject({ code: 0, out: [expect.stringMatching(/^Nothing was done outside after \d{4}-.*Z\.$/), expect.any(String)], err: [] })

  // one thing was done before the backup, and four came after it: one is done, of two nobody knows it, and one failed. The way of an attempt is guarded: these come as they were in the end
  const [before, at] = [new Date(Date.now() - 2 * 3_600_000), new Date(Date.now() - 1_800_000)]
  // as the ledger has it: the digest of the fields, of which the business system gets the beginning
  const keyOf = (n: string): string => sha256(`claim-${n}`)
  const sentOf = (n: string): string => `nxg-${keyOf(n).slice(0, 40)}`
  await t.owner.begin(async (sql) => {
    await sql`set local session_replication_role = replica`
    for (const [n, state, sent, ended] of [['0', 'done', before, before], ['1', 'done', before, at], ['2', 'sent', at, null], ['3', 'unknown', at, null], ['4', 'failed', at, at], ['5', 'claimed', null, null]] as const)
      await sql`insert into action_attempts (area_id, id, run_id, case_id, release_digest, request_key, action, key, is_repeatable, key_fields, input, input_canonical, input_digest, state, claimed_at, sent_at, ended_at)
        select area_id, ${n}, id, case_id, 'x', ${n}, 'book', ${keyOf(n)}, ${n !== '3'}, ${JSON.stringify([`claim-${n}`, '2026'])}::text::jsonb, '{}', '{}', 'x', ${state}, ${before}, ${sent}, ${ended} from runs where id = ${runId}`
  })
  const LAST = 'The operators of each area find the list in the Console, above its pages, until a week after the last area was opened.'
  expect(await since()).toEqual({ code: 0, out: [expect.stringMatching(/^finance: 3 actions after \d{4}-.*Z\. Of 2 of them nobody knows whether it happened\.$/), LAST], err: [] })
  // all of it as a table, for the lists of the business systems, and the words beside it
  const list = await command('since', '--before', 'BEFORE', '--list')
  expect(list).toEqual({ code: 0, out: ['area,at,action,about,key,run,sure', `finance,${at.toISOString()},book,"claim-1, 2026",${sentOf('1')},${runId},yes`, `finance,${at.toISOString()},book,"claim-2, 2026",${sentOf('2')},${runId},no`, `finance,${at.toISOString()},book,"claim-3, 2026",,${runId},no`], err: [expect.stringMatching(/^finance: 3 actions after /), LAST] })
  const kept = await Bun.file(join(t.folder, 'objects', 'installation', 'since.json')).text()
  expect(kept).not.toMatch(/claim-|book/)
  expect(Buffer.from((JSON.parse(kept) as { done: string }).done, 'base64').toString('latin1')).not.toContain('claim-')

  ahead = 0
  const program = await start()
  const [otto, mia] = [await addPerson(program, 'Otto', { finance: ['operator'], sales: ['operator'] }), await addPerson(program, 'Mia', { finance: ['employee'] })]
  expect(await get(program, otto)).toMatchObject({
    recovery: { openedAt: null },
    since: { count: 3, actions: [{ action: 'book', about: ['claim-1', '2026'], key: sentOf('1'), runId, isSure: true, at: at.toISOString() }, { about: ['claim-2', '2026'], isSure: false }, { about: ['claim-3', '2026'], key: null, isSure: false }] },
  })
  expect(await get(program, mia)).toMatchObject({ since: null })
  expect((await call(program, otto, 'GET', '/api/v1/areas/sales/recovery')).body).toMatchObject({ since: { count: 0, actions: [] } })
  // it can be asked again while the areas wait, and says the same
  expect((await since()).out[0]).toStartWith('finance: 3 actions after ')

  // it stays there after the area was opened, and goes a week after the last one was
  ahead += SILENT_AFTER_MS
  await program.runtime.installation.beat()
  expect((await open(program, otto)).status).toBe(200)
  expect(await get(program, otto)).toMatchObject({ recovery: { openedBy: otto.id }, since: { count: 3 } })
  const { store } = program.runtime
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000)
  expect(await dropDoneSince(store, inDays(30))).toBe(false)
  expect((await call(program, otto, 'POST', '/api/v1/areas/sales/recovery/open', { reason: 'Nothing was done there.' })).status).toBe(200)
  expect(await dropDoneSince(store, inDays(6))).toBe(false)
  expect(await get(program, otto)).toMatchObject({ since: { count: 3 } })
  await beats(program)
  await program.stop()

  // the database comes back once more, and from the same backup: what the list says is not all any more
  Object.assign(t.env, names)
  restoreAgain()
  await inCopy((sql) => sql`update installation set beat_at = (select ${new Date((JSON.parse(kept) as { after: string }).after)}::timestamptz)`)
  t.lines.length = 0
  const next = await start()
  expect(events()).toContain('database_came_back')
  const olga = await addPerson(next, 'Olga', { finance: ['operator'] })
  expect(await get(next, olga)).toMatchObject({ recovery: { openedAt: null, backTo: (JSON.parse(kept) as { after: string }).after }, since: null })

  // and a week after the end nothing is left
  await inCopy((sql) => sql`update recoveries set opened_at = now(), opened_by = 'server:test', reason = 'x', look_until = now()`)
  expect(await dropDoneSince(next.runtime.store, inDays(8))).toBe(true)
  expect(await Bun.file(join(t.folder, 'objects', 'installation', 'since.json')).exists()).toBe(false)
  expect(await dropDoneSince(next.runtime.store, inDays(8))).toBe(false)
}, 90_000)

test('the look at a restored database, before the Runtime starts on it', async () => {
  const first = await start()
  const runId = await recordedRun(first, { isOver: false })
  const letter = 'A long letter. '.repeat(10_000)
  const kept = await first.runtime.store.keep('finance', `runs/${runId}`, { letter })
  await first.runtime.store.inArea('finance', (tx) => startStep(tx, { runId, key: 'read', step: 'read', kind: 'agent', input: kept, at: clock.now() }))
  await first.stop()
  const engineOf = (id: string) => `finance: the engine does not know 1 open run, such as ${id}. Was the copy made without the schemas "agent_engine" and "agent_engine_dbos"?`
  expect(await command('check')).toEqual({
    code: 1,
    out: [
      'finance: 1 run with 11 events, and 0 signed lists.',
      'finance: 1 open run, of which 0 wait. 0 actions were on the way, and of 0 nobody could tell whether it happened.',
      'finance: 2 objects named in the database.',
      'sales: 0 runs with 0 events, and 0 signed lists.',
      'sales: 0 open runs, of which 0 wait. 0 actions were on the way, and of 0 nobody could tell whether it happened.',
      'sales: 0 objects named in the database.',
      'sales: everything is there.',
    ],
    // the release of this test is a row without its files, and its run was never given to the engine
    err: [engineOf(runId), expect.stringMatching(/^finance: the object store has no bytes, or other ones, for finance\/releases\//)],
  })

  // the object store lost the letter, somebody took a line out of the record, and the old key is not in the settings any more
  await rm(join(t.folder, 'objects', 'finance', 'runs'), { recursive: true })
  await t.owner`delete from run_events where run_id = ${runId} and number = 3`
  await t.owner`update cases set data_key = 'older'::bytea || '\\x00'::bytea || data_key`
  await t.owner`insert into recoveries (area_id, id, why, began_at, told_at, lists_from, lists_to) values ('finance', 'r', 'older', now(), now(), 3, 4)`
  // somebody has deleted a file since the backup
  await t.owner`insert into files (area_id, id, state, name, type, size, given_as, given_by, added_at, parts, run_id, case_id)
    select 'finance', 'file-01a2c335-8120-72a2-a326-d86d7a17aacf', 'ready', 'letter "two".txt', 'text/plain', 3, 'person', 'mia', now(), jsonb_build_array(jsonb_build_array('ab', 3)), id, case_id from runs where id = ${runId}`
  const found = await command('check', '--area', 'finance')
  expect(found.code).toBe(1)
  expect(found.out).toContain('finance: the signed lists 3 to 4 are only in the other place. They are from the time after the backup.')
  expect(found.err).toEqual([
    expect.stringMatching(/^finance: Run .*, event 3: it is missing/),
    engineOf(runId),
    'finance: the object store has no bytes, or other ones, for finance/files/file-01a2c335-8120-72a2-a326-d86d7a17aacf/ab',
    expect.stringContaining('finance/releases/'),
    expect.stringMatching(new RegExp(`^finance: the object store has no bytes, or other ones, for finance/runs/${runId}/[0-9a-f]{64}$`)),
    expect.stringMatching(/^finance: the file "letter \\"two\\".txt" of the case ".+" is one of them\. When somebody has deleted it since the backup, this is no fault: delete it once more on the page Files$/),
    'finance: 1 value is encrypted with the key "older", which is not in "encryptionKeys" of the settings',
  ])
}, 60_000)

test.each([[], ['fly'], ['check', '--reason', 'x'], ['open'], ['open', '--area', 'finance'], ['open', '--area', 'finance', '--reason', ' '], ['open', '--area', '', '--reason', 'x'], ['since'], ['since', '--before', 'postgres://x'], ['restored'], ['restored', '--back-to', 'yesterday'], ['restored', '--back-to', '2026-12-01'], ['restored', '--back-to', '2026-12-01T08:00:00'], ['restored', '--back-to', '2999-01-01T00:00:00Z'], ['restored', '--back-to', '2026-13-01T08:00:00Z'], ['status', '--reason', 'x'], ['status', 'finance']].map((args) => [args]))('a command that does not say clearly what it wants does nothing: %p', async (args) => {
  expect(await command(...args)).toMatchObject({ code: 2, out: [] })
})

test('in development, an emptied folder is no restore', async () => {
  const settings = () => t.settings(() => DEVELOPMENT)
  const first = await t.start({ clock }, settings())
  await first.stop()
  expect((await t.owner`select count(*)::int as n from installation`)[0].n).toBe(0)
})
