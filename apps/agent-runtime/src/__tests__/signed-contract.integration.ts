/**
 * Files over HTTP in the real program (FIL-5): the example `signed-contract` fetches a contract, lets its signature be checked, and files it with a note
 * after a yes. The bytes that arrive are the bytes that were sent, whatever happens to an answer, and nothing goes past the rules of the area.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { sha256 } from '@nexgile/agent-runtime/store'
import { startFakeBusiness, type FakeBusiness, type World } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { call } from './callers.ts'
import { activated, AREA, atDesk, contract, type Desk, FOLDER, forContracts, inTray, KEYS, people } from './contract-desk.ts'
import { killAll, killProcess, startProcess } from './own-process.ts'
import { SOUND } from './sound-settings.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(90_000)

const FAULTS = ['lost_answer', 'late', 'twice', 'error_500', 'limit_429', 'wrong_shape'] as const
const GOOD = contract('We deliver for two years.')
const tray = [
  inTray('Contract Nordwind.pdf', GOOD),
  inTray('Grüße & Söhne 100% #1 (neu).pdf', contract('Second', 'Ada Example')),
  inTray('Not signed.pdf', contract('Third', null)),
  inTray('Contract.pdf', new Uint8Array([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0, 0xff, 0xff])),
  inTray('Falkenhorst.pdf', contract('The project Falkenhorst begins in May.')),
  inTray('A picture.pdf', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]), 'image/png'),
  ...Array.from({ length: 24 }, (_, n) => inTray(`F ${n}.pdf`, contract(`Contract number ${n}`))),
]
const [SECOND, NOT_SIGNED, PROGRAM, SECRET, PICTURE] = ['doc-1002', 'doc-1003', 'doc-1004', 'doc-1005', 'doc-1006'] as const
let next = 7
/** Each test has a contract of its own. */
const another = (): string => `doc-${1000 + next++}`

let business: FakeBusiness
let world: World
let t: TestInstallation
let program: Program
let desk: Desk
const at = atDesk(() => program, () => desk, () => world)

beforeAll(async () => {
  business = await startFakeBusiness({ port: 0 })
  world = business.openWorld({ filely: { files: tray } })
  t = await createInstallation(forContracts(world))
  t.env.ARCHIVE_KEY = KEYS.clerk
  program = await t.start({ env: t.env, fetch: undefined })
  desk = await people(program)
  expect(await activated(program, t)).toBeNull()
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await business?.stop()
})
beforeEach(() => at.fault(null))

/** Another copy of the program with other settings, on the database of the first one. */
async function other<T>(more: Parameters<typeof forContracts>[1], work: () => Promise<T>, env: Record<string, string> = {}): Promise<T> {
  const usual = program
  await usual.stop()
  const own = { ...t.env, ...env }
  // the settings read the environment that the installation has
  Object.assign(t.env, env)
  const plain = await createSettings(more)
  program = await t.start({ env: own, fetch: undefined }, plain)
  try {
    return await work()
  } finally {
    await program.stop()
    t.env.ARCHIVE_KEY = KEYS.clerk
    program = await t.start({ env: t.env, fetch: undefined })
  }
}
const createSettings = async (more: Parameters<typeof forContracts>[1]) => t.settings((text) => forContracts(world, more)(text.replace(/ {4}features: .*\n/g, '').replace(/ {4}connectionHosts: .*\n {4}connections:\n.*\n/g, '').replace(/\nnetwork: .*\n/, '')), more?.features?.includes('files') === false ? ['files'] : undefined)

describe('from the archive to the archive', () => {
  test('the bytes that arrive are the bytes that were sent, and the record says where each file went', async () => {
    const runId = await at.begin('doc-1001')
    const waits = await at.atRest(runId)
    // the note is there, and the contract waits for a yes
    expect(at.filed().map(({ name }) => name)).toEqual(['Note doc-1001.md'])
    const { input } = await at.ask(desk.lea, 'GET', `/approvals/${waits.waitsFor[0].id}`)
    expect(input).toEqual({ id: 'doc-1001', folder: FOLDER, contract: expect.stringMatching(/^file-/), signedBy: 'Jo Miller' })
    expect(sha256(await at.bytesOf(input.contract))).toBe(sha256(GOOD))
    // whoever decides may open it, and nobody of another area
    expect(sha256(await at.bytesOf(input.contract, desk.lea))).toBe(sha256(GOOD))
    expect((await call(program, desk.sven, 'GET', `${AREA}/files/${input.contract}/content`)).status).toBe(404)

    const over = await at.toTheEnd(runId)
    expect(over.state).toBe('done')
    const [note, filed] = at.filed()
    expect(filed).toMatchObject({ name: 'Contract doc-1001 signed.pdf', type: 'application/pdf', size: GOOD.length, sha256: sha256(GOOD), version: 1, about: { contract: 'doc-1001', signed_by: 'Jo Miller' } })
    const events = await at.eventsOf(runId)
    expect(events.filter(({ type }) => type === 'file.came')).toEqual([expect.objectContaining({ connection: 'archive', field: 'get-document.file', file: input.contract, name: 'Contract Nordwind.pdf', mediaType: 'application/pdf', size: GOOD.length, digest: sha256(GOOD) })])
    expect(events.filter(({ type }) => type === 'file.sent').map(({ name, digest }) => [name, digest])).toEqual([
      ['Contract Nordwind.pdf', sha256(GOOD)],
      // before each action the signature is checked again: it could be another one by now
      ['Contract Nordwind.pdf', sha256(GOOD)],
      ['Note doc-1001.md', note!.sha256],
      ['Contract Nordwind.pdf', sha256(GOOD)],
      ['Contract Nordwind.pdf', sha256(GOOD)],
    ])
    const written = events.find(({ type }) => type === 'file.written')
    expect([written.digest, sha256(await at.bytesOf(written.file))]).toEqual([note!.sha256, note!.sha256])
    // neither a word of the contract nor the key stands in the record or in the log
    const said = JSON.stringify([events, t.lines])
    for (const secret of ['We deliver', KEYS.clerk, GOOD.toString().slice(0, 60), Buffer.from(GOOD).toString('base64').slice(0, 40)]) expect(said).not.toContain(secret)
  })

  test('a name with signs of every kind comes and goes, and what is not signed goes nowhere', async () => {
    const runId = await at.begin(SECOND, 'Ä & Söhne/2027 #1')
    await at.toTheEnd(runId)
    const events = await at.eventsOf(runId)
    expect(events.find(({ type }) => type === 'file.came')).toMatchObject({ name: 'Grüße & Söhne 100% #1 (neu).pdf' })
    expect(at.filed('Ä & Söhne/2027 #1').map(({ name }) => name)).toEqual([`Note ${SECOND}.md`, `Contract ${SECOND} signed.pdf`])
    const not = await at.toTheEnd(await at.begin(NOT_SIGNED, 'Nothing'))
    expect([not.state, at.filed('Nothing')]).toEqual(['done', []])
  })

  test('a no takes the note away again', async () => {
    const over = await at.toTheEnd(await at.begin(another(), 'Refused'), 'no')
    expect(over.state).toBe('failed')
    expect(at.filed('Refused')).toEqual([])
  })

  test('two copies of the program: a run that one began is finished by both', async () => {
    const second = await startProcess(t, forContracts(world)(SOUND))
    try {
      const runs = await Promise.all([1, 2, 3, 4].map(() => at.begin(another(), 'Two')))
      const ends = await Promise.all(runs.map((runId) => at.toTheEnd(runId)))
      expect(ends.map(({ state }) => state)).toEqual(['done', 'done', 'done', 'done'])
      expect(at.filed('Two')).toHaveLength(8)
    } finally {
      await killProcess(second)
    }
  })
})

describe('an answer that is lost puts nothing there twice', () => {
  test.each([...FAULTS])('%s, for the form with parts and for the bare bytes', async (fault) => {
    const more = { ...(fault === 'late' && { after_ms: 1_200 }), ...(fault === 'limit_429' && { retry_after: 1 }), ...(fault === 'wrong_shape' && { as: 'json' }) }
    await at.fault({ fault, method: 'POST', path: '/files', ...more })
    await at.fault({ fault, method: 'PUT', path: '/folders', ...more })
    const id = another()
    const over = await at.toTheEnd(await at.begin(id, fault))
    expect(over.state).toBe('done')
    expect(at.filed(fault).map(({ name, version }) => [name, version])).toEqual([[`Note ${id}.md`, 1], [`Contract ${id} signed.pdf`, 1]])
  })

  test('also at a system that knows no keys: the check finds the file by its digest', async () => {
    expect(await activated(program, t, { 'ontology/actions/file-contract.yaml': ['key_sent_as: { header: Idempotency-Key }', 'key_sent_as: none'], 'ontology/actions/add-note.yaml': ['key_sent_as: { header: Idempotency-Key }', 'key_sent_as: none'] })).toBeNull()
    for (const method of ['POST', 'PUT']) await at.fault({ fault: 'lost_answer', method, path: method === 'POST' ? '/files' : '/folders' })
    const id = another()
    const over = await at.toTheEnd(await at.begin(id, 'No keys'))
    expect(over.state).toBe('done')
    expect(at.filed('No keys').map(({ name, version }) => [name, version])).toEqual([[`Note ${id}.md`, 1], [`Contract ${id} signed.pdf`, 1]])
    expect(await activated(program, t)).toBeNull()
  })
})

describe('what does not go', () => {
  test('a program that is called a contract, and another kind than the package takes, are not taken in', async () => {
    for (const [id, why] of [[PROGRAM, 'It holds a program, and none is taken here.'], [PICTURE, 'By its content it is "image/png". Only these are taken here: pdf.']] as const) {
      const runId = await at.begin(id, 'Not taken')
      expect(await at.toTheEnd(runId)).toMatchObject({ state: 'failed', error: { code: 'file_not_kept' } })
      expect(await at.whyFailed(runId)).toContain(why)
    }
    expect(at.filed('Not taken')).toEqual([])
  })

  test('a key that may only read: the archive refuses, nothing is there, and the run says why', async () => {
    const why = await other({}, async () => {
      const runId = await at.begin(another(), 'Read only')
      expect((await at.toTheEnd(runId)).state).toBe('failed')
      return at.whyFailed(runId)
    }, { ARCHIVE_KEY: KEYS.readOnly })
    expect(why).toContain('403')
    expect(at.filed('Read only')).toEqual([])
    expect(JSON.stringify([why, t.lines])).not.toContain(KEYS.readOnly)
  })

  test('a name that exists there already is refused, and the note is taken away', async () => {
    const id = another()
    await at.toTheEnd(await at.begin(id, 'Exists'))
    const [note] = at.filed('Exists')
    // the note gets a new version, as the package says, and the contract does not
    expect(note).toMatchObject({ name: `Note ${id}.md`, version: 1 })
    const other = another()
    const put = await fetch(`${world.urls.filely}/folders/Taken/Contract%20${other}%20signed.pdf`, { method: 'PUT', headers: { 'x-api-key': KEYS.clerk, 'content-type': 'application/pdf' }, body: 'theirs' })
    expect(put.status).toBe(201)
    const runId = await at.begin(other, 'Taken')
    expect((await at.toTheEnd(runId)).state).toBe('failed')
    expect(await at.whyFailed(runId)).toContain('409')
    expect(at.filed('Taken').map(({ name, sha256: digest, version }) => [name, digest, version])).toEqual([[`Contract ${other} signed.pdf`, sha256(Buffer.from('theirs')), 1]])
  })

  test('what the rules of the area hold back does not leave inside of a file', async () => {
    const rule = (then: string) => `    content: { own: [{ name: Code names, words: [Falkenhorst], then: note, places: { to_system: ${then} } }] }\n`
    const refused = await other({ content: rule('refuse') }, async () => at.toTheEnd(await at.begin(SECRET, 'Held')))
    // already the check of the signature would have sent it
    expect(refused.state).toBe('failed')
    expect(refused.error).toMatchObject({ code: 'content' })
    const calls = () => world.calls.filter(({ path }) => path.startsWith('/signatures')).length
    expect(at.filed('Held')).toEqual([])
    const before = calls()
    // a contract without the word goes its way
    const fine = await other({ content: rule('refuse') }, async () => at.toTheEnd(await at.begin(another(), 'Fine')))
    expect([fine.state, at.filed('Fine').length, calls() - before]).toEqual(['done', 2, 3])
  })

  test('more than the limit of the package is not filed', async () => {
    expect((await at.toTheEnd(await at.begin(another(), 'Limit'))).state).toBe('done')
    expect(await activated(program, t, { 'ontology/actions/file-contract.yaml': ['max: 200', 'max: 1'] })).toBeNull()
    const before = world.calls.length
    const runId = await at.begin(another(), 'Limit')
    expect((await at.toTheEnd(runId)).state).toBe('failed')
    expect(await at.whyFailed(runId)).toStartWith('over_limit: ')
    expect([world.calls.slice(before).filter(({ method, path }) => method === 'POST' && path === '/files'), at.filed('Limit').length]).toEqual([[], 2])
    expect(await activated(program, t)).toBeNull()
  })

  test('without the part "files" the release is not active', async () => {
    const why = await other({ features: ['a2a'] }, () => activated(program, t))
    expect(why).toBe('This release uses the part "files" of the Runtime, and it is switched off in this area. An administrator of the area opens the page "New parts" in the Console and presses "Turn on" beside "Files". Whoever runs the Runtime can do the same with "features: [files]" in its settings file.')
  })
})
