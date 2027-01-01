/**
 * The parts of a question over several sources (ACR-1), each asked in a real server of each system: the tables of the made-up company lie in one database and are asked as if they were three
 * sources. What comes together at the end is held against one database that has all tables. So everything that a part can have is tried on this system: the keys of another part in portions, sums
 * that are added up again at the end, each different text once, and rows that only choose (`EXISTS`).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import type { SqlEngine } from '@nexgile/agent-ontology/from-sql'
import { type Portion, QUESTION_SQL, type QuestionTable, writeQuestion, type WrittenQuestion } from '@nexgile/agent-ontology/questions'
import { askableOf, checkQuestion, type CheckedQuestion, everyTableOf } from '@nexgile/agent-spec/asked'
import { askThree, inOneDatabase, THREE_ACROSS, THREE_MAP, THREE_OBJECTS, THREE_TODAY, threeSources } from '@nexgile/data-across/bench'
import { putTogether } from '@nexgile/data-across/join'
import { type Plan, type PlanPart, planQuestion } from '@nexgile/data-across/plan'
import { type AmongKeys, inPortions, runPlan, type Source } from '@nexgile/data-across/run'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import { columnIn, tableStatements } from '../../testing/figures.ts'
import type { MeaningsServer } from './meanings-tests.ts'

const QUESTIONS = Number(process.env.TEST_PARTS_QUESTIONS ?? 120)
const MIA = { id: 'u-7', email: 'mia@acme.test' }
/** As many keys in one question as a system takes that takes few. */
const MOST_KEYS = 20

/** In which a text in capitals is the same as one in small letters. It is so in most databases that run on them. */
const ANY_CAPITALS: ReadonlySet<SqlEngine> = new Set(['mysql', 'mariadb', 'sqlserver'])

/** The name that links a ticket with a contact goes from one source to another, where each letter counts. So no two of them may differ in their capitals alone there. */
const otherName = (text: string): string => (text === 'kern' ? 'Kernig' : text)

/** `questions`: so many for each of two people. */
export function partsTests(engine: SqlEngine, start: () => Promise<MeaningsServer>, questions = QUESTIONS): void {
  const sql = QUESTION_SQL[engine]
  const isAny = ANY_CAPITALS.has(engine)
  const given = threeSources(5, 80)
  const rows = isAny ? Object.fromEntries(Object.entries(given).map(([id, all]) => [id, all.map((row) => row.map((value) => value && otherName(value)))])) : given
  const mark = randomBytes(3).toString('hex')
  const nameOf = (table: string): string => columnIn(engine, `part_${mark}_${table}`)
  const objects = Object.fromEntries(THREE_OBJECTS.map((id) => {
    const { fields, ...object } = THREE_MAP.objects[id]!
    return [id, { ...object, fields: Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, { ...field, column: columnIn(engine, name) }])) }]
  })) as typeof THREE_MAP.objects
  let server: MeaningsServer
  let opened: OpenedDatabase
  let described: Map<string, QuestionTable['table']>
  let asked = 0

  beforeAll(async () => {
    server = await start()
    for (const id of THREE_OBJECTS) {
      const { fields } = objects[id]!
      const names = Object.entries(fields)
      const all = rows[id]!.map((row) => Object.fromEntries(names.map(([name, { type }], at) => [name, type === 'boolean' && row[at] !== null ? row[at] === 'true' : row[at]!])))
      for (const statement of tableStatements(engine, fields, all, `${sql.quoted(server.schema)}.${sql.quoted(nameOf(id))}`, sql.quoted)) await server.run(statement)
    }
    opened = typeof server.url === 'string' ? openDatabase({ url: server.url, name: 'made-up' })! : server.url()
    const { tables, notRead } = await opened.reader.describe(THREE_OBJECTS.map((id) => ({ schema: server.schema, name: nameOf(id) })))
    expect(notRead).toEqual([])
    described = new Map(THREE_OBJECTS.map((id) => [id, tables.find(({ name }) => name === nameOf(id))!]))
  }, 240_000)
  afterAll(async () => {
    await opened?.close()
    await server?.close()
  }, 60_000)

  /** `lines`: so many a question may have. Then a part is asked for in portions. */
  const sourceWith = (lines: number | null): Source => ({
    mostKeys: () => MOST_KEYS,
    anyCapitals: () => isAny,
    ask: (part, among) => (lines === null ? whole(part, among) : inPortions(part, lines, async (asks, portion) => {
      const { written, cells } = await askOne({ ...part, asks }, among, portion)
      return portion === null ? { written, cells, isCut: false } : { written, cells: cells.slice(0, lines), isCut: cells.length > lines }
    })),
  })
  async function* whole(part: PlanPart, among: AmongKeys | null) {
    const { written, cells } = await askOne(part, among, null)
    yield cells.map((row) => written.read(row))
  }
  async function askOne({ asks, tables }: PlanPart, among: AmongKeys | null, portion: Portion | null): Promise<{ written: WrittenQuestion; cells: Array<Array<string | null>> }> {
    const used = new Map(everyTableOf(asks).map(({ as, id }): [string, QuestionTable] => {
      const { fields, zone, seen } = tables.find((one) => one.id === id)!
      return [as, { alias: as, fields, table: described.get(id)!, clocks: { from: 'UTC', to: zone ?? 'UTC' }, seen: seen.where }]
    }))
    const written = writeQuestion(sql, asks, used, { today: asks.today, person: MIA, ...(among && { among: { ...among, engine } }), ...(portion && { portion }) })
    const { parts, values, names } = written
    asked++
    const text = parts.map((part) => (typeof part === 'string' ? part : sql.place(part + 1))).join('')
    try {
      const lines = await opened.connection.query(text, values)
      return { written, cells: lines.map((line) => names.map((name) => { const cell = line[name] ?? line[name.toUpperCase()]; return cell === null || cell === undefined ? null : String(cell) })) }
    } catch (error) {
      throw new Error(`${(error as Error).message}\n${text}\n${values.join(' | ')}`, { cause: error })
    }
  }

  describe(`the parts of a question over several sources on ${engine}`, () => {
    for (const role of ['boss', 'sales']) {
      test(`together they give the lines of one database that has all tables (${role})`, async () => {
        const askable = askableOf({ ...THREE_MAP, objects }, THREE_OBJECTS, () => true, [role], THREE_ACROSS)
        const found: Array<{ text: string; question: CheckedQuestion; plan: Plan }> = []
        for (let seed = role === 'boss' ? 7_000_000 : 8_000_000; found.length < questions; seed++) {
          const text = isAny ? askThree(seed).replaceAll("'kern'", `'${otherName('kern')}'`) : askThree(seed)
          const checked = checkQuestion(text, askable, { today: THREE_TODAY, limit: 2_000 })
          const made = checked.ok ? planQuestion({ question: checked.question, tables: askable.tables, rowsOf: seed % 3 === 0 ? () => null : (id) => rows[id]!.length, isOnce: () => seed % 2 === 0 }) : null
          if (checked.ok && made?.ok && made.plan.last !== null) found.push({ text, question: checked.question, plan: made.plan })
        }
        const right = await putTogether(inOneDatabase(found.map(({ question }) => question), askable.tables, rows, role, isAny ? THREE_ACROSS.connections : []))
        if (!right.ok) throw new Error(right.message)
        const wrong: unknown[] = []
        for (const [at, { text, question, plan }] of found.entries()) {
          const sorted = (lines: ReadonlyArray<ReadonlyArray<string | null>>): string[] => { const all = lines.map((line) => (isAny ? JSON.stringify(line).toLowerCase() : JSON.stringify(line))); return question.order.length > 0 ? all : all.sort() }
          const wanted = sorted(right.answers[at]!.rows)
          // every third one from a source that gives few rows for one question
          const answer = await runPlan(plan, sourceWith(at % 3 === 2 ? 9 : null), { asker: MIA }).catch((error: unknown) => ({ ok: false as const, why: 'thrown', message: String(error) }))
          const got = answer.ok ? sorted(answer.answer.rows) : [answer.why, answer.message]
          if (right.answers[at]!.more && question.order.length === 0 ? got.length !== wanted.length : JSON.stringify(got) !== JSON.stringify(wanted)) wrong.push({ text, got: got.slice(0, 3), wanted: wanted.slice(0, 3), lines: [got.length, wanted.length] })
        }
        expect(wrong.slice(0, 4)).toEqual([])
        expect(wrong).toHaveLength(0)
        expect(asked).toBeGreaterThan(found.length)
      }, 300_000)
    }
  })
}
