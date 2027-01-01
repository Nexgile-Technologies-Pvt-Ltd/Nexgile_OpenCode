/**
 * The program after somebody went back to it from a newer version (#1533): the pages of a run, its check, its file and its decision record, and
 * what the log says. The newer version is made up here; `infra/agent-runtime/__tests__/upgrade.test.ts` has two real ones.
 */
import type { RunEvent, RunScope } from '@nexgile/agent-runtime/contracts'
import { type NewerVersion, newerVersion } from '@nexgile/agent-runtime/record/testing'
import { listTroubles } from '@nexgile/agent-runtime/store'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { unzipSync } from 'fflate'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { recordedRun, scopeOf } from './recorded-run.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

let t: TestInstallation
let program: Program
let newer: NewerVersion
let release: { id: string; package: string }
const who = {} as Record<'auditor' | 'operator' | 'builder', TestCaller>
beforeAll(async () => {
  t = await createInstallation(withFeatures('files', 'organization_rules'))
  program = await t.start({ parts: ({ recordKeeper }) => [recordKeeper] })
  for (const role of ['auditor', 'operator', 'builder'] as const) who[role] = await addPerson(program, role, { finance: [role] })
  release = { id: await installedRelease(program), package: 'refund' }
  const { store, settings, clock } = program.runtime
  newer = await newerVersion({ store, sql: t.owner, keys: settings.encryptionKeys, clock })
}, 30_000)
afterAll(() => t?.drop())

const get = (caller: TestCaller, runId: string, what: string) => call(program, caller, 'GET', `/api/v1/areas/finance/runs/${runId}${what}`)
const events: RunEvent[] = [
  { type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'mia' }, input: { invoiceId: 'INV-7', letter: 'The lamp of Ada Example was broken.' } },
  { type: 'run.finished', v: 1, result: 'done', output: null, problem: null, costUsd: '0.01' },
]
const READ = { type: 'action.done', v: 9, fields: { requestKey: 'read', receipt: 'r-1', town: 'Exampletown' }, personal: { output: { name: 'Ada Example' } } }
async function aRun(): Promise<RunScope> {
  const runId = await recordedRun(program, { release, events })
  return { ...(await scopeOf(program, runId)) }
}

test('the page of a run shows every event: those of the newer version by what they are called, and without what may be personal', async () => {
  const scope = await aRun()
  await newer.write(scope, READ)
  await newer.write(scope, { type: 'weather.asked', v: 1, more: 'on a train' })
  for (const caller of Object.values(who)) {
    const { status, body } = await get(caller, scope.runId, '/events')
    expect([status, body.events.map(({ number, event }: { number: number; event: { type: string } }) => [number, event.type]), body.more]).toEqual([200, [[1, 'run.started'], [2, 'run.finished'], [3, 'newer'], [4, 'newer']], false])
    expect(body.events[2]).toMatchObject({ actor: { kind: 'agent', id: 'refund-agent' }, values: 'shown', event: { type: 'newer', v: 0, wrote: { type: 'action.done', v: 9 }, fields: { requestKey: 'read', receipt: 'r-1', town: 'Exampletown' } } })
    expect(JSON.stringify(body.events[2])).not.toContain('Ada')
  }
  // each of the other pages of a run, for each caller
  for (const what of ['', '/agents', '/check', '/export']) expect([what, (await get(who.auditor, scope.runId, what)).status]).toEqual([what, 200])
})

test('the check says that only the newer version can tell, and the file has everything and says so in each line', async () => {
  const scope = await aRun()
  await newer.write(scope, READ)
  expect((await get(who.auditor, scope.runId, '/check')).body.problem).toMatchObject({ code: 'newer', number: 3 })
  await newer.write(scope, { ...READ, more: 'on a train' })
  const { body } = await get(who.auditor, scope.runId, '/export')
  expect(body.check.problem).toMatchObject({ code: 'newer', number: 4, message: `Run ${scope.runId}, event 4: a newer version of the Runtime wrote it, and only that version can check it.` })
  expect(body.record.map(({ kind, formNotKnown }: { kind: string; formNotKnown?: true }) => [kind, formNotKnown ?? false])).toEqual([['run', false], ['run-event', false], ['run-event', false], ['run-event', true], ['run-event', true]])
  expect(body.record[3].event).toEqual({ type: 'action.done', v: 9, requestKey: 'read', receipt: 'r-1', town: 'Exampletown' })
  expect(body.record[3].personalData).toBe('left out')
})

test('no decision record is made of half of what happened', async () => {
  const scope = await aRun()
  expect((await get(who.auditor, scope.runId, '/decision')).status).toBe(200)
  await newer.write(scope, { type: 'rule.decided', v: 9, fields: { rule: 'refund-allowed' } })
  for (const page of ['', '/page']) {
    const { status, body } = await get(who.auditor, scope.runId, `/decision${page}`)
    expect([status, body.error.code, body.error.message]).toEqual([503, 'unavailable', expect.stringContaining('A newer version of the Runtime wrote a part of this record')])
  }
})

test('the hourly check says it once in the log as a warning, and nobody is called for it', async () => {
  const [one, two, right] = [await aRun(), await aRun(), await aRun()]
  for (const scope of [one, two]) await newer.write(scope, { ...READ, more: 'on a train' })
  t.lines.length = 0
  const next = await t.start({ parts: ({ recordKeeper }) => [recordKeeper] })
  const end = performance.now() + 20_000
  while (!t.lines.some(({ event }) => event === 'record_kept')) {
    if (performance.now() > end) throw new Error('The record was not kept')
    await Bun.sleep(20)
  }
  const said = t.lines.filter(({ event }) => event.startsWith('record_is'))
  expect(said).toEqual([expect.objectContaining({ level: 'warn', event: 'record_is_newer', area: 'finance', records: expect.any(Number), number: expect.any(Number) })])
  expect(await next.runtime.store.inArea('finance', (tx) => listTroubles(tx))).toEqual([])
  expect((await get(who.auditor, right.runId, '/check')).body).toMatchObject({ notListed: 0, problem: null })
  expect((await get(who.auditor, one.runId, '/check')).body).toMatchObject({ notListed: 3, problem: { code: 'newer' } })
  await next.stop()
}, 30_000)

test('a word that only the newer version knows takes no list away: it stands there as it was written, and the log names it', async () => {
  const ada = await addPerson(program, 'administrator', { finance: ['administrator'] })
  const made = await call(program, ada, 'POST', '/api/v1/areas/finance/access-keys', { name: 'Night watch', role: 'operator', endsAt: new Date(program.runtime.clock.now().getTime() + 86_400_000).toISOString() })
  expect(made.status).toBe(201)
  const keys = () => call(program, ada, 'GET', '/api/v1/areas/finance/access-keys')
  await t.owner`alter table access_keys drop constraint access_keys_role_check`
  await t.owner`update access_keys set role = 'night_watch' where name = 'Night watch'`
  // with tables that this version knows it is a mistake of ours, as ever
  expect((await keys()).status).toBe(500)

  await t.owner`insert into schema_migrations (id, name, sha256, duration_ms) values (9999, 'night_watch', ${'a'.repeat(64)}, 1)`
  t.lines.length = 0
  const { status, body } = await keys()
  expect([status, body.keys]).toEqual([200, [expect.objectContaining({ name: 'Night watch', role: 'night_watch' })]])
  expect(t.lines.filter(({ event }) => event === 'answer_has_newer_words')).toEqual([expect.objectContaining({ level: 'warn', route: 'access_keys.list', words: 'keys.role: night_watch' })])
  // such a key may nothing here, and it can be taken away
  const withKey = await fetch(`${program.url}/api/v1/areas/finance/runs`, { headers: { authorization: `Bearer ${made.body.key}` } })
  expect(withKey.status).toBe(401)
  expect((await call(program, ada, 'DELETE', `/api/v1/areas/finance/access-keys/${body.keys[0].id}`)).status).toBeLessThan(300)
  expect((await keys()).body.keys[0].revokedAt).not.toBeNull()
})

test('the files of an area, what its rules found and the archive for an auditor are there with a word of the newer version in them', async () => {
  const { runId, caseId } = await aRun()
  await t.owner.unsafe('alter table files drop constraint files_given_as_check; alter table rule_finds drop constraint rule_finds_severity_check, drop constraint rule_finds_follows_check; alter table person_requests drop constraint person_requests_what_check, drop constraint person_requests_came_by_check')
  await t.owner`
    insert into files (area_id, id, run_id, case_id, state, name, type, size, given_as, given_by, added_at)
    values ('finance', ${`file-${crypto.randomUUID()}`}, ${runId}, ${caseId}, 'ready', 'letter.txt', 'text/plain', 5, 'pigeon', 'post', now())`
  await t.owner`
    insert into rule_finds (area_id, came_to, what, rule, run_id, severity, follows, times, first_at, last_at)
    values ('finance', ${runId}, 'rule', 'pigeons', ${runId}, 'unheard_of', 'fly', 1, now(), now()), ('finance', ${runId}, 'rule', 'cats', ${runId}, 'critical', 'refuse', 1, now(), now())`
  await t.owner`
    insert into person_requests (area_id, number, key, what, laws, came_on, came_by, due_on, places, noted_by, noted_at, changed_at)
    values ('finance', 1, ${crypto.randomUUID()}, 'forget_me', '["gdpr"]', current_date, 'pigeon', current_date + 30, '[]', 'somebody', now(), now())`
  const ask = (path: string) => call(program, who.auditor, 'GET', `/api/v1/areas/finance/${path}`)

  const files = await ask('files')
  expect([files.status, files.body.files?.map(({ name, who: by }: any) => [name, by])]).toEqual([200, [['letter.txt', { kind: 'pigeon', name: null }]]])
  const finds = await ask('rule-finds')
  // nobody here can say how bad it is: it stands first
  expect([finds.status, JSON.stringify(finds.body).match(/"(unheard_of|critical)"/g)]).toEqual([200, ['"unheard_of"', '"critical"']])

  const day = program.runtime.clock.now().toISOString().slice(0, 10)
  const answer = await fetch(`${program.url}/api/v1/areas/finance/evidence/files?from=${day}&to=${day}`, { headers: who.auditor.headers })
  expect(answer.status).toBe(200)
  const archive = Object.values(unzipSync(new Uint8Array(await answer.arrayBuffer()))).map((bytes) => new TextDecoder().decode(bytes)).join('\n')
  expect(archive).toContain('forget_me')
  expect(archive).toContain('pigeon')
})
