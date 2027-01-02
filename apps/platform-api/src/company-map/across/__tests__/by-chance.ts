/**
 * Questions made by chance, on the way that a person's question goes in Cowork: the map that counts, the statement of each part as a text, its check, the right of the person, the turn at the
 * source, real connections, and the closed process. Each answer is held against one database that has all tables. What each kind of database gets without Cowork is tried in
 * `packages/agent-runtime/src/ontology-checks/__tests__/parts-tests.ts`, and the plans alone in `packages/data-across/src/run/__tests__/by-chance.test.ts`, with the same company and questions.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { SqlEngine } from '@nexgile/agent-ontology/from-sql'
import { QUESTION_SQL } from '@nexgile/agent-ontology/questions'
import { alikeOf, type Askable, askableOf, checkQuestion, type CheckedQuestion, columnsOfLines, type MapEntries, sayAlike, writtenAlike } from '@nexgile/agent-spec/asked'
import { besideOf } from '@nexgile/data-across/differ'
import { answersOfOne, askThree, asShown, columnsKept, dice, keptCompany, matchedCompany, type MatchedCompany, type MatchedKind, namingMap, type OddKind, oddQuestion, pairsSeen, ratedCompany, rowsInEuros, rowsInFull, shownInEuros, tablesInFull, THREE_ACROSS, THREE_MAP, THREE_MOVED_MAP, threeSources, withMoves, withOddValues, withRates } from '@nexgile/data-across/bench'
import type { DataConnection, DataConnectionBody, DataRowsTable, DataShown, DataSystem } from '@nexgile/platform-client'
import { columnIn, endlessStatements, tableStatements } from '../../../../../../packages/agent-runtime/src/testing/figures.ts'
import { openShop } from '../../../data-connections/__tests__/data-world.ts'
import { type AnyShop, bodyOf } from '../../../data-connections/__tests__/systems-tests.ts'
import { sourcesEnv } from '../../sources/env.ts'
import { takeInWhatIsNew } from '../../sources/jobs.ts'
import { type AcrossWorld, acrossWorld } from './across-world.ts'

const SEED = Number(process.env.TEST_CHANCE_SEED ?? 1)
const AT_ONCE = 4
/** So many lines a source gives for one question to every third one. What comes behind them begins with values of a row, which then stand in the statement. */
const FEW_LINES = 7
/** A connection may bring 1,000 rows, and the last one of them only says that there are more. */
const LINES = 999
/** The sources sign people in by their own clocks, so the one of the test is right too. That their days begin at other hours is no matter here: each question names the day. */
const TODAY = new Date().toISOString().slice(0, 10)

type Fields = MapEntries['objects'][string]['fields']
type Rows = Array<Array<string | null>>
/** A source in which the tables of the company are made, and which is then connected. */
export interface ChanceShop {
  /** Whether `Open` and `open` are one state is a matter of the source, and a key counts each letter. So no two names may differ in capitals alone there. */
  ignoresCase: boolean
  /** The rows as the source can have them: one that gives its records a number of its own, or that has no word for "nothing". */
  held?(id: string, fields: Fields, rows: Rows): Rows
  make(id: string, fields: Fields, rows: Rows): Promise<unknown>
  /** What the map says about a table, and about a field whose column has another name. */
  lies(id: string, field?: string): string | undefined
  /** The name of the column itself. */
  column(id: string, field: string): string
  connect(a: AcrossWorld, name: string): Promise<DataConnection>
  close(): Promise<unknown>
}
interface SqlShop {
  system: Extract<DataSystem, SqlEngine>
  run(statement: string): Promise<unknown>
  body(name: string): DataConnectionBody
  grant(table: string): Promise<unknown>
  close(): Promise<unknown>
}
const quotedIn = (system: SqlShop['system'], name: string): string => QUESTION_SQL[system].quoted(columnIn(system, name))
const placeIn = (system: SqlShop['system'], table: string): string => table.split('.').map((name) => quotedIn(system, name)).join('.')
const placeOf = (id: string): string => `sales.chance_${id.replace('-', '_')}`

/** A database with a schema `sales` that the connection may read. */
const ofSql = (shop: SqlShop): ChanceShop => ({
  ignoresCase: shop.system === 'sqlserver',
  async make(id, fields, rows) {
    const names = Object.entries(fields)
    const all = rows.map((row) => Object.fromEntries(names.map(([name, { type }], at) => [name, type === 'boolean' && row[at] !== null ? row[at] === 'true' : row[at]!])))
    const [place, quoted] = [placeIn(shop.system, placeOf(id)), QUESTION_SQL[shop.system].quoted]
    for (const statement of [...tableStatements(shop.system, fields, all, place, quoted), ...(shop.system === 'postgresql' ? endlessStatements(fields, place, quoted) : [])]) await shop.run(statement)
    await shop.grant(placeOf(id))
  },
  lies: (id, field) => (field === undefined ? placeOf(id) : undefined),
  column: (_, field) => columnIn(shop.system, field),
  connect: (a, name) => a.x.connected(shop.body(name), { seen: { schemas: [columnIn(shop.system, 'sales')], tables: [] } }),
  close: () => shop.close(),
})
/** `zone`: it writes its times by this clock and says nothing of it in the table, so its connection has to. `encoding`: it is not kept in UTF-8. */
export async function postgresShop(zone?: string, encoding?: string): Promise<ChanceShop> {
  const shop = await openShop({ encoding })
  const own = ofSql({ system: 'postgresql', run: (text) => shop.admin.query(text), body: (name) => { const body = shop.body({ name }); return { ...body, settings: { ...body.settings, ...(zone !== undefined && { time_zone: zone }) } } }, grant: (table) => shop.admin.query(`grant select on ${placeIn('postgresql', table)} to ${shop.reader}`), close: () => shop.close() })
  if (zone === undefined) return own
  return {
    ...own,
    async make(id, fields, rows) {
      await own.make(id, fields, rows)
      for (const [name, field] of Object.entries(fields)) if ((field as { format?: string }).format === 'date-time') await shop.admin.query(`set time zone 'UTC'; alter table ${placeIn('postgresql', placeOf(id))} alter column "${name}" type timestamp using "${name}"::timestamptz at time zone '${zone}'`)
    },
  }
}
/** One of the other kinds, as its own tests open it. */
export async function shopOf(system: SqlShop['system'], shop: AnyShop): Promise<ChanceShop> {
  await shop.makeSchema(columnIn(system, 'sales'))
  return ofSql({ system, run: (text) => shop.run(text), body: (name) => bodyOf(shop.connections.warehouse!, name), grant: (table) => shop.grant(columnIn(system, table)), close: () => shop.close() })
}

/** What the company calls its three sources here: the world has a CRM and an ERP of its own. */
const NAMES: Readonly<Record<string, string>> = { crm: 'Club', erp: 'Books', support: 'Desk' }
const keyOf = (connection: string): string => NAMES[connection]!.toLowerCase()
/** `moved`: customers have an old and a new number, and some stand twice in the CRM. `names`: a contact is a thing too, and names its customer. */
export type ChanceKind = 'plain' | 'moved' | 'names'
/** The same map with these names, and with ids as the company map has them. */
export const inCowork = (map: MapEntries): MapEntries => JSON.parse(JSON.stringify(map).replaceAll('"invoice_line"', '"invoice-line"').replaceAll(/"(crm|erp|support)"/g, (_, name: string) => `"${keyOf(name)}"`)) as MapEntries

type Given = Readonly<Record<string, ReadonlyArray<ReadonlyArray<string | null>>>>
/** As people write it on the page: what counts is approved there. Who sees which rows is said at the connection, and here it is everybody (ways-around.integration.ts tries the others). */
function entriesOf(own: MapEntries, shops: Readonly<Record<string, ChanceShop>>, matches: MatchedCompany['matches']): Record<string, Record<string, unknown>> {
  const plain = (entry: object) => { const { id: _id, state: _state, approved: _approved, source: _source, owner: _owner, valid: _valid, ...kept } = entry as Record<string, unknown>; return kept }
  const described = (id: string, fields: object, shop: ChanceShop) => Object.fromEntries(Object.entries(fields).map(([name, field]) => { const column = shop.lies(id, name); return [name, { ...field, description: 'Made up.', ...(column !== undefined && { column }) }] }))
  const missing = { beside: 100, no_number: 100 }
  return {
    ...Object.fromEntries(Object.entries(own.objects).map(([id, object]) => {
      const shop = shops[object.questions!.connection]!
      return [`object/${id}`, { ...plain(object), table: shop.lies(id), fields: described(id, object.fields, shop), questions: { ...object.questions!, rows: [{ who: 'role:sales', all: true }] } }]
    })),
    ...Object.fromEntries(matches.map(({ id, ...match }) => [`match/${id}`, { ...match }])),
    // who the partners are stands at the match, and only a question has the two together
    ...Object.fromEntries(Object.entries(own.things!).map(([id, thing]) => { const kept = plain(thing); return [`thing/${id}`, { ...kept, in: Object.fromEntries(Object.entries(kept.in as object).map(([part, { paired: _paired, ...one }]) => [part, { ...one, missing }])) }] })),
    ...Object.fromEntries(Object.entries(own.links).map(([id, link]) => [`link/${id}`, { ...plain(link), missing }])),
    ...Object.fromEntries(Object.entries(own.numbers).map(([id, number]) => [`number/${id}`, plain(number)])),
  }
}

type Lines = ReadonlyArray<ReadonlyArray<string | null>>
/** The name of a customer is that of the CRM. Where it has none the answer shows that of the ERP and says so, which one database does not do. */
function withoutFilled(rows: Lines, differs: readonly string[], { tables, keys, columns }: CheckedQuestion): Lines {
  // the first records are named one by one, and the others are counted
  if (!differs.some((one) => (one.startsWith('name') && one.includes(' has none, so this is the one of ')) || one.startsWith('The systems do not say the same about more of these records either: name of '))) return rows
  const names = new Set(tables.filter(({ id }) => id === 'customer').map(({ as }) => `${as}.name`))
  const isName = columns.map(({ from }) => { const key = 'key' in from ? keys[from.key] : undefined; return key?.kind === 'field' && names.has(key.field) })
  return rows.map((row) => row.map((value, at) => (isName[at] && value?.startsWith('Debtor ') ? null : value)))
}

/** What somebody sees who gets only some rows: those with one of these values, and no row without a value. All rows of the others. */
const SEEN: Readonly<Record<string, readonly [field: string, values: readonly string[]]>> = {
  account: ['region', ['North', "L'Aquila", '100%', 'a_b', "'; DROP TABLE x; --"]], debtor: ['country', ['DE', 'AT']], invoice: ['state', ['open', 'waiting', '/* no */']], client: ['language', ['de', 'fr']], ticket: ['company', ['10']],
}

/** What nobody sees as it is: not at all, or only a part of it. */
const HIDDEN: Readonly<Record<string, Readonly<Record<string, DataShown>>>> = {
  account: { region: 'nothing', name: 'last_four', rating: 'whether' }, debtor: { credit: 'nothing', country: 'last_four' }, invoice: { state: 'last_four' }, client: { language: 'whether' }, ticket: { minutes: 'nothing', surname: 'last_four' },
}
const shownAs = (value: string | null, shown: DataShown | undefined): string | null =>
  value === null || shown === undefined ? value : shown === 'nothing' ? null : shown === 'whether' ? 'yes' : value.length > 7 ? `...${value.slice(-4)}` : '...'
/** What a question does with these columns. In a list a text stands there as it is, and for everything else a part of a value is not enough. */
function usesHidden(question: CheckedQuestion, askable: Askable): { nothing: boolean; whole: boolean } {
  const { tables, chosen, where, keys, isGrouped, columns, having, order } = question
  const text = JSON.stringify([tables, chosen, where, isGrouped ? keys : keys.filter((key, at) => key.kind !== 'field' || order.some(({ by }) => 'key' in by && by.key === at)), columns, having, order])
  const shown = keys.flatMap((key) => (key.kind === 'field' ? [key.field] : []))
  const tableOf = (path: string) => {
    const [as, field] = path.split('.') as [string, string]
    const table = askable.tables.find(({ id }) => id === [...tables, ...(chosen ?? []).flatMap((one) => one.tables)].find((one) => one.as === as)?.id)!
    return { table, field }
  }
  const isText = (path: string): boolean => { const { table, field } = tableOf(path); const { type, format } = table.fields[field]! as { type: string; format?: string }; return type === 'string' && format === undefined }
  const isHidden = (path: string): DataShown | undefined => {
    const { table, field } = tableOf(path)
    const from = table.thing?.from[field]
    return from ? HIDDEN[table.thing!.parts.find(({ name }) => name === from.part)!.table.id]?.[from.field] : HIDDEN[table.id]?.[field]
  }
  const whole = [...[...text.matchAll(/"(t\d+\.\w+)"/g)].map(([, path]) => path!), ...shown.filter((path) => !isText(path))]
  return { nothing: [...shown, ...whole].some((path) => isHidden(path) === 'nothing'), whole: whole.some((path) => isHidden(path) !== undefined) }
}

export type OpenShops = () => Promise<{ crm: ChanceShop; support: ChanceShop; close(): Promise<unknown> }>
export interface Company {
  a: AcrossWorld
  /** Of each table, as its source has them. */
  rows: Record<string, Rows>
  /** The connections to which `Open` and `open` are one state. */
  anyCapitals: string[]
  /** From now on whoever asks gets only some rows of each source, and these are them. */
  seesSome(): Promise<Record<string, Rows>>
  /** From now on some columns are hidden from everybody, and these are the rows as they come out. */
  hides(rows: Record<string, Rows>): Promise<Record<string, Rows>>
  close(): Promise<void>
}
/** An organisation with these three sources, and with this map approved in it. `given`: the rows of each table, by the name that it has in `world.ts`. */
export async function openCompany(own: MapEntries, given: Given, open: OpenShops, matches: MatchedCompany['matches'] = []): Promise<Company> {
  const [a, { crm, support, close }, erp] = await Promise.all([acrossWorld(undefined, undefined, { entries: {} }), open(), postgresShop()])
  const shops: Readonly<Record<string, ChanceShop>> = { [keyOf('crm')]: crm, [keyOf('erp')]: erp, [keyOf('support')]: support }
  const anyCapitals = Object.keys(shops).filter((name) => shops[name]!.ignoresCase)
  const rows: Record<string, Rows> = {}
  for (const [id, { fields, questions: asked }] of Object.entries(own.objects)) {
    const shop = shops[asked!.connection]!
    const all = given[id.replace('-', '_')]!.map((row) => row.map((value) => (anyCapitals.length > 0 && value === 'kern' ? 'Kernig' : value)))
    rows[id] = shop.held?.(id, fields, all) ?? all
    await shop.make(id, columnsKept(fields), rows[id]!)
  }
  const connections: Record<string, DataConnection> = {}
  for (const [name, shop] of Object.entries(shops)) connections[name] = await a.limits(await shop.connect(a, name[0]!.toUpperCase() + name.slice(1)), { rows: LINES + 1 } as never)
  await takeInWhatIsNew(sourcesEnv(a.deps))
  for (const [key, content] of Object.entries(entriesOf(own, shops, matches))) { await a.write(key, content); await a.approve(key) }
  const seesSome = async (): Promise<Record<string, Rows>> => {
    await a.fields(a.editor, Object.fromEntries(Object.entries(SEEN).map(([id, [, values]]) => [`of ${id}`, [...values]])))
    for (const [name, connection] of Object.entries(connections)) {
      const shop = shops[name]!
      const there = (await a.x.call(a.admin, 'GET', `${a.x.at(connection.id)}/tables?limit=100`, undefined, 200)).items as Array<{ schema: string; name: string }>
      const rules = Object.entries(own.objects).filter(([, { questions: asked }]) => asked!.connection === name).map(([id]): DataRowsTable => {
        const place = there.find((one) => `${one.schema}.${one.name}`.toLowerCase() === shop.lies(id)!.toLowerCase())!
        const field = SEEN[id]?.[0]
        return { schema: place.schema, name: place.name, ...(field === undefined ? { sees: 'all', column: null, is: null, field: null } : { sees: 'own', column: shop.column(id, field), is: 'field', field: `of ${id}` }) }
      })
      await a.set(connection, { rows: { by: 'column', tables: rules } })
    }
    return Object.fromEntries(Object.entries(rows).map(([id, all]) => {
      const [field, values] = SEEN[id] ?? []
      if (field === undefined) return [id, all]
      const [at, isAny] = [Object.keys(own.objects[id]!.fields).indexOf(field), anyCapitals.includes(own.objects[id]!.questions!.connection)]
      return [id, all.filter((row) => values!.some((value) => (isAny ? value.toLowerCase() === row[at]?.toLowerCase() : value === row[at])))]
    }))
  }
  const hides = async (rows: Record<string, Rows>): Promise<Record<string, Rows>> => {
    for (const [name, connection] of Object.entries(connections)) {
      const own_ = Object.entries(own.objects).filter(([, { questions: asked }]) => asked!.connection === name).map(([id]) => id)
      await a.set(connection, { hidden: own_.flatMap((id) => Object.entries(HIDDEN[id] ?? {}).map(([field, shown]) => ({ schema: null, table: shops[name]!.lies(id)!.split('.').at(-1)!, column: shops[name]!.column(id, field), shown }))) })
    }
    // no answer has a part of a number in it
    const comesOut = (id: string, value: string | null, [name, { type }]: [string, { type: string }]): string | null => { const shown = HIDDEN[id]?.[name]; return shownAs(value, shown && type !== 'string' ? 'nothing' : shown) }
    return Object.fromEntries(Object.entries(rows).map(([id, all]) => { const fields = Object.entries(own.objects[id]!.fields); return [id, all.map((row) => row.map((value, at) => comesOut(id, value, fields[at]!)))] }))
  }
  return { a, rows, anyCapitals, seesSome, hides, close: async () => { await a.close(); await erp.close(); await crm.close(); await support.close(); await close() } }
}

const withoutExample = (note: string): string => note.replace(/, such as ".*"(?=, and each of them )/s, '')
/** One question after the other multiplies with the rate of the row, or divides by it. */
const WAYS = ['by', 'per'] as const

/** `open`: where the customers of the CRM and the tickets of the support lie. The invoices are in a PostgreSQL. `questions`: so many have an answer from more than one source. */
export function chanceTests(title: string, open: OpenShops, questions: number, { kind = 'plain', isSmall = false, odd = null, anyBlanks = true, seesSome = false, hides = false, matched, isKept = false, isRated = false }: { /** The amounts are in several currencies, each with the exchange rate of its row. */ isRated?: boolean; /** As in `withOddValues`. */ anyBlanks?: boolean; /** The sources have cents and thousands. */ isKept?: boolean; kind?: ChanceKind; /** With customers who moved, and matches that know partners of some. */ matched?: MatchedKind; /** Each table has no row, one, or a few. */ isSmall?: boolean; /** Values on which programs stumble, in the rows and in the questions. */ odd?: OddKind | null; /** Whoever asks gets only some rows of each source. */ seesSome?: boolean; /** And then some columns are hidden, or shown in part. */ hides?: boolean } = {}): void {
  const plain = threeSources(SEED + 4, 80)
  const roll = dice(SEED + 5)
  if (isSmall) for (const [id, all] of Object.entries(plain)) plain[id] = all.slice(0, roll.one([0, 1, 1, 5]))
  const known = matched ? matchedCompany(matched, plain, SEED) : null
  const moved = kind === 'plain' ? (odd ? withOddValues(plain, SEED, { kind: odd, anyBlanks }) : plain) : withMoves(plain, SEED)
  const { contact, ...others } = moved
  const kept = isKept ? keptCompany(THREE_MAP, plain) : null
  const rated = isRated ? ratedCompany(THREE_MAP, plain, SEED) : null
  const own = inCowork(known?.map ?? kept?.map ?? rated?.map ?? (kind === 'plain' ? THREE_MAP : kind === 'moved' ? THREE_MOVED_MAP : namingMap('crm')))
  const tables = Object.keys(own.objects)
  describe(`questions by chance over ${title}`, () => {
    let company: Company
    beforeAll(async () => {
      company = await openCompany(own, known?.rows ?? kept?.rows ?? rated?.rows ?? (kind === 'names' ? { ...others, person: contact! } : moved), open, known?.matches)
    }, 240_000)
    afterAll(() => company?.close(), 60_000)

    /** Asks so many questions of somebody to whom the sources give these rows. `isHiding`: with some of their columns hidden. */
    const held = async (rows: Record<string, Rows>, isHiding: boolean, questions: number): Promise<void> => {
      const { a, anyCapitals } = company
      const isAny = anyCapitals.length > 0
      const askableIn = (map: MapEntries) => askableOf(map, tables, () => true, ['boss'], { things: Object.keys(own.things!), connections: THREE_ACROSS.connections.map(keyOf) })
      const askable = askableIn(own)
      const inEuros = rated && askableIn(inCowork(rated.inEuros))
      /** `truth`: the same question to the company that has everything in euros. */
      const found: Array<{ text: string; question: CheckedQuestion; truth: CheckedQuestion }> = []
      for (let at = SEED * 9_000_000 + (isHiding ? 1_000_000 : 0); found.length < questions; at++) {
        const asked = askThree(at).replaceAll('current_date', `date '${TODAY}'`)
        const plain = (odd ? oddQuestion : String)(isAny ? asked.replaceAll("'kern'", "'Kernig'") : asked, odd ?? undefined)
        const text = rated ? withRates(plain, WAYS[found.length % 2]!) : plain
        const checked = checkQuestion(text, askable, { today: TODAY, limit: LINES })
        const truth = inEuros ? checkQuestion(plain, inEuros, { today: TODAY, limit: LINES }) : checked
        // of names that are written in several ways, only the questions whose lines go by one of them
        const isMeant = (one: CheckedQuestion): boolean => (!rated || text !== plain) && (odd !== 'ways' || columnsOfLines(one, askable, [], true).length > 0)
        if (checked.ok && truth.ok && isMeant(checked.question)) found.push({ text, question: checked.question, truth: truth.question })
      }
      // a system may give each of its records a number of its own. Of two partners of one record the one with the lower number counts
      const keyOf_ = (object: string, key: string): string => company.rows[object]![known!.rows[object]!.findIndex((row) => row[0] === key)]![0]!
      const paired = known && Object.fromEntries(known.matches.map(({ id, from, to }) => [id, known.pairs[id]!.map((pair) => ({ from: keyOf_(from.object, pair.from), to: keyOf_(to.object, pair.to) })).sort((one, other) => (one.from < other.from ? -1 : 1))]))
      const pairs = known ? pairsSeen(paired!, known.matches, askable.tables, rows, 'boss') : {}
      const inOne = (questions: readonly CheckedQuestion[]) => answersOfOne(questions, kept ? tablesInFull(askable.tables) : askable.tables, kept ? rowsInFull(own, rows) : rows, 'boss', anyCapitals, pairs)
      const ofRates = inEuros ? await Promise.all(WAYS.map((way) => answersOfOne(found.map(({ truth }) => truth), inEuros.tables, rowsInEuros(own, rows, way), 'boss', anyCapitals))) : null
      const right = ofRates ? found.map((_, at) => ofRates[at % 2]![at]!) : await inOne(found.map(({ question }) => question))
      // "West" and "west" are one line in an answer, which says so. The one database counts them together too, and the answer has to have its lines and to say the same
      const ways = found.flatMap(({ question }, at) => (right[at] ? columnsOfLines(question, askable, right[at].rows, right[at].more || right[at].rows.length >= question.limit).map((one) => ({ at, ...one })) : []))
      const asked = ways.filter(({ asks }) => asks !== null)
      const values = asked.length === 0 ? [] : await inOne(asked.map(({ asks }) => asks!))
      for (const [place, one] of asked.entries()) one.values = values[place]!.rows.flatMap(([value]) => (value?.trim() ? [value] : []))
      const alike = Map.groupBy(ways.flatMap(({ at, asks: _, values: all, ...column }) => { const one = alikeOf(column, all, true); return one === null ? [] : [{ at, one }] }), ({ at }) => at)
      const changed = [...alike].map(([at, columns]) => ({ at, columns: columns.map(({ one }) => one) }))
      const putTogether = async (all: typeof changed): Promise<typeof right> => (all.length === 0 ? [] : inEuros
        ? (await Promise.all(all.map(({ at, columns }) => answersOfOne([writtenAlike(found[at]!.truth, inEuros, columns)], inEuros.tables, rowsInEuros(own, rows, WAYS[at % 2]!), 'boss', anyCapitals)))).flat()
        : await inOne(all.map(({ at, columns }) => writtenAlike(found[at]!.question, askable, columns))))
      const together = await putTogether(changed)
      const apart = [...right]
      for (const [place, { at }] of changed.entries()) right[at] = together[place]!
      const alikeAt = new Map(changed.map(({ at, columns }) => [at, columns.map((column) => ({ column, note: sayAlike(column, true) }))]))
      const wrong: unknown[] = []
      const refused = new Map<string, number>()
      let several = 0
      let [closed, said, unkept, byMatch] = [0, 0, 0, 0]
      let next = 0
      const work = async (): Promise<void> => {
        for (let at = next++; at < found.length; at = next++) {
          const { text, question } = found[at]!
          const isFew = at % 3 === 1
          const { answer, question: asked } = await a.ask(text, isFew ? { env: { linesAtOnce: FEW_LINES } } : {})
          const uses = isHiding ? usesHidden(question, askable) : null
          if (uses?.nothing || uses?.whole) {
            closed++
            const isSaid = uses.nothing && /is hidden/.test(asked.message ?? '') || uses.whole && /^Only a part of /.test(asked.message ?? '')
            if (isSaid) said++
            // some have no plan at all, and hear that first
            if (answer || (!isSaid && asked.reason !== 'not_possible')) wrong.push({ text, uses, why: `${asked.state} ${asked.reason}: ${asked.message}`, got: answer?.rows.slice(0, 3) })
            continue
          }
          const one = right[at]
          // with more digits than can be kept exactly in the one database. A source that keeps more of them may have an answer
          if (!one) { unkept++; if (!answer && !/more digits than/.test(asked.message ?? '')) wrong.push({ text, why: `${asked.state} ${asked.reason}: ${asked.message}` }); continue }
          if (!answer) {
            const why = `${asked.state} ${asked.reason}: ${asked.message}`
            refused.set(why, (refused.get(why) ?? 0) + 1)
            // what has no plan is said, with a way round it, and so is a source that gives too few lines at once. Nothing else may be refused here
            if (asked.reason !== 'not_possible' && !(isFew && /gives 7 lines at once|needs more than 60 questions/.test(asked.message ?? ''))) wrong.push({ text, why })
            continue
          }
          // where capitals and accents stand in the order of a text, says the database, when one of them has all that the question needs (docs/agents/questions.md)
          const isOne = answer.from.length === 1
          if (!isOne) several++
          if (answer.notes.some((note) => / the match ".+" says which one /.test(note))) byMatch++
          const inOrder = question.order.length > 0 && !isOne
          const sorted = (lines: Lines): string[] => { const all = lines.map((line) => (isAny ? JSON.stringify(line).toLowerCase() : JSON.stringify(line))); return inOrder ? all : all.sort() }
          // a system in which capitals do not count has put them together itself, and may show the same way of writing in each of its lines: then nobody can know that there is another one
          const isShown = (note: string): boolean => columnsOfLines(question, askable, answer.rows, answer.rows.length >= question.limit).some(({ asks, values, ...column }) => note.startsWith(column.of) && (asks !== null || alikeOf(column, values, true) !== null))
          // which of them it names as an example goes by the line that came first
          const isSaid = (note: string): boolean => answer.notes.some((one) => withoutExample(one) === withoutExample(note))
          // a list of records, each with its key, has nothing to put together: the other sources are asked about them
          const isOfRecords = besideOf({ question, tables: askable.tables, isOpen: () => true }) !== null
          const all = isOfRecords ? [] : (alikeAt.get(at) ?? [])
          const says = all.filter(({ note }) => !isAny || isSaid(note) || isShown(note))
          const unsaid = says.flatMap(({ note }) => (isSaid(note) ? [] : [note]))
          const { rows: lines, more } = (isOfRecords || says.length === 0 ? apart[at] : says.length === all.length ? one : (await putTogether([{ at, columns: says.map(({ column }) => column) }]))[0]) ?? one
          const [got, wanted] = [sorted(withoutFilled(answer.rows, answer.differs, question)), sorted(kept ? asShown(lines, question, askable.tables) : rated ? shownInEuros(lines, question) : lines)]
          // of a list without an order that is longer than what may come back, each choice of lines is right
          const isOpen = more && !inOrder
          const first = got.findIndex((line, place) => line !== wanted[place])
          if (unsaid.length > 0) { wrong.push({ text, unsaid, notes: answer.notes }); continue }
          if (got.length !== wanted.length || (!isOpen && first >= 0)) wrong.push({ text, at: first, got: got.slice(Math.max(first, 0), first + 4), wanted: wanted.slice(Math.max(first, 0), first + 4), lines: [got.length, wanted.length] })
        }
      }
      await Promise.all(Array.from({ length: AT_ONCE }, work))
      console.log(`[chance] ${title}${isHiding ? ', with hidden columns' : ''}: ${found.length} questions, ${several} of several sources, ${isHiding ? `${closed} about what is hidden, ` : ''}${known ? `${byMatch} by a match, ` : ''}${unkept > 0 ? `${unkept} with too many digits, ` : ''}${changed.length} with several ways of writing in one line, ${wrong.length} wrong`, JSON.stringify([...refused].sort((one, two) => two[1] - one[1]).slice(0, 12)))
      expect(wrong.slice(0, 6)).toEqual([])
      expect(several).toBeGreaterThan((questions - closed) / (isHiding ? 4 : 2))
      if (known) expect(byMatch).toBeGreaterThan(questions / 10)
      if (isHiding) expect(said).toBeGreaterThan(Math.max(questions / 4, closed * 0.9))
      expect([...refused.values()].reduce((sum, one) => sum + one, 0)).toBeLessThan(questions / 20)
    }
    const MOST_MS = Math.max(120_000, questions * 2_000)
    let rows: Record<string, Rows>
    test('each has the lines of one database that has all tables', async () => {
      rows = seesSome ? await company.seesSome() : company.rows
      await held(rows, false, questions)
    }, MOST_MS)
    // most of these are about something that is hidden
    if (hides) test('and with columns that are hidden or shown in part, no answer comes from them', async () => held(await company.hides(rows), true, questions), MOST_MS)
  })
}
