/** A file that somebody still writes (END-5, #2215): it is not fetched as a whole one, and a list says nothing of it or says so. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DEV_SFTP, type FakeSftp, startFakeSftp } from '../../../../../../infra/dev/fake-sftp.ts'
import type { JsonObject, ToolCall, ToolConnector } from '../../../contracts/index.ts'
import { bytesOfCame } from '../../../testing/came-along.ts'
import { bytesOf, done, given, ID, memory, sent, sha256 } from '../../file-places/__tests__/things.ts'
import { createSftpConnector, sftpSettingsProblem } from '../index.ts'

const BASE = `${DEV_SFTP.home}/bank`
const PAYMENTS = Array.from({ length: 1_000 }, (_, at) => `P-${at};${at}.00;EUR\n`).join('')
const HALF = PAYMENTS.length / 2
const LONG_AGO = new Date(Date.now() - 3 * 3_600_000)
let server: FakeSftp
let settings: JsonObject
let files: ToolConnector
/** The time of the Runtime, when a test sets it. */
let clock: Date | null
beforeAll(async () => void (server = await startFakeSftp({ port: 0 })))
beforeEach(() => {
  server.reset()
  server.folder(BASE)
  clock = null
  settings = { host: '127.0.0.1', port: server.port, user: DEV_SFTP.clerk.user, host_key: server.hostKey, folder: 'bank', may_write: true }
  files = createSftpConnector({ connectionOf: async () => ({ settings, secret: DEV_SFTP.clerk.password }), secondLookMs: 20, now: () => clock ?? new Date() })
})
afterAll(() => server.stop())

const text = { type: 'string' }
const file = { type: 'string', format: 'file', max_bytes: 50_000_000 }
const list = (properties: JsonObject): JsonObject => ({ type: 'array', items: { type: 'object', properties, required: Object.keys(properties) } })
const callOf = (operation: JsonObject, outputSchema: JsonObject | null, more: Partial<ToolCall> = {}): ToolCall => ({
  areaId: 'claims', connection: 'bank', operation, input: {}, outputSchema, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 20_000, ...more,
})
const fetched = (name: string, more: JsonObject = {}) => files.read(callOf({ fetch: name }, { type: 'object', properties: { file, ...more }, required: ['file'] }))
const listed = (properties: JsonObject, more: JsonObject = {}) => files.read(callOf({ files_in: '/', limit: 10, ...more }, list(properties)))
const NAMES = { name: text }
const MARKED = { name: text, whole: { type: 'boolean' } }
const WITH_BYTES = { name: text, file }
/** The names in a list, with what it says beside them. */
const namesOf = async (outcome: ReturnType<typeof listed>) => {
  const { output, notes } = done(await outcome)
  return [(output as unknown as Array<{ name: string; whole?: boolean }>).map(({ name, whole }) => (whole === undefined ? name : `${name} ${whole}`)).toSorted(), notes]
}
/** Right before the server does this step for the `nth` time. */
const before = (step: string, nth: number, work: () => void): void => {
  let count = 0
  server.onStep = (one) => void (one === step && ++count === nth && work())
}
/** A file grows between the two looks of a fetch, or between a list and the second look at it. */
const growsInFetch = (name: string, work: () => void) => before(`STAT ${BASE}/${name}`, 2, work)
const growsInList = (name: string, work: () => void) => before(`STAT ${BASE}/${name}`, 1, work)

describe('without anything agreed, it looks twice', () => {
  test('a file that grows is not taken, and the case is told to ask again. When it is whole, all of it comes', async () => {
    const writer = server.writes(`${BASE}/payments.csv`, PAYMENTS)
    writer.more(HALF)
    growsInFetch('payments.csv', () => writer.more(100))
    expect(await fetched('payments.csv')).toMatchObject({ kind: 'refused', code: 'still_at_work', message: expect.stringMatching(/^"payments\.csv" is still being written\. It had [\d,]+ bytes, and a moment later [\d,]+\.$/) })
    writer.more()
    const { files: came, output } = done(await fetched('payments.csv', { whole: { type: 'boolean' }, size: { type: 'integer' } }))
    expect([output as unknown, sha256(await bytesOfCame(came![0]!))]).toEqual([{ file: 'came-along:0', whole: true, size: PAYMENTS.length }, sha256(new TextEncoder().encode(PAYMENTS))])
  })

  test('one that was changed long ago is not looked at twice, and a list without its files never is', async () => {
    server.put(`${BASE}/old.csv`, 'old', LONG_AGO)
    done(await fetched('old.csv'))
    // before its bytes, and after them
    expect(server.steps.filter((step) => step === `STAT ${BASE}/old.csv`)).toHaveLength(2)
    server.put(`${BASE}/new.csv`, 'new')
    server.steps.length = 0
    expect(await namesOf(listed(NAMES))).toEqual([['new.csv', 'old.csv'], []])
    expect(server.steps.filter((step) => step.startsWith('STAT')).filter((step) => step.endsWith('.csv'))).toEqual([])
  })

  test('one that grows only after both looks, while its bytes come, is not taken either', async () => {
    const bytes = bytesOf(3_000_000, 7)
    const writer = server.writes(`${BASE}/large.bin`, bytes)
    writer.more(2_000_000)
    before(`OPEN ${BASE}/large.bin`, 1, () => writer.more(1_000))
    expect(await fetched('large.bin')).toMatchObject({ kind: 'refused', code: 'still_at_work' })
    writer.more()
    expect(sha256(await bytesOfCame(done(await fetched('large.bin')).files![0]!))).toBe(sha256(bytes))
  })

  test('one that was begun a moment ago and has no byte is waited for, and one that stays empty is said to be empty', async () => {
    server.put(`${BASE}/begun.csv`, '')
    expect(await fetched('begun.csv')).toMatchObject({ kind: 'refused', code: 'still_at_work', message: '"begun.csv" is still empty.' })
    server.put(`${BASE}/begun.csv`, '', LONG_AGO)
    expect(await fetched('begun.csv')).toMatchObject({ kind: 'refused', code: 'empty_file' })
  })

  test('one that is taken away or gets another name between the looks is no failure: the next look says what is there', async () => {
    const writer = server.writes(`${BASE}/payments.csv`, PAYMENTS, { as: 'payments.csv.new' })
    writer.more(HALF)
    growsInFetch('payments.csv.new', () => writer.more())
    expect(await fetched('payments.csv.new')).toMatchObject({ code: 'still_at_work', message: expect.stringContaining('got another name') })
    expect(await fetched('payments.csv.new')).toMatchObject({ kind: 'refused', code: 'not_found' })
    done(await fetched('payments.csv'))
  })

  test('a clock over there that goes ahead makes every file new: it is looked at twice and then taken', async () => {
    server.put(`${BASE}/ahead.csv`, 'x', new Date(Date.now() + 5 * 3_600_000))
    done(await fetched('ahead.csv'))
    expect(server.steps.filter((step) => step === `STAT ${BASE}/ahead.csv`)).toHaveLength(3)
  })
})

describe('in a list', () => {
  test('with the files themselves, one that grows is left out with a note, and the others come', async () => {
    server.put(`${BASE}/a.csv`, 'a')
    server.put(`${BASE}/b.csv`, 'b', LONG_AGO)
    const writer = server.writes(`${BASE}/payments.csv`, PAYMENTS)
    writer.more(HALF)
    growsInList('payments.csv', () => writer.more(7))
    const first = done(await listed(WITH_BYTES))
    expect([(first.output as JsonObject[]).map(({ name }) => name).toSorted() as unknown, first.files!.length, first.notes]).toEqual([['a.csv', 'b.csv'], 2, [expect.stringMatching(/^Left out: "payments\.csv" is still being written\./)]])
    writer.more()
    expect(await namesOf(listed(WITH_BYTES))).toEqual([['a.csv', 'b.csv', 'payments.csv'], []])
  })

  test('that asks whether they are whole, it stands there and is marked', async () => {
    server.put(`${BASE}/a.csv`, 'a')
    const writer = server.writes(`${BASE}/payments.csv`, PAYMENTS)
    writer.more(HALF)
    growsInList('payments.csv', () => writer.more(7))
    expect(await namesOf(listed(MARKED))).toEqual([['a.csv true', 'payments.csv false'], []])
    writer.more()
    expect(await namesOf(listed(MARKED))).toEqual([['a.csv true', 'payments.csv true'], []])
  })

  test('one that somebody has left empty holds up none of the others', async () => {
    server.put(`${BASE}/a.csv`, 'a')
    server.put(`${BASE}/empty.csv`, '', LONG_AGO)
    expect(await namesOf(listed(WITH_BYTES))).toEqual([['a.csv'], [expect.stringMatching(/^Left out: The file "empty\.csv" of .* is empty\.$/)]])
  })

  test('many that are left out are not all named', async () => {
    for (let n = 0; n < 9; n++) server.put(`${BASE}/${n}.csv.part`, 'half')
    const [names, notes] = await namesOf(listed(NAMES))
    expect([names, notes!.length, notes!.at(-1)]).toEqual([[], 6, 'Left out: 4 more, which are not whole yet or empty.'])
  })
})

describe('what the two sides have agreed', () => {
  test('endings of files that are not whole: the usual ones without a setting, others with one, and none with an empty list', async () => {
    for (const name of ['a.csv', 'b.csv.filepart', 'c.csv.PART', 'd.partial', 'e.tmp', 'f.csv.writing', '.part']) server.put(`${BASE}/${name}`, 'x', LONG_AGO)
    expect((await namesOf(listed(NAMES)))[0]).toEqual(['.part', 'a.csv', 'f.csv.writing'])
    expect(await fetched('b.csv.filepart')).toMatchObject({ code: 'still_at_work', message: '"b.csv.filepart" is not whole yet. Its ending ".filepart" says so.' })
    settings.unfinished = ['.writing']
    expect((await namesOf(listed(NAMES)))[0]).toEqual(['.part', 'a.csv', 'b.csv.filepart', 'c.csv.PART', 'd.partial', 'e.tmp'])
    settings.unfinished = []
    expect((await namesOf(listed(NAMES)))[0]).toHaveLength(7)
  })

  test.each([['{name}.ok', 'payments.csv.ok'], ['{stem}.ok', 'payments.ok'], ['done-{name}', 'done-payments.csv']])('a second file %s: the first one is there when it is there, and it is in no list itself', async (pattern, sign) => {
    settings.done_sign = pattern
    const writer = server.writes(`${BASE}/payments.csv`, PAYMENTS, { sign })
    writer.more(HALF)
    expect(await fetched('payments.csv')).toMatchObject({ code: 'still_at_work', message: `"payments.csv" is not whole yet. "${sign}", which says that it is, is not there.` })
    expect(await namesOf(listed(NAMES))).toEqual([[], [expect.stringContaining('is not there.')]])
    expect(await namesOf(listed(MARKED))).toEqual([['payments.csv false'], []])
    writer.more()
    expect(await namesOf(listed(WITH_BYTES))).toEqual([['payments.csv'], []])
    done(await fetched('payments.csv'))
    // whoever takes the file away takes its sign away first, so that it says nothing of the next file with this name
    server.steps.length = 0
    const gone = done(await files.write(callOf({ remove_file: 'payments.csv' }, null, { attemptId: 'a-1' })))
    expect([gone.notes, gone.takenAway, server.files()]).toEqual([[`"${sign}", which said that the file is whole, was taken away with it.`], 'payments.csv', []])
    expect(server.steps.filter((step) => step.startsWith('REMOVE'))).toEqual([`REMOVE ${BASE}/${sign}`, `REMOVE ${BASE}/payments.csv`])
  })

  test('a sign that is left from an earlier file is older than the new one, and says nothing of it', async () => {
    settings.done_sign = '{name}.ok'
    server.put(`${BASE}/payments.csv.ok`, '', new Date(Date.now() - 60_000))
    server.put(`${BASE}/payments.csv`, 'new')
    expect(await fetched('payments.csv')).toMatchObject({ code: 'still_at_work', message: expect.stringContaining('is older than the file itself.') })
    server.put(`${BASE}/payments.csv.ok`, '')
    done(await fetched('payments.csv'))
  })

  test('one sign for two files stays until the second one goes', async () => {
    settings.done_sign = '{stem}.ok'
    for (const name of ['payments.csv', 'payments.pdf', 'payments.ok']) server.put(`${BASE}/${name}`, 'x')
    const remove = async (name: string) => done(await files.write(callOf({ remove_file: name }, null, { attemptId: 'a-1' }))).notes.length
    expect([await remove('payments.csv'), server.files().map(({ path }) => path.slice(BASE.length + 1))]).toEqual([0, ['payments.ok', 'payments.pdf']])
    expect([await remove('payments.pdf'), server.files()]).toEqual([1, []])
  })

  test('so many seconds without a change', async () => {
    settings.quiet_seconds = 120
    const at = new Date('2027-01-04T08:00:00Z')
    server.put(`${BASE}/payments.csv`, 'x', at)
    clock = new Date(at.getTime() + 119_000)
    expect(await fetched('payments.csv')).toMatchObject({ code: 'still_at_work', message: '"payments.csv" may not be whole yet. It was changed at 2027-01-04T08:00:00Z, and the settings of the connection wait until nobody has changed it for 120 seconds.' })
    expect((await namesOf(listed(MARKED)))[0]).toEqual(['payments.csv false'])
    clock = new Date(at.getTime() + 120_000)
    done(await fetched('payments.csv'))
  })

  test('settings that say nothing are refused', () => {
    const problem = (more: JsonObject) => sftpSettingsProblem({ ...settings, ...more })
    expect(problem({ done_sign: '{stem}_{name}' })).not.toBeNull()
    for (const sign of ['{name}', '{stem}', 'ready', 'ok/{name}', '{other}.ok', '']) expect([sign, problem({ done_sign: sign })]).toEqual([sign, expect.any(String)])
    for (const ending of ['part', '.', './x', '']) expect([ending, problem({ unfinished: [ending] })]).toEqual([ending, expect.any(String)])
    for (const seconds of [0, 4, 86_401, 1.5]) expect([seconds, problem({ quiet_seconds: seconds })]).toEqual([seconds, expect.any(String)])
    expect(problem({ done_sign: '{name}.ok', unfinished: ['.part'], quiet_seconds: 60 })).toBeNull()
  })
})

describe('a file of ours, where the others wait for a sign', () => {
  const put = (more: Partial<ToolCall> = {}) => callOf({ put: '${input.letter}', into: '/', name: 'report.csv', when_there: 'replace', key_sent_as: 'none' }, null, { input: { letter: ID }, ...given(sent(bytesOf(2_000, 3))), memory: memory(), attemptId: 'a-1', ...more })
  const names = () => server.files().map(({ path, size }) => [path.slice(BASE.length + 1), size])

  test('gets its sign behind it, once, and a list of ours shows it', async () => {
    settings.done_sign = '{name}.ok'
    done(await files.write(put()))
    expect(names()).toEqual([['report.csv', 2_000], ['report.csv.ok', 0]])
    const steps = server.steps.filter((step) => /^(OPEN|RENAME|REPLACE) /.test(step)).map((step) => step.replace(/\.nexgile-[0-9a-f]{16}/, 'ours'))
    expect(steps).toEqual([`OPEN ${BASE}/ours.part`, `RENAME ${BASE}/ours.part ${BASE}/report.csv`, `OPEN ${BASE}/report.csv.ok`])
    expect((await namesOf(listed(NAMES)))[0]).toEqual(['report.csv'])
    server.steps.length = 0
    done(await files.write(put()))
    expect(server.steps.filter((step) => step.startsWith('OPEN') && step.endsWith('.ok'))).toEqual([])
  })

  test('a break between the file and its sign: the work is not over, and the next try puts only the sign there', async () => {
    settings.done_sign = '{name}.ok'
    // the first file that is opened is ours, and the second one its sign
    server.fault('OPEN', 'broken', { after: 1 })
    const kept = memory()
    expect((await files.write(put({ memory: kept }))).kind).toBe('not_known')
    expect(names()).toEqual([['report.csv', 2_000]])
    const again = put({ memory: memory(kept.written[0]) })
    expect(await files.findWrite!(again)).toMatchObject({ kind: 'not_found' })
    expect(done(await files.write(again)).placed).toMatchObject({ name: 'report.csv', isNew: true })
    expect(names()).toEqual([['report.csv', 2_000], ['report.csv.ok', 0]])
    expect(await files.findWrite!(again)).toMatchObject({ kind: 'found' })
  })

  test('without such a setting nothing else is put there', async () => {
    done(await files.write(put()))
    expect(names()).toEqual([['report.csv', 2_000]])
  })
})
