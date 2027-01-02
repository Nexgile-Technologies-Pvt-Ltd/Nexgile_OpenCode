/**
 * Two sources that change under the company map (CMP-8), by chance: columns and tables get other names, go, come back and hold something else, people answer what the map asks, write names by hand, stop
 * entries, leave drafts beside them and bring old versions back, and days go by, in any order. What has to hold once the sources were read is written here out of the guide
 * (docs/cloud/company-map-changes.md):
 *
 * - An entry that counts names only columns that are there, that are the ones it always meant, and that hold the same sort of value, unless a person said that it is right.
 * - What is as it was does not stop, and what stopped is on the page Sources, so that a person can do something about it. Nothing counts again by itself.
 * - A source that is read again and has not changed changes nothing: no version, no message.
 * - Whoever may not ask a source reads none of its names, in no list, entry, version and message.
 * - In the end, once the names are there, everything can be put right.
 *
 * `SOURCES_SEED` walks one of them again, `SOURCES_STEPS` makes it longer.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { CompanyMapSourceChange, CompanyMapSourceChangesList } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { from } from '../../__tests__/company-world.ts'
import { type WatchWorld, watchWorld } from './watch-world.ts'

const SEED = Number(process.env.SOURCES_SEED ?? 20270102)
const STEPS = Number(process.env.SOURCES_STEPS ?? 40)
const [MINUTE, DAY] = [60_000, 86_400_000]

let w: WatchWorld
beforeAll(async () => { w = await watchWorld('sources') }, 120_000)
afterAll(() => w?.w.close(), 60_000)

/** The same numbers for the same seed, on every machine. */
function chance(seed: number) {
  let state = seed >>> 0
  const next = (): number => { state = (state + 0x6d2b79f5) >>> 0; let x = state; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296 }
  const one = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)]!
  return { next, one, is: (often: number): boolean => next() < often }
}

// ── the two sources ──────────────────────────────────────────────────────────

/** What stands in each table at first. Each name has the source in front, so that it is found wherever it stands. */
const AT_FIRST: Record<string, { source: 'erp' | 'crm'; columns: Record<string, string> }> = {
  invoices: { source: 'erp', columns: { id: 'bigint', customer: 'varchar(20)', amount: 'numeric(12,2)', booked: 'date', paid: 'timestamp without time zone' } },
  customers: { source: 'erp', columns: { number: 'varchar(20)', name: 'varchar(200)', country: 'varchar(3)' } },
  accounts: { source: 'crm', columns: { key: 'varchar(20)', city: 'varchar(80)' } },
}
/** What else a column can hold, and whether that is the same sort of value. */
const SORTS: Record<string, string> = {
  bigint: 'whole number', integer: 'whole number', 'numeric(12,2)': 'number', 'numeric(18,4)': 'number', 'varchar(20)': 'text', 'varchar(200)': 'text', 'varchar(3)': 'text', 'varchar(80)': 'text', 'varchar(400)': 'text',
  date: 'day', 'timestamp without time zone': 'moment', 'timestamp with time zone': 'moment of the world', made_up: 'nobody knows',
}
const WIDER: Record<string, string[]> = { 'whole number': ['bigint', 'integer'], number: ['numeric(18,4)'], text: ['varchar(400)'], day: [], moment: [], 'moment of the world': [], 'nobody knows': [] }
const OTHERS: Record<string, string[]> = { 'whole number': ['numeric(18,4)', 'made_up'], number: ['varchar(400)', 'made_up'], text: ['made_up'], day: ['varchar(400)'], moment: ['timestamp with time zone', 'varchar(400)'], 'moment of the world': ['timestamp without time zone'], 'nobody knows': ['varchar(400)'] }

interface Column { name: string; type: string }
interface Table { name: string; columns: Map<string, Column>; more: Column[] }

// ── the entries ──────────────────────────────────────────────────────────────

type Content = Record<string, unknown> & { table?: string; fields?: Record<string, { column?: string }> }
const text = (title: string, more: object = {}) => ({ type: 'string', title, ...more })
/** The fields of each object, and which column each of them means. */
const FIELDS: Record<string, { table: string; means: Record<string, string> }> = {
  'object/invoice': { table: 'invoices', means: { number: 'id', customer: 'customer', amount: 'amount', day: 'booked', paid: 'paid' } },
  'object/customer': { table: 'customers', means: { number: 'number', name: 'name', country: 'country' } },
  'object/account': { table: 'accounts', means: { number: 'key', city: 'city' } },
}
/** What the others need of them. */
const NEEDS: Record<string, [object: string, fields: string[]][]> = {
  'number/turnover': [['object/invoice', ['amount', 'day']]],
  'number/accounts': [['object/account', []]],
  'link/buyer': [['object/invoice', ['customer']], ['object/customer', ['number']]],
  'link/account': [['object/customer', ['number']], ['object/account', ['number']]],
}
const KEYS = [...Object.keys(FIELDS), ...Object.keys(NEEDS)]

test(`sources that change, ${STEPS} steps (seed ${SEED})`, async () => {
  const by = chance(SEED)
  const log: string[] = []
  const people: Record<string, Person> = { owner: w.owner, admin: w.admin, editor: w.editor, viewer: w.viewer }
  const source = { erp: await w.source('ERP'), crm: await w.source('CRM') }
  // whoever looks after the databases sees all of them
  const closedFor = { editor: 'crm', viewer: 'erp' } as const
  await w.openFor(source.crm, [w.viewer])
  await w.openFor(source.erp, [w.editor])

  /** What each name is or was: of a table, or of a column of it. */
  const meant = new Map<string, string>()
  const named = (is: string, name: string): string => { meant.set(name, is); return name }
  const tables = new Map<string, Table | null>(Object.entries(AT_FIRST).map(([id, { source: of, columns }]) => [id, { name: named(id, `${of}_${id}`), columns: new Map(Object.entries(columns).map(([column, type]) => [column, { name: named(`${id}.${column}`, `${of}_${id}_${column}`), type }])), more: [] }]))
  const first = new Map([...tables].map(([id, table]) => [id, structuredClone(table!)]))
  let names = 0

  const columnOf = (id: string, column: string): string => first.get(id)!.columns.get(column)!.name
  const object = (title: string, id: string, fields: Record<string, object>): Content => ({
    title, table: `public.${first.get(id)!.name}`, key: ['number'], source: from(source[AT_FIRST[id]!.source], `public.${first.get(id)!.name}`), description: `Made up: ${title}.`,
    fields: Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, { ...field, column: columnOf(id, FIELDS[`object/${title.toLowerCase()}`]!.means[name]!) }])),
  })

  // ── what has to hold ───────────────────────────────────────────────────────

  const texts = async (): Promise<Map<string, { content: Content; state: string }>> =>
    new Map(((await w.sql`select kind || '/' || entry_id as key, content::text as content, state from company_map_texts where org_id = ${w.A} and to_version is null`) as unknown as Array<{ key: string; content: string; state: string }>).map(({ key, content, state }) => [key, { content: JSON.parse(content) as Content, state }]))
  /** The columns that an entry needs by the names that it has for them, with those that it means, and the tables. */
  function needsOf(key: string, all: Awaited<ReturnType<typeof texts>>): { table: string; name: string; column?: string; is?: string }[] {
    return (NEEDS[key] ?? [[key, Object.keys(FIELDS[key]!.means)] as [string, string[]]]).flatMap(([of, fields]) => {
      const { table, means } = FIELDS[of]!
      const { content } = all.get(of)!
      const name = content.table!.split('.').at(-1)!
      return [{ table, name }, ...fields.map((field) => ({ table, name, column: content.fields![field]!.column ?? field, is: means[field]! }))]
    })
  }
  /** With which type each entry was right last, and since when something is there that nobody can judge. */
  const right = new Map<string, Map<string, string>>()
  const asked = new Map<string, number>()
  /** What a person has called right of an entry that waits for another answer. It is right as it was before, too. */
  const said = new Map<string, Map<string, string>>(KEYS.map((key) => [key, new Map()]))
  /** What a person stopped: nobody else has anything to say about it. */
  const byHand = new Set<string>()
  type Verdict = 'right' | 'gone' | 'other' | 'asked' | 'maybe' | 'of its object'
  function judge(key: string, all: Awaited<ReturnType<typeof texts>>): { is: Verdict; why: string } {
    const found: { is: Verdict; why: string }[] = []
    for (const { table, name, column, is } of needsOf(key, all)) {
      const there = tables.get(table)
      if (!there || there.name !== name) { found.push({ is: 'gone', why: `no table ${name}` }); continue }
      if (column === undefined) continue
      const now = there.columns.get(is!)
      if (!now || now.name !== column) { found.push({ is: 'gone', why: `no column ${column} in ${name}` }); continue }
      const before = right.get(key)?.get(`${table}.${is}`)
      if (before === undefined) { found.push({ is: 'maybe', why: `nobody knows how ${column} was` }); continue }
      if (SORTS[before] === SORTS[now.type] || SORTS[said.get(key)!.get(`${table}.${is}`) ?? ''] === SORTS[now.type]) continue
      // somebody has called the object right with it, or has written it there. What rests on the object is right with it, whether anybody asks for it too or not
      const [object] = (NEEDS[key] ?? []).find(([of]) => FIELDS[of]!.table === table) ?? []
      const ofObject = object && all.get(object)!.state === 'approved' ? right.get(object)?.get(`${table}.${is}`) : undefined
      if (ofObject !== undefined && SORTS[ofObject] === SORTS[now.type]) { found.push({ is: 'of its object', why: `${column} is ${now.type}, and its object is right with it` }); continue }
      const since = `${key} ${table}.${is} ${now.type}`
      if (before === 'made_up' || now.type === 'made_up') {
        if (!asked.has(since)) asked.set(since, w.w.clock.now)
        const days = (w.w.clock.now - asked.get(since)!) / DAY
        found.push({ is: before !== 'made_up' && days > 7.5 ? 'other' : 'asked', why: `${column} is ${now.type}, was ${before}, for ${days.toFixed(1)} days` })
      } else found.push({ is: 'other', why: `${column} is ${now.type}, was ${before}` })
    }
    for (const is of ['gone', 'other', 'maybe', 'asked', 'of its object'] as const) { const one = found.find((each) => each.is === is); if (one) return one }
    return { is: 'right', why: 'as it was' }
  }
  /** The sources as they were read last: what changed since, nobody can know. */
  let lastRead = structuredClone(tables)
  const isRightNow = (key: string, all: Awaited<ReturnType<typeof texts>>): void => {
    right.set(key, new Map(needsOf(key, all).flatMap(({ table, name, column }) => {
      const now = lastRead.get(table)
      const [is, one] = now?.name === name ? ([...now.columns].find(([, each]) => each.name === column) ?? []) : []
      return is && one ? [[`${table}.${is}`, one.type] as const] : []
    })))
    said.get(key)!.clear()
    for (const one of [...asked.keys()]) if (one.startsWith(`${key} `)) asked.delete(one)
  }

  /** Every name that a list had. One that came back under it is known, and nobody reads the source again for it before an entry that names it is stopped. */
  const everRead = new Set<string>()
  const read = async (): Promise<void> => {
    lastRead = structuredClone(tables)
    for (const table of tables.values()) if (table) for (const { name } of [table, ...table.columns.values()]) everRead.add(name)
    for (const of of ['erp', 'crm'] as const) {
      await w.tells(source[of], [...tables].flatMap(([id, table]) => (table && AT_FIRST[id]!.source === of ? [{ name: table.name, columns: Object.fromEntries([...table.columns.values(), ...table.more].map(({ name, type }) => [name, type])) }] : [])))
    }
    await w.look()
  }
  const changes = async (who: Person = w.admin): Promise<CompanyMapSourceChangesList> => {
    const answer = await w.w.call(who, 'GET', w.url('/source-changes'))
    expect([answer.status, answer.text.slice(0, 400)]).toEqual([200, expect.any(String)])
    return answer.body as CompanyMapSourceChangesList
  }
  const told = async (who: Person): Promise<string[]> => ((await w.sql`select type || ' ' || payload::text as text from notifications where user_id = ${who.userId} and type like 'company_map.%' order by created_at, id`) as unknown as Array<{ text: string }>).map(({ text: one }) => one)
  const allTold = async (): Promise<number> => (await Promise.all(Object.values(people).map(told))).flat().length
  let before = new Map<string, string>()

  async function check(): Promise<void> {
    // what is missing as a whole table is looked at twice
    await read()
    w.pass(31 * MINUTE)
    await read()
    const all = await texts()
    const { items } = await changes()
    const shown = new Set(items.flatMap(({ changes: some }) => some.flatMap(({ hits }) => hits.entries.map(({ kind, id }) => `${kind}/${id}`))))
    for (const { state, isLeft, table, column } of items.flatMap(({ changes: some }) => some)) {
      if (state !== 'back') continue
      const one = [...tables.values()].find((each) => each?.name === table.name.replace(/^public\./, ''))
      const isThere = one !== undefined && (column === null || [...one!.columns.values()].some(({ name }) => name === column))
      if (!isThere && !isLeft) throw new Error(`${table.name} ${column ?? ''} is not there, and the page says that it is as it was`)
      if (isThere && isLeft && column === null) throw new Error(`${table.name} is there, and the page says that the map names another one`)
    }
    for (const key of KEYS) {
      const { state } = all.get(key)!
      const { is, why } = judge(key, all)
      // what names an outdated entry gives no answer either, whatever it says of itself
      const answers = state === 'approved' && (NEEDS[key] ?? []).every(([object]) => all.get(object)!.state === 'approved')
      if (!answers && state === 'approved') continue
      if (answers) {
        if (is === 'gone' || is === 'other') throw new Error(`${key} counts, and ${why}`)
        // somebody is asked, and until then it is in use
        if (is === 'asked' && FIELDS[key] && !shown.has(key)) throw new Error(`${key} counts, nobody is asked, and ${why}`)
        if (is === 'right' && shown.has(key)) throw new Error(`${key} counts and is right, and the page asks about it: ${JSON.stringify(items)}`)
        if (is === 'right' || is === 'maybe') isRightNow(key, all)
      } else if (!byHand.has(key)) {
        if (is === 'right' && before.get(key) === 'approved') throw new Error(`${key} was stopped (${(await w.states(key))[key]}), and it is ${why}`)
        if (!shown.has(key)) throw new Error(`${key} gives no answer, and the page Sources says nothing of it: ${why}`)
      } else if (shown.has(key)) throw new Error(`${key} was stopped by a person, and the page Sources asks about it`)
    }
    before = new Map(KEYS.map((key) => [key, all.get(key)!.state]))
    // nobody reads a name of a source that is not for them
    for (const [name, closed] of Object.entries(closedFor)) {
      const who = people[name]!
      const list = await w.list('?limit=100', who)
      const paths = ['/source-changes', '?limit=100', '/versions/changes', ...list.entries.map(({ kind, id }) => `/entries/${kind}/${id}`)]
      const reads = [...(await Promise.all(paths.map(async (path) => (await w.w.call(who, 'GET', w.url(path))).text))), ...(await told(who))]
      for (const one of reads) if (one.includes(`${closed}_`)) throw new Error(`${name} may not ask ${closed}, and reads: ${one.slice(Math.max(0, one.indexOf(`${closed}_`) - 300), one.indexOf(`${closed}_`) + 200)}`)
    }
    // the same once more: nothing happens
    const [version, messages] = [await w.version(), await allTold()]
    await read()
    expect([await w.version(), await allTold()]).toEqual([version, messages])
  }

  // ── what people do ─────────────────────────────────────────────────────────

  const press = async (key: string, mark: string, answers: object[], who: Person = w.admin) => w.w.call(who, 'POST', w.url(`/source-changes/${key}`), { mark, answers })
  /** What somebody who knows the source answers to this, or null: nothing of what is offered is right. */
  function answerTo({ id, table, column, fits, answers }: CompanyMapSourceChange): object | null {
    if (answers.includes('again')) return { id, is: 'again' }
    if (answers.includes('right')) return { id, is: 'right' }
    const is = meant.get(column ?? table.name)
    const fit = answers.includes('same') ? fits.findIndex((one) => meant.get(one.column ?? one.table.name) === is) : -1
    return fit < 0 ? null : { id, is: 'same', fit }
  }
  async function answer(key: string, mark: string, some: readonly CompanyMapSourceChange[]): Promise<string> {
    const answers = some.flatMap((one) => answerTo(one) ?? [])
    if (answers.length === 0) return 'nothing of what is offered is right'
    const done = await press(key, mark, answers)
    expect([done.status, done.text.slice(0, 500)]).toEqual([200, expect.any(String)])
    // what a person calls right is right with what is there now
    const all = await texts()
    for (const one of some) if (one.answers.includes('right')) for (const { kind, id } of one.hits.entries) { const [table, column] = meant.get(one.column!)!.split('.') as [string, string]; said.get(`${kind}/${id}`)!.set(`${table}.${column}`, one.is!) }
    for (const of of KEYS) if (all.get(of)!.state === 'approved' && before.get(of) === 'outdated') { before.set(of, 'approved'); isRightNow(of, all) }
    return `${some.map(({ code, column, table, state, hits }) => `${code} ${column ?? table.name} (${state}, ${hits.entries.map(({ id }) => id).join(' ')})`).join(', ')}: ${done.text.slice(0, 0)}${(done.body as { right: number }).right} right, ${(done.body as { open: number }).open} open`
  }
  /** Somebody writes the names that are there now into an object, and somebody else approves it. */
  async function writeNames(key: string): Promise<string> {
    const { table: id, means } = FIELDS[key]!
    const there = tables.get(id)
    if (!there) return `${key}: its table is gone`
    // nobody writes in the same thousandth of a second in which the change was found
    w.pass(MINUTE)
    const now = await w.entry(key)
    const content = now.content as Content
    const fields = Object.fromEntries(Object.entries(content.fields!).map(([name, field]) => [name, { ...field, column: there.columns.get(means[name]!)?.name ?? field.column }]))
    await w.decide(key, { decision: 'change', revision: now.revision, note: '', content: { ...content, description: `Written by hand, ${(names += 1)}.`, table: `public.${there.name}`, source: from(source[AT_FIRST[id]!.source], `public.${there.name}`), fields } as never }, w.owner)
    await w.approve(key)
    byHand.delete(key)
    // a job looks at it once the map has settled, long before the source is read again
    w.pass(6 * MINUTE)
    await w.look()
    const all = await texts()
    if (all.get(key)!.state !== 'approved') {
      const why = (await w.states(key))[key]!
      const gone = [...why.matchAll(/column "(\w+)"/g)].map(([, name]) => name!)
      // one that is known to be gone is enough
      if (gone.every((name) => !everRead.has(name))) throw new Error(`${key} was approved with the names of now, and it is stopped: ${why}`)
      before.set(key, 'outdated')
      return `${key} is written by hand with names of before, and waits for the next reading`
    }
    isRightNow(key, all)
    // who writes where the fields of an object are says it for what rests on it too
    for (const [other, parts] of Object.entries(NEEDS)) {
      if (all.get(other)!.state !== 'approved' && parts.some(([object]) => object === key)) for (const [place, type] of right.get(key)!) right.get(other)?.set(place, type)
    }
    before.set(key, 'approved')
    return `${key} is written by hand`
  }

  const aTable = (): [string, Table] | null => { const there = [...tables].filter((one): one is [string, Table] => one[1] !== null); return there.length === 0 ? null : by.one(there) }
  const ACTS: Record<string, [often: number, () => Promise<string> | string]> = {
    rename: [10, () => {
      const [id, table] = aTable() ?? []
      if (!table || table.columns.size === 0) return 'no column'
      const [column, now] = by.one([...table.columns])
      // another one, or the one that it had at first
      const name = by.is(0.2) ? columnOf(id!, column) : named(`${id}.${column}`, `${AT_FIRST[id!]!.source}_${id}_${column}_${(names += 1)}`)
      const was = now.name
      now.name = name
      return `${was} is called ${name}`
    }],
    renameTable: [3, () => {
      const [id, table] = aTable() ?? []
      if (!table) return 'no table'
      const was = table.name
      table.name = by.is(0.3) ? first.get(id!)!.name : named(id!, `${AT_FIRST[id!]!.source}_${id}_${(names += 1)}`)
      return `${was} is called ${table.name}`
    }],
    type: [6, () => {
      const [, table] = aTable() ?? []
      if (!table || table.columns.size === 0) return 'no column'
      const now = by.one([...table.columns.values()])
      const was = now.type
      const sort = SORTS[was]!
      now.type = by.one([...WIDER[sort]!, ...OTHERS[sort]!])
      return `${now.name} was ${was} and is ${now.type}`
    }],
    drop: [3, () => {
      const [, table] = aTable() ?? []
      if (!table || table.columns.size === 0) return 'no column'
      const [column, { name }] = by.one([...table.columns])
      table.columns.delete(column)
      return `${name} is gone`
    }],
    dropTable: [1, () => { const [id, table] = aTable() ?? []; if (!table) return 'no table'; tables.set(id!, null); return `${table.name} is gone` }],
    harmless: [4, () => {
      const [id, table] = aTable() ?? []
      if (!table) return 'no table'
      if (by.is(0.5)) { const name = `${AT_FIRST[id!]!.source}_more_${(names += 1)}`; table.more.push({ name, type: by.one(['numeric(12,2)', 'varchar(20)', 'date']) }); return `${table.name} has ${name} too` }
      table.columns = new Map([...table.columns].toReversed())
      return `${table.name} has its columns in another order`
    }],
    asItWas: [4, () => { const id = by.one([...tables.keys()]); tables.set(id, structuredClone(first.get(id)!)); return `${id} is as it was at first` }],
    awayForAMoment: [2, async () => {
      const [id, table] = aTable() ?? []
      if (!table) return 'no table'
      const all = await texts()
      tables.set(id!, null)
      await read()
      tables.set(id!, table)
      // the entries that were right go on
      expect(KEYS.filter((key) => all.get(key)!.state !== before.get(key))).toEqual([])
      w.pass(31 * MINUTE)
      await read()
      return `${table.name} was away for half an hour`
    }],
    days: [4, async () => {
      const days = by.one([1, 3, 8])
      w.pass(days * DAY)
      const until = new Date(w.w.clock.now + 40 * DAY)
      await w.sql`update user_sessions set idle_expires_at = ${until}, absolute_expires_at = ${until}`
      return `${days} days later`
    }],
    answer: [12, async () => {
      const { items } = await changes()
      if (items.length === 0) return 'nothing to answer'
      const { source: key, mark, changes: some } = by.one(items)
      if (some.length === 0) return 'only new tables'
      return `somebody answers ${await answer(key, mark, [by.one(some)])}`
    }],
    answerAll: [5, async () => {
      const said: string[] = []
      for (const { source: key } of (await changes()).items) {
        const now = (await changes()).items.find((one) => one.source === key)
        if (now) said.push(await answer(key, now.mark, now.changes))
      }
      return `somebody answers all: ${said.join('; ') || 'nothing'}`
    }],
    byHand: [3, () => writeNames(by.one(Object.keys(FIELDS)))],
    draft: [4, async () => {
      const key = by.one(KEYS)
      const now = await w.entry(key)
      const sent = await w.send(key, { decision: 'change', revision: now.revision, note: '', content: { ...(now.content as object), description: `Better words, ${(names += 1)}.` } as never }, w.owner)
      return `somebody writes a draft of ${key}: ${sent.status}`
    }],
    stop: [3, async () => {
      const key = by.one(KEYS)
      const now = await w.entry(key)
      if (before.get(key) !== 'approved') return `${key} gives no answer already`
      await w.decide(key, { decision: 'stop', revision: now.revision, note: 'Not any more.' }, w.owner)
      byHand.add(key)
      before.set(key, 'outdated')
      return `${key} is stopped by hand`
    }],
  }
  const acts = Object.entries(ACTS).flatMap(([name, [often]]) => Array.from({ length: often }, () => name))

  try {
    await w.addApproved('object/invoice', object('Invoice', 'invoices', { number: { type: 'integer', title: 'Number' }, customer: text('Customer'), amount: text('Amount', { format: 'decimal', currency: 'EUR', agents_may: ['show', 'add_up'] }), day: text('Day', { format: 'date', agents_may: ['show', 'group'] }), paid: text('Paid at', { format: 'date-time' }) }), w.owner)
    await w.addApproved('object/customer', object('Customer', 'customers', { number: text('Number'), name: text('Name'), country: text('Country', { agents_may: ['show', 'group'] }) }), w.owner)
    await w.addApproved('object/account', object('Account', 'accounts', { number: text('Number'), city: text('City', { agents_may: ['show', 'group'] }) }), w.owner)
    await w.addApproved('number/turnover', { object: 'invoice', formula: 'sum(amount)', day: 'day' }, w.owner)
    await w.addApproved('number/accounts', { object: 'account', formula: 'count()', unit: undefined, day: undefined }, w.owner)
    await w.addApproved('link/buyer', { from: { object: 'invoice', fields: ['customer'] }, to: { object: 'customer', fields: ['number'] }, many: 'from' }, w.owner)
    await w.addApproved('link/account', { from: { object: 'customer', fields: ['number'] }, to: { object: 'account', fields: ['number'] }, many: 'from' }, w.owner)
    await check()
    for (let step = 1; step <= STEPS; step++) {
      // a source changes in several places before somebody reads it again
      for (const act of Array.from({ length: by.one([1, 1, 2, 3]) }, () => by.one(acts))) { log.push(`${step} ${act}`); log[log.length - 1] += `: ${await ACTS[act]![1]()}` }
      await check()
    }
    // in the end everything is there, under whatever name, and everything can be put right
    log.push('the end')
    for (const [id, table] of tables) if (!table) tables.set(id, structuredClone(first.get(id)!)); else for (const [column, was] of first.get(id)!.columns) if (!table.columns.has(column)) table.columns.set(column, { ...was })
    await check()
    for (let round = 0; round < 6; round += 1) { log.push(`all: ${await ACTS.answerAll![1]()}`); await check() }
    const all = await texts()
    for (const key of Object.keys(FIELDS)) if (all.get(key)!.state !== 'approved') log.push(await writeNames(key))
    await check()
    for (let round = 0; round < 3; round += 1) { log.push(`all: ${await ACTS.answerAll![1]()}`); await check() }
    const left = [...(await texts())].filter(([key, { state }]) => state !== 'approved' && !byHand.has(key)).map(([key]) => key)
    expect(left).toEqual([])
  } catch (error) {
    console.error(log.join('\n'))
    throw error
  }
  console.info(`${await w.version()} versions, ${await allTold()} messages`)
}, 1_200_000)
