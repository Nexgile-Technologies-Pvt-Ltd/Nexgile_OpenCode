/** Files over SFTP (FIL-5, #2026), against the made-up server: digests on both sides, the key of the server, names, and what is lost on the way. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { DEV_SFTP, type FakeSftp, startFakeSftp } from '../../../../../../infra/dev/fake-sftp.ts'
import type { JsonObject, ToolCall, ToolConnector } from '../../../contracts/index.ts'
import { bytesOfCame } from '../../../testing/came-along.ts'
import { BYTES, bytesOf, done, given, ID, memory, named, sent, sha256 } from '../../file-places/__tests__/things.ts'
import { closedPort } from '../../http/__tests__/world.ts'
import { createSftpConnector, sftpSettingsProblem } from '../index.ts'

const MB = 1024 * 1024
const BASE = `${DEV_SFTP.home}/claims`
let server: FakeSftp
let connection: { settings: JsonObject; secret: string | null; old?: { value: string; until: Date | null; used(): void } | null }
let files: ToolConnector & Required<Pick<ToolConnector, 'test'>>
beforeAll(async () => void (server = await startFakeSftp({ port: 0 })))
beforeEach(() => {
  server.reset()
  server.folder(BASE)
  connection = { settings: { host: '127.0.0.1', port: server.port, user: DEV_SFTP.clerk.user, host_key: server.hostKey, folder: 'claims', may_write: true }, secret: DEV_SFTP.clerk.password }
  // what was just put there is looked at twice (whole.test.ts), and nothing here waits three seconds for that
  files = createSftpConnector({ connectionOf: async () => connection as never, secondLookMs: 20 })
})
afterAll(() => server.stop())

const text = { type: 'string' }
const file = (more: JsonObject = {}): JsonObject => ({ type: 'string', format: 'file', ...more })
const list = (properties: JsonObject, required: string[] = []): JsonObject => ({ type: 'array', items: { type: 'object', properties, required } })
const callOf = (operation: JsonObject, input: JsonObject = {}, more: Partial<ToolCall> = {}): ToolCall => ({
  areaId: 'claims', connection: 'archive', operation, input, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 20_000, ...more,
})
const put = (more: JsonObject = {}, call: Partial<ToolCall> = {}, input: JsonObject = {}) =>
  callOf({ put: '${input.letter}', into: '2026', key_sent_as: 'none', ...more }, { letter: ID, ...input }, { ...given(), memory: memory(), attemptId: 'a-1', ...call })
const paths = () => server.files().map(({ path, size }) => [path.replace(`${BASE}/`, ''), size])

describe('a file on a server', () => {
  test('goes there with its own bytes, is listed, and comes back with the same digest', async () => {
    expect(files.opens!(put(), 'write')).toEqual([ID])
    const { output, placed, notes } = done(await files.write(put()))
    expect(server.files()).toEqual([{ path: `${BASE}/2026/Bild 1 – ü.png`, size: BYTES.length, sha256: sha256(BYTES) }])
    expect([output, notes]).toEqual([{ id: '2026/Bild 1 – ü.png', name: 'Bild 1 – ü.png', size: BYTES.length, folder: '2026', changed_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:]{8}Z$/), sha256: sha256(BYTES), is_new: true }, []])
    expect(placed).toEqual({ file: ID, folder: '2026', name: 'Bild 1 – ü.png', there: '2026/Bild 1 – ü.png', address: null, isNew: true })
    const whole = done(await files.read(callOf({ files_in: '2026', named: '*.png', limit: 10 }, {}, { outputSchema: list({ file: file(), id: text, sha256: text }, ['file']) })))
    expect(whole.output as unknown).toEqual([{ file: 'came-along:0', id: '2026/Bild 1 – ü.png', sha256: sha256(BYTES) }])
    const back = done(await files.read(callOf({ fetch: '${input.id}' }, { id: '2026/Bild 1 – ü.png' }, { outputSchema: file() })))
    expect([back.output as unknown, back.files![0]!.name, sha256(await bytesOfCame(back.files![0]!))]).toEqual(['came-along:0', 'Bild 1 – ü.png', sha256(BYTES)])
  })

  test.each([1, 32 * 1024, 32 * 1024 + 1, 3 * MB + 17])('of %d bytes arrives whole and comes back whole, also from a server that gives small parts', async (size) => {
    const bytes = bytesOf(size, 5)
    done(await files.write(put({ name: 'large.bin' }, given(sent(bytes, {}, 100_003)))))
    expect(server.files()[0]).toMatchObject({ size, sha256: sha256(bytes) })
    server.rules.readAtMost = 10_000
    const back = done(await files.read(callOf({ fetch: '2026/large.bin' }, {}, { outputSchema: file() })))
    expect(sha256(await bytesOfCame(back.files![0]!))).toBe(sha256(bytes))
  }, 20_000)

  test('nobody sees it before it is whole: it comes under a name with a point in front, and no list shows that one', async () => {
    done(await files.write(put()))
    const steps = server.steps.filter((step) => /^(OPEN|RENAME|REPLACE) /.test(step))
    expect(steps).toEqual([expect.stringMatching(/^OPEN \/home\/desk\/claims\/2026\/\.nexgile-[0-9a-f]{16}\.part$/), expect.stringMatching(/^RENAME .*\.part \/home\/desk\/claims\/2026\/Bild 1 – ü\.png$/)])
    server.put(`${BASE}/2026/.nexgile-0123456789abcdef.part`, 'half')
    expect(done(await files.read(callOf({ files_in: '2026', limit: 10 }, {}, { outputSchema: list({ name: text }) }))).output as unknown).toEqual([{ name: 'Bild 1 – ü.png' }])
  })

  test('stays below the folder of the settings, whatever a value or a link says', async () => {
    server.put(`${DEV_SFTP.home}/salaries/secret.txt`, 'x')
    server.put(`${BASE}/2026/a.txt`, 'a')
    server.link(`${BASE}/out`, '../salaries')
    server.link(`${BASE}/2026/link.txt`, '../../salaries/secret.txt')
    server.link(`${BASE}/this-year`, '2026')
    const fetched = (id: string) => files.read(callOf({ fetch: '${input.id}' }, { id }, { outputSchema: file() }))
    for (const id of ['../salaries/secret.txt', '2026/../../salaries/secret.txt', '..', '2026//a.txt', './a.txt', 'a\u0000b']) expect(await fetched(id)).toMatchObject({ kind: 'refused', code: 'bad_input' })
    expect(await fetched('out/secret.txt')).toMatchObject({ kind: 'refused', code: 'not_allowed', message: expect.stringContaining('a link that leads out') })
    expect(await files.write(put({ into: 'out' }))).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(await fetched('2026/link.txt')).toMatchObject({ kind: 'refused', code: 'not_found' })
    // a link that stays inside is a folder like any other
    expect((await fetched('this-year/a.txt')).kind).toBe('done')
    expect((await fetched('/2026/a.txt')).kind).toBe('done')
    expect(done(await files.read(callOf({ files_in: '2026', limit: 10 }, {}, { outputSchema: list({ name: text }) }))).output as unknown).toEqual([{ name: 'a.txt' }])
    expect(server.files().map(({ path }) => path)).toEqual([`${BASE}/2026/a.txt`, `${DEV_SFTP.home}/salaries/secret.txt`])
  })

  test('a folder that nobody has made is empty, one that the settings name wrongly is said, and a full list is read to its end', async () => {
    const look = (more: JsonObject = {}) => files.read(callOf({ files_in: 'many', limit: 2, ...more }, {}, { outputSchema: list({ name: text }) }))
    expect(done(await look()).output as unknown).toEqual([])
    for (let n = 100; n < 350; n++) server.put(`${BASE}/many/${n}.txt`, String(n))
    const { output, more } = done(await look())
    expect([output as unknown, more]).toEqual([[{ name: '100.txt' }, { name: '101.txt' }], true])
    expect(done(await look({ named: '349*' })).output as unknown).toEqual([{ name: '349.txt' }])
    connection.settings.folder = '/nothing'
    expect(await look()).toMatchObject({ kind: 'refused', code: 'not_found', message: expect.stringContaining('/nothing') })
    connection.settings.folder = '/'
    expect(done(await files.read(callOf({ files_in: 'home/desk/claims/many', limit: 1 }))).more).toBe(true)
  })
})

describe('a name that is there already', () => {
  const with_ = (length: number) => given(sent(BYTES.slice(0, length)))
  for (const replaces of [true, false]) {
    test(`refuse stops, rename gives a number, replace takes its place, and the same file is not sent twice${replaces ? '' : ', on a server without a step that replaces'}`, async () => {
      server.rules.replaces = replaces
      done(await files.write(put({ name: 'Letter.txt' }, with_(100))))
      expect(await named(files.write(put({ name: 'Letter.txt' }, with_(100))))).toEqual(['Letter.txt', false, [expect.stringContaining('It was not sent again.')]])
      expect(await files.write(put({ name: 'Letter.txt' }, with_(200)))).toMatchObject({ kind: 'refused', code: 'exists' })
      expect((await named(files.write(put({ name: 'Letter.txt', when_there: 'rename' }, with_(200)))))[0]).toBe('Letter (2).txt')
      expect((await named(files.write(put({ name: 'Letter.txt', when_there: 'rename' }, with_(200)))))[1]).toBe(false)
      expect(await named(files.write(put({ name: 'Letter.txt', when_there: 'replace' }, with_(300))))).toEqual(['Letter.txt', true, []])
      expect(paths()).toEqual([['2026/Letter (2).txt', 200], ['2026/Letter.txt', 300]])
      expect(await files.write(put({ when_there: 'both' }))).toMatchObject({ kind: 'refused', code: 'bad_operation' })
    })
  }
  test('small and capital letters are two names here, and signs that lead elsewhere become others', async () => {
    server.put(`${BASE}/2026/letter.txt`, 'small')
    done(await files.write(put({ name: 'Letter.txt' })))
    expect(paths().map(([path]) => path).toSorted()).toEqual(['2026/Letter.txt', '2026/letter.txt'])
    const [name, , notes] = await named(files.write(put({ name: '${input.title}', into: 'Claims/${input.supplier}' }, {}, { title: '../../etc/pass\u0007wd: "x".txt', supplier: 'Miller Ltd.' })))
    expect([name, notes.length]).toEqual(['.._.._etc_pass_wd: "x".txt', 1])
    expect(server.folders()).toContain(`${BASE}/Claims/Miller Ltd.`)
    expect(Buffer.byteLength((await named(files.write(put({ name: '${input.title}' }, {}, { title: `${'ü'.repeat(300)}.pdf` }))))[0] as string)).toBeLessThanOrEqual(255)
  })
  test('somebody is faster between the look and the name: it stops, or takes the next name', async () => {
    // the second look at the name comes right before it is given
    const real = server.fault
    real('RENAME', 'failure')
    server.put(`${BASE}/2026/other.txt`, 'x')
    const outcome = await files.write(put({ name: 'Letter.txt' }))
    expect(outcome).toMatchObject({ kind: 'refused', code: 'server_refused', message: expect.stringContaining('It does not say why.') })
    expect(paths()).toEqual([['2026/other.txt', 1]])
  })
})

describe('who is there, and who asks', () => {
  test('a server with another key gets nothing, not even the password', async () => {
    const other = `SHA256:${'A'.repeat(43)}`
    connection.settings.host_key = other
    const outcome = await files.write(put())
    expect(outcome).toMatchObject({ kind: 'not_sent', code: 'not_trusted', message: expect.stringContaining(server.hostKey) })
    expect([server.signIns, server.steps]).toEqual([0, []])
    connection.settings.next_host_key = server.hostKey
    expect((await files.write(put())).kind).toBe('done')
  })
  test('a password, a password in a conversation, a key and a locked key open it, and a wrong one says so', async () => {
    const look = () => files.read(callOf({ files_in: '/', limit: 5 }))
    expect((await look()).kind).toBe('done')
    server.rules.asksInConversation = true
    expect((await look()).kind).toBe('done')
    connection.secret = 'a-wrong-password'
    const refused = await look()
    expect(refused).toMatchObject({ kind: 'not_sent', code: 'sign_in_needed' })
    expect(JSON.stringify(refused)).not.toContain('a-wrong-password')
    connection.settings = { ...connection.settings, user: DEV_SFTP.robot.user, sign_in: 'key' }
    for (const secret of [server.robotKey, JSON.stringify({ private_key: server.robotKey })]) {
      connection.secret = secret
      expect((await look()).kind).toBe('done')
    }
    // the forms that other programs write
    for (const { privateKey } of [generateKeyPairSync('rsa', { modulusLength: 2048 }), generateKeyPairSync('ec', { namedCurve: 'P-256' })]) {
      connection.secret = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
      expect(await look()).toMatchObject({ kind: 'not_sent', code: 'sign_in_needed' })
      connection.secret = JSON.stringify({ private_key: privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'open' }), private_key_password: 'open' })
      expect(await look()).toMatchObject({ kind: 'not_sent', code: 'sign_in_needed' })
    }
    for (const secret of ['no key', '{"private_key":"x"}', '{"key":"x"}']) {
      connection.secret = secret
      expect(await look()).toMatchObject({ kind: 'not_sent', code: 'bad_connection' })
    }
  })
  test('while a new password is not known there yet, the one before goes on, and is tried first for a while', async () => {
    let used = 0
    connection = { ...connection, secret: 'the-new-one', old: { value: DEV_SFTP.clerk.password, until: null, used: () => void used++ } }
    for (let n = 0; n < 3; n++) expect((await files.read(callOf({ files_in: '/', limit: 5 }))).kind).toBe('done')
    expect([used, server.signIns]).toEqual([1, 3])
  })
  test('for a person it is refused, and only reading leaves everything as it is', async () => {
    expect(await files.read(callOf({ files_in: '/', limit: 5 }, {}, { forPerson: 'mia' }))).toMatchObject({ kind: 'not_sent', code: 'bad_connection' })
    delete connection.settings.may_write
    for (const call of [put(), callOf({ make_folder: 'x' }), callOf({ remove_file: 'x' })]) expect(await files.write(call)).toMatchObject({ kind: 'refused', code: 'read_only' })
    expect(server.steps.filter((step) => /^(OPEN|MKDIR|REMOVE)/.test(step))).toEqual([])
  })
  test('the settings say what they need', () => {
    expect(sftpSettingsProblem(connection.settings)).toBeNull()
    for (const [more, why] of [[{ host_key: undefined }, 'host_key'], [{ host_key: 'MD5:aa' }, 'ssh-keygen -l'], [{ host: 'sftp://x' }, 'without "sftp://"'], [{ folder: '../x' }, 'Leave out ".."'], [{ sign_in: 'agent' }, 'sign_in'], [{ port: 0 }, 'port'], [{ sudo: true }, 'sudo']] as Array<[JsonObject, string]>) {
      expect(sftpSettingsProblem({ ...connection.settings, ...more })).toContain(why)
    }
  })
})

describe('when it goes wrong', () => {
  test('the answer to the last step is lost: the look finds the file, and the next try does not send it again', async () => {
    server.fault('RENAME', 'lost_answer')
    const kept = memory()
    expect(await files.write(put({}, { memory: kept }))).toMatchObject({ kind: 'not_known', code: 'connection_lost' })
    expect(kept.written).toEqual([{ name: 'Bild 1 – ü.png', before: null, draft: expect.stringMatching(/^\.nexgile-/) }])
    const again = put({}, { memory: memory(kept.written[0]!) })
    expect(await files.findWrite!(again)).toMatchObject({ kind: 'found', times: 1, placed: { file: ID, folder: '2026', there: '2026/Bild 1 – ü.png', isNew: true } })
    const before = server.steps.length
    expect(await named(files.write(again))).toEqual(['Bild 1 – ü.png', true, []])
    expect(server.steps.slice(before).filter((step) => /^(RENAME|MKDIR)/.test(step))).toEqual([])
    expect(server.files()).toEqual([{ path: `${BASE}/2026/Bild 1 – ü.png`, size: BYTES.length, sha256: sha256(BYTES) }])
  })
  test('the line breaks while the bytes leave: it begins anew by itself, and nothing half stays there', async () => {
    const bytes = bytesOf(2 * MB, 1)
    server.fault('WRITE', 'broken', { after: 20 })
    done(await files.write(put({ name: 'large.bin' }, given(sent(bytes)))))
    expect(server.files().filter(({ path }) => path.endsWith('large.bin'))).toMatchObject([{ sha256: sha256(bytes) }])
    // the half one of the first try is gone, because the attempt has written down its name
    server.reset()
    server.folder(BASE)
    server.fault('WRITE', 'broken', { times: 3 })
    const kept = memory()
    expect(await files.write(put({}, { ...given(sent(bytes)), memory: kept }))).toMatchObject({ kind: 'not_sent', code: 'connection_lost' })
    expect(server.signIns).toBe(3)
    // each try takes away what the one before has left, and the next call what the last one has left
    expect(server.files().map(({ path }) => path)).toEqual([`${BASE}/2026/${String(kept.written.at(-1)!['draft'])}`])
    done(await files.write(put({}, { ...given(sent(bytes)), memory: memory(kept.written.at(-1)!) })))
    expect(paths()).toEqual([['2026/Bild 1 – ü.png', bytes.length]])
  }, 20_000)
  test('on a server without a step that replaces, the file before is there again after a break between the two steps', async () => {
    server.rules.replaces = false
    server.put(`${BASE}/2026/Letter.txt`, 'the one before')
    const kept = memory()
    const replacing = (known: JsonObject | null) => put({ name: 'Letter.txt', when_there: 'replace' }, { memory: known ? memory(known) : kept })
    server.fault('RENAME', 'lost_answer')
    expect((await files.write(replacing(null))).kind).toBe('not_known')
    expect(await files.findWrite!(replacing(kept.written[0]!))).toEqual({ kind: 'not_found' })
    expect(server.files().filter(({ path }) => path.endsWith('.old'))).toHaveLength(1)
    // the look of a colleague does not see it either
    expect(done(await files.read(callOf({ files_in: '2026', limit: 10 }, {}, { outputSchema: list({ name: text }) }))).output as unknown).toEqual([])
    server.fault('OPEN', 'no_right')
    expect((await files.write(replacing(kept.written[0]!))).kind).toBe('refused')
    expect([paths(), new TextDecoder().decode(server.read(`${BASE}/2026/Letter.txt`)!)]).toEqual([[['2026/Letter.txt', 14]], 'the one before'])
    expect(await named(files.write(replacing(kept.written[0]!)))).toEqual(['Letter.txt', true, []])
    expect(paths()).toEqual([['2026/Letter.txt', BYTES.length]])
  })
  test('a full disk, a folder without a right and a file that is lost here leave nothing behind', async () => {
    server.rules.free = 40_000
    expect(await files.write(put())).toMatchObject({ kind: 'refused', code: 'server_refused' })
    expect(server.files()).toEqual([])
    server.rules.free = Infinity
    server.fault('MKDIR', 'no_right')
    expect(await files.write(put({ into: 'closed' }))).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    const lost = given(sent(BYTES, { async *read() { yield BYTES.subarray(0, 50_000) } }))
    expect(await files.write(put({}, lost))).toMatchObject({ kind: 'not_sent', code: 'file_lost' })
    expect(server.files()).toEqual([])
  })
  test('a server that says nothing any more ends the call in time, and a closed port is said', async () => {
    server.fault('RENAME', 'silent')
    const begun = performance.now()
    expect(await files.write(put({}, { timeoutMs: 700 }))).toMatchObject({ kind: 'not_known', code: 'timeout' })
    server.fault('OPEN', 'silent')
    expect(await files.write(put({ name: 'b.txt' }, { timeoutMs: 700 }))).toMatchObject({ kind: 'not_sent', code: 'timeout' })
    expect(performance.now() - begun).toBeLessThan(3_000)
    connection.settings.port = await closedPort()
    expect(await files.write(put())).toMatchObject({ kind: 'not_sent', code: 'not_reachable' })
    connection.settings.port = server.port
    const stop = new AbortController()
    server.fault('OPEN', 'silent')
    setTimeout(() => stop.abort(), 200)
    expect(await files.write(put({ name: 'c.txt' }), stop.signal)).toMatchObject({ kind: 'not_sent', code: 'canceled' })
  })
  test('so many calls as the settings say are there at once, and every connection ends', async () => {
    connection.settings.at_once = 2
    let most = 0
    const watch = setInterval(() => { most = Math.max(most, server.open()) }, 1)
    const all = await Promise.all(Array.from({ length: 12 }, (_, n) => files.write(put({ name: `${n}.txt` }, given(sent(bytesOf(50_000, n)))))))
    clearInterval(watch)
    expect(all.map(({ kind }) => kind)).toEqual(Array(12).fill('done'))
    expect([server.files().length, server.signIns]).toEqual([12, 12])
    // one that says goodbye is still there for a moment
    expect(most).toBeLessThanOrEqual(4)
    await Bun.sleep(50)
    expect(server.open()).toBe(0)
  })
})

describe('folders, a file that goes, and the test of the connection', () => {
  test('a folder is made with those above it, and one file is taken away', async () => {
    const make = (folder: string) => files.write(callOf({ make_folder: folder, key_sent_as: 'none' }))
    expect(await files.findWrite!(callOf({ make_folder: 'a/b' }))).toEqual({ kind: 'not_found' })
    expect(done(await make('a/b')).output).toEqual({ id: 'a/b', name: 'b', folder: 'a', changed_at: expect.any(String), is_new: true })
    expect(done(await make('a/b')).output).toMatchObject({ is_new: false })
    server.fault('MKDIR', 'lost_answer')
    expect(await make('a/c')).toMatchObject({ kind: 'not_known' })
    expect(await files.findWrite!(callOf({ make_folder: 'a/c' }))).toMatchObject({ kind: 'found' })
    server.put(`${BASE}/a/b.txt`, 'b')
    const away = callOf({ remove_file: 'a/b.txt', key_sent_as: 'none' })
    expect(done(await files.write(away))).toMatchObject({ notes: [], takenAway: 'a/b.txt' })
    // somebody else has done that
    const again = done(await files.write(away))
    expect([again.notes, again.takenAway]).toEqual([['The file was not there any more.'], undefined])
    expect(await files.findWrite!(away)).toMatchObject({ kind: 'found', takenAway: 'a/b.txt' })
    expect(done(await files.write(callOf({ remove_file: 'a/b' }))).notes).toEqual(['The file was not there any more.'])
    expect(server.folders()).toContain(`${BASE}/a/b`)
    expect(await make('a/b.txt')).toMatchObject({ kind: 'done' })
  })
  test('the test says at which question it ends', async () => {
    const asked = { areaId: 'claims', connection: 'archive', forPerson: null }
    const states = async () => (await files.test(asked)).steps.map(({ question, state, code }) => `${question} ${state}${code === undefined ? '' : ` ${code}`}`)
    server.put(`${BASE}/a.txt`, 'a')
    expect(await files.test(asked)).toMatchObject({ ok: true, steps: [{ state: 'yes' }, { state: 'yes' }, { state: 'yes' }, { state: 'yes', message: 'The folder opens. It has one file.', count: 1 }, { state: 'not_tested' }] })
    connection.settings.folder = 'nothing'
    expect(await states()).toEqual(['reached yes', 'certificate yes', 'sign_in yes', 'can_read no not_found', 'no_write not_tested'])
    const right = connection.secret
    connection = { ...connection, secret: 'wrong', old: { value: right!, until: new Date(), used: () => {} } }
    const both = await files.test(asked)
    expect([both.old?.works, both.steps[2]!.message]).toEqual([true, expect.stringContaining('The one before still works')])
    connection = { ...connection, secret: null, old: null }
    expect(await states()).toEqual(['reached yes', 'certificate yes', 'sign_in no no_secret', 'can_read not_tested', 'no_write not_tested'])
    connection.settings.host_key = `SHA256:${'A'.repeat(43)}`
    expect(await states()).toEqual(['reached yes', 'certificate no not_trusted', 'sign_in not_tested', 'can_read not_tested', 'no_write not_tested'])
    connection.settings.port = await closedPort()
    expect((await states())[0]).toBe('reached no not_reachable')
  })
})
