/** Tables that came as files with a package (DAT-6): exact answers, only the rows of the person, and nothing else within reach of a question. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { askableOf, checkQuestion, rowsFor, workOnLines } from '@nexgile/agent-spec/asked'
import { readPackage } from '@nexgile/agent-spec/files'
import { writeTable } from '@nexgile/agent-spec/own-tables'
import type { AgentPackage, BusinessObject } from '@nexgile/agent-spec/schema'
import { QUESTION_ATTACKS } from '@nexgile/agent-spec/testing'
import type { JsonObject, ToolCall, ToolOutcome } from '../../../contracts/index.ts'
import { askableFor, askedOperation, asksOf } from '../../../gateway/asked.ts'
import { QUERIES } from '../../../ontology-checks/__tests__/asked-world.ts'
import { answerOf, type AnswerTable } from '../../../own-tables/answer.ts'
import { askTables } from '../../../own-tables/index.ts'
import { FIGURE_TABLES, figureMap, figureRows, FIGURES_TODAY, type FigureTable } from '../../../testing/figures.ts'
import { createOwnTables } from '../index.ts'

const NOW = () => new Date('2026-06-15T09:00:00Z')
const TODAY = '2026-06-15'
const MIA = { id: 'mia', email: 'mia@acme.test' }

function fixture(name: string): AgentPackage {
  const folder = join(import.meta.dir, '../../../../../agent-spec/fixtures/v1', name)
  const read = readPackage(new Map([...new Bun.Glob('**/*').scanSync(folder)].map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(folder, path)))])))
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return read.package.model
}
const TARGETS = fixture('targets')

/** The call as the gateway makes it for a question of this person. */
function callFor(pkg: Pick<AgentPackage, 'objects' | 'links' | 'numbers' | 'examples'>, ids: string[], query: string, { roles = ['finance-lead'], today = TODAY, asker = MIA, limit = 1000 }: { roles?: readonly string[]; today?: string; asker?: typeof MIA; limit?: number } = {}): ToolCall | string {
  const asks = asksOf({ connection: 'our-files', call: { question: ids, limit } as never }, pkg, (kind, id) => ({ entry: `${kind}/${id}`, digest: null, isApproved: true, valid: { from: '2020-01-01', until: null } }))!
  const made = askedOperation(asks, askableFor(asks, new Set(), roles, today), { true: query, shown: query }, { ...asker, roles }, () => today)
  if (!made.ok) return made.message
  return { areaId: 'sales', connection: 'our-files', operation: made.operation as unknown as JsonObject, input: { query }, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 20_000 }
}
const linesOf = (outcome: ToolOutcome): unknown => (outcome.kind === 'done' ? (outcome.output as { rows: unknown }).rows : [outcome.kind, outcome.code, outcome.message])

describe('the tables of a package', () => {
  const own = createOwnTables(TARGETS, { now: NOW })
  const ask = async (query: string, options?: Parameters<typeof callFor>[3], signal?: AbortSignal): Promise<ToolOutcome> => {
    const call = callFor(TARGETS, ['target', 'office'], query, options)
    if (typeof call === 'string') throw new Error(call)
    return own.read(call, signal)
  }

  test('a number with one meaning comes out exactly, and the record gets the question as a query', async () => {
    const outcome = await ask('select country, agreed_target from target group by country order by 2 desc')
    expect(outcome).toMatchObject({ kind: 'done', at: '2026-06-15T09:00:00.000Z', version: null, more: false, used: { statedBytes: null, readBytes: null } })
    expect(linesOf(outcome)).toEqual([['DE', '1285000.5'], ['CH', '655000'], ['AT', '495000']])
    expect((outcome as unknown as { output: { columns: unknown[] } }).output.columns).toEqual([expect.objectContaining({ title: 'Country', kind: 'text' }), expect.objectContaining({ title: 'Agreed target', kind: 'number', unit: 'EUR', number: 'agreed-target' })])
    expect((outcome as { notes: string[] }).notes.at(-1)).toBe('These rows came as a file with the agent. They are as fresh as that file, and no live system was asked.')
    expect(outcome.asked).toEqual({ system: 'tables', sql: expect.stringMatching(/^select [^]*from "tables"\."targets-2026" t0\n/), values: [], mostBytes: null })
  })

  test('a person sees the rows of their roles, and a missing value counts in no average', async () => {
    expect(linesOf(await ask('select quarter, sum(amount) from target group by quarter order by 1', { roles: ['sales-de'] }))).toEqual([['2026-Q1', '400000'], ['2026-Q2', '420000.5'], ['2026-Q3', '0'], ['2026-Q4', '465000']])
    expect(linesOf(await ask('select avg(amount), count(*), count(amount) from target', { roles: ['sales-de'] }))).toEqual([['428333.5', '4', '3']])
    expect(linesOf(await ask("select count(*) from target where country = 'AT'", { roles: ['sales-de'] }))).toEqual([['0']])
    expect(callFor(TARGETS, ['target', 'office'], 'select count(*) from target', { roles: ['nobody'] })).toBeString()
  })

  test('flags, days, words for values, and a second table beside the first one', async () => {
    expect(linesOf(await ask("select count(*) from target where is_final and agreed_on = '2025-12-05'"))).toEqual([['4']])
    expect(linesOf(await ask("select sum(new_customers) from target where country = 'Germany'"))).toEqual([['34']])
    expect(linesOf(await ask('select o.city, sum(t.new_customers) from target t join office o on t.country = o.country group by o.city order by 2 desc'))).toEqual([['Hamburg', '34'], ['Linz, Vienna', '16'], ['Zürich', '14']])
  })

  test('a limit says that there is more', async () => {
    const outcome = await ask('select country, quarter from target order by country, quarter limit 5')
    expect(outcome).toMatchObject({ kind: 'done', more: true, output: { more: true } })
    expect((linesOf(outcome) as unknown[]).length).toBe(5)
  })

  test('the process gets the tables of the question, and of them only the fields that it needs', async () => {
    const seen: Array<{ tables: ReadonlyArray<{ id: string; files: readonly string[] }> }> = []
    const spied = createOwnTables(TARGETS, { now: NOW, ask: (asked, signal) => { seen.push(asked); return askTables(asked, signal) } })
    expect(linesOf(await spied.read(callFor(TARGETS, ['target', 'office'], 'select city from office order by 1') as ToolCall))).toEqual([['Hamburg'], ['Linz, Vienna'], ['Zürich']])
    expect(seen[0]!.tables.map(({ id, files }) => [id, files.length])).toEqual([['office', 1]])
    const given: string[] = []
    const office = TARGETS.objects.office!
    const checked = checkQuestion('select city from office', askableOf(TARGETS, ['office'], () => true, ['finance-lead']), { today: TODAY, limit: 10 })
    await askTables({ asks: checked.ok ? checked.question : null!, asker: MIA, tables: [{ id: 'office', fields: office.fields, zone: 'UTC', seen: null, files: [TARGETS.tables.offices!] }] }, undefined, { run: async (bytes) => { given.push(new TextDecoder().decode((bytes as Uint8Array).subarray(0, (bytes as Uint8Array).indexOf(10)))); return { ok: true, said: '{"lines":[]}' } } })
    expect(JSON.parse(given[0]!)).toMatchObject({ tables: [{ id: 'office', names: ['city'], parts: [Buffer.byteLength(TARGETS.tables.offices!)] }] })
  })

  test('of a question over several sources only the rows of these keys: a row with a new number belongs to that one, also when nobody asks for the field with it', async () => {
    const call = callFor(TARGETS, ['office'], 'select country from office order by 1') as ToolCall
    const among = async (more: object): Promise<unknown> => {
      const lines: unknown[] = []
      const part = { among: { columns: ['t0.country'], rule: {}, keys: ['DE', 'Zürich'], ...more }, isFirstRows: false }
      const outcome = await own.read({ ...call, operation: { ...call.operation, part } as unknown as JsonObject, rowsInto: { mostBytes: 1_000_000, take: async (piece) => { lines.push(...piece) } } })
      return outcome.kind === 'done' ? lines : outcome
    }
    expect(await among({})).toEqual([['DE']])
    expect(await among({ moved: 't0.city' })).toEqual([['CH']])
  })

  test('a question that is ended, one without time, and one that is too heavy say why', async () => {
    const stop = new AbortController()
    const asked = ask('select count(*) from target', {}, stop.signal)
    stop.abort()
    expect(await asked).toMatchObject({ kind: 'not_known', code: 'canceled' })
    const call = callFor(TARGETS, ['target', 'office'], 'select count(*) from target') as ToolCall
    expect(await own.read({ ...call, timeoutMs: 1 })).toMatchObject({ kind: 'not_known', code: 'timeout', message: 'The question took too long. It gets smaller with a time, such as the last month or with one group of rows instead of all of them.' })
    const heavy = (why: 'too_much' | 'no_room') => createOwnTables(TARGETS, { ask: async () => ({ ok: false, why }) }).read(call)
    expect(await heavy('too_much')).toMatchObject({ kind: 'refused', code: 'too_expensive', message: expect.stringContaining('It gets smaller with') })
    expect(await heavy('no_room')).toMatchObject({ kind: 'not_known', code: 'no_room' })
  })

  test('a file that does not hold what the map says gives no answer at all', async () => {
    const call = callFor(TARGETS, ['target', 'office'], 'select sum(amount) from target') as ToolCall
    const broken = createOwnTables({ tables: { ...TARGETS.tables, 'targets-2026': TARGETS.tables['targets-2026']!.replace('150000', '150.000,00') } })
    expect(await broken.read(call)).toMatchObject({ kind: 'refused', code: 'map_outdated', message: 'The table of "target" is not as the business map describes it, so nobody can ask about it now.' })
    expect(await createOwnTables({ tables: {} }).read(call)).toMatchObject({ kind: 'refused', code: 'map_outdated', message: 'There is no table "targets-2026" in this package.' })
  })

  test('a file of the person that is gone before it is read is not asked, and nobody gets the rows of another one', async () => {
    const call = callFor(TARGETS, ['target', 'office'], 'select count(*) from target') as ToolCall
    const operation = call.operation as unknown as { tables: object[] }
    const ofFile = { ...call, operation: { ...operation, tables: operation.tables.map((table) => ({ ...table, given: { caseId: 'case-1', file: 'file-1', sheet: 1 } })) } as unknown as JsonObject }
    const other = { place: { caseId: 'case-1', file: 'file-2', sheet: 1 }, fileName: 'other.csv', sheet: null, ofSheets: 1, csv: 'a\n1\n', columns: [], count: 1, notes: [], unique: [] }
    const heard: unknown[] = []
    const given = { givenTables: async (question: unknown) => { heard.push(question); return { tables: [other] as never[], without: [] } } }
    expect(await createOwnTables(TARGETS, { given }).read(ofFile)).toMatchObject({ kind: 'refused', code: 'map_outdated', message: expect.stringContaining('The file with this table is not there any more') })
    expect(heard).toEqual([{ areaId: 'sales', caseId: 'case-1', personId: 'mia', timeZone: 'UTC' }])
  })

  test('a file that ends before the days of the question says up to when it goes, and one that goes far enough says nothing', async () => {
    const days = (from: string, count: number) => Array.from({ length: count }, (_, at) => new Date(Date.parse(from) + at * 86_400_000).toISOString().slice(0, 10))
    const targetsOf = (all: string[]) => createOwnTables({ tables: { ...TARGETS.tables, 'targets-2026': `Country,Quarter,Target (EUR),New customers,Agreed on,Final\n${all.map((day) => `DE,2026-Q2,10,1,${day},true`).join('\n')}\n` } }, { now: NOW })
    const said = async (all: string[], query: string): Promise<string[]> => {
      const outcome = await targetsOf(all).read(callFor(TARGETS, ['target', 'office'], query) as ToolCall)
      return outcome.kind === 'done' ? outcome.notes.filter((note) => note.includes('agreed_on')) : [outcome.code]
    }
    const thisMonth = "select count(*) from target where agreed_on >= '2026-06-01'"
    expect(await said(days('2026-05-02', 30), thisMonth)).toEqual(['The newest "agreed_on" of the rows of "target" is 2026-05-31, so there is none of 2026-06-01 to 2026-06-15, which was asked for. The table is a file, and nobody has brought a newer one. Say up to when the numbers go. Do not say that nothing happened since: that is not known here.'])
    expect(await said(days('2026-05-20', 27), thisMonth)).toEqual([])
  })

  test('they are only read, and only by a question', async () => {
    const call = callFor(TARGETS, ['target', 'office'], 'select count(*) from target') as ToolCall
    expect(await own.write(call)).toEqual({ kind: 'refused', code: 'read_only', message: 'The tables of a package are only read.' })
    expect(await own.read({ ...call, operation: { table: 'targets-2026', columns: ['Country'] } })).toMatchObject({ kind: 'refused', code: 'bad_read' })
  })

  test('a table in several files is one table', async () => {
    const [head, ...lines] = TARGETS.tables['targets-2026']!.trimEnd().split('\n')
    const tables = Object.fromEntries([0, 1, 2].map((at) => [at === 0 ? 'targets-2026' : `targets-2026.${at + 1}`, `${[head, ...lines.slice(at * 4, at * 4 + 4)].join('\n')}\n`]))
    expect(linesOf(await createOwnTables({ tables }).read(callFor(TARGETS, ['target', 'office'], 'select agreed_target') as ToolCall))).toEqual([['2435000.5']])
  })
})

describe('the same answers as those that the databases are held against', () => {
  const MAP = figureMap()
  const rows = figureRows(300)
  const roles = ['finance-lead']
  /** The rows as a person would have written them into files. */
  const tables = Object.fromEntries(FIGURE_TABLES.flatMap((id) => {
    const { fields, table } = MAP.objects[id]!
    const names = Object.keys(fields)
    const texts = writeTable(names.map((name) => fields[name]!.column ?? name), rows[id].map((row) => names.map((name) => (row[name] === null || row[name] === undefined ? null : String(row[name])))), 40_000)
    return texts.map((text, at) => [at === 0 ? table! : `${table}.${at + 1}`, text])
  }))
  const own = createOwnTables({ tables })
  const byHand = (query: string, asker = MIA, own = roles): string => {
    const found = checkQuestion(query, askableOf(MAP, [...FIGURE_TABLES], FIGURES_TODAY, own), { today: FIGURES_TODAY, limit: 1000, overLines: 1000 })
    if (!found.ok) return 'refused'
    const object = (id: string): BusinessObject => MAP.objects[id]!
    const lines = answerOf(found.question, (id): AnswerTable => ({ fields: object(id).fields, rows: rows[id as FigureTable], zone: object(id).questions!.time_zone ?? 'UTC', seen: rowsFor(object(id), own)!.where }), { today: FIGURES_TODAY, person: asker })
    return JSON.stringify(workOnLines(found.question, lines.slice(0, found.question.limit), lines.length > found.question.limit).rows)
  }
  const asked = async (query: string, asker = MIA, own_ = roles): Promise<string> => {
    const call = callFor(MAP, [...FIGURE_TABLES], query, { roles: own_, today: FIGURES_TODAY, asker })
    return typeof call === 'string' ? 'refused' : JSON.stringify(linesOf(await own.read(call)))
  }

  test(`${QUERIES.length} questions`, async () => {
    const wrong: unknown[] = []
    await Promise.all([0, 1, 2, 3].map(async (first) => {
      for (let at = first; at < QUERIES.length; at += 4) {
        const query = QUERIES[at]!
        const [said, wanted] = [await asked(query), byHand(query)]
        if (said !== wanted || said === 'refused') wrong.push([query, said.slice(0, 200), wanted.slice(0, 200)])
      }
    }))
    expect(wrong).toEqual([])
  }, 120_000)

  test('no attack shows a row that the person may not see', async () => {
    const wrong: unknown[] = []
    let answered = 0
    for (const { query } of QUESTION_ATTACKS) {
      const said = await asked(query, MIA, ['sales-de'])
      if (said !== 'refused') answered++
      if (said !== byHand(query, MIA, ['sales-de']) || /DE00MADEUP|@customer\.test|@acme\.test|"(AT|CH|FR|IT|NL)"/.test(said)) wrong.push([query, said.slice(0, 200)])
    }
    expect(wrong).toEqual([])
    expect(answered).toBeGreaterThan(10)
  }, 120_000)
})

test('200,000 rows are asked in a few seconds', async () => {
  const count = 200_000
  const text = writeTable(['Country', 'Quarter', 'Target (EUR)', 'New customers', 'Agreed on', 'Final'], Array.from({ length: count }, (_, at) => [`C${at}`, `2026-Q${(at % 4) + 1}`, `${at}.25`, String(at % 7), '2025-12-04', at % 2 === 0 ? 'true' : 'false']), 1_000_000)
  const own = createOwnTables({ tables: Object.fromEntries(text.map((one, at) => [at === 0 ? 'targets-2026' : `targets-2026.${at + 1}`, one])) })
  const started = performance.now()
  const outcome = await own.read(callFor(TARGETS, ['target', 'office'], 'select quarter, sum(amount), count(*) from target group by quarter order by 1') as ToolCall)
  expect(linesOf(outcome)).toEqual([0, 1, 2, 3].map((at) => [`2026-Q${at + 1}`, `${50_000 * at + 4 * ((50_000 * 49_999) / 2) + 12_500}`, '50000']))
  expect(performance.now() - started).toBeLessThan(10_000)
}, 60_000)
