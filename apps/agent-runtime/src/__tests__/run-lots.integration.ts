/** Runs that are drawn by lot for an audit (docs/agents/console.md#a-sample-by-lot), through HTTP: which ones, what proves it, who sees them, and the archive with their records. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { giveRole, planRunFile, takeRole, takeRunFile } from '@nexgile/agent-runtime/store'
import { deletePersonalData } from '@nexgile/agent-runtime/record'
import { unzipSync } from 'fflate'
import type { Program } from '../program.ts'
import { askedFile } from '../run-files-part.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { type Known, knownRuns, type MadeUpFilter, madeUpFilters, meantRows } from './found-runs.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

let t: TestInstallation
let program: Program
let known: Known[]
let auditor: TestCaller
let employee: TestCaller
const folder = mkdtempSync(join(tmpdir(), 'nexgile-lots-'))

beforeAll(async () => {
  t = await createInstallation(withFeatures('runs'))
  program = await t.start({ parts: ({ runFiles }) => [runFiles], runFileTimes: { rowsOfPart: 7, roundMs: 20 } })
  auditor = await addPerson(program, 'auditor', { finance: ['auditor'] })
  employee = await addPerson(program, 'employee', { finance: ['employee'] })
  known = await knownRuns(t, program, { person: employee.id })
}, 60_000)
afterAll(async () => {
  rmSync(folder, { recursive: true, force: true })
  await t?.drop()
})

const FILES = '/api/v1/areas/finance/run-files'
const asked = (caller: TestCaller, method: string, path = '', body?: unknown) => call(program, caller, method, `${FILES}${path}`, body)
const bytesOf = async (caller: TestCaller, path: string): Promise<{ status: number; headers: Headers; bytes: Uint8Array }> => {
  const answer = await fetch(`${program.url}${FILES}${path}`, { headers: caller.headers })
  return { status: answer.status, headers: answer.headers, bytes: new Uint8Array(await answer.arrayBuffer()) }
}
const letters = (bytes: Uint8Array): string => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
/** The file when it is ready. */
async function saved(caller: TestCaller, body: object): Promise<any> {
  const { status, body: file } = await asked(caller, 'POST', '', { columns: ['name'], ...body })
  expect([body, status, file.error?.message]).toEqual([body, 201, undefined])
  for (const last = Date.now() + 20_000; Date.now() < last; await Bun.sleep(5)) {
    const { body: now } = await asked(caller, 'GET', `/${file.id}`)
    if (now.state === 'done') return now
    expect(now.state).not.toBe('failed')
  }
  throw new Error('The file was not ready in time')
}
const idsOf = async (caller: TestCaller, file: string): Promise<string[]> => letters((await bytesOf(caller, `/${file}/content`)).bytes).split('\r\n').slice(1, -1).map((line) => line.split(',')[0]!)
const sha = (text: string): string => createHash('sha256').update(text).digest('hex')
/** Thought once more, with nothing of the Runtime. */
const byHand = (keys: readonly string[], word: string, count: number): string[] => keys.map((key) => [sha(`${word}:${key}`), key] as const).sort(([one], [other]) => (one < other ? -1 : 1)).slice(0, count).map(([, key]) => key)
const digestOf = (keys: readonly string[]): string => sha(keys.toSorted((one, other) => (one < other ? -1 : 1)).map((key) => `${key}\n`).join(''))
/** The test itself has put the runs of conversations into other cases after their events were written, and the check sees it. */
const isWhole = (id: string): boolean => known.find((run) => run.id === id)!.talk === null
const eventsOf = async (type: string, file: string): Promise<any[]> => Array.from(await t.owner`select actor_kind, actor_id, details::text as details from area_events where area_id = 'finance' and type = ${type} and details->>'file' = ${file} order by number`, (one: any) => ({ ...one, details: JSON.parse(one.details) }))

describe('which ones are drawn', () => {
  test('is worked out again by hand, for 90 filters, for runs, conversations and cases, by an auditor and by somebody who sees only their own', async () => {
    const filters = madeUpFilters(known, 77)
    let [some, all] = [0, 0]
    for (let index = 0; index < 90; index++) {
      const { query, means } = filters.next().value as MadeUpFilter
      const [who, seesAll] = index % 4 === 3 ? [employee, false] : [auditor, true]
      const [by, count, word] = [(['run', 'conversation', 'case'] as const)[index % 3]!, [1, 3, 9, 25, 500][index % 5]!, `Audit ${index}.x_y-z`]
      const keys = meantRows(means(seesAll), by).map(({ key }) => key)
      const about = { filter: query, rows: by, lot: { count, word } }
      const file = await saved(who, about)
      const meant = byHand(keys, word, count)
      expect({ about, filter: file.filter, lot: file.lot, rows: file.rows, isCut: file.isCut }).toEqual({ about, filter: query, lot: { count, word, of: keys.length, digest: digestOf(keys) }, rows: meant.length, isCut: false })
      expect({ about, ids: await idsOf(who, file.id) }).toEqual({ about, ids: meant })
      if (meant.length === keys.length) all++
      else some++
    }
    expect([some > 25, all > 25]).toEqual([true, true])
  }, 120_000)

  test('stays the same with the same word, whatever the order of the table and whoever asks, and is another one with another word', async () => {
    const other = await addPerson(program, 'second auditor', { finance: ['auditor'] })
    const filter = { to: new Date(Date.now() - 1000).toISOString() }
    const first = await saved(auditor, { filter, lot: { count: 12, word: '2026' } })
    const ids = await idsOf(auditor, first.id)
    for (const [who, more] of [[auditor, {}], [other, { sort: 'worked', order: 'asc' }], [other, { format: 'csv', columns: ['cost', 'state'] }]] as const) {
      const again = await saved(who, { filter, ...more, lot: { count: 12, word: '2026' } })
      expect([await idsOf(who, again.id), again.lot]).toEqual([ids, first.lot])
    }
    const larger = await saved(auditor, { filter, lot: { count: 20, word: '2026' } })
    expect((await idsOf(auditor, larger.id)).slice(0, 12)).toEqual(ids)
    expect(await idsOf(auditor, (await saved(auditor, { filter, lot: { count: 12, word: '2027' } })).id)).not.toEqual(ids)
  }, 30_000)

  test('falls on old and new runs alike', async () => {
    const keys = known.toSorted((one, other) => one.at.getTime() - other.at.getTime()).map(({ id }) => id)
    const places: number[] = []
    for (let word = 0; word < 40; word++) places.push(...(await idsOf(auditor, (await saved(auditor, { lot: { count: 10, word: String(word) } })).id)).map((id) => keys.indexOf(id)))
    const quarter = [0, 0, 0, 0]
    for (const place of places) quarter[Math.floor((place * 4) / keys.length)]!++
    // 400 of them, 100 in each quarter: five times the usual distance from that is 42
    for (const count of quarter) expect(Math.abs(count - 100)).toBeLessThan(43)
  }, 60_000)

  test('is nothing when the filter finds nothing, and the proof says so', async () => {
    const file = await saved(auditor, { filter: { tag: 'nobody has it' }, lot: { count: 25, word: 'x' } })
    expect([file.rows, file.lot]).toEqual([0, { count: 25, word: 'x', of: 0, digest: sha('') }])
    expect((await asked(auditor, 'GET', `/${file.id}/drawn`)).body).toEqual({ rows: [] })
    const names = Object.keys(unzipSync((await bytesOf(auditor, `/${file.id}/records`)).bytes))
    expect(names).toEqual(['README.txt', file.name, 'checks.csv', 'SHA256SUMS'])
  }, 30_000)

  test('has a word that nobody can guess when nobody names one', async () => {
    const files = [await saved(auditor, { lot: { count: 5 } }), await saved(auditor, { lot: { count: 5 } })]
    expect(files.map(({ lot }) => /^[0-9a-f]{16}$/.test(lot.word))).toEqual([true, true])
    expect(files[0].lot.word).not.toBe(files[1].lot.word)
  }, 30_000)

  test.each([
    ['none', { count: 0 }], ['501', { count: 501 }], ['half of one', { count: 2.5 }], ['no number of them', { word: 'x' }], ['an empty word', { count: 5, word: '' }], ['blanks', { count: 5, word: '   ' }], ['an accent', { count: 5, word: 'Prüfung' }],
    ['a sign that a shell reads', { count: 5, word: 'x$(id)' }], ['a quote', { count: 5, word: 'x"y' }], ['61 letters', { count: 5, word: 'x'.repeat(61) }], ['two lines', { count: 5, word: 'a\nb' }], ['something else', { count: 5, word: 'x', seed: 1 }],
  ])('is not drawn with %s', async (_, lot) => {
    expect((await asked(auditor, 'POST', '', { columns: ['name'], lot })).status).toBe(400)
  })
})

describe('the record of the area', () => {
  test('has each draw, with the word, out of how many and the digest of all of them: whoever draws until the right ones come is seen', async () => {
    const files = [await saved(auditor, { lot: { count: 3, word: 'one' } }), await saved(auditor, { lot: { count: 3, word: 'two' } })]
    for (const [index, { id, lot }] of files.entries()) {
      const word = ['one', 'two'][index]!
      expect(await eventsOf('runs.saved', id)).toEqual([{ actor_kind: 'person', actor_id: auditor.id, details: { file: id, rows: 'run', columns: ['name'], format: 'csv', filter: [], lot: { count: 3, word } } }])
      expect(await eventsOf('runs.drawn', id)).toEqual([{ actor_kind: 'person', actor_id: auditor.id, details: { file: id, rows: 'run', drawn: 3, lot } }])
      expect(lot).toEqual({ count: 3, word, of: known.length, digest: digestOf(known.map((run) => run.id)) })
    }
    const plain = await saved(auditor, {})
    expect([plain.lot, await eventsOf('runs.drawn', plain.id)]).toEqual([null, []])
  }, 30_000)

  test('a program from before, which knows nothing of lots, cannot put every run into such a file', async () => {
    const { store, clock, runFiles } = program.runtime
    // the program of this test draws at once, so the file waits in an area in which nobody works
    const owner = { kind: 'person', id: auditor.id } as const
    const ready = await saved(auditor, { lot: { count: 3, word: 'old' } })
    const { asked: body } = (await runFiles.get('finance', owner, ready.id))!
    await t.owner`update run_files set state = 'working', program = 'old', takes = 7, rows = null, lot = '{"count":3,"word":"old"}', parts = 0, written = 0, taken_until = now() + interval '1 hour', ended_at = null, ends_at = null where id = ${ready.id}::text::uuid`
    await t.owner`delete from run_file_parts where file_id = ${ready.id}::text::uuid`
    await expect((async () => await t.owner`update run_files set rows = 120, is_cut = false where id = ${ready.id}::text::uuid`)()).rejects.toThrow('run_files_lot_is_drawn')
    // and who knows them draws the same once more
    const plan = await store.inArea('finance', (tx) => planRunFile(tx, { id: ready.id, program: 'old', takes: 7 }, askedFile(body).rows, { most: 100, perPart: 2 }), 'test')
    expect(plan).toEqual({ rows: 3, isCut: false, lot: ready.lot })
    expect(await store.inArea('finance', (tx) => takeRunFile(tx, { program: 'x', now: clock.now(), until: clock.now() }), 'test')).toBeNull()
    await runFiles.delete('finance', owner, ready.id)
  }, 30_000)
})

describe('what was drawn', () => {
  test('is shown in the order of the lots, with the number of each lot, all runs of a case, and what the table says of it', async () => {
    for (const by of ['run', 'conversation', 'case'] as const) {
      const file = await saved(auditor, { rows: by, lot: { count: 8, word: 'show' } })
      const { status, body } = await asked(auditor, 'GET', `/${file.id}/drawn`)
      const meant = new Map(meantRows(known, by).map((row) => [row.key, row]))
      expect(status).toBe(200)
      expect(body.rows.map(({ id }: any) => id)).toEqual(byHand([...meant.keys()], 'show', 8))
      for (const { id, number, runs, row } of body.rows) {
        expect([number, runs]).toEqual([sha(`show:${id}`), meant.get(id)!.runs.map((run) => run.id).toReversed()])
        expect([row.id, row.runs, row.run.id]).toEqual([id, meant.get(id)!.runs.length, meant.get(id)!.runs[0]!.id])
      }
    }
  }, 30_000)

  test('opens for nobody else, also not for another auditor or a key', async () => {
    const file = await saved(auditor, { lot: { count: 2, word: 'mine' } })
    for (const other of [await addPerson(program, 'third auditor', { finance: ['auditor', 'administrator'] }), await addKey(program, 'finance', 'auditor'), employee]) {
      for (const path of ['', '/drawn', '/records', '/content']) expect([path, (await asked(other, 'GET', `/${file.id}${path}`)).status]).toEqual([path, 404])
    }
  }, 30_000)

  test('holds only what somebody sees, and closes when they see less', async () => {
    const own = known.filter(({ isOwn }) => isOwn).map(({ id }) => id)
    const file = await saved(employee, { lot: { count: 500, word: 'own' } })
    expect([file.lot.of, file.lot.digest, (await idsOf(employee, file.id)).toSorted()]).toEqual([own.length, digestOf(own), own.toSorted()])
    const records = unzipSync((await bytesOf(employee, `/${file.id}/records`)).bytes)
    // they see what is in their own cases as the page of a run shows it, and the file says what is left out
    for (const id of own) {
      const { status, bytes } = await (async () => {
        const answer = await fetch(`${program.url}/api/v1/areas/finance/runs/${id}/export`, { headers: employee.headers })
        return { status: answer.status, bytes: new Uint8Array(await answer.arrayBuffer()) }
      })()
      expect(status).toBe(200)
      const name = Object.keys(records).find((one) => one.includes(id))!
      expect(JSON.parse(letters(records[name]!)).record).toEqual(JSON.parse(letters(bytes)).record)
    }
    const person = await addPerson(program, 'who moves on', { finance: ['operator'] })
    const theirs = await saved(person, { lot: { count: 2, word: 'x' } })
    await program.runtime.store.inArea('finance', async (tx) => {
      await giveRole(tx, { personId: person.id, role: 'employee', by: 'test', at: program.runtime.clock.now() })
      await takeRole(tx, { personId: person.id, role: 'operator' })
    })
    for (const path of ['/drawn', '/records', '/content']) {
      const { status, body } = await asked(person, 'GET', `/${theirs.id}${path}`)
      expect([path, status, body.error.reason]).toEqual([path, 403, 'rights_changed'])
    }
  }, 60_000)

  test('is there for 30 days, and twenty lists that somebody saves after it do not push it out', async () => {
    const person = await addPerson(program, 'who saves a lot', { finance: ['auditor'] })
    const file = await saved(person, { lot: { count: 2, word: 'long' } })
    expect(Math.round((new Date(file.endsAt).getTime() - Date.now()) / 3_600_000)).toBe(30 * 24)
    for (let n = 0; n < 21; n++) await saved(person, { filter: { state: 'overdue' } })
    const { files } = (await asked(person, 'GET')).body
    expect([files.length, files.at(-1).id, files.filter(({ lot }: any) => lot).length]).toEqual([21, file.id, 1])
    for (let n = 0; n < 21; n++) await saved(person, { filter: { state: 'overdue' }, lot: { count: 1, word: String(n) } })
    const later = (await asked(person, 'GET')).body.files
    expect([later.filter(({ lot }: any) => lot).length, later.filter(({ lot }: any) => !lot).length, later.some(({ id }: any) => id === file.id)]).toEqual([20, 20, false])
  }, 60_000)

  test('is not shown of a list that has all rows, nor before it is ready', async () => {
    const file = await saved(auditor, {})
    for (const path of ['/drawn', '/records']) {
      const { status, body } = await asked(auditor, 'GET', `/${file.id}${path}`)
      expect([path, status, body.error.reason]).toEqual([path, 409, 'not_drawn'])
    }
    await t.owner`update run_files set state = 'working', program = 'gone', taken_until = now() + interval '1 hour', ended_at = null, ends_at = null where id = ${file.id}::text::uuid`
    expect((await asked(auditor, 'GET', `/${file.id}/drawn`)).body.error.reason).toBe('not_ready')
    await asked(auditor, 'DELETE', `/${file.id}`)
  }, 30_000)
})

describe('the archive for the auditor', () => {
  /** In a folder of its own, as somebody unpacks it. */
  function unpacked(bytes: Uint8Array, name: string): { at: string; files: Record<string, string> } {
    const at = join(folder, name)
    const files: Record<string, string> = {}
    for (const [path, content] of Object.entries(unzipSync(bytes))) {
      expect(path).toMatch(/^(?:runs\/)?[\w.-]+$/)
      mkdirSync(dirname(join(at, path)), { recursive: true })
      writeFileSync(join(at, path), content)
      files[path] = letters(content)
    }
    return { at, files }
  }
  const shell = (at: string, command: string): { code: number; out: string } => {
    const { exitCode, stdout, stderr } = Bun.spawnSync(['bash', '-c', command], { cwd: at })
    return { code: exitCode, out: stdout.toString() + stderr.toString() }
  }

  test('has the whole record of each run with its check, and its own words draw the same again with the tools of any computer', async () => {
    const file = await saved(auditor, { lot: { count: 6, word: 'Audit 2026' } })
    const { status, headers, bytes } = await bytesOf(auditor, `/${file.id}/records`)
    expect([status, headers.get('content-type'), headers.get('content-disposition')]).toEqual([200, 'application/zip', `attachment; filename="${file.name.replace('.csv', '-records.zip')}"`])
    const { at, files } = unpacked(bytes, 'en')
    const ids = await idsOf(auditor, file.id)
    expect(Object.keys(files)).toEqual(['README.txt', file.name, ...ids.map((id, index) => `runs/${index + 1}-run-${id}.json`), 'checks.csv', 'SHA256SUMS'])
    const sums = shell(at, 'sha256sum --check SHA256SUMS')
    expect([sums.code, sums.out.split('\n').filter((line) => line.endsWith(': OK')).length]).toEqual([0, Object.keys(files).length - 1])
    for (const [index, id] of ids.entries()) {
      const one = JSON.parse(files[`runs/${index + 1}-run-${id}.json`]!)
      expect([one.format, one.run.id, one.check.problem?.code ?? null, one.record.length > 0]).toEqual(['nexgile.run-record/v1', id, isWhole(id) ? null : 'changed', true])
      const answer: any = await (await fetch(`${program.url}/api/v1/areas/finance/runs/${id}/export`, { headers: auditor.headers })).json()
      expect(one.record).toEqual(answer.record)
    }
    const checks = files['checks.csv']!.slice(1).split('\r\n').slice(1, -1)
    expect(checks).toHaveLength(6)
    for (const [index, line] of checks.entries()) expect([line.startsWith(`${index + 1},${sha(`Audit 2026:${ids[index]}`)},${ids[index]},`), line.includes('As it was written')]).toEqual([true, isWhole(ids[index]!)])
    // what the page says, done by somebody who has only the list of all of them
    const readme = files['README.txt']!
    expect(readme).toContain(`6 of ${known.length} runs, drawn by lot`)
    expect(readme).toContain(`SHA-256 of the numbers of all ${known.length}: ${file.lot.digest}`)
    writeFileSync(join(at, 'runs.jsonl'), (await bytesOf(auditor, `/${(await saved(auditor, { format: 'jsonl' })).id}/content`)).bytes)
    const [take, digest, draw] = readme.split('\r\n').filter((line) => line.startsWith('  ')).map((line) => line.trim())
    expect(shell(at, take!)).toEqual({ code: 0, out: '' })
    expect(shell(at, digest!)).toEqual({ code: 0, out: `${file.lot.digest}  -\n` })
    expect(shell(at, draw!)).toEqual({ code: 0, out: ids.map((id) => `${sha(`Audit 2026:${id}`)} ${id}\n`).join('') })
  }, 60_000)

  test('speaks German, with the signs of a German spreadsheet, and the same proof', async () => {
    const file = await saved(auditor, { filter: { last: '30d' }, rows: 'case', lot: { count: 11, word: 'Jahr 2026' } })
    const { files } = unpacked((await bytesOf(auditor, `/${file.id}/records?language=de&separator=semicolon`)).bytes, 'de')
    expect(files['README.txt']).toContain('Aus allem, was dieser Filter damals fand: {"last":"30d"}. Seine Tage sind die der Zeitzone Europe/Berlin')
    expect(files['README.txt']).toContain(`11 von ${file.lot.of} Fällen, durch das Los gezogen`)
    expect(files['checks.csv']!.startsWith('\ufeffPlatz;Zahl des Loses;Lauf;Fall;')).toBe(true)
    // each run of a case stands behind its place
    const { rows } = (await asked(auditor, 'GET', `/${file.id}/drawn`)).body
    expect(Object.keys(files).filter((name) => name.startsWith('runs/'))).toEqual(rows.flatMap(({ runs }: any, index: number) => runs.map((run: string) => `runs/${String(index + 1).padStart(2, '0')}-run-${run}.json`)))
    for (const wrong of ['?language=fr', '?separator=tab']) expect((await asked(auditor, 'GET', `/${file.id}/records${wrong}`)).status).toBe(400)
  }, 60_000)

  test('names the run whose record somebody has changed, and the others are fine', async () => {
    const file = await saved(auditor, { lot: { count: 15, word: 'changed' } })
    const ids = await idsOf(auditor, file.id)
    // the ids are others each time, and so is who is drawn
    const place = ids.findIndex(isWhole)
    await t.owner.unsafe('alter table run_events disable trigger all')
    try {
      const [{ at }] = await t.owner`select at from run_events where area_id = 'finance' and run_id = ${ids[place]} order by number limit 1`
      await t.owner`update run_events set at = at + interval '1 minute' where area_id = 'finance' and run_id = ${ids[place]} and number = 1`
      const lines = letters(unzipSync((await bytesOf(auditor, `/${file.id}/records`)).bytes)['checks.csv']!).split('\r\n').slice(1, -1)
      expect(lines.map((line) => line.includes('As it was written'))).toEqual(ids.map((id, index) => index !== place && isWhole(id)))
      expect(lines[place]).toContain('event 1: it was changed')
      await t.owner`update run_events set at = ${at} where area_id = 'finance' and run_id = ${ids[place]} and number = 1`
    } finally {
      await t.owner.unsafe('alter table run_events enable trigger all')
    }
  }, 30_000)

  test('is gone with the data of a case that was drawn, and the same word draws again', async () => {
    const filter = { state: 'done' }
    const file = await saved(auditor, { filter, lot: { count: 5, word: 'gone' } })
    const ids = await idsOf(auditor, file.id)
    const { caseId } = known.find(({ id }) => id === ids[1])!
    const { store, clock, settings } = program.runtime
    await deletePersonalData({ store, clock, keys: settings.encryptionKeys }, 'finance', caseId, { actor: { kind: 'person', id: auditor.id }, reason: 'They asked for it' })
    for (const path of ['', '/drawn', '/records']) expect((await asked(auditor, 'GET', `/${file.id}${path}`)).status).toBe(404)
    const again = await saved(auditor, { filter, lot: { count: 5, word: 'gone' } })
    // the run is still there, without the data of the person
    expect([await idsOf(auditor, again.id), again.lot]).toEqual([ids, file.lot])
  }, 30_000)
})
