/**
 * Questions made by chance, as an agent asks them over three sources: each source gives the rows of its part over its own connector, and the answer is held against one database that has all tables.
 * The CRM and the support lie in a system of the kind that is tried, and the ERP in a PostgreSQL. The company and its questions are those of `packages/data-across/bench`. Cowork is asked the same in
 * `apps/platform-api/src/company-map/across/__tests__/by-chance.ts`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { askableOf, checkQuestion, type CheckedQuestion, type MapEntries } from '@nexgile/agent-spec/asked'
import type { BusinessObject } from '@nexgile/agent-spec/schema'
import { askThree, inOneDatabase, namingMap, THREE_ACROSS, THREE_MAP, THREE_MOVED_MAP, THREE_TODAY, threeSources, withMoves } from '@nexgile/data-across/bench'
import { putTogether } from '@nexgile/data-across/join'
import type { JsonObject, ToolConnector, ToolOutcome } from '../../../contracts/index.ts'
import { columnIn, type FigureRow, tableStatements } from '../../../testing/figures.ts'
import { type Answered, askAcross, planOf } from '../../across/index.ts'
import type { AskedOperation } from '../operation.ts'
import { type AskedShop, openPostgresAsked } from './asked-read-tests.ts'
import { callOf } from './world.ts'

const SEED = Number(process.env.TEST_CHANCE_SEED ?? 1)
const QUESTIONS = Number(process.env.TEST_CHANCE_QUESTIONS ?? 60)
const AT_ONCE = 4
const LIMIT = 1_000
const MIA = { id: 'u-7', email: 'mia@acme.test' }

type Fields = BusinessObject['fields']
/** A source with the connection `warehouse` of the area `sales`, in which the tables of the company are made. */
export interface ChanceSource {
  connector: ToolConnector
  /** To which `Open` and `open` are one state. */
  ignoresCase?: boolean
  /** The value as the source can have it. */
  held?(value: string | null, field: Fields[string]): string | null
  /** Where the table and its fields lie then. */
  make(id: string, fields: Fields, rows: readonly FigureRow[]): Promise<Pick<BusinessObject, 'table' | 'fields'>>
  close(): Promise<unknown>
}
/** A database that takes statements. */
export const inShop = (shop: AskedShop): ChanceSource => ({
  connector: shop.connector,
  ignoresCase: ['mysql', 'mariadb', 'sqlserver'].includes(shop.system),
  // for Oracle an empty text is none
  ...(shop.system === 'oracle' && { held: (value) => (value === '' ? null : value) }),
  async make(id, fields, rows) {
    const table = `shop.chance_${id}`
    const named = Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, { ...field, column: columnIn(shop.system, name) }])) as Fields
    for (const statement of tableStatements(shop.system, named, rows, shop.t(table), shop.q)) await shop.run(statement)
    await shop.grant(table)
    return { table, fields: named }
  },
  close: () => shop.close(),
})

/** The CRM and the support in one database, and the ERP in a PostgreSQL. */
export const besidePostgres = (open: () => Promise<AskedShop>) => async (): Promise<Record<'crm' | 'erp' | 'support', ChanceSource>> => {
  const [both, erp] = (await Promise.all([open(), openPostgresAsked()])).map(inShop) as [ChanceSource, ChanceSource]
  return { crm: both, erp, support: both }
}

/** `moved`: customers have an old and a new number, and some stand twice in the CRM. `names`: a contact is a thing too, and names its customer. */
export type ChanceKind = 'plain' | 'moved' | 'names'
type Lines = ReadonlyArray<ReadonlyArray<unknown>>

/** `open`: the sources of the CRM, the ERP and the support. So many questions are asked for each of two people. */
export function acrossByChance(title: string, open: () => Promise<Record<'crm' | 'erp' | 'support', ChanceSource>>, { kind = 'plain', isSmall = false }: { kind?: ChanceKind; isSmall?: boolean } = {}, questions = QUESTIONS): void {
  describe(`questions by chance of an agent over ${title}`, () => {
    const map: MapEntries = structuredClone(kind === 'plain' ? THREE_MAP : kind === 'moved' ? THREE_MOVED_MAP : namingMap('crm'))
    const ids = Object.keys(map.objects)
    // rows without a partner are everywhere here, and how many of them are too many is tried elsewhere
    const missing = { beside: 100, no_number: 100 }
    for (const link of Object.values(map.links)) Object.assign(link, { missing })
    for (const thing of Object.values(map.things!)) for (const part of Object.values(thing.in)) Object.assign(part, { missing })
    const rows: Record<string, Array<Array<string | null>>> = {}
    let sources: Record<string, ChanceSource>
    let anyCapitals: string[]
    beforeAll(async () => {
      sources = await open()
      anyCapitals = Object.keys(sources).filter((name) => sources[name]!.ignoresCase)
      const plain = threeSources(SEED + 4, isSmall ? 6 : 80)
      const given = kind === 'plain' ? plain : withMoves(plain, SEED)
      for (const id of ids) {
        const { fields, questions: asked } = map.objects[id]!
        const source = sources[asked!.connection]!
        const named = Object.entries(fields)
        // a name goes from one source to another, where each letter counts. So no two of them may differ in their capitals alone
        rows[id] = given[id === 'person' ? 'contact' : id]!.map((row) => row.map((value, at) => { const own = anyCapitals.length > 0 && value === 'kern' ? 'Kernig' : value; return source.held ? source.held(own, named[at]![1]) : own }))
        const all = rows[id].map((row): FigureRow => Object.fromEntries(named.map(([name, { type }], at) => [name, type === 'boolean' && row[at] !== null ? row[at] === 'true' : row[at]!])))
        Object.assign(map.objects[id]!, await source.make(id, fields, all))
      }
    }, 300_000)
    afterAll(async () => { for (const source of new Set(Object.values(sources ?? {}))) await source.close() }, 60_000)

    async function ask(question: CheckedQuestion, tables: ReturnType<typeof askableOf>['tables'], role: string): Promise<Answered | { refused: string }> {
      const all = { question, tables, matches: {}, asker: { ...MIA, roles: [role] }, limit: LIMIT, others: () => ({}), seesAll: () => true, outputSchema: null }
      const planned = planOf(all)
      if (!planned.ok) return { refused: `${planned.why}: ${planned.message}` }
      return askAcross(all, planned.plan, {
        about: (connection, tables, signal) => sources[connection]!.connector.forParts!({ areaId: 'sales', connection: 'warehouse', timeoutMs: 30_000, tables: tables as unknown as JsonObject[] }, signal),
        ask: (connection, _part, operation: AskedOperation, rowsInto, signal): Promise<ToolOutcome> =>
          sources[connection]!.connector.read(callOf(operation as unknown as JsonObject, { query: 'not looked at here' }, { outputSchema: null, timeoutMs: 60_000, rowsInto }), signal),
      }, { signal: AbortSignal.timeout(120_000) })
    }

    for (const role of ['boss', 'sales']) {
      test(`each has the lines of one database that has all tables (${role})`, async () => {
        const isAny = anyCapitals.length > 0
        const askable = askableOf(map, ids, () => true, [role], { ...THREE_ACROSS, things: Object.keys(map.things!) })
        const found: Array<{ text: string; question: CheckedQuestion }> = []
        for (let at = (SEED * 2 + (role === 'boss' ? 0 : 1)) * 5_000_000; found.length < questions; at++) {
          const text = isAny ? askThree(at).replaceAll("'kern'", "'Kernig'") : askThree(at)
          const checked = checkQuestion(text, askable, { today: THREE_TODAY, limit: LIMIT })
          if (checked.ok) found.push({ text, question: checked.question })
        }
        const right = await putTogether(inOneDatabase(found.map(({ question }) => question), askable.tables, rows, role, anyCapitals))
        if (!right.ok) throw new Error(right.message)
        const wrong: unknown[] = []
        const refused = new Map<string, number>()
        let [several, next] = [0, 0]
        const work = async (): Promise<void> => {
          for (let at = next++; at < found.length; at = next++) {
            const { text, question } = found[at]!
            const answered = await ask(question, askable.tables, role)
            if ('refused' in answered) { refused.set(answered.refused, (refused.get(answered.refused) ?? 0) + 1); continue }
            const { outcome, told } = answered
            if (outcome.kind !== 'done') { wrong.push({ text, why: `${outcome.code}: ${outcome.message}` }); continue }
            const isOne = new Set(told.parts.map(({ connection }) => connection)).size === 1
            if (!isOne) several++
            // where capitals and accents stand in the order of a text, says the database, when one of them has all that the question needs (docs/agents/questions.md)
            const inOrder = question.order.length > 0 && !isOne
            const sorted = (lines: Lines): string[] => { const all = lines.map((line) => JSON.stringify(line.map((value) => (value === null ? null : String(value))))).map((line) => (isAny ? line.toLowerCase() : line)); return inOrder ? all : all.sort() }
            const [got, wanted] = [sorted((outcome.output as unknown as { rows: Lines }).rows), sorted(right.answers[at]!.rows)]
            // of a list without an order that is longer than what may come back, each choice of lines is right
            const isOpen = right.answers[at]!.more && !inOrder
            const first = got.findIndex((line, place) => line !== wanted[place])
            if (got.length !== wanted.length || (!isOpen && first >= 0)) wrong.push({ text, at: first, got: got.slice(Math.max(first, 0), first + 4), wanted: wanted.slice(Math.max(first, 0), first + 4), lines: [got.length, wanted.length] })
          }
        }
        await Promise.all(Array.from({ length: AT_ONCE }, work))
        console.log(`[chance] ${title} (${role}): ${found.length} questions, ${several} of several sources, ${wrong.length} wrong`, JSON.stringify([...refused].sort((one, two) => two[1] - one[1]).slice(0, 5)))
        expect(wrong.slice(0, 6)).toEqual([])
        expect(several).toBeGreaterThan(questions / 2)
        expect([...refused.values()].reduce((sum, one) => sum + one, 0)).toBeLessThan(questions / 10)
      }, Math.max(120_000, questions * 2_000))
    }
  })
}
