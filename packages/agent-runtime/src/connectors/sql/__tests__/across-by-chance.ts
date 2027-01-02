/**
 * Questions made by chance, as an agent asks them over three sources: each source gives the rows of its part over its own connector, and the answer is held against one database that has all tables.
 * The CRM and the support lie in a system of the kind that is tried, and the ERP in a PostgreSQL. The company and its questions are those of `packages/data-across/bench`. Cowork is asked the same in
 * `apps/platform-api/src/company-map/across/__tests__/by-chance.ts`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type Askable, askableOf, checkQuestion, type CheckedQuestion, type MapEntries } from '@nexgile/agent-spec/asked'
import type { BusinessObject } from '@nexgile/agent-spec/schema'
import { answersOfOne, askThree, asShown, columnsKept, keptCompany, matchedCompany, type MatchedCompany, type MatchedKind, namingMap, NUMBERS_TODAY, NumbersByChance, type OddKind, oddQuestion, pairsSeen, ratedCompany, rowsInEuros, rowsInFull, shownInEuros, tablesInFull, THREE_ACROSS, THREE_MAP, THREE_MOVED_MAP, THREE_TODAY, threeSources, withMoves, withOddValues, withRates } from '@nexgile/data-across/bench'
import { isAcross } from '@nexgile/data-across/numbers'
import type { JsonObject, ToolConnector, ToolOutcome } from '../../../contracts/index.ts'
import { columnIn, type FigureRow, endlessStatements, tableStatements } from '../../../testing/figures.ts'
import { type Answered, askAcross, askNumbers, planOf, type Sources } from '../../across/index.ts'
import { type AskedShop, openPostgresAsked } from './asked-read-tests.ts'
import { callOf } from './world.ts'

const SEED = Number(process.env.TEST_CHANCE_SEED ?? 1)
const QUESTIONS = Number(process.env.TEST_CHANCE_QUESTIONS ?? 60)
const NUMBERS = Number(process.env.TEST_CHANCE_QUESTIONS ?? 30)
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
/** For an Oracle that is not kept in Unicode: its texts in the type that has every letter there, and each of them written with the signs of a keyboard, because it reads a statement in its own alphabet. */
const inNationalTexts = (statement: string): string => statement.replace(/\bvarchar2\((\d+) char\)/g, 'nvarchar2($1)')
  .replace(/(\b(?:date|timestamp) )?'((?:[^']|'')*)'/g, (all, typed: string | undefined, text: string) => (typed === undefined ? `unistr('${text.replace(/[\\\u0080-\uffff]/g, (sign) => `\\${sign.charCodeAt(0).toString(16).padStart(4, '0')}`)}')` : all))
/** A database that takes statements. */
export const inShop = (shop: AskedShop, { isOld = false }: { isOld?: boolean } = {}): ChanceSource => ({
  connector: shop.connector,
  ignoresCase: ['mysql', 'mariadb', 'sqlserver'].includes(shop.system),
  // for Oracle an empty text is none
  ...(shop.system === 'oracle' && { held: (value) => (value === '' ? null : value) }),
  // a `timestamp` of these two knows only the seconds from 1970 on that fit into four bytes
  ...((shop.system === 'mysql' || shop.system === 'mariadb') && { held: (value, field) => ((field as { format?: string }).format === 'date-time' && value !== null && (value < '1970-01-01 00:00:01' || value > '2038-01-19 03:14:07') ? null : value) }),
  async make(id, fields, rows) {
    const table = `shop.chance_${id}`
    const named = Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, { ...field, column: columnIn(shop.system, name) }])) as Fields
    for (const statement of [...tableStatements(shop.system, named, rows, shop.t(table), shop.q), ...(shop.system === 'postgresql' ? endlessStatements(named, shop.t(table), shop.q) : [])]) await shop.run(isOld ? inNationalTexts(statement) : statement)
    await shop.grant(table)
    return { table, fields: named }
  },
  close: () => shop.close(),
})

/** The CRM and the support in one database, and the ERP in a PostgreSQL. `isOld`: an Oracle that is not kept in Unicode, with its texts in `NVARCHAR2`. */
export const besidePostgres = (open: () => Promise<AskedShop>, { isOld = false }: { isOld?: boolean } = {}) => async (): Promise<Record<'crm' | 'erp' | 'support', ChanceSource>> => {
  const [both, erp] = await Promise.all([open().then((shop) => inShop(shop, { isOld })), openPostgresAsked().then((shop) => inShop(shop))])
  return { crm: both, erp, support: both }
}

/** `moved`: customers have an old and a new number, and some stand twice in the CRM. `names`: a contact is a thing too, and names its customer. */
export type ChanceKind = 'plain' | 'moved' | 'names'
type Lines = ReadonlyArray<ReadonlyArray<unknown>>
type Open = () => Promise<Record<'crm' | 'erp' | 'support', ChanceSource>>

/** The company in its three sources. */
class Company {
  /** Of each table, as its source has them. */
  readonly rows: Record<string, Array<Array<string | null>>> = {}
  /** The connections to which `Open` and `open` are one state. */
  readonly anyCapitals: string[]
  private constructor(private readonly sources: Record<string, ChanceSource>, private readonly map: MapEntries, private readonly matches: MatchedCompany['matches']) {
    this.anyCapitals = Object.keys(sources).filter((name) => sources[name]!.ignoresCase)
  }

  /** Writes into the map where each table lies. */
  static async open(open: Open, map: MapEntries, given: Readonly<Record<string, ReadonlyArray<ReadonlyArray<string | null>>>>, matches: MatchedCompany['matches'] = []): Promise<Company> {
    const company = new Company(await open(), map, matches)
    // rows without a partner are everywhere here, and how many of them are too many is tried elsewhere
    const missing = { beside: 100, no_number: 100 }
    for (const link of Object.values(map.links)) Object.assign(link, { missing })
    for (const thing of Object.values(map.things!)) for (const part of Object.values(thing.in)) Object.assign(part, { missing })
    for (const [id, object] of Object.entries(map.objects)) {
      const source = company.sources[object.questions!.connection]!
      const named = Object.entries(object.fields)
      // a name goes from one source to another, where each letter counts. So no two of them may differ in their capitals alone
      const own = (value: string | null): string | null => (company.anyCapitals.length > 0 && value === 'kern' ? 'Kernig' : value)
      const rows = given[id]!.map((row) => row.map((value, at) => (source.held ? source.held(own(value), named[at]![1]) : own(value))))
      company.rows[id] = rows
      const all = rows.map((row): FigureRow => Object.fromEntries(named.map(([name, { type }], at) => [name, type === 'boolean' && row[at] !== null ? row[at] === 'true' : row[at]!])))
      const made = await source.make(id, columnsKept(object.fields), all)
      // what the map says of a field, and where its column lies
      Object.assign(object, { ...made, fields: Object.fromEntries(named.map(([name, field]) => [name, { ...field, ...('column' in made.fields[name]! && { column: made.fields[name].column }) }])) })
    }
    return company
  }
  async close(): Promise<void> { for (const source of new Set(Object.values(this.sources))) await source.close() }

  askable(role: string): Askable { return askableIn(this.map, role) }
  /** As the gateway asks it (`across` in `gateway.ts`). */
  async ask(question: CheckedQuestion, { tables, overThings }: Askable, role: string): Promise<Answered | { refused: string }> {
    const all = { question, tables, matches: Object.fromEntries(this.matches.map((match) => [match.id, match])) as never, asker: { ...MIA, roles: [role] }, limit: LIMIT, others: () => ({}), seesAll: () => true, outputSchema: null }
    const sources: Sources = {
      about: (connection, of, signal) => this.sources[connection]!.connector.forParts!({ areaId: 'sales', connection: 'warehouse', timeoutMs: 30_000, tables: of as unknown as JsonObject[] }, signal),
      ask: (connection, _part, operation, rowsInto, signal) =>
        this.sources[connection]!.connector.read(callOf(operation as unknown as JsonObject, { query: 'not looked at here' }, { outputSchema: null, timeoutMs: 60_000, rowsInto }), signal),
    }
    const options = { signal: AbortSignal.timeout(120_000) }
    if (isAcross(question) && overThings) return askNumbers({ ...all, question, overThings }, sources, options)
    const planned = planOf(all)
    return planned.ok ? askAcross(all, planned.plan, sources, options) : { refused: `${planned.why}: ${planned.message}` }
  }
}
const linesOf = (outcome: Extract<ToolOutcome, { kind: 'done' }>): Array<Array<string | null>> => (outcome.output as unknown as { rows: Lines }).rows.map((line) => line.map((value) => (value === null ? null : String(value))))
/** Several at a time, as people ask. */
async function forEach<T>(all: readonly T[], work: (one: T, at: number) => Promise<void>): Promise<void> {
  let next = 0
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let at = next++; at < all.length; at = next++) await work(all[at]!, at) }))
}

const askableIn = (map: MapEntries, role: string): Askable => askableOf(map, Object.keys(map.objects), () => true, [role], { ...THREE_ACROSS, things: Object.keys(map.things!) })
/** One question after the other multiplies with the rate of the row, or divides by it. */
const WAYS = ['by', 'per'] as const

/** `open`: the sources of the CRM, the ERP and the support. `odd`: with values on which programs stumble. So many questions are asked for each of two people. */
export function acrossByChance(title: string, open: Open, { kind = 'plain', isSmall = false, odd = null, matched, isKept = false, isRated = false }: { /** The amounts are in several currencies, each with the exchange rate of its row. */ isRated?: boolean; kind?: ChanceKind; isSmall?: boolean; odd?: OddKind | null; /** The sources have cents and thousands. */ isKept?: boolean; /** With customers who moved, and matches that know partners of some. */ matched?: MatchedKind } = {}, questions = QUESTIONS): void {
  describe(`questions by chance of an agent over ${title}`, () => {
    const known = matched ? matchedCompany(matched, threeSources(SEED + 4, 80), SEED) : null
    const kept = isKept ? keptCompany(THREE_MAP, threeSources(SEED + 4, 80)) : null
    const rated = isRated ? ratedCompany(THREE_MAP, threeSources(SEED + 4, 80), SEED) : null
    const map: MapEntries = known?.map ?? kept?.map ?? rated?.map ?? structuredClone(kind === 'plain' ? THREE_MAP : kind === 'moved' ? THREE_MOVED_MAP : namingMap('crm'))
    let company: Company
    beforeAll(async () => {
      const plain = odd ? withOddValues(threeSources(SEED + 4, isSmall ? 6 : 80), SEED, { kind: odd }) : threeSources(SEED + 4, isSmall ? 6 : 80)
      const given = kind === 'plain' ? plain : withMoves(plain, SEED)
      company = await Company.open(open, map, known?.rows ?? kept?.rows ?? rated?.rows ?? { ...given, person: given.contact! }, known?.matches)
    }, 300_000)
    afterAll(() => company?.close(), 60_000)

    for (const role of ['boss', 'sales']) {
      test(`each has the lines of one database that has all tables (${role})`, async () => {
        const { rows, anyCapitals } = company
        const isAny = anyCapitals.length > 0
        const askable = company.askable(role)
        const inEuros = rated && askableIn(rated.inEuros, role)
        /** `truth`: the same question to the company that has everything in euros. */
        const found: Array<{ text: string; question: CheckedQuestion; truth: CheckedQuestion }> = []
        for (let at = (SEED * 2 + (role === 'boss' ? 0 : 1)) * 5_000_000; found.length < questions; at++) {
          const asked = odd ? oddQuestion(askThree(at), odd) : askThree(at)
          const plain = isAny ? asked.replaceAll("'kern'", "'Kernig'") : asked
          const text = rated ? withRates(plain, WAYS[found.length % 2]!) : plain
          const checked = checkQuestion(text, askable, { today: THREE_TODAY, limit: LIMIT })
          const truth = inEuros ? checkQuestion(plain, inEuros, { today: THREE_TODAY, limit: LIMIT }) : checked
          if (checked.ok && truth.ok && (!rated || text !== plain)) found.push({ text, question: checked.question, truth: truth.question })
        }
        // nobody gets a pair out of a list that they may not see as a whole (docs/agents/matching.md), and the answer says so
        const isWhole = ({ from, to }: MatchedCompany['matches'][number]): boolean => [from, to].every(({ object }) => askable.tables.find(({ id }) => id === object)!.seen?.where === null)
        const open = known?.matches.filter(isWhole) ?? []
        const ofRates = rated && inEuros ? await Promise.all(WAYS.map((way) => answersOfOne(found.map(({ truth }) => truth), inEuros.tables, rowsInEuros(map, rows, way), role, anyCapitals))) : null
        const right = ofRates ? found.map((_, at) => ofRates[at % 2]![at]!) : await answersOfOne(found.map(({ question }) => question), kept ? tablesInFull(askable.tables) : askable.tables, kept ? rowsInFull(map, rows) : rows, role, anyCapitals, known ? pairsSeen(known.pairs, open, askable.tables, rows, role) : {})
        const wrong: unknown[] = []
        const refused = new Map<string, number>()
        let [several, unkept, byMatch] = [0, 0, 0]
        await forEach(found, async ({ text, question }, at) => {
          const [answered, one] = [await company.ask(question, askable, role), right[at]]
          // with more digits than can be kept exactly in the one database. A source that keeps more of them may have an answer
          if (!one) { unkept++; if ('refused' in answered || (answered.outcome.kind !== 'done' && !/more digits than/.test(answered.outcome.message))) wrong.push({ text, why: answered }); return }
          if ('refused' in answered) { refused.set(answered.refused, (refused.get(answered.refused) ?? 0) + 1); return }
          const { outcome, told } = answered
          // it says so as soon as a number has all 34, because nothing tells whether there were more
          if (outcome.kind !== 'done' && outcome.message.includes('more digits than the 34 that MongoDB keeps')) { refused.set('34 digits', (refused.get('34 digits') ?? 0) + 1); return }
          if (outcome.kind !== 'done') { wrong.push({ text, why: `${outcome.code}: ${outcome.message}` }); return }
          const isOne = new Set(told.parts.map(({ connection }) => connection)).size === 1
          if (!isOne) several++
          if (told.matches.length > 0) byMatch++
          if (told.matches.some((id) => !open.some((one) => one.id === id)) && !outcome.notes.some((note) => note.includes('may not see all records'))) wrong.push({ text, why: 'It does not say that a match gave no pair.' })
          // where capitals and accents stand in the order of a text, says the database, when one of them has all that the question needs (docs/agents/questions.md)
          const inOrder = question.order.length > 0 && !isOne
          const sorted = (lines: Lines): string[] => { const all = lines.map((line) => (isAny ? JSON.stringify(line).toLowerCase() : JSON.stringify(line))); return inOrder ? all : all.sort() }
          const [got, wanted] = [sorted(linesOf(outcome)), sorted(kept ? asShown(one.rows, question, askable.tables) : rated ? shownInEuros(one.rows, question) : one.rows)]
          // of a list without an order that is longer than what may come back, each choice of lines is right
          const isOpen = one.more && !inOrder
          const first = got.findIndex((line, place) => line !== wanted[place])
          if (got.length !== wanted.length || (!isOpen && first >= 0)) wrong.push({ text, at: first, got: got.slice(Math.max(first, 0), first + 4), wanted: wanted.slice(Math.max(first, 0), first + 4), lines: [got.length, wanted.length] })
        })
        console.log(`[chance] ${title} (${role}): ${found.length} questions, ${several} of several sources, ${known ? `${byMatch} by a match, ` : ''}${unkept > 0 ? `${unkept} with too many digits, ` : ''}${wrong.length} wrong`, JSON.stringify([...refused].sort((one, two) => two[1] - one[1]).slice(0, 5)))
        expect(wrong.slice(0, 6)).toEqual([])
        expect(several).toBeGreaterThan(questions / 2)
        if (known) expect(byMatch).toBeGreaterThan(questions / 10)
        expect([...refused.values()].reduce((sum, one) => sum + one, 0)).toBeLessThan(questions / 10)
      }, Math.max(120_000, questions * 2_000))
    }
  })
}

/** Numbers of the map, each held against a count by hand. `ignoresCase`: `Open` and `open` are one word in one of the sources. */
export function numbersByChance(title: string, open: Open, { ignoresCase = false, isKept = false }: { ignoresCase?: boolean; /** The sources have cents and thousands, and the smallest coins of each currency. */ isKept?: boolean } = {}, count = NUMBERS): void {
  describe(`numbers by chance of an agent over ${title}`, () => {
    const numbers = new NumbersByChance(SEED, count, ignoresCase)
    let company: Company
    const { map, rows } = isKept ? keptCompany(numbers.map(), numbers.rows, { isPlain: true }) : { map: numbers.map(), rows: numbers.rows }
    beforeAll(async () => { company = await Company.open(open, map, rows) }, 300_000)
    afterAll(() => company?.close(), 60_000)

    test('each is what somebody counts by hand', async () => {
      const askable = company.askable('boss')
      const asked = numbers.questions(isKept ? rowsInFull(map, company.rows) : company.rows)
      await forEach(asked, async (one) => {
        const checked = checkQuestion(one.text, askable, { today: NUMBERS_TODAY, limit: LIMIT })
        if (!checked.ok) return numbers.hold(one, { why: checked.problems.map(({ message }) => message).join(' ') })
        const answered = await company.ask(checked.question, askable, 'boss')
        if ('refused' in answered) return numbers.hold(one, { why: answered.refused })
        const { outcome } = answered
        numbers.hold(one, outcome.kind === 'done' ? { lines: linesOf(outcome), notes: outcome.notes } : { why: `${outcome.code}: ${outcome.message}` })
      })
      console.log(`[numbers] ${title}: ${count} numbers, ${asked.length} questions, ${numbers.wrong.length} wrong`, JSON.stringify(numbers.tally))
      expect(numbers.wrong.slice(0, 6)).toEqual([])
      expect(numbers.tally['lines with a value']).toBeGreaterThan(count)
    }, Math.max(120_000, count * 10_000))
  })
}
