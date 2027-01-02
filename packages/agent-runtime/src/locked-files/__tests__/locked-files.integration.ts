/** Files that open only with a password, on a real PostgreSQL and a folder, with the real reader in a process of its own. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { zipFile } from '@nexgile/file-readers/testing/archive-file'
import { createDocumentReader } from '../../documents/index.ts'
import { Files, type FileRules, scannerAt, USUAL_FILE_RULES } from '../../files/index.ts'
import { testClamd, type TestScanner } from '../../files/testing/index.ts'
import { StoredCaseFiles } from '../../people/index.ts'
import { peopleWorld, type PeopleWorld } from '../../people/__tests__/world.ts'
import { asOpened, type ClassSaid, type FileRow, getFile, giveFilesToRun, isLocked, sha256 } from '../../store/index.ts'
import { LOCKED_WITH, lockedFile } from '../../testing/locked-files.ts'
import { pdfFile } from '../../testing/made-up-documents.ts'
import { fileOfPasswordKey, LockedFiles, type Opening, type OwnPassword, PasswordQuestions, type PasswordRules, REST_AFTER_WRONG_MS } from '../index.ts'

/** A program of its own opens each file, and the keys of Office files take long on purpose. */
setDefaultTimeout(60_000)

const area = 'finance'
const SAM = { kind: 'person', id: 'sam' } as const
const KEYS = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }

let w: PeopleWorld
let scanner: TestScanner
let files: Files
let locked: LockedFiles
let cases: StoredCaseFiles
let asks: PasswordQuestions
/** The passwords that the area has written down, and how often somebody has asked for them. */
let own: OwnPassword[] = []
let asked = 0
let rules: PasswordRules | null = null
let fileRules: FileRules = USUAL_FILE_RULES
let classOf: ((file: { hasPassword: boolean }) => ClassSaid | null) | null = null
const errors: unknown[] = []

beforeAll(async () => {
  w = await peopleWorld()
  scanner = await testClamd()
  const reader = createDocumentReader({ office: null })
  const clock = w.clock
  files = new Files({
    store: w.t.store, keys: KEYS, clock, rulesOf: () => fileRules, onError: (error) => void errors.push(error),
    classOf: async (_area, file) => classOf?.(file) ?? null,
    needsPassword: async (type, bytes, signal) => ['locked', 'rights', 'other_way'].includes((await reader.unlock(type, bytes, [], signal)).is),
    whenLocked: async (areaId, id) => void (await locked.openWithOwn(areaId, (await files.named(areaId, id))!)),
  })
  asks = new PasswordQuestions({ store: w.t.store, clock, rulesOf: () => rules, isOneNeeded: (areaId, file) => locked.isOneNeeded(areaId, file), questions: () => w.questions })
  locked = new LockedFiles({
    store: w.t.store, keys: KEYS, clock, record: w.deps.record, files, reader,
    passwordsOf: async () => ((asked += 1), own),
    onOpened: (areaId, file) => asks.opened(areaId, file),
  })
  cases = new StoredCaseFiles({ store: w.t.store, keys: KEYS, pictures: { isOn: () => true, pages: { read: async () => [] } }, locked: { openWithOwn: (areaId, file) => locked.openWithOwn(areaId, file), ask: (scope, file) => asks.ask(scope, file), open: (...given) => locked.open(...given) } })
}, 30_000)
afterAll(async () => {
  expect(errors).toEqual([])
  await files?.stop()
  await scanner?.close()
  await w?.drop()
})
beforeEach(() => {
  own = []
  asked = 0
  rules = null
  fileRules = USUAL_FILE_RULES
  classOf = null
})

const words = (text: string): Uint8Array => new TextEncoder().encode(text)
const secretPdf = (line: string, password: string): Uint8Array => pdfFile([{ lines: [line] }], { password })
const archive = (inside: Record<string, Uint8Array>): Uint8Array => zipFile(Object.entries(inside).map(([name, bytes]) => ({ name, bytes })))
const rowOf = async (id: string): Promise<FileRow> => (await w.t.store.inArea(area, (tx) => getFile(tx, id), 'test'))!

async function handedIn(name: string, bytes: Uint8Array): Promise<FileRow> {
  const begun = await files.begin({ areaId: area, by: SAM, name, type: 'application/octet-stream', size: bytes.length })
  if (begun.kind === 'refused') throw new Error(begun.message)
  const { id } = begun.file
  await files.receive({ areaId: area, id, by: SAM, from: 0, bytes: (async function* () { yield bytes })() })
  return files.whenLookedAt(area, await rowOf(id), 20_000)
}
/** A run begins with it. */
async function inRun(name: string, bytes: Uint8Array) {
  const file = await handedIn(name, bytes)
  const runId = await w.newRun()
  const [run] = await w.sql<Array<{ case_id: string; digest: string }>>`select r.case_id, l.digest from runs r join releases l on l.id = r.release_id where r.id = ${runId}`
  await w.t.store.inArea(area, (tx) => giveFilesToRun(tx, [{ id: file.id, field: 'letter' }], { runId, caseId: run!.case_id }), 'test')
  return { file, scope: { areaId: area, caseId: run!.case_id, runId, releaseDigest: run!.digest } }
}
const open = (file: { id: string }, password: string): Promise<Opening | null> => locked.open(area, file.id, password, SAM, SAM)
const came = async (file: FileRow): Promise<Uint8Array> => (await files.whole(area, file))!

describe('somebody types the password in', () => {
  test('each kind of file is read from then on, and stays as it came', async () => {
    for (const [name, text] of [['rate-limits.pdf', 'limit'], ['pricing.xlsx', ''], ['letter.docx', ''], ['roadmap.pptx', '']] as const) {
      const bytes = await lockedFile(name)
      const { file, scope } = await inRun(name, bytes)
      const read = async () => (name === 'pricing.xlsx' ? cases.rows(scope, file.id, { table: null, columns: null, from: 0, most: 50 } as never) : cases.read(scope, file.id))
      expect([name, isLocked(file), JSON.stringify(await read())]).toEqual([name, true, expect.stringContaining('password')])
      expect([name, await open(file, LOCKED_WITH)]).toEqual([name, { kind: 'opened', isPartly: false, by: SAM }])
      expect([name, JSON.stringify(await read()).toLowerCase()]).toEqual([name, expect.stringContaining(text)])
      // what was handed in lies there as before, and its name and size too
      const now = await rowOf(file.id)
      expect([now.size, now.digest, isLocked(now), now.unlocked]).toEqual([bytes.length, sha256(bytes), false, expect.objectContaining({ isPartly: false, by: SAM })])
      expect(sha256(await came(now))).toBe(sha256(bytes))
      expect(sha256(await came(asOpened(now) as FileRow))).toBe(now.unlocked!.digest)
      // once more: it is open, whatever somebody types in
      expect(await open(file, 'something else')).toEqual({ kind: 'opened', isPartly: false, by: SAM })
    }
  })

  test('the record says who, and neither it nor a row nor an object has the password', async () => {
    const { file, scope } = await inRun('letter.docx', await lockedFile('letter.docx'))
    await open(file, LOCKED_WITH)
    const events = await w.events(scope.runId)
    expect(events.filter(({ type }) => type === 'file.unlocked')).toEqual([
      { type: 'file.unlocked', actor: SAM, details: { file: file.id, name: 'letter.docx', how: 'typed', named: null, step: null, isPartly: false } },
    ])
    const rows = JSON.stringify([await w.sql`select * from files where id = ${file.id}`, events, await w.sql`select * from area_events`])
    expect(rows).not.toContain(LOCKED_WITH)
    // a file that no run has begun with yet
    const before = await handedIn('letter.docx', await lockedFile('letter.docx'))
    await open(before, LOCKED_WITH)
    const [event] = await w.sql<Array<{ details: object }>>`select details from area_events where type = 'file.unlocked'`
    expect(event!.details).toEqual({ file: before.id, name: null, how: 'typed', named: null, step: null, isPartly: false })
  })

  test('a password out of an email, with a space or a line around it', async () => {
    const { file } = await inRun('letter.docx', await lockedFile('letter.docx'))
    expect(await open(file, `  ${LOCKED_WITH} \n`)).toMatchObject({ kind: 'opened' })
    const spaces = await inRun('a.pdf', secretPdf('The blanks count.', ' oak '))
    expect(await open(spaces.file, 'oak')).toEqual({ kind: 'wrong' })
    expect(await open(spaces.file, ' oak ')).toMatchObject({ kind: 'opened' })
  })

  test('after five wrong ones nobody tries another for a while, whoever it is', async () => {
    const { file } = await inRun('letter.docx', await lockedFile('letter.docx'))
    for (let n = 0; n < 5; n++) expect(await open(file, `wrong-${n}`)).toEqual({ kind: 'wrong' })
    const until = new Date(w.clock.at + REST_AFTER_WRONG_MS)
    expect(await open(file, LOCKED_WITH)).toEqual({ kind: 'too_many', until })
    expect(await locked.open(area, file.id, LOCKED_WITH, { kind: 'agent', step: 'read' }, { kind: 'agent', id: 'reader' })).toMatchObject({ kind: 'too_many' })
    w.clock.forward(REST_AFTER_WRONG_MS + 1)
    expect(await open(file, LOCKED_WITH)).toMatchObject({ kind: 'opened' })
  })

  test('two people at the same moment: it is opened once', async () => {
    const { file, scope } = await inRun('letter.docx', await lockedFile('letter.docx'))
    const both = await Promise.all([open(file, LOCKED_WITH), locked.open(area, file.id, LOCKED_WITH, { kind: 'person', id: 'ada' }, { kind: 'person', id: 'ada' })])
    expect(both.map((one) => one?.kind)).toEqual(['opened', 'opened'])
    expect((await w.events(scope.runId)).filter(({ type }) => type === 'file.unlocked')).toHaveLength(1)
    const now = await rowOf(file.id)
    expect(sha256(await came(asOpened(now) as FileRow))).toBe(now.unlocked!.digest)
  })

  test('what no password opens says so, and what needs none is no matter of one', async () => {
    for (const [name, kind] of [['rights.pdf', 'rights'], ['letter.doc', 'other_way'], ['pricing.xls', 'other_way']] as const) {
      const { file } = await inRun(name, await lockedFile(name))
      expect([name, await open(file, LOCKED_WITH)]).toEqual([name, { kind }])
    }
    const { file, scope } = await inRun('owner-only.pdf', await lockedFile('owner-only.pdf'))
    expect([isLocked(file), await open(file, LOCKED_WITH), (await cases.read(scope, file.id))?.kind]).toEqual([false, { kind: 'open' }, 'text'])
    expect(await locked.open(area, `file-${crypto.randomUUID()}`, 'x', SAM, SAM)).toBeNull()
    expect(await locked.open('sales', file.id, 'x', SAM, SAM)).toBeNull()
  })

  test('an archive in which each file has a password of its own', async () => {
    const { file, scope } = await inRun('statements.zip', archive({ 'may.pdf': secretPdf('The statement of May', 'birch'), 'june.pdf': secretPdf('The statement of June', 'oak'), 'note.txt': words('Two statements') }))
    expect(isLocked(file)).toBe(true)
    expect(await open(file, 'birch')).toEqual({ kind: 'opened', isPartly: true, by: SAM })
    expect(JSON.stringify(await cases.read(scope, file.id))).toContain('The statement of May')
    expect(JSON.stringify(await cases.read(scope, file.id))).not.toContain('The statement of June')
    expect(isLocked(await rowOf(file.id))).toBe(true)
    expect(await open(file, 'oak')).toEqual({ kind: 'opened', isPartly: false, by: SAM })
    const text = JSON.stringify(await cases.read(scope, file.id))
    for (const line of ['The statement of May', 'The statement of June', 'Two statements']) expect(text).toContain(line)
  })
})

describe('what stands in it is looked at like in any other file', () => {
  test('a virus behind the lock: nobody reads it, and no open file is kept', async () => {
    fileRules = { ...USUAL_FILE_RULES, scanner: scannerAt('clamd', scanner.address) }
    const { file, scope } = await inRun('letter.docx', await lockedFile('letter.docx'))
    expect(isLocked(file)).toBe(true)
    const seen = scanner.seen.length
    scanner.says = 'stream: Made-Up-Virus FOUND\0'
    expect(await open(file, LOCKED_WITH)).toEqual({ kind: 'refused' })
    scanner.says = null
    expect(scanner.seen.length).toBe(seen + 1)
    expect((await rowOf(file.id)).unlocked).toBeNull()
    expect(await cases.read(scope, file.id)).toMatchObject({ why: 'password' })
    expect((await w.events(scope.runId)).filter(({ type }) => type === 'file.unlocked')).toEqual([])
  })

  test('while nobody can look for viruses, it stays closed, and nothing counts as a wrong password', async () => {
    const { file } = await inRun('letter.docx', await lockedFile('letter.docx'))
    fileRules = { ...USUAL_FILE_RULES, scanner: scannerAt('clamd', 'tcp://127.0.0.1:1') }
    expect(await open(file, LOCKED_WITH)).toEqual({ kind: 'not_now' })
    fileRules = USUAL_FILE_RULES
    expect(await open(file, LOCKED_WITH)).toMatchObject({ kind: 'opened' })
  })

  test('the class is the one that its text says, unless a person has said a higher one', async () => {
    const secret: ClassSaid = { class: 'secret', rank: 3, from: 'not_read', prints: [] } as never
    classOf = ({ hasPassword }) => (hasPassword ? secret : ({ class: 'public', rank: 0, from: 'text', prints: [] } as never))
    const { file } = await inRun('letter.docx', await lockedFile('letter.docx'))
    const [before] = await w.sql<Array<{ class: string }>>`select class from files where id = ${file.id}`
    await open(file, LOCKED_WITH)
    const [after] = await w.sql<Array<{ class: string }>>`select class from files where id = ${file.id}`
    expect([before!.class, after!.class]).toEqual(['secret', 'public'])
  })
})

describe('the passwords that the area has written down', () => {
  test('open a file by themselves when it comes, also an archive with two of them, and the record says which', async () => {
    own = [{ name: 'bank', value: 'birch' }, { name: 'tax-adviser', value: LOCKED_WITH }, { name: 'doctor', value: 'oak' }]
    const letter = await handedIn('letter.docx', await lockedFile('letter.docx'))
    expect([isLocked(letter), letter.unlocked]).toMatchObject([false, { by: { kind: 'secret', name: 'tax-adviser' } }])
    const both = await handedIn('both.zip', archive({ 'may.pdf': secretPdf('May', 'birch'), 'june.pdf': secretPdf('June', 'oak') }))
    expect([isLocked(both), both.unlocked?.isPartly]).toEqual([false, false])
    const events = await w.sql<Array<{ details: object; actor_kind?: string }>>`select * from area_events where type = 'file.unlocked' and details->>'file' in (${letter.id}, ${both.id})`
    expect(events.map(({ details }) => details)).toContainEqual(expect.objectContaining({ file: letter.id, how: 'own', named: 'tax-adviser' }))
    expect(JSON.stringify(events)).not.toContain(LOCKED_WITH)
  })

  test('one that fits none stays locked, is not tried again at each step, and is as soon as another password is written down', async () => {
    own = [{ name: 'bank', value: 'birch' }]
    const { file, scope } = await inRun('letter.docx', await lockedFile('letter.docx'))
    expect(isLocked(file)).toBe(true)
    for (let n = 0; n < 3; n++) expect(await cases.read(scope, file.id)).toMatchObject({ why: 'password' })
    // none of it counts as a wrong one of a person
    expect((await w.sql`select lock_tries from files where id = ${file.id}`)[0]).toMatchObject({ lock_tries: 0 })
    own = [...own, { name: 'adviser', value: LOCKED_WITH }]
    expect(await cases.read(scope, file.id)).toMatchObject({ kind: 'text' })
    expect((await w.events(scope.runId)).filter(({ type }) => type === 'file.unlocked')).toMatchObject([{ actor: { kind: 'system' }, details: { how: 'own', named: 'adviser' } }])
  })
})

describe('a run waits for the password', () => {
  const open2 = (scope: { areaId: string; runId: string }) => w.sql<Array<{ id: string; request_key: string; state: string; role: string; answer: unknown }>>`select id, request_key, state, role from questions where run_id = ${scope.runId}`

  test('somebody is asked once, types it in, and the run reads the file', async () => {
    rules = { role: 'finance-lead', hours: 24 }
    const { file, scope } = await inRun('letter.docx', await lockedFile('letter.docx'))
    const first = await cases.readOrWait(scope, file.id, 'read/file-1')
    expect(first).toMatchObject({ waitsForPassword: expect.any(String) })
    expect(await cases.readOrWait(scope, file.id, 'read/file-1')).toEqual(first)
    const [question, ...more] = await open2(scope)
    expect([more.length, question]).toMatchObject([0, { state: 'open', role: 'finance-lead' }])
    expect(fileOfPasswordKey(question!.request_key)).toBe(file.id)
    // whoever only looks asks nobody
    expect(await cases.read(scope, file.id)).toMatchObject({ why: 'password' })
    await locked.open(area, file.id, LOCKED_WITH, { kind: 'person', id: 'ada' }, { kind: 'person', id: 'ada' })
    expect((await open2(scope))[0]!.state).toBe('over')
    expect(w.engine.told.filter(({ runId }) => runId === scope.runId)).toHaveLength(1)
    expect(await cases.readOrWait(scope, file.id, 'read/file-1')).toMatchObject({ file: { kind: 'text' } })
  })

  test('whoever says that it goes on without the file is not asked again', async () => {
    rules = { role: 'finance-lead', hours: 24 }
    const { file, scope } = await inRun('letter.docx', await lockedFile('letter.docx'))
    const first = await cases.readOrWait(scope, file.id, 'k')
    if (!('waitsForPassword' in first)) throw new Error('nobody was asked')
    expect(await w.questions.answer({ areaId: area, questionId: first.waitsForPassword, person: 'ada', answer: { answer: 'without' } })).toMatchObject({ kind: 'taken' })
    for (const key of ['k', 'another step']) expect(await cases.readOrWait(scope, file.id, key)).toMatchObject({ file: { kind: 'no_text', why: 'password' } })
    expect(await open2(scope)).toHaveLength(1)
  })

  test('an agent opens it with what it has read, and only a file of its case; whoever was asked is free', async () => {
    rules = { role: 'finance-lead', hours: 24 }
    const { file, scope } = await inRun('letter.docx', await lockedFile('letter.docx'))
    const agent = { step: 'read-letter', actor: { kind: 'agent', id: 'letter-reader' } } as const
    // it hears that there is a lock, and nobody is asked
    expect(await cases.readOrWait(scope, file.id, 'k', undefined, true)).toMatchObject({ file: { why: 'password' } })
    expect(await open2(scope)).toEqual([])
    expect(await cases.readOrWait(scope, file.id, 'k')).toMatchObject({ waitsForPassword: expect.any(String) })
    const other = await inRun('letter.docx', await lockedFile('letter.docx'))
    expect(await cases.openWith(other.scope, file.id, LOCKED_WITH, agent)).toEqual({ is: 'no_file' })
    expect(await cases.openWith(scope, file.id, 'a guess', agent)).toEqual({ is: 'wrong' })
    expect(await cases.openWith(scope, file.id, ` ${LOCKED_WITH}\n`, agent)).toEqual({ is: 'open' })
    expect(await cases.openWith(scope, file.id, 'again', agent)).toEqual({ is: 'open' })
    expect((await open2(scope))[0]!.state).toBe('over')
    const said = (await w.events(scope.runId)).filter(({ type }) => type === 'file.unlocked')
    expect(said).toMatchObject([{ actor: { kind: 'agent', id: 'letter-reader' }, details: { how: 'read', named: null, step: 'read-letter' } }])
    expect(JSON.stringify(await w.events(scope.runId))).not.toContain(LOCKED_WITH)
    for (let n = 0; n < 5; n++) await cases.openWith(other.scope, other.file.id, `wrong ${n}`, agent)
    expect(await cases.openWith(other.scope, other.file.id, LOCKED_WITH, agent)).toMatchObject({ is: 'too_many', until: expect.any(String) })
  })

  test('nobody is asked where the area asks nobody, and for what no password opens', async () => {
    for (const [name, role] of [['letter.docx', null], ['rights.pdf', 'finance-lead']] as const) {
      rules = role && { role, hours: 24 }
      const { file, scope } = await inRun(name, await lockedFile(name))
      expect([name, await cases.readOrWait(scope, file.id, 'k')]).toMatchObject([name, { file: { why: 'password' } }])
      expect([name, await open2(scope)]).toEqual([name, []])
    }
  })
})

test('the open one goes with the file, and the one of an archive that was open in part goes at once', async () => {
  const lying = (id: string): string[] => readdirSync(join(w.t.folder, area, 'files', id)).toSorted()
  const file = await handedIn('two.zip', archive({ 'may.pdf': secretPdf('May', 'birch'), 'june.pdf': secretPdf('June', 'oak') }))
  const asItCame = lying(file.id)
  await open(file, 'birch')
  const partly = lying(file.id)
  await open(file, 'oak')
  expect([asItCame.length, partly.length, lying(file.id).length]).toEqual([1, 2, 2])
  expect(lying(file.id)).not.toEqual(partly)
  await files.drop(area, file.id, SAM)
  await files.cleanUp(area)
  expect(() => lying(file.id)).toThrow()
})
