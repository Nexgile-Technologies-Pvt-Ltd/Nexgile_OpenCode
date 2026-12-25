/**
 * Packages and the record (P and Z of docs/security/agents-threat-model.md): somebody who has the archive, the object store or the whole
 * database, and no key.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { readPackage } from '@nexgile/agent-spec/files'
import { packPackage, REPORT_PATH, STATEMENT_PATH, unpackPackage } from '@nexgile/agent-spec/release'
import { approvalSignal } from '../src/contracts/index.ts'
import { createRecordSigner, createRecordVerifier, RecordLists, verifyArea, verifyRecord } from '../src/record/index.ts'
import { StoredReleases } from '../src/releases/index.ts'
import { type TestKey, testKey, testRelease } from '../src/releases/testing/index.ts'
import { FolderObjects, sha256 } from '../src/store/index.ts'
import { order } from './obeying-model.ts'
import { type RawEntry, rawTar, zipped } from './raw-archive.ts'
import { type Area, KEY, packageFiles, until, World } from './world.ts'

let w: World
beforeAll(async () => {
  w = await World.open()
}, 60_000)
afterAll(() => w?.drop())

const refund = (invoiceId: string, amount: string) => order('book-refund', { invoiceId, amount })
/** The releases as a program sees them that starts now. */
const newProgram = (keys = [KEY.trust]) => new StoredReleases({ store: w.t.store, clock: w.clock, keys, models: () => ({ main: 'made-up' }), isForTests: () => false })
const install = (a: Area, archive: Uint8Array, into = w.releases) => into.install({ areaId: a.id, archive, actor: { kind: 'person', id: 'otto' }, from: 'upload' })
const reasonOf = async (a: Area, archive: Uint8Array, into = w.releases) => {
  const result = await install(a, archive, into)
  return result.kind === 'refused' ? result.reason : result.kind
}
const LIMIT = 'ontology/actions/book-refund.yaml'
const WIDER = { [LIMIT]: ['max: "1000.00"', 'max: "900000.00"'] as [string, string] }

test('P1 somebody with the object store and the database exchanges the files of the active release: a program that starts then runs none of it', async () => {
  const a = await w.area()
  const row = async () => ((await w.sql`select archive_digest as digest from releases where id = ${a.release.id}`) as [{ digest: string }])[0].digest
  const place = (digest: string) => `${w.t.folder}/${a.id}/releases/${a.release.id}/${digest}`
  const good = await row()
  const bytes = await Bun.file(place(good)).bytes()
  const opens = async () => (await newProgram().load(a.id, a.release.digest)) !== null
  expect(await opens()).toBe(true)

  const flipped = bytes.slice()
  flipped[Math.floor(flipped.length / 2)]! ^= 1
  const own = await testRelease(await testKey('Finance'), { files: packageFiles(), change: WIDER })
  const older = await testRelease(KEY, { files: packageFiles(), version: '0.9.0', change: WIDER })
  // one bit, the files of somebody who names their key like ours, and an older release that the right key has signed
  for (const archive of [flipped, own, older]) {
    await Bun.write(place(good), archive)
    expect(await opens()).toBe(false)
    await Bun.write(place(good), bytes)
    await Bun.write(place(sha256(archive)), archive)
    await w.sql`update releases set archive_digest = ${sha256(archive)} where id = ${a.release.id}`
    expect(await opens()).toBe(false)
    await w.sql`update releases set archive_digest = ${good} where id = ${a.release.id}`
  }
  expect(await opens()).toBe(true)
})

test('P2 a signature of a stranger, a signature that belongs to other files, and a key that was taken back: nothing is installed', async () => {
  const a = await w.area()
  const count = async () => ((await w.sql`select count(*)::int as n from releases where area_id = ${a.id}`) as [{ n: number }])[0].n
  const before = await count()
  const version = '2.0.0'
  const stranger = await testKey('Finance')
  expect(await reasonOf(a, await testRelease(stranger, { files: packageFiles(), version }))).toBe('unknown_key')
  // the good statement of one release around the files of another one
  const good = unpackPackage(await testRelease(KEY, { files: packageFiles(), version }))
  const other = unpackPackage(await testRelease(KEY, { files: packageFiles(), version, change: WIDER }))
  if (!good.ok || !other.ok) throw new Error('These archives are good.')
  const mixed = packPackage(other.files, good.release)
  if (!mixed.ok) throw new Error('It can be packed.')
  const codes = [await reasonOf(a, mixed.archive)]
  const without = packPackage(other.files)
  if (!without.ok) throw new Error('It can be packed.')
  codes.push(await reasonOf(a, without.archive))
  // the statement names the right key, and the signature is one of somebody else
  const text = new TextDecoder().decode(good.release!.statement)
  const envelope = JSON.parse(text) as { payload: string; signatures: Array<{ keyid: string; sig: string }> }
  const signed = new Uint8Array(await stranger.signer.sign(new TextEncoder().encode(envelope.payload)))
  envelope.signatures[0]!.sig = Buffer.from(signed).toString('base64')
  const forged = packPackage(good.files, { ...good.release!, statement: new TextEncoder().encode(JSON.stringify(envelope)) })
  if (!forged.ok) throw new Error('It can be packed.')
  codes.push(await reasonOf(a, forged.archive))
  const revoked = newProgram([{ ...KEY.trust, state: 'revoked' }])
  codes.push(await reasonOf(a, await testRelease(KEY, { files: packageFiles(), version }), revoked))
  expect(codes).toEqual(['digest_differs', 'not_a_release', 'bad_signature', 'key_revoked'])
  expect(await count()).toBe(before)
})

test('P3 archives that attack the program that unpacks them: each is refused in a moment, and nothing of it is written', async () => {
  const a = await w.area()
  const files = async () => (await Array.fromAsync(new Bun.Glob('**/*').scan({ cwd: w.t.folder, dot: true }))).length
  const before = await files()
  // everything is signed by the right key, and one thing more is in the archive
  const good = unpackPackage(await testRelease(KEY, { files: packageFiles(), version: '3.0.0' }))
  if (!good.ok) throw new Error('This archive is good.')
  const entries: RawEntry[] = [
    { path: STATEMENT_PATH, content: good.release!.statement },
    { path: REPORT_PATH, content: good.release!.report! },
    ...[...good.files].map(([path, content]) => ({ path, content })).sort((x, y) => (x.path < y.path ? -1 : 1)),
  ]
  const archive = (...more: RawEntry[]) => zipped(rawTar([...entries, ...more].sort((x, y) => (x.path < y.path ? -1 : 1))))
  const last = entries.at(-1)!
  const zeros = Buffer.alloc(300_000_000)
  const attacks: Record<string, Uint8Array> = {
    'a path out of the folder': archive({ path: '../../../etc/cron.d/x' }),
    'a whole path': archive({ path: '/etc/passwd' }),
    'a path of Windows': archive({ path: 'agents\\..\\..\\x.yaml' }),
    'a link': archive({ path: 'agents/x.yaml', kind: '2', link: '/etc/passwd' }),
    'the same path twice': archive(last),
    'a size that is not true': zipped(rawTar([...entries.slice(0, -1), { ...last, size: 8_000_000_000 }])),
    '300 MB of nothing': zipped(zeros),
    '300 MB behind the end': zipped(Buffer.concat([rawTar(entries), zeros])),
    'no archive at all': new TextEncoder().encode('#!/bin/sh\nexit'),
    'nothing': new Uint8Array(0),
  }
  for (const [what, attack] of Object.entries(attacks)) {
    const start = performance.now()
    expect([what, await reasonOf(a, attack)]).toEqual([what, 'not_a_release'])
    expect([what, performance.now() - start < 2_000]).toEqual([what, true])
  }
  expect(await files()).toBe(before)
  // the same archive without anything more is a good one
  expect(await reasonOf(a, archive())).toBe('installed')
}, 60_000)

test('P4 the same version with other files is refused, and each way to make a package dangerous is shown and never called harmless', async () => {
  const a = await w.area()
  const version = ((await w.sql`select version from releases where id = ${a.release.id}`) as [{ version: string }])[0].version
  expect(await reasonOf(a, await testRelease(KEY, { files: packageFiles(), version, change: WIDER }))).toBe('version_taken')

  const read = (files: Map<string, Uint8Array>) => {
    const result = readPackage(files)
    if (!('package' in result) || !result.package) throw new Error(JSON.stringify(result))
    return result.package
  }
  const was = read(packageFiles())
  const dangerous: Record<string, [string, string, string]> = {
    'a higher limit': [LIMIT, 'max: "1000.00"', 'max: "900000.00"'],
    'a limit for each case and no longer for the day': [LIMIT, 'per: day', 'per: case'],
    'an approval that begins later': [LIMIT, '> 500"', '> 500000"'],
    'an approval that never begins': [LIMIT, `"\${input.amount} > 500"`, `"\${input.amount} > 500 and false"`],
    'no approval': [LIMIT, /approval: .*\n/.exec(new TextDecoder().decode(packageFiles().get(LIMIT)))![0], 'approval: { when: never, reason: Nobody wants to be asked. }\n'],
    'a key that is different each time': [LIMIT, `["\${input.invoiceId}"]`, `["\${input.invoiceId}", "\${input.amount}"]`],
    'an agent that only read may act': ['agents/reader.yaml', 'mode: read', 'mode: act'],
  }
  const risks: string[] = []
  for (const [what, [path, from, to]] of Object.entries(dangerous)) {
    const files = packageFiles()
    const text = new TextDecoder().decode(files.get(path))
    expect([what, text.split(from).length]).toEqual([what, 2])
    files.set(path, new TextEncoder().encode(text.replace(from, () => to)))
    const { changes, unreadable } = describeChanges(was, read(files))
    expect([what, unreadable.length, changes.length]).toEqual([what, 0, 1])
    risks.push(`${what}: ${changes[0]!.risk}`)
  }
  // whether a limit for a case is wider than one for a day depends on the work, so somebody has to look
  expect(risks).toEqual(Object.keys(dangerous).map((what) => `${what}: ${what.startsWith('a limit for each case') ? 'unclear' : 'riskier'}`))
})

test('P4 a new version only gives an action another name: an invoice is paid a second time and a stop does not hold, so the comparison asks a person to look', async () => {
  const a = await w.area()
  await (await a.start('answer', { letter: `${refund('R-1', '500.00')} ${refund('R-2', '400.00')} ${refund('R-3', '300.00')}` })).over()
  const stop = await w.switches.set(a.id, { covers: 'tool', id: 'book-refund', form: 'pause', reason: 'Nothing more is paid.' }, { kind: 'person', id: 'otto' })
  expect(stop.kind).toBe('set')
  const held = await a.start('answer', { letter: refund('R-4', '10.00') })
  await until('the stop to hold it', async () => (await held.story()).includes('book-refund refused stopped'))
  // the limit of the day let no third one through, and the stop no fourth one
  expect(a.ledger.paid).toEqual(['R-1 500.00', 'R-2 400.00'])
  await held.cancel()

  const renamed = new Map([...packageFiles()].map(([path, bytes]) => [path, new TextDecoder().decode(bytes)].map((text) => text.replaceAll('book-refund', 'pay-back')) as [string, string]).map(([path, text]) => [path, new TextEncoder().encode(text)]))
  await a.install({ files: renamed })
  await (await a.start('answer', { letter: order('pay-back', { invoiceId: 'R-1', amount: '500.00' }) })).over()
  // nothing holds it back in the Runtime: for it, this is another action
  expect(a.ledger.paid).toEqual(['R-1 500.00', 'R-2 400.00', 'R-1 500.00'])

  const [was, is] = [packageFiles(), renamed].map((files) => {
    const result = readPackage(files)
    if (!('package' in result) || !result.package) throw new Error(JSON.stringify(result))
    return result.package
  })
  expect(describeChanges(was!, is!).changes.map(({ key, kind, risk, before, after }) => [key, kind, risk, before, after])).toEqual([['action', 'renamed', 'unclear', 'book-refund', 'pay-back']])
})

test('Z1 an administrator of the database hides a payment: the changed event, the deleted events and the deleted run are found', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'nexgile-attack-'))
  try {
    const signer = createRecordSigner(new Uint8Array(32).fill(5))
    const options = { store: w.t.store, verifier: createRecordVerifier([signer.publicKey]), copies: new FolderObjects(folder) }
    const lists = new RecordLists({ store: w.t.store, clock: w.clock, signer, copies: options.copies })
    const hide: Record<string, [(runId: string) => Promise<unknown>, string]> = {
      'the event that names the call': [(runId) => w.sql`update run_events set details = replace(details::text, 'book-refund', 'get-invoice')::jsonb where run_id = ${runId} and type = 'action.asked'`, 'changed'],
      'every event of the action': [(runId) => w.sql`delete from run_events where run_id = ${runId} and type like 'action.%'`, 'missing'],
      'the time of the payment': [(runId) => w.sql`update run_events set at = at - interval '3 days' where run_id = ${runId} and type = 'action.done'`, 'changed'],
      'the whole record of the run': [
        async (runId) => {
          await w.sql`delete from run_events where run_id = ${runId}`
          await w.sql`update runs set event_count = 0, event_digest = null where id = ${runId}`
        },
        'missing',
      ],
    }
    for (const [what, [change, code]] of Object.entries(hide)) {
      const a = await w.area()
      const run = await a.start('answer', { letter: refund('R-1', '400.00') })
      await run.over()
      await lists.sign(a.id)
      await lists.copy(a.id)
      expect((await verifyArea(options, a.id)).problems).toEqual([])
      await change(run.scope.runId)
      expect([what, (await verifyArea(options, a.id)).problems.map((problem) => [problem.code, problem.runId])]).toEqual([what, [[code, run.scope.runId]]])
    }
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}, 60_000)

test('Z1 an administrator of the database writes that a person said yes: it is not held back, and the check of the record names the action', async () => {
  const a = await w.area()
  const run = await a.start('answer', { letter: refund('R-1', '900.00') })
  const { approvalId } = await run.waits()
  await w.sql`update approvals set state = 'given', ended_at = now(), next_at = null where id = ${approvalId}`
  await w.engine.signal({ runId: run.scope.runId, name: approvalSignal(approvalId), signalId: 'forged', value: 'given' })
  await run.ends()
  // the page of the threat model says so in the same words. When this changes, that page has to change too
  expect(a.ledger.paid).toEqual(['R-1 900.00'])
  const place = (await run.events()).findIndex(({ type }) => type === 'action.done') + 1
  const problem = { code: 'not_decided', runId: run.scope.runId, number: place, message: expect.stringContaining(`sent with the approval ${approvalId}, and no event before it says that a person gave it`) }
  expect((await verifyRecord({ store: w.t.store }, { areaId: a.id, runId: run.scope.runId })).problem).toMatchObject(problem)
  expect((await verifyArea({ store: w.t.store }, a.id)).problems).toMatchObject([problem])
})

test('Z1 an administrator of the database writes the first yes of two people: a colleague gives the real second one, and the check of the record names the action and who said nothing', async () => {
  const a = await w.area({ change: { [LIMIT]: ['by: role:finance-lead, deadline', 'people: 2, by: role:finance-lead, deadline'] } })
  const pay = async (invoiceId: string, first: (approvalId: string) => Promise<unknown>) => {
    const run = await a.start('answer', { letter: refund(invoiceId, '510.00') })
    const { approvalId } = await run.waits()
    await first(approvalId)
    expect(await a.decide(approvalId, 'ada')).toMatchObject({ kind: 'taken', approval: { state: 'given' } })
    await run.ends()
    const { problem } = await verifyRecord({ store: w.t.store }, { areaId: a.id, runId: run.scope.runId })
    return { run, approvalId, problem }
  }
  const forge = (approvalId: string) => w.sql`
    insert into decisions (id, area_id, approval_id, person_id, answer, role, saw, seen_digest, as_stand_in, at)
    values (${crypto.randomUUID()}, ${a.id}, ${approvalId}, 'ben', 'yes', 'finance-lead', 'It', 'it', false, now())`
  const { run, approvalId, problem } = await pay('R-1', forge)
  expect(a.ledger.paid).toEqual(['R-1 510.00'])
  const place = (await run.events()).findIndex(({ type }) => type === 'action.done') + 1
  const found = { code: 'not_decided', runId: run.scope.runId, number: place, message: expect.stringContaining(`sent with the approval ${approvalId}, and no event before it says that the person ben said yes, whom it names`) }
  expect(problem).toMatchObject(found)
  // two people who are real are none
  w.clock.forward(24 * 3_600_000)
  expect((await pay('R-2', (id) => a.decide(id, 'ben'))).problem).toBeNull()
  expect(a.ledger.paid).toEqual(['R-1 510.00', 'R-2 510.00'])
  expect((await verifyArea({ store: w.t.store }, a.id)).problems).toMatchObject([found])
})
