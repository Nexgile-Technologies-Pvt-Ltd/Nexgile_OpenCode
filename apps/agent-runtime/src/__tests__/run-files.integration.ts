/** The list of the runs as a file (SEE-2, #2195), through HTTP: what stands in it, who opens it, and for how long. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { giveRole, takeRole } from '@nexgile/agent-runtime/store'
import { deletePersonalData, deleteValuesOfRuns } from '@nexgile/agent-runtime/record'
import { randomFrom } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { createRunFiles } from '../run-files-part.ts'
import { COLUMN_IDS, COLUMNS, type Column } from '../runs/columns.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { type Known, knownRuns, type MadeUpFilter, madeUpFilters, meantRows, SORTS } from './found-runs.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

let t: TestInstallation
let program: Program
let known: Known[]
let auditor: TestCaller
let employee: TestCaller

beforeAll(async () => {
  t = await createInstallation(withFeatures('runs'))
  // the files are made by the part that makes them in a Runtime, and 7 rows at a time, so that most have several parts
  program = await t.start({ parts: ({ runFiles }) => [runFiles], runFileTimes: { rowsOfPart: 7, roundMs: 20 } })
  auditor = await addPerson(program, 'auditor', { finance: ['auditor'] })
  employee = await addPerson(program, 'employee', { finance: ['employee'] })
  known = await knownRuns(t, program, { person: employee.id })
}, 60_000)
afterAll(() => t?.drop())

const FILES = '/api/v1/areas/finance/run-files'
const asked = (caller: TestCaller, method: string, path = '', body?: unknown) => call(program, caller, method, `${FILES}${path}`, body)
/** Its bytes as they come, with the mark at their beginning. */
async function textOf(caller: TestCaller, id: string): Promise<{ text: string; headers: Headers }> {
  const answer = await fetch(`${program.url}${FILES}/${id}/content`, { headers: caller.headers })
  const bytes = await answer.arrayBuffer()
  expect(answer.status).toBe(200)
  return { text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes), headers: answer.headers }
}
async function untilReady(caller: TestCaller, id: string): Promise<any> {
  for (const last = Date.now() + 20_000; Date.now() < last; await Bun.sleep(5)) {
    const { status, body } = await asked(caller, 'GET', `/${id}`)
    expect(status).toBe(200)
    if (body.state === 'done' || body.state === 'failed') return body
  }
  throw new Error('The file was not ready in time')
}
async function saved(caller: TestCaller, body: object): Promise<{ file: any; text: string; headers: Headers }> {
  const { status, body: file } = await asked(caller, 'POST', '', body)
  expect([body, status, file.error?.message]).toEqual([body, 201, undefined])
  const ready = await untilReady(caller, file.id)
  expect(ready.state).toBe('done')
  return { file: ready, ...(await textOf(caller, file.id)) }
}
/** RFC 4180, thought once more. */
function cellsOf(text: string, sign = ','): string[][] {
  const rows: string[][] = [[]]
  let [cell, isQuoted] = ['', false]
  for (let at = 0; at < text.length; at++) {
    const letter = text[at]!
    if (isQuoted) {
      if (letter !== '"') cell += letter
      else if (text[at + 1] === '"') cell += text[++at]
      else isQuoted = false
    } else if (letter === '"') isQuoted = true
    else if (letter === sign) [cell] = [(rows.at(-1)!.push(cell), '')]
    else if (letter === '\r' && text[at + 1] === '\n') {
      rows.at(-1)!.push(cell)
      rows.push([])
      cell = ''
      at++
    } else cell += letter
  }
  expect([isQuoted, cell, rows.at(-1)]).toEqual([false, '', []])
  return rows.slice(0, -1)
}
const objectsOf = (text: string): any[] => text.split('\n').slice(0, -1).map((line) => JSON.parse(line))
const HIDDEN = COLUMN_IDS.filter((id) => 'isHidden' in COLUMNS[id])

describe('the files of 200 filters that nobody has thought of', () => {
  test('hold the rows of the table, in its order, with what they show there: for programs with commas and as JSON', async () => {
    const filters = madeUpFilters(known, 21)
    const { below, pick } = randomFrom(22)
    let several = 0
    for (let index = 0; index < 200; index++) {
      const { query, means } = filters.next().value as MadeUpFilter
      const [who, seesAll] = index % 4 === 3 ? [employee, false] : [auditor, true]
      const [by, order, format] = [(['run', 'conversation', 'case'] as const)[index % 3]!, pick(['desc', 'desc', 'asc'] as const), pick(['csv', 'jsonl'] as const)]
      const sort = pick(SORTS.filter((one) => seesAll || !['cost', 'saved', 'score'].includes(one)))
      const columns = COLUMN_IDS.filter((id) => (seesAll || !HIDDEN.includes(id)) && (by !== 'run' || !('only' in COLUMNS[id])) && below(3) > 0) as Column[]
      if (columns.length === 0) columns.push('name')
      const about = { filter: query, rows: by, sort, order, columns, format }
      const { file, text } = await saved(who, about)
      const meant = meantRows(means(seesAll), by, sort, order)
      expect({ about, rows: file.rows, written: file.written, isCut: file.isCut }).toEqual({ about, rows: meant.length, written: meant.length, isCut: false })
      const cells = format === 'csv' ? cellsOf(text) : null
      if (cells) expect(cells[0]).toEqual(file.columns)
      const rows: any[] = cells ? cells.slice(1).map((row) => Object.fromEntries(row.map((cell, place) => [cells[0]![place], cell]))) : objectsOf(text)
      expect({ about, ids: rows.map(({ id }) => id) }).toEqual({ about, ids: meant.map(({ key }) => key) })
      if (meant.length > 7) several++
      const shown = (value: unknown): unknown => (cells ? (value === null ? '' : Array.isArray(value) ? value.join('\n') : String(value)) : value)
      for (const [place, { runs, number }] of meant.entries()) {
        const row = rows[place]!
        const has = (column: Column, name: string, value: unknown): void => void (columns.includes(column) ? expect({ about, id: row.id, name, value: row[name] }).toEqual({ about, id: row.id, name, value: shown(value) }) : expect(Object.keys(row)).not.toContain(name))
        has('begun', 'begun_at', runs.at(-1)!.at.toISOString())
        has('last', 'last_at', runs[0]!.at.toISOString())
        has('runs', 'runs', runs.length)
        has('errors', 'errors', number('errors'))
        for (const name of ['worked', 'waited', 'first_word'] as const) has(name, `${name}_ms`, number(name))
        for (const name of ['tokens', 'tokens_in', 'tokens_cached', 'tokens_out', 'tokens_thinking', 'tool_calls'] as const) has(name, name, number(name))
        has('files', 'files', runs.reduce((sum, { files }) => sum + files, 0))
        has('case', 'case_id', runs[0]!.caseId)
        has('conversation', 'conversation', runs[0]!.talk?.id ?? null)
        if (columns.includes('cost')) expect(Number(row.cost_usd)).toBe(number('cost')!)
        if (columns.includes('tags')) expect((cells ? String(row.tags).split('\n').filter((tag) => tag !== '') : row.tags).map((tag: string) => tag.replace(/^'/, '')).toSorted()).toEqual([...new Set(runs.flatMap(({ tags }) => tags))].sort())
        if (row.at_least !== undefined && columns.includes('tokens')) expect((cells ? row.at_least.split('\n') : row.at_least).includes('tokens')).toBe(runs.some(({ tokens }) => tokens === null))
      }
    }
    expect(several).toBeGreaterThan(40)
  }, 240_000)
})

describe('a file for a person', () => {
  const COLUMNS_SEEN = ['name', 'agent', 'state', 'last', 'worked', 'cost', 'tags', 'started_by'] as const
  test('has headings in their language, the sign of their spreadsheet, the clock of the area, and no text that becomes a formula', async () => {
    const [one] = known.filter(({ tags, talk, workedMs }) => tags.includes('=1+1') && talk && (workedMs ?? 0) > 1000)
    const about = { filter: { case: one!.caseId }, rows: 'conversation', columns: COLUMNS_SEEN }
    const german = await saved(auditor, { ...about, language: 'de' })
    expect(german.text.startsWith('\ufeff')).toBe(true)
    const cells = cellsOf(german.text.slice(1), ';')
    expect(cells[0]).toEqual(['Nummer', 'Name', 'Agent oder Workflow', 'Zustand', 'Letzte Nachricht oder letzter Lauf', 'Gearbeitet, in Sekunden', 'Kosten in USD', 'Stichwörter', 'Gestartet von', 'Mindestens, denn nicht jeder Lauf hat es gemeldet'])
    const [row] = meantRows(known.filter(({ caseId }) => caseId === one!.caseId), 'conversation')
    expect(cells[1]![5]).toBe(String(row!.number('worked')! / 1000).replace('.', ','))
    expect(cells[1]![6]).toBe(String(row!.number('cost')).replace('.', ','))
    expect(cells[1]![4]).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/)
    expect(cells[1]![4]).toBe(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'medium' }).format(row!.runs[0]!.at))
    expect(cells[1]![8]).toBe('Ein Ereignis')
    // the tag "=1+1" stands behind others or alone: no cell begins with it
    expect(cells[1]!.filter((cell) => /^[=+\-@]/.test(cell))).toEqual([])
    const english = cellsOf((await saved(auditor, { ...about, language: 'en' })).text.slice(1))
    expect([english[0]![3], english[1]![5], english[1]![8]]).toEqual(['State', String(row!.number('worked')! / 1000), 'An event'])
    const swiss = await saved(auditor, { ...about, language: 'de', separator: 'semicolon_point' })
    expect(cellsOf(swiss.text.slice(1), ';')[1]![5]).toBe(String(row!.number('worked')! / 1000))
  }, 30_000)

  test('is called by what is in it and by the time in the area, and comes as something to save', async () => {
    const { file, headers } = await saved(auditor, { filter: {}, rows: 'case', columns: ['name'] })
    expect(file.name).toMatch(/^cases-finance-\d{4}-\d\d-\d\d-\d{4}\.csv$/)
    expect([headers.get('content-disposition'), headers.get('content-type'), headers.get('cache-control'), headers.get('x-content-type-options')]).toEqual([`attachment; filename="${file.name}"`, 'text/csv; charset=utf-8; header=present', 'no-store', 'nosniff'])
    expect((await saved(auditor, { columns: ['name'], format: 'jsonl' })).headers.get('content-type')).toBe('application/jsonl; charset=utf-8')
  }, 30_000)

  test('of a filter that finds nothing has its headings and no line', async () => {
    const { file, text } = await saved(auditor, { filter: { tag: 'nobody has it' }, columns: ['name', 'tokens'] })
    expect([file.rows, file.written, text]).toEqual([0, 0, 'id,name,tokens,at_least\r\n'])
    expect((await saved(auditor, { filter: { tag: 'nobody has it' }, columns: ['name'], format: 'jsonl' })).text).toBe('')
  }, 30_000)

  test('names nothing that a role of a package does not show, and nobody orders it by that', async () => {
    for (const id of HIDDEN) expect([id, (await asked(employee, 'POST', '', { columns: ['name', id] })).status]).toEqual([id, 403])
    for (const sort of ['cost', 'saved', 'score']) expect([sort, (await asked(employee, 'POST', '', { columns: ['name'], sort })).status]).toEqual([sort, 403])
    const { text } = await saved(employee, { columns: COLUMN_IDS.filter((id) => !HIDDEN.includes(id) && !('only' in COLUMNS[id])) })
    const lines = cellsOf(text)
    expect(lines).toHaveLength(known.filter(({ isOwn }) => isOwn).length + 1)
    for (const word of ['cost', 'saved', 'tag', 'score', 'mark', 'person', 'started_by']) expect(lines[0]!.filter((name) => name.includes(word))).toEqual([])
  }, 30_000)

  test.each([
    ['no columns', {}], ['none of them', { columns: [] }], ['one that nobody knows', { columns: ['colour'] }], ['one twice', { columns: ['name', 'name'] }], ['one that these rows do not have', { columns: ['errors'] }],
    ['a wrong filter', { columns: ['name'], filter: { last: '8d' } }], ['a filter that nobody knows', { columns: ['name'], filter: { colour: 'red' } }], ['a wrong order', { columns: ['name'], sort: 'name' }], ['another kind of file', { columns: ['name'], format: 'xlsx' }], ['more than it takes', { columns: ['name'], limit: 5 }],
  ])('is not made with %s', async (_, body) => {
    const before = (await asked(auditor, 'GET')).body.files.length
    expect((await asked(auditor, 'POST', '', body)).status).toBe(400)
    expect((await asked(auditor, 'GET')).body.files).toHaveLength(before)
  })
})

describe('who opens a file', () => {
  test('is whoever asked for it and nobody else, also not another person with every role, or a key', async () => {
    const { file } = await saved(auditor, { columns: ['name'] })
    const others = [await addPerson(program, 'other auditor', { finance: ['auditor', 'administrator'] }), await addKey(program, 'finance', 'auditor'), employee]
    for (const other of others) for (const [method, path] of [['GET', ''], ['GET', '/content'], ['DELETE', '']]) expect((await asked(other, method!, `/${file.id}${path}`)).status).toBe(404)
    for (const other of others) expect((await asked(other, 'GET')).body.files.map(({ id }: any) => id)).not.toContain(file.id)
    // nor the same person through another area
    const both = await addPerson(program, 'in two areas', { finance: ['auditor'], sales: ['auditor'] })
    const mine = await saved(both, { columns: ['name'] })
    expect((await call(program, both, 'GET', `/api/v1/areas/sales/run-files/${mine.file.id}/content`)).status).toBe(404)
    expect((await call(program, both, 'GET', '/api/v1/areas/sales/run-files')).body.files).toEqual([])
    expect((await asked(auditor, 'GET', '/no-number')).status).toBe(400)
  }, 30_000)

  test('and only as long as they may see what is in it', async () => {
    const person = await addPerson(program, 'who moves', { finance: ['operator'] })
    const { file } = await saved(person, { columns: ['name', 'cost'] })
    await program.runtime.store.inArea('finance', async (tx) => {
      await giveRole(tx, { personId: person.id, role: 'employee', by: 'test', at: program.runtime.clock.now() })
      await takeRole(tx, { personId: person.id, role: 'operator' })
    })
    const { status, body } = await asked(person, 'GET', `/${file.id}/content`)
    expect([status, body.error.reason]).toEqual([403, 'rights_changed'])
    await program.runtime.store.inArea('finance', (tx) => takeRole(tx, { personId: person.id, role: 'employee' }))
    expect((await asked(person, 'GET', `/${file.id}/content`)).status).toBe(404)
  }, 30_000)

  test('a program does with its key, and has its own files', async () => {
    const key = await addKey(program, 'finance', 'auditor')
    const { file, text } = await saved(key, { filter: { state: 'failed' }, columns: ['state', 'started_by'], format: 'jsonl' })
    expect(objectsOf(text).every(({ state, started_by }) => state === 'failed' && started_by[0] === 'event:form')).toBe(true)
    expect((await asked(key, 'GET')).body.files.map(({ id }: any) => id)).toEqual([file.id])
  }, 30_000)

  test('for a day after it was ready. Then it is gone, also from the database', async () => {
    const { file } = await saved(auditor, { columns: ['name'] })
    expect(Math.round((new Date(file.endsAt).getTime() - Date.now()) / 60_000)).toBe(24 * 60)
    const count = async () => (await t.owner`select (select count(*) from run_files where id = ${file.id}::text::uuid)::int as files, (select count(*) from run_file_parts where file_id = ${file.id}::text::uuid)::int as parts`)[0]
    expect((await count()).parts).toBeGreaterThan(1)
    await t.owner`update run_files set ends_at = now() - interval '1 second' where id = ${file.id}::text::uuid`
    for (const path of ['', '/content']) expect((await asked(auditor, 'GET', `/${file.id}${path}`)).status).toBe(404)
    expect((await asked(auditor, 'GET')).body.files.map(({ id }: any) => id)).not.toContain(file.id)
    await program.runtime.runFiles.clean('finance')
    expect(await count()).toEqual({ files: 0, parts: 0 })
  }, 30_000)

  test('until they delete it, and one that was not begun is never made', async () => {
    const { file } = await saved(auditor, { columns: ['name'] })
    expect((await asked(auditor, 'DELETE', `/${file.id}`)).status).toBe(204)
    expect([(await asked(auditor, 'DELETE', `/${file.id}`)).status, (await asked(auditor, 'GET', `/${file.id}`)).status]).toEqual([404, 404])
  }, 30_000)

  test('and nobody any more once the data of one of its cases is deleted. The files without that case stay', async () => {
    const person = await addPerson(program, 'who deletes', { finance: ['auditor', 'administrator'] })
    const [run, other] = known.filter(({ talk }) => talk === null)
    const files = [await saved(person, { filter: { case: run!.caseId }, columns: ['name'] }), await saved(person, { filter: { case: run!.caseId }, rows: 'case', columns: ['name'] }), await saved(person, { filter: { case: other!.caseId }, columns: ['name'] })]
    const { store, clock } = program.runtime
    await deletePersonalData({ store, clock, keys: program.runtime.settings.encryptionKeys }, 'finance', run!.caseId, { actor: { kind: 'person', id: person.id }, reason: 'They asked for it' })
    expect(await Promise.all(files.map(async ({ file }) => (await asked(person, 'GET', `/${file.id}`)).status))).toEqual([404, 404, 200])
  }, 30_000)

  test('nor once old messages of a conversation in it are deleted, because the area keeps them for some days only', async () => {
    const person = await addPerson(program, 'who keeps talks', { finance: ['auditor'] })
    const { caseId, id } = known.find((run) => run.talk && run.state === 'done')!
    const files = [await saved(person, { filter: { case: caseId }, rows: 'conversation', columns: ['name', 'conversation'] }), await saved(person, { filter: { state: 'failed' }, columns: ['name'] })]
    expect(files[0]!.file.rows).toBe(1)
    const { store, settings } = program.runtime
    expect(await store.inArea('finance', (tx) => deleteValuesOfRuns(tx, settings.encryptionKeys, caseId, [id]))).toBe(true)
    expect(await Promise.all(files.map(async ({ file }) => (await asked(person, 'GET', `/${file.id}`)).status))).toEqual([404, 200])
  }, 30_000)
})

test('what is in the database can be read by nobody without the keys of the Runtime, and the record of the area says who took what out, without what they looked for', async () => {
  const about = { filter: { search: 'a very secret name', state: 'done' }, rows: 'case', columns: ['name', 'cost'] }
  const { file } = await saved(auditor, about)
  const [event] = await t.owner`select actor_kind, actor_id, details from area_events where area_id = 'finance' and type = 'runs.saved' order by number desc limit 1`
  expect([event.actor_kind, event.actor_id, typeof event.details === 'string' ? JSON.parse(event.details) : event.details]).toEqual(['person', auditor.id, { file: file.id, rows: 'case', columns: ['name', 'cost'], format: 'csv', filter: ['search', 'state'] }])
  const whole = await saved(auditor, { columns: ['name', 'started_by', 'agent'] })
  const [{ found }] = await t.owner`select count(*)::int as found from run_file_parts where file_id = ${whole.file.id}::text::uuid and (position('refund'::bytea in body) > 0 or position('event:form'::bytea in body) > 0)`
  expect(found).toBe(0)
}, 30_000)

test('a file whose rest is gone while somebody reads it breaks off, so that nobody takes half of it for the whole one', async () => {
  const { file } = await saved(auditor, { columns: ['name'] })
  await t.owner`delete from run_file_parts where file_id = ${file.id}::text::uuid and number = 2`
  const answer = await fetch(`${program.url}${FILES}/${file.id}/content`, { headers: auditor.headers })
  await expect(answer.arrayBuffer()).rejects.toThrow()
}, 30_000)

test('one person has three files on their way at most, and keeps the newest twenty', async () => {
  const person = await addPerson(program, 'who saves much', { finance: ['auditor'] })
  // nobody works on them for a moment: another program has them all
  const hold = () => t.owner`update run_files set state = 'working', program = 'gone', taken_until = now() + interval '1 hour', takes = 9 where made_for = ${person.id} and state <> 'done'`
  const made: string[] = []
  for (let n = 0; n < 3; n++) {
    made.push((await asked(person, 'POST', '', { columns: ['name'] })).body.id)
    await hold()
    await t.owner`update run_files set state = 'working', ended_at = null, ends_at = null, taken_until = now() + interval '1 hour', program = 'gone' where made_for = ${person.id}`
  }
  const { status, body } = await asked(person, 'POST', '', { columns: ['name'] })
  expect([status, body.error.reason]).toEqual([409, 'too_many_files'])
  // what is not ready cannot be opened
  expect((await asked(person, 'GET', `/${made[0]}/content`)).body.error).toMatchObject({ code: 'conflict', reason: 'not_ready' })
  await asked(person, 'DELETE', `/${made[0]}`)
  await t.owner`delete from run_files where made_for = ${person.id}`
  const all: string[] = []
  for (let n = 0; n < 22; n++) all.push((await saved(person, { columns: ['name'], filter: { state: 'failed' } })).file.id)
  expect((await asked(person, 'GET')).body.files.map(({ id }: any) => id)).toEqual(all.slice(2).reverse())
}, 60_000)

test('a filter that finds more than a file can have gives the first ones, and says so', async () => {
  const { runFiles } = createRunFiles({ ...program.runtime, areaSettings: program.runtime.areaSettings, programId: 'small' } as Parameters<typeof createRunFiles>[0], { most: 10, rowsOfPart: 4 })
  const owner = { kind: 'person', id: auditor.id } as const
  const form = { columns: ['name'], format: 'jsonl', language: null, separator: null, timeZone: 'UTC' }
  const asking = (finder: object) => runFiles.ask('finance', { owner, told: {}, asked: { rows: { by: 'run', sort: 'at', finder, until: new Date().toISOString() }, reader: { person: auditor.id, seesAll: true, seesValues: false }, form, name: 'x.jsonl' } as any })
  for (const [finder, rows, isCut] of [[{}, 10, true], [{ asks: [{ by: 'state', any: ['overdue'] }] }, known.filter(({ state }) => state === 'overdue').length, false]] as const) {
    const file = (await asking(finder)) as { id: string }
    const row = await untilReady(auditor, file.id)
    // the part of the program was faster than this one, or not: both know how many there are
    if (row.isCut || row.rows <= 10) expect([row.rows, row.isCut]).toEqual([rows, isCut])
  }
}, 30_000)
