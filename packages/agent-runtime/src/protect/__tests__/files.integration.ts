/**
 * Files that a step `protect` encrypts, opens, signs and checks (STP-1), with the real tables, objects, content checks and look into files: what comes out,
 * who gets it, and that a file which cannot be opened leaves nothing behind.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { ProtectWay } from '@nexgile/agent-spec/protect'
import { type FileBytes, lockFile, type Locking, once, openFile, signText, utf8 } from '@nexgile/protect'
import { type ContentPolicy, createContentChecks, DEFAULT_CONTENT_POLICY, storedHiddenValues } from '../../content-checks/index.ts'
import type { Json, JsonObject } from '../../contracts/index.ts'
import { FileParts, scannerAt } from '../../files/index.ts'
import { TEST_VIRUS, type TestScanner, testClamd } from '../../files/testing/index.ts'
import { fixtureWith } from '../../interpreter/__tests__/made-up.ts'
import { StoredCaseFiles } from '../../people/case-files.ts'
import { StoredFilesToSend } from '../../people/files-to-send.ts'
import { KEYS, RunsWorld } from '../../runs/__tests__/world.ts'
import { type FileRow, getFile, listWritten, sha256 } from '../../store/index.ts'
import { MemoryGateway } from '../../testing/index.ts'
import { madeUpRing, StoredProtectedFiles } from '../index.ts'

setDefaultTimeout(60_000)
const area = 'finance'
let w: RunsWorld
let scanner: TestScanner
let rules: Awaited<ReturnType<StoredFilesToSend['rulesFor']>> = 'nothing'
beforeAll(async () => {
  w = await RunsWorld.open()
  scanner = await testClamd()
})
afterAll(async () => {
  await scanner?.close()
  await w?.drop()
})
const usual = {} as RunsWorld['outside']
beforeAll(() => void Object.assign(usual, w.outside))
beforeEach(() => {
  const policy: ContentPolicy = DEFAULT_CONTENT_POLICY
  const { check, reveal, keepOpened } = createContentChecks({ values: storedHiddenValues({ store: w.t.store, keys: KEYS }), policyOf: () => policy })
  w.outside = { ...usual, content: check, reveal, keepOpened }
  // a program that works with files reads them too
  const files = new StoredCaseFiles({ store: w.t.store, keys: KEYS, pictures: { isOn: () => true, pages: { read: async () => [] } } })
  Object.assign(w.services, { files, filesToSend: new StoredFilesToSend({ store: w.t.store, keys: KEYS, texts: files, rulesFor: async () => rules }) })
})

const locking = async (way: Locking['way'], name: string, more: Partial<Locking> = {}): Promise<Locking> => ({ way, rings: [await madeUpRing(name, way)], layout: null, boundTo: null, signer: null, now: w.clock.now(), ...more })
const inMemory = (bytes: Uint8Array): FileBytes => ({ size: bytes.length, read: async function* (from, to) { for (let at = from; at < to; at += 65_536) yield bytes.subarray(at, Math.min(to, at + 65_536)) } })
const all = async (bytes: AsyncIterable<Uint8Array>): Promise<Uint8Array> => new Uint8Array(Buffer.concat(await Array.fromAsync(bytes)))
const lockedFile = async (bytes: Uint8Array | string, to: Locking): Promise<Uint8Array> => all(lockFile({ name: 'locked.bin', ...inMemory(typeof bytes === 'string' ? utf8(bytes) : bytes) }, to).bytes)
const openedFile = async (bytes: Uint8Array, to: Locking): Promise<string> => Buffer.from(await all(openFile(inMemory(bytes), to, () => {}))).toString()
/** Every object of the area that is there, whether a row names it or not. */
const stored = (): string[] => readdirSync(w.t.folder, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(w.t.folder, path)).isFile())
const bytesOf = async (file: FileRow): Promise<Uint8Array> => (await new FileParts({ objects: w.t.store.objects, keys: KEYS }).whole(area, file))!
const fileOf = async (id: string): Promise<FileRow> => (await w.t.store.inArea(area, (tx) => getFile(tx, id)))!
const outputOf = async (runId: string, step: string): Promise<JsonObject> => ((await w.steps(runId)).find(({ key }) => key === step)?.output as { inline: JsonObject } | null)?.inline ?? {}
/** What the database has kept, in clear: the inputs, outputs, events and texts of the case. */
const inTables = async (): Promise<string> => {
  const sql = new SQL(w.t.ownerUrl, { max: 1 })
  try {
    const tables = (await sql`select quote_ident(table_schema) || '.' || quote_ident(table_name) as name from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')`) as Array<{ name: string }>
    return (await Promise.all(tables.map(async ({ name }) => JSON.stringify(await sql.unsafe(`select t::text from ${name} t`))))).join('\n')
  } finally {
    await sql.close()
  }
}

const step = (text: string, after = '') => fixtureWith('salaries', {
  'workflows/flow.yaml': `id: flow
title: Flow
time_zone: Europe/Berlin
case: { key: "\${run.id}", keep: 90d }
triggers: [{ id: by-hand, kind: manual }]
deadline: 1d
input: { type: object, properties: { file: { type: string, format: file }, other: { type: string, format: file }, text: { type: string } } }
steps:
  - { id: made, title: Made, kind: protect, ${text} }
${after}  - { id: done, title: Done, kind: end, result: closed }
`,
})
async function play(text: string, files: Record<string, [name: string, bytes: Uint8Array | string]>, { after = '', input = {} }: { after?: string; input?: JsonObject } = {}) {
  const ids: Record<string, string> = {}
  for (const [field, [name, bytes]] of Object.entries(files)) ids[field] = await w.handIn(name, bytes)
  const before = stored().length
  const runId = await w.start(step(text, after), { ...ids, ...input }, { files: ids })
  const over = await w.over(runId)
  if (over.result !== 'done') console.log(JSON.stringify((await w.events(runId, 'step.finished')).filter(({ problem }) => problem)))
  return { runId, ids, over, made: await outputOf(runId, 'made'), before, caseId: (await w.row(runId)).caseId, used: await w.events(runId, 'protect.used') }
}
const TABLE = 'Personnel number;Name;IBAN;Gross;Net\r\n0017;Vera Vogel;DE89 3704 0044 0532 0130 00;4.812,50;3.105,17\r\n0018;Omar Önal;;5.254,35;3.401,08\r\n'

test('the salaries of a month: the file of the provider is opened, added up, locked for the bank, and the answer is signed', async () => {
  const sender = await locking('openpgp', 'salary-pgp', { signer: await madeUpRing('provider-pgp', 'openpgp') })
  const file = await w.handIn('salaries.csv.pgp', await lockedFile(TABLE, sender))
  const gateway = new MemoryGateway({ actions: { 'confirm-salaries': { run: () => ({ number: 'C-1' }) } } })
  w.outside.gateway = gateway
  const salaries = fixtureWith('salaries')
  const runId = await w.start(salaries, { month: '2027-01', file }, { workflow: 'take-salaries', files: { file } })
  const over = await w.over(runId)
  if (over.result !== 'done') console.log(JSON.stringify((await w.events(runId, 'step.finished')).filter(({ problem }) => problem)))
  expect(over.result).toBe('done')
  const { caseId } = await w.row(runId)

  const opened = await fileOf(String((await outputOf(runId, 'open')).file))
  expect(opened).toMatchObject({ name: 'Salaries 2027-01.csv', type: 'text/csv', opened: { agents: false }, version: 1, digest: sha256(utf8(TABLE)), step: 'open' })
  expect((await outputOf(runId, 'open')).signedBy).toEqual(['provider-pgp'])
  const { people, gross, net } = await outputOf(runId, 'sums') as { people: JsonObject[]; gross: Json; net: Json }
  expect([gross, net, ...people.flatMap((one) => Object.values(one))].filter((one) => one !== null && !/^\[opened \d+ [a-z]{5}\]$/.test(String(one)))).toEqual([])

  const [table] = await w.t.store.inArea(area, (tx) => listWritten(tx, { caseId, name: 'Salaries 2027-01.csv' })).then((files) => files.filter(({ step }) => step === 'table'))
  const words = Buffer.from(await bytesOf(table!)).toString()
  expect(words).toContain('3105,17'.replace(',', '.'))
  expect(words).not.toContain('DE89')
  expect(table!.opened).toEqual({ agents: false })

  const forBank = await fileOf(String((await outputOf(runId, 'for-bank')).file))
  expect(forBank).toMatchObject({ name: 'Bank 2027-01.csv.pgp', type: 'application/octet-stream', opened: null, lookedBy: null })
  for (const reader of ['bank-pgp', 'audit-pgp']) expect(await openedFile(await bytesOf(forBank), await locking('openpgp', reader, { signer: await madeUpRing('salary-pgp', 'openpgp') }))).toBe(words)

  expect(gateway.calls[0]!.input).toMatchObject({ month: '2027-01', gross, net })
  const kept = await inTables()
  for (const clear of ['Vera', 'Önal', '4812.5', '4.812,5', '10066', '6506.2', 'DE89 3704', 'DE8937', '3105.1', '3.105,1']) expect([clear, kept.includes(clear)]).toEqual([clear, false])
  const used = await w.events(runId, 'protect.used')
  expect(used.map(({ step, does, file: about, count }) => [step, does, about, count])).toEqual([
    ['open', 'decrypt', file, null], ['lock', 'encrypt', null, 1], ['for-bank', 'encrypt', table!.id, null], ['sign', 'sign', null, 1],
  ])
  // everybody who can open it, and whose signature is in it: an auditor looks for both
  const nameOf = (key: string): string => key.replace(/\.[0-9a-f]{16}$/, '')
  expect(used.map(({ keys, signers }) => [keys.map(nameOf), signers?.map(nameOf)])).toEqual([
    [['salary-pgp'], ['provider-pgp']], [['salary-table'], undefined], [['bank-pgp', 'audit-pgp'], ['salary-pgp']], [['our-signature'], undefined],
  ])
})

describe('an opened file', () => {
  const OPEN = 'do: decrypt, way: aes-256-gcm, key: provider, value: "${input.file}"'
  const secret = async (text: Uint8Array | string = TABLE, name = 'provider') => lockedFile(text, await locking('aes-256-gcm', name))

  test('is not read by agents, and the systems of the workflow get it', async () => {
    const { over, made, runId, caseId } = await play(OPEN, { file: ['salaries.csv.locked', await secret()] })
    expect(over.result).toBe('done')
    const id = String(made.file)
    const files = new StoredCaseFiles({ store: w.t.store, keys: KEYS })
    expect(await files.read({ areaId: area, caseId }, id)).toEqual({ name: 'salaries.csv', kind: 'no_text', why: 'opened' })
    const sent = new StoredFilesToSend({ store: w.t.store, keys: KEYS, texts: files, rulesFor: async () => 'nothing' })
    const scope = { areaId: area, caseId, runId, releaseDigest: '' }
    const file = (await sent.of(scope, [id])).get(id)!
    expect([file.name, file.opened, Buffer.from(await all(file.read())).toString()]).toEqual(['salaries.csv', { agents: false }, TABLE])
    // the rules for what leaves look at the text all the same
    expect((await sent.textsOf(scope, id))!.join('\n')).toContain('Vera Vogel')
    expect(await w.events(runId, 'file.written')).toMatchObject([{ step: 'made', file: id, name: 'salaries.csv', isNew: true, version: 1 }])
  })

  test('is read by agents where the package says so, all of it or some of its columns', async () => {
    const [whole, some] = [await play(`${OPEN}, agents_may_read: true`, { file: ['a.csv.locked', await secret()] }), await play(`${OPEN}, agents_may_read: [Name]`, { file: ['a.csv.locked', await secret()] })]
    const files = new StoredCaseFiles({ store: w.t.store, keys: KEYS })
    expect(await files.read({ areaId: area, caseId: whole.caseId }, String(whole.made.file))).toMatchObject({ kind: 'text' })
    expect(await files.read({ areaId: area, caseId: some.caseId }, String(some.made.file))).toMatchObject({ why: 'opened' })
    expect((await fileOf(String(some.made.file))).opened).toEqual({ agents: ['Name'] })
  })

  const wrong: Array<[string, () => Promise<Uint8Array>, string]> = [
    ['with another key', () => secret(TABLE, 'somebody-else'), 'other_key'],
    ['with a changed byte', async () => { const bytes = await secret(); bytes[bytes.length - 40]! ^= 1; return bytes }, 'cannot_open'],
    ['that is cut', async () => (await secret('x'.repeat(5_000_000))).subarray(0, 3_000_000), 'cannot_open'],
    ['that nobody has encrypted', async () => utf8(TABLE), 'not_locked'],
  ]
  test.each(wrong)('one %s ends the step, and nothing of it is there', async (_what, bytes, code) => {
    const { over, runId, before, caseId } = await play(OPEN, { file: ['salaries.csv.locked', await bytes()] })
    expect(over.result).toBe('failed')
    expect((await w.events(runId, 'step.finished')).find(({ step }) => step === 'made')?.problem).toMatchObject({ code })
    expect(await w.t.store.inArea(area, (tx) => listWritten(tx, { caseId, name: 'salaries.csv' }))).toEqual([])
    // the kept problem of the run is all that came
    expect(stored().filter((path) => path.includes('file')).length).toBeLessThanOrEqual(before)
  })

  test('one with a virus in it goes to nobody: nothing could see it before it was opened', async () => {
    w.outside.scanner = scannerAt('clamd', scanner.address)
    const { runId, caseId } = await play(OPEN, { file: ['letter.txt.locked', await secret(TEST_VIRUS)] })
    expect((await w.events(runId, 'step.finished')).find(({ step }) => step === 'made')?.problem).toMatchObject({ code: 'file_not_taken', message: expect.stringContaining('virus') })
    expect(await w.t.store.inArea(area, (tx) => listWritten(tx, { caseId, name: 'letter.txt' }))).toEqual([])
  })

  test('of another case is not there', async () => {
    const other = await play(OPEN, { file: ['a.csv.locked', await secret()] })
    const runId = await w.start(step(OPEN), { file: String(other.ids.file) })
    await w.over(runId)
    expect((await w.events(runId, 'step.finished')).find(({ step }) => step === 'made')?.problem).toMatchObject({ code: 'file_not_there' })
  })

  test('in an area without files, the step says so', async () => {
    const file = await w.handIn('a.csv.locked', await secret())
    w.outside.hasNoFiles = true
    const runId = await w.start(step(OPEN), { file }, { files: { file } })
    await w.over(runId)
    expect((await w.events(runId, 'step.finished')).find(({ step }) => step === 'made')?.problem).toMatchObject({ code: 'files_not_here' })
  })
})

describe('signatures of files', () => {
  const signature = async (text: string, way: Exclude<ProtectWay, 'aes-256-gcm' | 'rsa-oaep-256'>, name: string) => (await signText(once(utf8(text)), { way, rings: [await madeUpRing(name, way)], as: 'base64', now: w.clock.now() })).signature

  test('one can stand in a file of its own, as bytes or as letters', async () => {
    const CHECK = 'do: check, way: rsa-pss-sha256, key: provider, value: "${input.file}", signature: "${input.other}"'
    const letters = await signature(TABLE, 'rsa-pss-sha256', 'provider')
    for (const [beside, valid] of [[letters, true], [Buffer.from(letters, 'base64'), true], [await signature('other', 'rsa-pss-sha256', 'provider'), false], ['', false]] as const) {
      const { over, made } = await play(CHECK, { file: ['a.csv', TABLE], other: ['a.csv.sig', beside === '' ? ' ' : beside] })
      expect([over.result, made.valid]).toEqual(['done', valid])
    }
  })

  test('a file is signed without being changed, and the same signature is right', async () => {
    const { made, ids } = await play('do: sign, way: ed25519, key: ours, value: "${input.file}"', { file: ['a.csv', TABLE] }, { after: '  - { id: again, title: Again, kind: protect, do: check, way: ed25519, key: ours, value: "${input.file}", signature: "${steps.made.output.signature}" }\n' })
    expect(made.signature).toBe(await signature(TABLE, 'ed25519', 'ours'))
    expect(Buffer.from(await bytesOf(await fileOf(ids.file!))).toString()).toBe(TABLE)
  })
})

test('50 MB are encrypted and opened in under 5 seconds each, and never lie in the memory as a whole', async () => {
  const size = 50 * 1024 * 1024
  const bytes = new Uint8Array(size)
  for (let at = 0; at < size; at += 65_536) crypto.getRandomValues(bytes.subarray(at, at + 65_536))
  const digest = sha256(bytes)
  const file = await w.handIn('large.bin', bytes)
  const runId = await w.start(fixtureWith('salaries'), { month: '2027-02', file }, { workflow: 'take-salaries', files: { file } })
  await w.over(runId)
  const scope = { areaId: area, runId, caseId: (await w.row(runId)).caseId, releaseDigest: '' }
  const protectedFiles = new StoredProtectedFiles({ store: w.t.store, keys: KEYS, clock: w.clock, files: w.files, isOn: () => true })
  const by = (name: string) => ({ scope, by: { kind: 'workflow' as const, id: 'flow' }, step: name })
  const took: Record<string, number> = {}
  const more: Record<string, number> = {}
  /** What is really held while it works: after a full look for what nobody holds any more, in each moment. */
  const held = () => { Bun.gc(true); const { heapUsed, external } = process.memoryUsage(); return (heapUsed + external) / 1024 / 1024 }
  for (const way of ['aes-256-gcm', 'openpgp'] as const) {
    const to = await locking(way, 'provider')
    for (const isTimed of [true, false]) {
      const before = held()
      let highest = 0
      const watch = isTimed ? null : setInterval(() => (highest = Math.max(highest, held() - before)), 300)
      const name = `${way}-${isTimed ? 'timed' : 'watched'}`
      let at = performance.now()
      const locked = await protectedFiles.lock(by(`lock-${name}`), { file, name }, to)
      if (isTimed) took[`${way} lock`] = Math.round(performance.now() - at)
      if (locked.kind === 'refused') throw new Error(locked.message)
      at = performance.now()
      const opened = await protectedFiles.open(by(`open-${name}`), { file: locked.file.id, name: `opened-${name}.bin`, opened: { agents: false } }, to)
      if (isTimed) took[`${way} open`] = Math.round(performance.now() - at)
      else more[way] = Math.round(highest)
      if (watch) clearInterval(watch)
      if (opened.kind === 'refused') throw new Error(opened.message)
      expect(opened.file).toMatchObject({ digest, size })
    }
  }
  console.log(`[stp-1] 50 MB, in ms: ${JSON.stringify(took)}; more held in the memory, in MB: ${JSON.stringify(more)}`)
  for (const mb of Object.values(more)) expect(mb).toBeLessThan(40)
  for (const ms of Object.values(took)) expect(ms).toBeLessThan(5_000)
}, 120_000)

describe('the same step once more', () => {
  test('has the same file and no second version, also when two programs do it at the same moment', async () => {
    const { runId, caseId, ids } = await play('do: encrypt, way: aes-256-gcm, key: provider, value: "${input.file}"', { file: ['a.csv', TABLE] })
    const protectedFiles = new StoredProtectedFiles({ store: w.t.store, keys: KEYS, clock: w.clock, files: w.files, isOn: () => true })
    const by = { scope: { areaId: area, runId, caseId, releaseDigest: '' }, by: { kind: 'workflow' as const, id: 'flow' }, step: 'twice' }
    const to = await locking('aes-256-gcm', 'provider')
    const both = await Promise.all([1, 2, 3].map(() => protectedFiles.lock(by, { file: ids.file!, name: 'twice.locked' }, to)))
    const found = both.map((one) => (one.kind === 'done' ? one.file.id : one.message))
    expect(new Set(found).size).toBe(1)
    const files = await w.t.store.inArea(area, (tx) => listWritten(tx, { caseId, name: 'twice.locked' }))
    expect(files).toHaveLength(1)
    // whoever was second has taken its bytes away, and not those of the first
    expect(await openedFile(await bytesOf(files[0]!), to)).toBe(TABLE)
    const once = stored().length
    expect(await protectedFiles.lock(by, { file: ids.file!, name: 'twice.locked' }, to)).toMatchObject({ kind: 'done', file: { id: found[0] } })
    expect(stored()).toHaveLength(once)
  })

  test('a case has at most so many files, and one that is too many leaves no bytes', async () => {
    const { runId, caseId, ids } = await play('do: encrypt, way: aes-256-gcm, key: provider, value: "${input.file}"', { file: ['a.txt', 'Nothing about anybody.'] })
    const protectedFiles = new StoredProtectedFiles({ store: w.t.store, keys: KEYS, clock: w.clock, files: w.files, isOn: () => true, most: { files: 1, bytes: 1_000_000 } })
    const before = stored().length
    expect(await protectedFiles.lock({ scope: { areaId: area, runId, caseId, releaseDigest: '' }, by: { kind: 'workflow', id: 'flow' }, step: 'more' }, { file: ids.file!, name: null }, await locking('aes-256-gcm', 'provider'))).toMatchObject({ kind: 'refused', code: 'too_many_files' })
    expect(stored()).toHaveLength(before)
  })
})

test('nothing of a file that was opened stands in the logs of the store in clear', () => {
  for (const path of stored()) expect(readFileSync(join(w.t.folder, path)).includes('Vera Vogel')).toBe(false)
})
