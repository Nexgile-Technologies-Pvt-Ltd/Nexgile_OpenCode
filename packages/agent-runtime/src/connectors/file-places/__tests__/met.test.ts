/**
 * Between the read of a file and the action that takes it away or writes over it, somebody puts another one there (END-5, #2215). It is never lost: for
 * a server for files, for SharePoint and for a record of ServiceNow, each with its made-up system.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { sysId } from '../../../../../../infra/dev/fake-business/servicely.ts'
import { DEV_SFTP, type FakeSftp, startFakeSftp } from '../../../../../../infra/dev/fake-sftp.ts'
import type { JsonObject, ToolCall, ToolConnector } from '../../../contracts/index.ts'
import { FilesWorld } from '../../sharepoint/__tests__/files-world.ts'
import { callOf as onDesk, closeServicely, deskOf, openServicely } from '../../servicenow/__tests__/world.ts'
import { createSftpConnector } from '../../sftp/index.ts'
import { bytesOf, done, given, ID, memory, oneRun, sent, sha256 } from './things.ts'

const text = { type: 'string' }
const FILE: JsonObject = { type: 'string', format: 'file' }
const LIST: JsonObject = { type: 'array', items: { type: 'object', properties: { id: text, name: text }, required: ['id', 'name'] } }
const BASE = `${DEV_SFTP.home}/bank`
const LATER = (minutes: number) => new Date(Date.parse('2027-01-02T08:00:00Z') + minutes * 60_000)
const NEW = (name: string, system: string) => `The file "${name}" of the system "${system}" has changed since this run read it.`

let run: ReturnType<typeof oneRun>
beforeEach(() => void (run = oneRun()))

describe('on a server for files', () => {
  let server: FakeSftp
  let files: ToolConnector
  beforeAll(async () => void (server = await startFakeSftp({ port: 0 })))
  afterAll(() => server.stop())
  beforeEach(() => {
    server.reset()
    server.folder(BASE)
    files = createSftpConnector({
      connectionOf: async () => ({ settings: { host: '127.0.0.1', port: server.port, user: DEV_SFTP.clerk.user, host_key: server.hostKey, folder: 'bank', may_write: true }, secret: DEV_SFTP.clerk.password }) as never,
      secondLookMs: 5,
    })
    server.put(`${BASE}/in/payments.csv`, 'the first ones', LATER(0))
  })
  const callOf = (operation: JsonObject, more: Partial<ToolCall> = {}): ToolCall => ({
    areaId: 'finance', connection: 'bank', operation, input: { letter: ID }, outputSchema: null, forPerson: null, attemptId: 'a-1', key: null, expectVersion: null, timeoutMs: 20_000, lastMet: run.lastMet, memory: memory(), ...more,
  })
  const fetched = (observationId = 'obs-1') => run.heard(files.read(callOf({ fetch: 'in/payments.csv' }, { outputSchema: FILE })), observationId)
  const listed = () => run.heard(files.read(callOf({ files_in: 'in', limit: 9 }, { outputSchema: LIST })), 'obs-list')
  const away = () => files.write(callOf({ remove_file: 'in/payments.csv', key_sent_as: 'none' }))
  const put = (words: string, more: JsonObject = {}) => run.heard(files.write(callOf({ put: '${input.letter}', into: 'in', name: 'payments.csv', key_sent_as: 'none', ...more }, given(sent(new TextEncoder().encode(words))))), null)
  const there = () => new TextDecoder().decode(server.read(`${BASE}/in/payments.csv`) ?? undefined)
  /** The bank puts the next one there, or the same again. */
  const next = (words = 'the next ones!', minutes = 1) => server.put(`${BASE}/in/payments.csv`, words, LATER(minutes))

  test('the next file stays, and the answer names the read that does not hold any more', async () => {
    done(await fetched('obs-7'))
    next()
    expect(await away()).toEqual({ kind: 'refused', code: 'version_changed', message: `${NEW('payments.csv', 'bank')} It was not taken away.`, restsOn: ['obs-7'] })
    expect(there()).toBe('the next ones!')
    // it has read this one too now
    done(await fetched())
    expect(done(await away())).toMatchObject({ takenAway: 'in/payments.csv', notes: [] })
    expect(there()).toBe('')
  })

  test('the same bytes with another time are the same file', async () => {
    done(await fetched())
    next('the first ones', 30)
    expect(done(await away()).takenAway).toBe('in/payments.csv')
  })

  test('one that only stood in a list counts too, and a list after the read does not stand for reading it', async () => {
    done(await listed())
    next()
    expect(await away()).toMatchObject({ kind: 'refused', code: 'version_changed', restsOn: ['obs-list'] })
    done(await fetched())
    next('and the third ones', 2)
    done(await listed())
    expect(await away()).toMatchObject({ kind: 'refused', code: 'version_changed', restsOn: ['obs-1'] })
    expect(there()).toBe('and the third ones')
  })

  test('a file that the run has put there is taken away again, unless somebody has worked in it since', async () => {
    done(await put('our list', { when_there: 'replace' }))
    next('our list, and what Anna has added', 3)
    expect(await away()).toEqual({ kind: 'refused', code: 'version_changed', message: 'The file "payments.csv" of the system "bank" has changed since this run put it there. It was not taken away.', restsOn: [] })
    done(await put('our second list', { when_there: 'replace', name: 'second.csv' }))
    expect(done(await files.write(callOf({ remove_file: '/in/second.csv', key_sent_as: 'none' }))).takenAway).toBe('in/second.csv')
  })

  test('nothing is written over that came after the read, and who has never looked there means whatever is there', async () => {
    done(await put('ours', { when_there: 'replace' }))
    expect(there()).toBe('ours')
    done(await fetched())
    next()
    expect(await put('ours, and one line more', { when_there: 'replace' })).toMatchObject({ kind: 'refused', code: 'version_changed', message: `${NEW('payments.csv', 'bank')} Nothing was put there.` })
    expect(there()).toBe('the next ones!')
    // beside it, nobody loses anything
    expect(done(await put('ours, and one line more', { when_there: 'rename' })).output.name).toBe('payments (2).csv')
  })

  test('also when the next one comes while ours is on its way', async () => {
    done(await fetched())
    let isNew = false
    server.onStep = (step) => {
      if (isNew || !/^OPEN .*\.part$/.test(step)) return
      isNew = true
      next()
    }
    expect(await put('ours'.repeat(20_000), { when_there: 'replace' })).toMatchObject({ kind: 'refused', code: 'version_changed' })
    expect([isNew, there()]).toEqual([true, 'the next ones!'])
    expect(server.files().map(({ path }) => path)).toEqual([`${BASE}/in/payments.csv`])
  })

  test('when the answer to the removal was lost and the next one has come, the removal is done and the next one stays', async () => {
    done(await fetched())
    const call = callOf({ remove_file: 'in/payments.csv', key_sent_as: 'none' })
    expect(await files.findWrite!(call)).toEqual({ kind: 'not_found' })
    next()
    expect(await files.findWrite!(call)).toMatchObject({ kind: 'found', times: 1, notes: ['Another file has this name now. It stays there.'], takenAway: 'in/payments.csv' })
  })

  test('what a run knows is asked only for a file that is there, and not for one that it has never met', async () => {
    const asked: string[] = []
    const lastMet: ToolCall['lastMet'] = async (called) => (asked.push(called), null)
    done(await files.write(callOf({ remove_file: 'in/gone.csv', key_sent_as: 'none' }, { lastMet })))
    expect(asked).toEqual([])
    done(await files.write(callOf({ remove_file: 'in/payments.csv', key_sent_as: 'none' }, { lastMet })))
    expect([asked, there()]).toEqual([['in/payments.csv'], ''])
  })
})

describe('in SharePoint', () => {
  let world: FilesWorld
  let clock = LATER(0)
  let library: ToolConnector
  beforeAll(async () => void (world = await FilesWorld.open(() => clock)))
  afterAll(() => world.apps.stop())
  beforeEach(async () => {
    clock = LATER(0)
    await world.fresh()
    library = world.connector()
  })
  const callOf = (operation: JsonObject, more: Partial<ToolCall> = {}): ToolCall => ({
    areaId: 'finance', connection: 'contracts', operation, input: { letter: ID }, outputSchema: null, forPerson: 'mia', attemptId: 'a-1', key: null, expectVersion: null, timeoutMs: 20_000, lastMet: run.lastMet, memory: memory(), ...more,
  })
  const fetched = (file: string) => run.heard(library.read(callOf({ fetch: file }, { outputSchema: FILE })))
  const away = (file: string) => library.write(callOf({ remove_file: file, key_sent_as: 'none' }))
  const paths = () => world.kept().filter(({ sha256: bytes }) => bytes !== undefined).map(({ path, version }) => `${path} ${version}`)

  test.each(['by its path', 'by its number'])('a document in which somebody has written since stays, %s', async (how) => {
    const { id } = await world.put('Claims/Contract.pdf', 'For two years.')
    const file = how === 'by its path' ? 'claims/CONTRACT.pdf' : id
    done(await fetched(file))
    clock = LATER(5)
    await world.put('Claims/Contract.pdf', 'For three years.')
    expect(await away(file)).toEqual({ kind: 'refused', code: 'version_changed', message: `${NEW('Contract.pdf', 'contracts')} It was not taken away.`, restsOn: ['obs-1'] })
    expect(paths()).toEqual(['Claims/Contract.pdf 2'])
    done(await fetched(file))
    expect(done(await away(file)).takenAway).toBe(id)
  })

  test('a new document with the name of an old one is another one, and the number of the old one is none any more', async () => {
    const { id } = await world.put('Claims/Contract.pdf', 'For two years.')
    done(await fetched('Claims/Contract.pdf'))
    done(await library.write(callOf({ remove_file: id, key_sent_as: 'none' }, { lastMet: undefined })))
    await world.put('Claims/Contract.pdf', 'For three years.')
    expect(await away('Claims/Contract.pdf')).toMatchObject({ kind: 'refused', code: 'version_changed' })
    expect(done(await away(id)).notes).toEqual(['The file was not there any more.'])
    expect(paths()).toHaveLength(1)
  })

  test('a file that changes in the moment between the look and the removal is kept by SharePoint itself', async () => {
    await world.put('Claims/Contract.pdf', 'For two years.')
    done(await fetched('Claims/Contract.pdf'))
    world.onTheWay = async ({ method }, send) => {
      if (method === 'DELETE') await world.put('Claims/Contract.pdf', 'For three years.')
      return send()
    }
    expect(await away('Claims/Contract.pdf')).toEqual({ kind: 'refused', code: 'version_changed', message: 'The file "Contract.pdf" of the system "contracts" has changed since it was looked at, a moment ago. It was not taken away.', restsOn: [] })
    expect(paths()).toEqual(['Claims/Contract.pdf 2'])
  })

  test('the work of a colleague is not written over, and what the run has put there itself is', async () => {
    const put = (words: string) => run.heard(library.write(callOf({ put: '${input.letter}', into: 'Claims', name: 'List.txt', when_there: 'replace', key_sent_as: 'none' }, given(sent(new TextEncoder().encode(words))))), null)
    done(await put('one line'))
    done(await put('two lines'))
    clock = LATER(5)
    await world.put('Claims/List.txt', 'two lines, and one of Olivia')
    expect(await put('three lines')).toMatchObject({ kind: 'refused', code: 'version_changed', message: 'The file "List.txt" of the system "contracts" has changed since this run put it there. Nothing was put there.' })
    expect(world.kept().find(({ path }) => path === 'Claims/List.txt')).toMatchObject({ version: 3, sha256: sha256('two lines, and one of Olivia') })
  })
})

describe('beside a record of ServiceNow', () => {
  const RECORD = sysId('incident:1')
  const PLACE = { table: 'incident', record: RECORD }
  afterAll(closeServicely)

  test('the newest one with a name is taken away only when the run has met that one, and its number means it alone', async () => {
    const own = await openServicely({ sys_attachment: [{ record: 'INC0010001', file_name: 'Letter.pdf', text: 'The old one' }] })
    const desk = deskOf(own, 'eddie.editor')
    const call = (operation: JsonObject, more: Partial<ToolCall> = {}) => onDesk(operation, {}, { lastMet: run.lastMet, memory: memory(), ...more })
    const names = () => ((own.state() as unknown as { servicely: { attachments: Array<{ sys_id: string; table_sys_id: string }> } }).servicely.attachments ?? []).filter(({ table_sys_id: of }) => of === RECORD).map(({ sys_id: id }) => id)
    done(await run.heard(desk.read(call({ fetch: 'Letter.pdf', from: PLACE }, { outputSchema: FILE }))))
    const [old] = names()
    // somebody else sends another letter with the same name
    done(await desk.write(onDesk({ put: '${input.letter}', into: PLACE, name: 'Letter.pdf', when_there: 'both', key_sent_as: 'none' }, { letter: ID }, { ...given(sent(bytesOf(50))), memory: memory(), attemptId: 'a-2' })))
    expect(names()).toHaveLength(2)
    expect(await desk.write(call({ remove_file: 'letter.pdf', from: PLACE, key_sent_as: 'none' }))).toMatchObject({ kind: 'refused', code: 'version_changed', restsOn: ['obs-1'] })
    expect(done(await desk.write(call({ remove_file: old!, from: PLACE, key_sent_as: 'none' }))).takenAway).toBe(old)
    expect(names()).toHaveLength(1)
  })
})
