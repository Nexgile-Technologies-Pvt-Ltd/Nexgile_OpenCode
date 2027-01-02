/** The record in the program (RTM-8): what it does by itself, and the commands, with a login that has no more rights than the program needs. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { existsSync, statSync, writeFileSync } from 'node:fs'
import { readdir, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { Claim, Clock, RunScope } from '@nexgile/agent-runtime/contracts'
import { dayOf, PostgresLedger } from '@nexgile/agent-runtime/ledger'
import { addQuestion, addQuestionFile, FolderObjects, getRun, listTroubles, moveRun, putPerson, sha256 } from '@nexgile/agent-runtime/store'
import { addTestRelease, addTestRun } from '@nexgile/agent-runtime/store/testing'
import { enginePart } from '../engine-part.ts'
import { main } from '../main.ts'
import type { Part } from '../parts.ts'
import type { PartsBase, Program } from '../program.ts'
import { recordPart } from '../record-part.ts'
import { SettingsError } from '../settings.ts'
import { SOUND } from './sound-settings.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const DAY_MS = 86_400_000
const ZONE = 'Europe/Berlin'
const ADA = 'Ada Example'
const change = (text: string) => text.replace('areas:\n  finance:\n', 'record:\n  copies: { folder: ./lists }\nareas:\n  finance:\n    recordDays: 30\n')

let t: TestInstallation
let release: string
let path: string
beforeAll(async () => {
  t = await createInstallation(change)
  path = join(t.folder, 'runtime.yaml')
  writeFileSync(path, change(SOUND))
  const first = await t.start({ parts: () => [] })
  release = await addTestRelease(first.runtime.store, 'finance')
  await first.stop()
})
afterAll(() => t.drop())

const until = async (what: string, holds: () => Promise<boolean> | boolean) => {
  const end = performance.now() + 25_000
  while (!(await holds())) {
    if (performance.now() > end) throw new Error(`It did not happen: ${what}`)
    await Bun.sleep(20)
  }
}
async function command(...args: string[]) {
  const out: string[] = []
  const err: string[] = []
  return { code: await main(['record', ...args, '--settings', path], { out: (line) => out.push(line), err: (line) => err.push(line) }, t.env), out, err }
}
/** A run with personal data that ended so many days ago, done by the real engine. */
async function endedRun({ runtime }: Program, daysAgo: number): Promise<RunScope> {
  const { store, engine, record } = runtime
  const at = new Date(Date.now() - daysAgo * DAY_MS)
  const runId = await addTestRun(store, 'finance', { releaseId: release, at })
  const { caseId } = (await store.inArea('finance', (tx) => getRun(tx, runId)))!
  const scope = { areaId: 'finance', runId, caseId, releaseDigest: sha256('refunds 1.0.0') }
  await engine.start({ runId, program: 'refund', input: { customer: ADA } })
  await until('the run ends', async () => (await engine.status(runId)) === 'done')
  await record.append({ scope, eventKey: 'step.finished:read', actor: { kind: 'agent', id: 'a' }, event: { type: 'step.finished', v: 1, step: 'read', result: 'done', output: { customer: ADA, letter: 'x'.repeat(100_000) }, problem: null, observationIds: [] } })
  await store.inArea('finance', (tx) => moveRun(tx, runId, { from: ['running'], to: 'done', output: { inline: ADA }, at }))
  await record.append({ scope, eventKey: 'run.finished:0', actor: { kind: 'workflow', id: 'refund' }, event: { type: 'run.finished', v: 1, result: 'done', output: ADA, problem: null, costUsd: '0' } })
  // the database says by its own clock when it stored them. So it was then, and the settings said 30 days long before
  await t.owner`update run_events set stored_at = ${at} where run_id = ${runId}`
  await t.owner`update area_events set stored_at = stored_at - interval '100 days' where type = 'records.days_set' and stored_at > now() - interval '1 day'`
  return scope
}
/** The clock of the record's part: a minute is over in a moment. */
const quick: Clock = { now: () => new Date(), waitUntil: (time, signal) => systemClock.waitUntil(new Date(Math.min(time.getTime(), Date.now() + 30)), signal) }
const NO_TALKS = { deleteOld: async () => 0, deleteOldMessages: async () => ({ messages: 0, summaries: 0 }) }
const partsWith = (keeper: (base: PartsBase) => Part) => (base: PartsBase): Part[] => {
  base.engine.register('refund', async (_, input) => input as never)
  return [enginePart(base.engine, base.clock), keeper(base)]
}
const inEngine = async (runId: string): Promise<number> => (await t.owner`select 1 from agent_engine_dbos.workflow_status where workflow_uuid = ${runId}`).length
const NOTHING_WRONG = 'Nothing was changed, added or taken away.'

test('it signs, copies and deletes what is too old at its start; the commands check, export and forget', async () => {
  const before = await t.start({ parts: partsWith(() => ({ name: 'nothing', start: async () => {}, stop: async () => {} })) })
  const old = await endedRun(before, 40)
  const young = await endedRun(before, 3)
  await before.stop()
  t.lines.length = 0

  const program = await t.start({ parts: partsWith(({ recordKeeper }) => recordKeeper) })
  await until('the record is kept', () => t.lines.some((line) => line.event === 'record_kept'))
  await until('the old run is gone from the engine and the object store', async () => (await inEngine(old.runId)) === 0 && !existsSync(join(t.folder, 'objects/finance/runs', old.runId)))
  expect(t.lines.find((line) => line.event === 'record_kept')).toMatchObject({ area: 'finance', lists: 2, copied: 2, deletedRuns: 1 })
  expect(await readdir(join(t.folder, 'lists/finance/record-lists'))).toHaveLength(2)
  expect(await program.stop()).toEqual([])
  // On a machine without the built Console, the program says so
  expect(t.lines.filter((line) => line.level !== 'info' && line.event !== 'no_console')).toEqual([])

  expect(await command('check', '--area', 'finance')).toEqual({ code: 0, out: ['Runs: 2. Records deleted after their time: 1.', 'Events: 2 of runs, 2 of the area. Signed lists: 2. On no list yet: 0.', NOTHING_WRONG], err: [] })
  expect(await command('check', '--area', 'finance', '--run', old.runId)).toEqual({ code: 0, out: ['The record of this run was deleted after its time.', NOTHING_WRONG], err: [] })
  expect(await command('check', '--area', 'finance', '--run', young.runId)).toEqual({ code: 0, out: ['Events: 2. On no signed list yet: 0.', NOTHING_WRONG], err: [] })

  // with the public key, as somebody has it who may not see the settings
  const key = (await command('key')).out[0]!
  expect((await command('check', '--area', 'finance', '--public-key', key)).code).toBe(0)
  const other = await command('check', '--area', 'finance', '--public-key', Buffer.alloc(32, 9).toString('base64'))
  expect([other.code, other.err[0]]).toEqual([1, expect.stringContaining('was not given, so its signature cannot be checked')])
  expect(await command('check', '--area', 'finance', '--public-key', 'abc')).toMatchObject({ code: 2 })

  const file = join(t.folder, 'export.jsonl')
  expect(await command('export', '--area', 'finance', '--out', file)).toEqual({ code: 0, out: [`${file}: 2 runs with 2 events, 2 events of the area, 2 signed lists. It has no personal data in it.`], err: [] })
  // as a word: three letters stand in a signature by chance
  expect(await readFile(file, 'utf8')).not.toMatch(/\bAda\b/)
  expect(statSync(file).mode & 0o777).toBe(0o600)
  expect(await command('export', '--area', 'finance', '--out', file)).toEqual({ code: 1, out: [], err: [`${file}: is there already`] })
  await rm(file)
  // the runs that began on some days, in the time zone of the area
  const days = [10, 0].map((ago) => dayOf(new Date(Date.now() - ago * DAY_MS), ZONE)) as [string, string]
  expect(await command('export', '--area', 'finance', '--from', days[0], '--to', days[1], '--out', file)).toMatchObject({ code: 0, out: [expect.stringContaining(`from ${days[0]} to ${days[1]} (${ZONE})`), expect.stringContaining('1 run with 2 events')], err: [] })
  expect(JSON.parse((await readFile(file, 'utf8')).split('\n')[0]!)).toEqual({ kind: 'days', areaId: 'finance', from: days[0], to: days[1], timeZone: ZONE })
  await rm(file)
  expect(await command('export', '--area', 'finance', '--run', young.runId, '--with-personal-data', '--out', file)).toMatchObject({ code: 0 })
  const lines = (await readFile(file, 'utf8')).trim().split('\n').map((line) => JSON.parse(line) as { kind: string; event?: { output: { customer: string } } })
  expect(lines.map((line) => line.kind)).toEqual(['run', 'run-event', 'run-event'])
  expect(lines[1]!.event!.output.customer).toBe(ADA)
  await rm(file)
  // What the object store has lost takes nobody the rest: the file is whole but for that, and a program that runs this every night hears of it
  const bytes = join(t.folder, 'objects/finance/runs', young.runId)
  await rename(bytes, `${bytes}-away`)
  const lost = await command('export', '--area', 'finance', '--run', young.runId, '--with-personal-data', '--out', file)
  await rename(`${bytes}-away`, bytes)
  expect(lost).toMatchObject({ code: 1, out: [expect.stringContaining('1 run with 2 events')], err: [expect.stringContaining('does not have the values of 1 event any more')] })
  expect((await readFile(file, 'utf8')).trim().split('\n')).toHaveLength(3)
  await rm(file)
  expect(await command('export', '--area', 'finance', '--run', 'nowhere', '--out', file)).toEqual({ code: 1, out: [], err: ['There is no run "nowhere" in the area "finance"'] })
  expect(existsSync(file)).toBe(false)
  expect(await command('export', '--area', 'finance', '--out', join(t.folder, 'no/folder'))).toMatchObject({ code: 1, err: [expect.stringContaining('ENOENT')] })

  // the command forgets, and the running program deletes what only it can reach
  expect(await inEngine(young.runId)).toBe(1)
  expect((await command('forget', '--area', 'finance', '--case', young.caseId, '--reason', 'Request 17')).out).toEqual([`${young.caseId}: the personal data of the case is deleted, in 1 run. Files and what the engine kept go within a minute, by the running program.`])
  const next = await t.start({ parts: partsWith(({ settings, store, engine, log }) => recordPart({ settings, store, engine, conversations: NO_TALKS, log, clock: quick }, new FolderObjects(join(t.folder, 'lists')))) })
  const open = await addTestRun(next.runtime.store, 'finance', { releaseId: release })
  await until('the engine forgets it', async () => (await inEngine(young.runId)) === 0 && !existsSync(join(t.folder, 'objects/finance/runs', young.runId)))
  expect(JSON.stringify(await next.runtime.record.read({ ...young, after: 0, limit: 5 }))).not.toMatch(/\bAda\b/)
  const openCase = (await next.runtime.store.inArea('finance', (tx) => getRun(tx, open)))!.caseId
  expect(await command('forget', '--area', 'finance', '--case', openCase, '--reason', 'x')).toMatchObject({ code: 1, err: [expect.stringContaining('is not over')] })
  expect(await command('forget', '--area', 'finance', '--case', 'nowhere', '--reason', 'x')).toMatchObject({ code: 1, err: ['There is no case "nowhere" in the area "finance"'] })
  await next.stop()
  expect(await command('check', '--area', 'finance')).toMatchObject({ code: 0 })
  for (const what of [['check'], ['export', '--out', file], ['find', '--text', ADA], ['forget', '--case', 'c', '--reason', 'r']]) expect(await command(what[0]!, '--area', 'nowhere', ...what.slice(1))).toEqual({ code: 1, out: [], err: ['There is no area "nowhere"'] })
}, 60_000)

test('the commands for a person who asks: find names the cases, export copies one with its files, forget takes several', async () => {
  const program = await t.start({ parts: partsWith(() => ({ name: 'nothing', start: async () => {}, stop: async () => {} })) })
  const { store } = program.runtime
  const scope = await endedRun(program, 1)
  const { caseId, runId } = scope
  await t.owner`update cases set key = ${'Mail of Eva\u202e Sample\nnobody'} where id = ${caseId}`
  const bytes = new TextEncoder().encode('a paper')
  await store.objects.put(`finance/runs/${runId}/${sha256(bytes)}`, bytes)
  const at = new Date()
  await store.asAdministrator((tx) => putPerson(tx, { id: 'sam', issuer: 'https://sign-in.example.com', subject: 's-1', email: 'sam@acme.test', name: 'Sam', at }))
  await store.inArea('finance', async (tx) => {
    await addQuestion(tx, { askedAt: at, remindAt: at, deadlineAt: at, remindStandInAt: null, endsAt: at, lastStep: null, standInAskedAt: null, id: `question-${runId}`, runId, requestKey: 'ask', title: 'Which paper?', request: { inline: {} }, role: 'operator', toPeople: null, standIn: null, about: null })
    await addQuestionFile(tx, { id: 'file-1', questionId: `question-${runId}`, personId: 'sam', field: 'paper', name: '../Eva.pdf', type: 'application/pdf', digest: sha256(bytes), size: bytes.length, addedAt: at })
  })
  const days = [at.getTime() - DAY_MS, Date.now()].map((time) => new Date(time).toISOString().slice(0, 10))

  const one = await command('find', '--area', 'finance', '--text', 'eva sample')
  expect({ ...one, out: one.out.slice(0, -1) }).toEqual({ code: 0, err: [], out: [`${caseId}  finance  refunds/refund  "Mail of Eva[U+202E] Sample\\nnobody"`, `    1 run, ${days[0]}, over`, '    the key of the case'] })
  expect(one.out.at(-1)).toMatch(/^1 case in 1 area, out of \d+ runs?\.$/)
  const two = await command('find', '--text', 'nobody has this', '--text', ADA, '--text', 'Eva.pdf')
  expect(two.out.slice(two.out.findIndex((line) => line.startsWith(caseId))).slice(1, 5)).toEqual([`    1 run, ${days[0]}, over. Has texts 2, 3`, `    events 1, 2 of the run ${runId}`, `    the name of the file file-1, run ${runId}`, expect.stringContaining('in 2 areas')])
  expect(await command('find', '--text', ADA, '--text', '.*')).toEqual({ code: 2, out: [], err: ['Text 2: It needs at least 3 letters or digits, or 2 signs of a Chinese, Japanese or Korean name.'] })

  const [file, files] = [join(t.folder, 'copy.jsonl'), join(t.folder, 'copy-files')]
  const copy = (...more: string[]) => command('export', '--area', 'finance', '--out', file, ...more)
  expect(await copy('--case', caseId, '--with-personal-data')).toEqual({ code: 0, err: [], out: [`${file}: 1 run with 2 events, 0 events of the area, 0 signed lists. It has personal data in it.`, 'People gave 1 file with their answers. For their contents, give the command once more with --files <new folder>.'] })
  await rm(file)
  expect(await copy('--case', caseId, '--with-personal-data', '--files', files)).toMatchObject({ code: 0, out: [expect.any(String), `${files}: 1 file that people gave with their answers.`] })
  expect([await readdir(files), await readFile(join(files, 'file-1-Eva.pdf'), 'utf8'), statSync(files).mode & 0o777, statSync(join(files, 'file-1-Eva.pdf')).mode & 0o777]).toEqual([['file-1-Eva.pdf'], 'a paper', 0o700, 0o600])
  await rm(file)
  // what is there stays, and nothing is left of a copy that did not come to its end
  expect(await copy('--case', caseId, '--with-personal-data', '--files', files)).toEqual({ code: 1, out: [], err: [`${files}: is there already`] })
  expect([existsSync(file), await readdir(files)]).toEqual([false, ['file-1-Eva.pdf']])
  await rm(files, { recursive: true })
  expect(await copy('--case', 'nowhere', '--with-personal-data', '--files', files)).toEqual({ code: 1, out: [], err: ['There is no case "nowhere" in the area "finance"'] })
  expect(await copy('--case', 'nowhere')).toEqual({ code: 1, out: [], err: ['There is no case "nowhere" in the area "finance"'] })
  expect([existsSync(file), existsSync(files)]).toEqual([false, false])
  expect((await copy('--case', caseId)).code).toBe(0)
  expect(await readFile(file, 'utf8')).not.toMatch(/\bAda\b|Eva/)
  await rm(file)
  await rm(join(t.folder, 'objects/finance/runs', runId, sha256(bytes)))
  expect(await copy('--case', caseId, '--with-personal-data', '--files', files)).toMatchObject({ code: 1, err: ['The object store does not have the file "../Eva.pdf" any more, or it was changed there.'] })

  const other = await endedRun(program, 1)
  const gone = await command('forget', '--area', 'finance', '--case', caseId, '--case', 'nowhere', '--case', other.caseId, '--case', caseId, '--reason', 'Request 17')
  expect(gone).toEqual({ code: 1, out: [caseId, other.caseId].map((id) => expect.stringContaining(`${id}: the personal data of the case is deleted, in 1 run.`)), err: ['There is no case "nowhere" in the area "finance"'] })
  expect((await command('find', '--text', 'eva sample', '--text', 'eva.pdf')).out).toEqual([expect.stringMatching(/^0 cases in 2 areas/)])
  await program.stop()
}, 60_000)

test('a record that somebody changed is in the log and a trouble, once for each start, and the check names it', async () => {
  const before = await t.start({ parts: partsWith(() => ({ name: 'nothing', start: async () => {}, stop: async () => {} })) })
  const scope = await endedRun(before, 1)
  await before.stop()
  await t.owner`update run_events set details = jsonb_set(details, '{step}', '"other"') where run_id = ${scope.runId} and number = 1`
  t.lines.length = 0
  const program = await t.start({ parts: partsWith(({ recordKeeper }) => recordKeeper) })
  await until('the log says it', () => t.lines.some((line) => line.event === 'record_is_wrong'))
  expect(t.lines.filter((line) => line.event === 'record_is_wrong')).toEqual([expect.objectContaining({ level: 'error', area: 'finance', run: scope.runId, number: 1, problem: 'changed' })])
  const troubles = () => program.runtime.store.inArea('finance', (tx) => listTroubles(tx))
  await until('there is a trouble', async () => (await troubles()).length > 0)
  expect(await troubles()).toMatchObject([{ code: 'record.wrong', about: { run: scope.runId }, message: `Run ${scope.runId}, event 1: it was changed after it was written.`, times: 1 }])
  await program.stop()
  expect(await command('check', '--area', 'finance')).toMatchObject({ code: 1, err: [`Run ${scope.runId}, event 1: it was changed after it was written.`] })
  await t.owner`update run_events set details = jsonb_set(details, '{step}', '"read"') where run_id = ${scope.runId} and number = 1`
  expect(await command('check', '--area', 'finance')).toMatchObject({ code: 0 })
}, 60_000)

test('when the place for the copies is away, an operator hears it, and the lists are copied a few minutes after it is back', async () => {
  const lists = join(t.folder, 'lists')
  await rename(lists, `${lists}-away`)
  writeFileSync(lists, 'no folder')
  t.lines.length = 0
  let laterMs = 0
  const clock: Clock = { now: () => new Date(Date.now() + laterMs), waitUntil: quick.waitUntil }
  const program = await t.start({ parts: partsWith((base) => recordPart({ ...base, conversations: NO_TALKS, clock }, new FolderObjects(lists))) })
  await until('the log says it', () => t.lines.some((line) => line.event === 'record_not_kept'))
  const troubles = () => program.runtime.store.inArea('finance', (tx) => listTroubles(tx))
  await until('there is a trouble', async () => (await troubles()).some((trouble) => trouble.code === 'record.not_kept' && trouble.times === 1))
  await endedRun(program, 1)
  expect((await fetch(`${program.url}/health/ready`)).status).toBe(200)
  expect((await command('check', '--area', 'finance')).code).toBe(1)

  await rm(lists)
  await rename(`${lists}-away`, lists)
  // not before five minutes are over
  await Bun.sleep(200)
  expect(t.lines.filter((line) => line.event === 'record_not_kept')).toHaveLength(1)
  laterMs = 6 * 60_000
  await until('the check passes', async () => (await command('check', '--area', 'finance')).code === 0)
  await until('the operators have nothing more to read', async () => !(await troubles()).some((trouble) => trouble.code === 'record.not_kept'))
  await program.stop()
}, 60_000)

test('without the setting for copies the program says so at its start, and the check says what it cannot find', async () => {
  writeFileSync(path, SOUND)
  t.lines.length = 0
  const program = await t.start({ parts: partsWith(({ recordKeeper }) => recordKeeper) }, t.settings((text) => text.replace('record:\n  copies: { folder: ./lists }\n', '')))
  expect(t.lines).toContainEqual(expect.objectContaining({ level: 'warn', event: 'no_copies_of_the_record' }))
  await program.stop()
  const { code, out } = await command('check', '--area', 'finance')
  expect([code, out.some((line) => line.startsWith('There are no copies of the lists'))]).toEqual([0, true])
}, 60_000)

test('after a forgotten case the program does not start without the key behind its actions', async () => {
  const program = await t.start({ parts: partsWith(({ recordKeeper }) => recordKeeper) })
  const scope = await endedRun(program, 1)
  const { store, settings } = program.runtime
  const ledger = new PostgresLedger({ store, now: () => new Date(), keys: settings.encryptionKeys })
  const claim: Claim = { scope, requestKey: 'pay', actionId: 'book-refund', key: ['R-4711'], input: { invoiceId: 'R-4711' }, keyIsSent: false, limits: [] }
  const claimed = await ledger.claim(claim)
  if (claimed.kind !== 'claimed') throw new Error(claimed.kind)
  await ledger.settle('finance', claimed.attempt.attemptId, { state: 'failed', problem: { code: 'x', message: ADA } })
  await program.stop()
  const withKeys = (keys: string) => t.settings((text) => text.replace(/encryptionKeys:\n(  - .*\n)+/, `encryptionKeys:\n${keys}`))
  t.env.NEW_KEY = Buffer.alloc(32, 9).toString('base64')
  const [old, next] = ['  - { id: key-1, key: { env: ENCRYPTION_KEY } }\n', '  - { id: key-2, key: { env: NEW_KEY } }\n']

  expect((await command('forget', '--area', 'finance', '--case', scope.caseId, '--reason', 'Request 18')).code).toBe(0)
  const [attempt] = (await t.owner`select key from action_attempts where run_id = ${scope.runId}`) as [{ key: string }]
  expect(attempt.key).toStartWith('forgotten:key-1:')
  // nothing is encrypted with the old key any more, and it is needed all the same
  await (await t.start({ parts: () => [] }, withKeys(next + old))).stop()
  const both = join(t.folder, 'both.yaml')
  writeFileSync(both, change(SOUND).replace(old, next + old))
  expect(await main(['keys', 'renew', '--settings', both], { out: () => {}, err: () => {} }, t.env)).toBe(0)
  const refused = await t.start({ parts: () => [] }, withKeys(next)).then(() => null, (err: unknown) => err)
  expect(refused).toBeInstanceOf(SettingsError)
  expect(String(refused)).toMatch(/encryptionKeys: lacks the key "key-1"\. 1 action of a deleted record and \d+ signed lists of the record need it\. .* and one of these actions could be done a second time/)
  // the new one in front, and the old one stays
  await (await t.start({ parts: () => [] }, withKeys(next + old))).stop()
})
