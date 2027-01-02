/**
 * Made-up companies with two or three systems each, in memory, to measure the proposals: other names, other languages, other keys, and the traps that real systems have. Each
 * number gives the same world again. What the right answer is, is known, because the same things were written into both systems.
 */
import { keyBy } from '../rule.ts'
import type { ColumnDescription, ColumnKind, TableDescription } from '../../from-sql/describe.ts'
import type { KeyEnds, KeyPlace, KeyQuestions } from '../keys.ts'
import { markOf } from '../marks.ts'
import type { Source } from '../profile.ts'
import { chance } from '../shape.ts'
import type { RawKey } from '../tried.ts'

export type Row = Record<string, string | null>
export interface MemoryTable { table: TableDescription; rows: Row[] }

const isFilled = (key: RawKey) => key.every((text) => text !== null && text.trim() !== '')
/** A source whose rows are in memory. It answers as a database would. `heavy`: counts the questions. */
export function memorySource(name: string, tables: readonly MemoryTable[], links?: Source['links']): Source {
  const rowsOf = (table: TableDescription) => tables.find((one) => one.table === table || (one.table.schema === table.schema && one.table.name === table.name))!.rows
  const keyOf = (row: Row, columns: readonly string[]): RawKey => columns.map((column) => row[column]?.trim() ?? null)
  const grouped = ({ table, columns }: KeyPlace) => {
    const found = new Map<string, { key: RawKey; rows: number }>()
    for (const row of rowsOf(table)) { const key = keyOf(row, columns); if (!isFilled(key)) continue; const id = key.join('\0'); const one = found.get(id); if (one) one.rows++; else found.set(id, { key, rows: 1 }) }
    return [...found.values()]
  }
  const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value })
  const ends = ({ column, without, in: wanted }: KeyEnds) => (key: RawKey) => { const text = key[column]!; const base = without === undefined ? text : 'from' in without ? text.split(without.from)[0]! : text.slice(0, text.length - without.letters); return wanted.some((end) => base.toUpperCase().endsWith(end)) }
  const ask: KeyQuestions = {
    count: (place) => { const [all, keys] = [rowsOf(place.table), grouped(place)]; const filled = keys.reduce((sum, { rows }) => sum + rows, 0); return ok({ rows: all.length, empty: all.length - filled, long: 0, keys: keys.length, isKey: keys.every(({ rows }) => rows === 1) }) },
    keys: (place, most, slice) => { const found = slice ? grouped(place).filter(({ key }) => ends(slice)(key)) : grouped(place); return ok({ keys: found.slice(0, most), all: found.length <= most }) },
    look: (place, most) => ok(grouped(place).map(({ key }) => key).sort((a, b) => Bun.hash.crc32(a.join()) - Bun.hash.crc32(b.join())).slice(0, most)),
    joined: (place, rule) => { const all = grouped(place).flatMap(({ key, rows }) => { const common = keyBy(rule, key); return common === null ? [] : [{ common, rows }] }); return ok({ rows: all.length, same: all.length - new Set(all.map(({ common }) => common)).size }) },
    rows: ({ table, columns }, keys, wanted) => { const lasts = new Set(keys.map((key) => key.at(-1))); return ok(rowsOf(table).filter((row) => lasts.has(row[columns.at(-1)!]?.trim())).map((row) => ({ key: keyOf(row, columns), values: wanted.map((column) => markOf(dayless(row[column] ?? null))) }))) },
    newest: (table, columns, today) => ok(columns.map((column) => rowsOf(table).reduce<string | null>((newest, row) => { const day = row[column]?.slice(0, 10) ?? null; return day !== null && day <= today && (newest === null || day > newest) ? day : newest }, null))),
  }
  return { name, tables: tables.map(({ table }) => table), ask, ...(links ? { links } : {}) }
}
const dayless = (value: string | null) => (value !== null && /^\d{4}-\d\d-\d\d/.test(value) ? value.slice(0, 10).replaceAll('-', '') : value)

// what the worlds are made of

type Field = 'name' | 'street' | 'zip' | 'city' | 'country' | 'phone' | 'email' | 'created' | 'changed' | 'price' | 'category' | 'amount' | 'day' | 'status' | 'branch' | 'person'
interface Kind { id: string; fields: Field[]; rows: [number, number] }
const KINDS: readonly Kind[] = [
  { id: 'customer', fields: ['name', 'street', 'zip', 'city', 'country', 'phone', 'branch', 'created', 'changed'], rows: [300, 3_000] },
  { id: 'supplier', fields: ['name', 'street', 'zip', 'city', 'country', 'phone', 'created', 'changed'], rows: [200, 900] },
  { id: 'product', fields: ['name', 'category', 'price', 'created', 'changed'], rows: [200, 3_000] },
  { id: 'employee', fields: ['person', 'email', 'phone', 'city', 'created'], rows: [60, 600] },
  { id: 'order', fields: ['amount', 'day', 'status', 'country'], rows: [800, 4_000] },
  { id: 'invoice', fields: ['amount', 'day', 'status'], rows: [800, 4_000] },
  { id: 'project', fields: ['name', 'person', 'day', 'status'], rows: [50, 400] },
  { id: 'asset', fields: ['name', 'city', 'price', 'day'], rows: [100, 900] },
  { id: 'store', fields: ['name', 'street', 'zip', 'city', 'country', 'phone'], rows: [25, 300] },
  { id: 'contract', fields: ['amount', 'day', 'status'], rows: [200, 1_500] },
  { id: 'ticket', fields: ['name', 'day', 'status', 'person'], rows: [500, 3_000] },
  { id: 'warehouse', fields: ['name', 'city', 'country'], rows: [12, 60] },
]
/** How the people of one system name their tables. */
interface Style { id: string; tables: Record<string, string>; key: (kind: string, table: string) => string; /** The same number in another table. */ ref?: (kind: string) => string; fields: Partial<Record<Field, string>>; comments?: Record<string, string> }
const STYLES: readonly Style[] = [
  {
    id: 'english', key: (kind) => `${kind}_no`,
    tables: { customer: 'accounts', supplier: 'vendors', product: 'products', employee: 'employees', order: 'orders', invoice: 'invoices', project: 'projects', asset: 'assets', store: 'stores', contract: 'contracts', ticket: 'tickets', warehouse: 'warehouses' },
    fields: { name: 'name', street: 'street', zip: 'postal_code', city: 'city', country: 'country', phone: 'phone', email: 'email', created: 'created_at', changed: 'updated_at', price: 'list_price', category: 'category', amount: 'total', day: 'ordered_at', status: 'status', branch: 'industry', person: 'owner' },
  },
  {
    id: 'sap', key: (kind) => ({ customer: 'KUNNR', supplier: 'LIFNR', product: 'MATNR', employee: 'PERNR', order: 'VBELN', invoice: 'VBELN', project: 'PSPNR', asset: 'EQUNR', store: 'WERKS', contract: 'VBELN', ticket: 'QMNUM', warehouse: 'LGORT' })[kind]!,
    tables: { customer: 'KNA1', supplier: 'LFA1', product: 'MARA', employee: 'PA0001', order: 'VBAK', invoice: 'VBRK', project: 'PROJ', asset: 'EQUI', store: 'T001W', contract: 'VEDA', ticket: 'QMEL', warehouse: 'T001L' },
    fields: { name: 'NAME1', street: 'STRAS', zip: 'PSTLZ', city: 'ORT01', country: 'LAND1', phone: 'TELF1', email: 'SMTP_ADDR', created: 'ERDAT', changed: 'AEDAT', price: 'NETPR', category: 'MATKL', amount: 'NETWR', day: 'AUDAT', status: 'GBSTK', branch: 'BRSCH', person: 'ERNAM' },
  },
  {
    id: 'german', key: (kind, table) => `${table.replace(/(?:stamm|kopf)$/, '')}Nr`,
    tables: { customer: 'Kundenstamm', supplier: 'Lieferanten', product: 'Artikelstamm', employee: 'Mitarbeiter', order: 'Auftragskopf', invoice: 'Rechnungen', project: 'Projekte', asset: 'Anlagen', store: 'Filialen', contract: 'Vertraege', ticket: 'Stoerungen', warehouse: 'Lagerorte' },
    fields: { name: 'Bezeichnung', street: 'Strasse', zip: 'PLZ', city: 'Ort', country: 'Land', phone: 'Telefon', email: 'EMail', created: 'AngelegtAm', changed: 'GeaendertAm', price: 'Verkaufspreis', category: 'Warengruppe', amount: 'Betrag', day: 'Datum', status: 'Status', branch: 'Branche', person: 'Betreuer' },
  },
  {
    id: 'short', key: () => 'cd', ref: (kind) => `${{ customer: 'cust', supplier: 'vend', product: 'prod', employee: 'emp', order: 'ord', invoice: 'inv', project: 'proj', asset: 'asset', store: 'store', contract: 'contr', ticket: 'tick', warehouse: 'whse' }[kind]}_cd`, tables: { customer: 'tbl_cust_mst', supplier: 'tbl_vend_mst', product: 'tbl_prod_mst', employee: 'tbl_emp_mst', order: 'tbl_ord_hdr', invoice: 'tbl_inv_hdr', project: 'tbl_proj', asset: 'tbl_asset', store: 'tbl_store', contract: 'tbl_contr', ticket: 'tbl_tick', warehouse: 'tbl_whse' },
    fields: { name: 'nm', street: 'addr1', zip: 'zip', city: 'city', country: 'ctry_cd', phone: 'tel', email: 'email', created: 'crt_dt', changed: 'upd_dt', price: 'prc', category: 'cat_cd', amount: 'amt', day: 'dt', status: 'stat_cd', branch: 'ind_cd', person: 'rep_nm' },
  },
  {
    id: 'spanish', key: (kind) => `codigo_${{ customer: 'cliente', supplier: 'proveedor', product: 'articulo', employee: 'empleado', order: 'pedido', invoice: 'factura', project: 'proyecto', asset: 'equipo', store: 'tienda', contract: 'contrato', ticket: 'incidencia', warehouse: 'almacen' }[kind]}`,
    tables: { customer: 'clientes', supplier: 'proveedores', product: 'articulos', employee: 'empleados', order: 'pedidos', invoice: 'facturas', project: 'proyectos', asset: 'equipos', store: 'tiendas', contract: 'contratos', ticket: 'incidencias', warehouse: 'almacenes' },
    fields: { name: 'nombre', street: 'calle', zip: 'codigo_postal', city: 'ciudad', country: 'pais', phone: 'telefono', email: 'correo', created: 'creado', changed: 'modificado', price: 'precio', category: 'categoria', amount: 'importe', day: 'fecha', status: 'estado', branch: 'sector', person: 'responsable' },
  },
  {
    id: 'codes', key: () => 'F01', tables: { customer: 'T_0010', supplier: 'T_0020', product: 'T_0030', employee: 'T_0040', order: 'T_0110', invoice: 'T_0120', project: 'T_0210', asset: 'T_0220', store: 'T_0310', contract: 'T_0130', ticket: 'T_0410', warehouse: 'T_0320' }, fields: {},
  },
  {
    id: 'warehouse', key: (kind) => `${kind}_key`, tables: { customer: 'dim_customer', supplier: 'dim_supplier', product: 'dim_product', employee: 'dim_employee', order: 'fact_sales_orders', invoice: 'fact_invoices', project: 'dim_project', asset: 'dim_asset', store: 'dim_store', contract: 'dim_contract', ticket: 'fact_tickets', warehouse: 'dim_warehouse' },
    fields: { name: 'customer_name', street: 'address_line_1', zip: 'zip_code', city: 'city', country: 'country_code', phone: 'phone_number', email: 'email_address', created: 'created_on', changed: 'modified_on', price: 'unit_price', category: 'product_group', amount: 'net_amount', day: 'order_date', status: 'status', branch: 'segment', person: 'account_manager' },
  },
]
/** How a number is written. */
const SHAPES: readonly ((number: number, kind: string) => string)[] = [
  (number) => String(number), (number) => String(number).padStart(10, '0'), (number, kind) => `${kind[0]!.toUpperCase()}-${String(number).padStart(6, '0')}`, (number, kind) => `${kind.slice(0, 3).toUpperCase()}${number}`,
  (number) => `${number}-DE`, (number) => `10/${String(number).padStart(7, '0')}`, (number, kind) => `${kind.slice(0, 2)}_${number}`,
]
const SYLLABLES = ['nor', 'lum', 'ber', 'tal', 'vik', 'mar', 'sol', 'ken', 'dor', 'fel', 'ris', 'gan', 'hol', 'pet', 'zar', 'win', 'bro', 'ast', 'ulm', 'kra']
const ENDS = ['GmbH', 'AG', 'Ltd', 'Inc.', 'KG', 'S.A.', '', '', '']
const CITIES = ['Berlin', 'Hamburg', 'Köln', 'Madrid', 'Lyon', 'Leeds', 'Wien', 'Graz', 'Turin', 'Porto', 'Gent', 'Basel', 'Oslo', 'Malmö', 'Bremen', 'Kiel', 'Essen', 'Bonn']
const COUNTRIES = ['DE', 'DE', 'DE', 'AT', 'CH', 'FR', 'ES', 'GB']
const WORDS = ['retail', 'building', 'health', 'food', 'energy', 'public']
const STATES = ['open', 'done', 'done', 'done', 'cancelled']

interface Thing { number: number; values: Record<Field, string> }
export interface World { sources: Source[]; /** The tables that hold the same things, as `source.schema.table`, for each thing. */ right: string[][]; /** A column that names a thing of another system, as `source.schema.table.column`, and the tables that hold these things. */ links: Map<string, string[]>; /** Copies, tests, and others that are no good part. Joined with a warning they are no mistake. */ doubtful: Set<string> }

export function world(seed: number, { tables = 0, rough = false }: { /** Tables in each source that are about nothing. */ tables?: number; /** Fewer things in common, fewer columns, more mistakes. */ rough?: boolean } = {}): World {
  const next = chance(seed * 7_919 + 13)
  for (let at = 0; at < 20; at++) next(10)
  const pick = <T>(list: readonly T[]): T => list[next(list.length)]!
  const sometimes = (percent: number) => next(100) < percent
  const day = (from: number, to: number) => new Date(Date.UTC(2026, 11, 30) - (from + next(to - from)) * 86_400_000).toISOString().slice(0, 10)
  const word = (parts: number) => { const text = Array.from({ length: parts }, () => pick(SYLLABLES)).join(''); return text[0]!.toUpperCase() + text.slice(1) }

  const thingsOf = (kind: Kind, start: number): Thing[] => {
    const count = kind.rows[0] + next(kind.rows[1] - kind.rows[0])
    let number = start
    return Array.from({ length: count }, () => {
      number += 1 + (sometimes(15) ? next(6) : 0)
      return {
        number, values: {
          name: `${word(2)} ${word(2)}${kind.id === 'product' ? ` ${next(900)}` : ` ${pick(ENDS)}`}`.trim(), street: `${word(3)} ${1 + next(180)}`, zip: String(10_000 + next(89_000)), city: pick(CITIES), country: pick(COUNTRIES), phone: `+49 ${30 + next(60)} ${1_000_000 + next(8_999_999)}`,
          email: `${word(2).toLowerCase()}.${word(2).toLowerCase()}@lumina.test`, created: day(400, 3_000), changed: day(1, 400), price: `${5 + next(900)}.${10 + next(89)}`, category: pick(WORDS), amount: `${20 + next(90_000)}.${10 + next(89)}`, day: day(1, 900), status: pick(STATES), branch: pick(WORDS), person: `${word(2)} ${word(2)}`,
        },
      }
    })
  }

  const styles = [...STYLES].sort(() => next(3) - 1)
  const names = ['CRM', 'ERP', 'SHOP'].slice(0, sometimes(25) ? 3 : 2)
  const built = names.map((name, at) => ({ name, style: styles[at]!, tables: [] as MemoryTable[], schema: pick(['public', 'dbo', 'app']) }))
  const [right, doubtful] = [new Map<string, string[]>(), new Set<string>()]

  /** One table of a system. `surrogate`: its primary key is only counted up, and the number of the thing stands in a column beside it. */
  const write = (to: (typeof built)[number], kind: Kind, things: readonly Thing[], { shape, table = to.style.tables[kind.id]!, drop = 0, surrogate = false, unique = true, newest }: { shape: number; table?: string; drop?: number; surrogate?: boolean; unique?: boolean; newest?: string }): string => {
    const key = to.style.key(kind.id, to.style.tables[kind.id]!)
    const wordsFor = new Map<string, string>()
    const inOwnWords = sometimes(40)
    const fields = kind.fields.filter(() => !(drop > 0 && sometimes(drop)))
    const columns = fields.map((field, at) => ({ field, name: to.style.id === 'codes' ? `F${String(at + 2).padStart(2, '0')}` : field === 'name' && kind.id !== 'customer' && to.style.fields[field] === 'customer_name' ? `${kind.id}_name` : to.style.fields[field]! }))
    const errors = next(rough ? 35 : 12)
    const rows = things.map((thing, at): Row => {
      const row: Row = { ...(surrogate ? { id: String(at + 1) } : {}), [key]: SHAPES[shape]!(thing.number, kind.id) }
      for (const { field, name } of columns) {
        let value: string | null = thing.values[field]
        if (newest !== undefined && (field === 'changed' || field === 'created' || field === 'day') && value > newest) value = newest
        if (['status', 'category', 'branch'].includes(field) && inOwnWords) { if (!wordsFor.has(value)) wordsFor.set(value, String(10 * (wordsFor.size + 1))); value = wordsFor.get(value)! }
        if (field === 'name' && sometimes(20)) value = value.replace(/ (?:GmbH|AG|Ltd|Inc\.|KG|S\.A\.)$/, '').toUpperCase()
        if (field === 'phone' && shape % 2 === 1) value = value.replace('+49 ', '0').replace(' ', '/')
        if (sometimes(errors)) value = sometimes(50) ? null : field === 'name' ? word(4) : field === 'city' ? pick(CITIES) : value
        row[name] = value
      }
      return row
    })
    const columnOf = (name: string, kindOf: ColumnKind, type: string): ColumnDescription => ({ name, kind: kindOf, type, nullable: true })
    const isNumber = rows.every((row) => /^[1-9]\d*$/.test(row[key]!))
    const described: TableDescription = {
      schema: to.schema, name: table, kind: 'table', readable: true, rows: { count: rows.length, how: 'statistics' }, foreignKeys: [], uniqueKeys: surrogate && unique ? [[key]] : [], primaryKey: surrogate ? ['id'] : [key],
      columns: [...(surrogate ? [{ ...columnOf('id', 'integer', 'bigint'), counted: true }] : []), columnOf(key, isNumber ? 'integer' : 'text', isNumber ? 'bigint' : 'varchar(40)'), ...columns.map(({ field, name }) => columnOf(name, ['created', 'changed', 'day'].includes(field) ? 'date' : ['price', 'amount'].includes(field) ? 'decimal' : 'text', ['created', 'changed', 'day'].includes(field) ? 'date' : 'varchar(200)'))],
    }
    to.tables.push({ table: described, rows })
    return `${to.name}.${to.schema}.${table}`
  }

  const starts = [0, 1_000, 10_000, 100_000]
  const shared = [...KINDS].sort(() => next(3) - 1)
  const inBoth = shared.slice(0, 3 + next(4))
  const sameRange = sometimes(50)
  const range = pick(starts)
  for (const kind of KINDS) {
    const isShared = inBoth.includes(kind)
    const things = thingsOf(kind, sameRange ? range : pick(starts))
    for (const to of built) {
      // what one system alone has is in the other one under the same name now and then, and is something else
      if (!isShared && !sometimes(35)) continue
      const own = isShared ? things.filter((_, at) => !sometimes(rough ? 15 + (at % 2) * 45 : 5 + next(30))) : thingsOf(kind, sameRange ? range : pick(starts))
      const shape = next(SHAPES.length)
      const place = write(to, kind, own, { shape, surrogate: sometimes(35), unique: sometimes(60), drop: rough ? 45 : isShared ? 15 : 0 })
      if (isShared) right.set(kind.id, [...(right.get(kind.id) ?? []), place])
      const name = to.style.tables[kind.id]!
      if (sometimes(12)) doubtful.add(write(to, kind, own.slice(0, Math.floor(own.length * 0.7)), { shape, table: pick([`${name}_old`, `${name}_2023`, `${name}_export`, `old_${name}`]), newest: '2025-03-31' }))
      if (sometimes(8)) doubtful.add(write(to, kind, own.filter(() => !sometimes(40)), { shape, table: `${name}${pick(['_ALL', '_master', '2'])}`, newest: '2023-06-30', drop: 40 }))
      if (sometimes(10)) doubtful.add(write(to, kind, thingsOf(kind, pick([0, range])).slice(0, 40), { shape, table: `${name}_test` }))
    }
    // a view in the one system that shows the table of the other one
    const shown = built[1]!.tables.find(({ table }) => table.name === built[1]!.style.tables[kind.id])
    if (isShared && sometimes(10) && shown) {
      const [to, name] = [built[0]!, `v_${kind.id}_remote`]
      to.tables.push({ rows: shown.rows, table: { ...shown.table, schema: to.schema, name, kind: 'view', primaryKey: null, uniqueKeys: [], rows: { count: null, how: 'unknown' } } })
      doubtful.add(`${to.name}.${to.schema}.${name}`)
    }
  }
  // what a system writes about things that only the other one has: the tickets name the customers of the CRM
  const links = new Map<string, string[]>()
  for (const kind of KINDS) {
    const holders = built.filter((to) => to.tables.some(({ table }) => table.name === to.style.tables[kind.id]))
    for (const to of built) {
      if (holders.includes(to) || holders.length !== 1 || to.style.id === 'codes' || holders[0]!.style.id === 'codes' || !sometimes(50)) continue
      const there = holders[0]!.tables.find(({ table }) => table.name === holders[0]!.style.tables[kind.id])!
      const [key, column, shape] = [holders[0]!.style.key(kind.id, there.table.name), (to.style.ref ?? ((id: string) => to.style.key(id, to.style.tables[id]!)))(kind.id), next(SHAPES.length)]
      const numbers = there.rows.map((row) => Number(/(\d+)\D*$/.exec(row[key]!)![1]))
      const [name, count] = [`${word(2).toLowerCase()}_events`, 300 + next(2_000)]
      const some = (one: string, kindOf: ColumnKind, type: string): ColumnDescription => ({ name: one, kind: kindOf, type, nullable: true })
      to.tables.push({ rows: Array.from({ length: count }, (_, at) => ({ event: String(at + 1), [column]: sometimes(4) ? null : SHAPES[shape]!(pick(numbers), kind.id), happened_at: day(1, 700), note: word(3) })), table: { schema: to.schema, name, kind: 'table', readable: true, rows: { count, how: 'statistics' }, primaryKey: ['event'], uniqueKeys: [], foreignKeys: [], columns: [{ ...some('event', 'integer', 'bigint'), counted: true }, some(column, shape === 0 ? 'integer' : 'text', shape === 0 ? 'bigint' : 'varchar(40)'), some('happened_at', 'date', 'date'), some('note', 'text', 'varchar(200)')] } })
      links.set(`${to.name}.${to.schema}.${name}.${column}`, [`${holders[0]!.name}.${holders[0]!.schema}.${there.table.name}`])
    }
  }
  // more about the customers: a table with one row for each of them, which is no second table of customers
  for (const to of built) {
    const main = to.tables.find(({ table }) => table.name === to.style.tables.customer)
    if (main && sometimes(40)) {
      const key = to.style.key('customer', to.style.tables.customer!)
      const name = `${to.style.tables.customer!}_${pick(['settings', 'score', 'flags'])}`
      to.tables.push({ rows: main.rows.map((row) => ({ [key]: row[key]!, newsletter: pick(['yes', 'no']), points: String(next(900)) })), table: { ...main.table, name, primaryKey: [key], uniqueKeys: [], foreignKeys: [{ columns: [key], to: { schema: to.schema, name: main.table.name, columns: [key] } }] as never, columns: [main.table.columns.find((column) => column.name === key)!, { name: 'newsletter', kind: 'text', type: 'varchar(3)', nullable: true }, { name: 'points', kind: 'integer', type: 'integer', nullable: true }] } })
      doubtful.add(`${to.name}.${to.schema}.${name}`)
    }
    for (let at = 0; at < tables; at++) {
      const count = 20 + next(300)
      const name = `${word(2).toLowerCase()}_${pick(['log', 'data', 'info', 'config', 'values', 'list'])}_${at}`
      const columns: ColumnDescription[] = [{ name: 'id', kind: 'integer', type: 'bigint', nullable: false, counted: true }, ...['code', 'text_value', 'score', 'created_at'].map((column): ColumnDescription => ({ name: column, kind: column === 'score' ? 'integer' : column === 'created_at' ? 'date' : 'text', type: 'varchar(80)', nullable: true }))]
      to.tables.push({ rows: Array.from({ length: count }, (_, row) => ({ id: String(row + 1), code: `${word(1)}${next(9_000)}`, text_value: word(3), score: String(next(100)), created_at: day(1, 900) })), table: { schema: to.schema, name, kind: 'table', readable: true, rows: { count, how: 'statistics' }, primaryKey: ['id'], uniqueKeys: [], foreignKeys: [], columns } })
    }
  }
  return { sources: built.map(({ name, tables: all }) => memorySource(name, all.sort((a, b) => (a.table.name < b.table.name ? -1 : 1)))), right: [...right.values()].filter((places) => places.length > 1), links, doubtful }
}
