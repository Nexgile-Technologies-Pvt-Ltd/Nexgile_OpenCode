/** Entries that projects have from the company map: what is the same entry, what each project keeps for itself, and two changes of one copy put together so that none is lost (CMP-5). */
import { describe, expect, test } from 'bun:test'
import { bytesOfWords, unreadableBecause, valueOfFile } from '../../files/index.ts'
import { LinkSchema, MapThingSchema, MapWordSchema, MatchSchema, NumberSchema, ObjectSchema } from '../../schema/index.ts'
import {
  databasesIn, forCompanyMap, isSameEntry, isSameForProjects, namesBetween, namesInCopies, pathOfShared, SHARED_KINDS, sourcesIn, takeEntries, type EntryToTake, type SharedEntry, type SharedKind,
} from '../index.ts'

const [FIRST, SECOND] = ['2027-01-01T08:00:00.000Z', '2027-01-02T09:30:00.000Z']
const said = { source: { kind: 'database', ref: 'erp', place: 'sales.orders' }, owner: 'person:0190f5fe-7c00-7a00-8000-000000000001', valid: { from: '2026-01-01', until: null } }
const TEXTS: Record<SharedKind, SharedEntry> = {
  object: {
    id: 'order', title: 'Orders', description: 'One line for each order.', table: 'sales.orders', key: ['order_no'],
    fields: {
      order_no: { type: 'string', title: 'Order number', agents_may: ['show', 'join'] }, region: { type: 'string', title: 'Region', agents_may: ['show', 'group'], examples: ['DE', 'AT'], value_words: [{ word: 'DACH', values: ['DE', 'AT', 'CH'] }] },
      net: { type: 'string', format: 'decimal', currency: 'EUR', title: 'Net amount', column: 'net_amt', agents_may: ['show', 'add_up'] }, day: { type: 'string', format: 'date', title: 'Day' },
    },
    questions: { connection: 'erp', also: ['sales orders'], rows: [{ who: 'role:sales', all: true }], time_zone: 'Europe/Berlin' }, ...said,
  },
  thing: { id: 'customer', title: 'Customer', description: 'Who buys from us.', in: { crm: { object: 'account', key: 'account_no' }, erp: { object: 'debtor', key: 'kunnr', zeros: 'none', fields: { name: 'name1' } } }, leading: 'crm', leads: { name: 'crm' }, ...said },
  link: { id: 'order-customer', title: 'Customer of an order', from: { object: 'order', fields: ['customer_no'] }, to: { object: 'debtor', fields: ['kunnr'] }, many: 'from', ...said },
  number: { id: 'turnover', title: 'Turnover', description: 'What customers pay, without tax.', object: 'order', formula: 'sum(net)', where: 'region != "XX"', unit: 'EUR', day: 'day', also: ['sales', 'revenue'], known: { from: '2025-01-01', to: '2025-12-31', is: '4812330.10' }, ...said },
  word: { id: 'dach', title: 'DACH', description: 'Germany, Austria and Switzerland.', also: ['german-speaking region'], language: 'de', stands_for: { thing: 'customer' }, ...said },
  match: { id: 'client-account', title: 'Clients of Support and customers', from: { object: 'client' }, to: { object: 'account', changed: 'changed_at' }, compare: [{ as: 'name', from: ['first', 'last'], to: ['name'] }, { as: 'town', from: ['town'], to: ['city'] }], sure: '0.95', ...said },
}
const SCHEMAS = { object: ObjectSchema, thing: MapThingSchema, link: LinkSchema, number: NumberSchema, word: MapWordSchema, match: MatchSchema }
const changed = (entry: SharedEntry, change: (next: any) => void): SharedEntry => { const next = structuredClone(entry); change(next); return next }
const read = (kind: SharedKind, id: string, content: string): SharedEntry => valueOfFile(pathOfShared({ kind, id }), bytesOfWords(content)) as SharedEntry
const APPROVED = { by: 'user:lead', at: '2027-01-01T10:00:00Z', digest: `sha256:${'a'.repeat(64)}`, tested: true }

/** The file of a project that has taken this text and changed it. */
function fileOf(kind: SharedKind, text: SharedEntry, change: (next: any) => void = () => {}, names = {}): string {
  const id = String(text.id)
  const first = takeEntries({ entries: [{ kind, id, newest: text, at: FIRST, here: null, old: null }], names }).entries[0]!.content!
  const mine = changed(read(kind, id, first), change)
  return Bun.YAML.stringify(mine, null, 2)
}
const take = (kind: SharedKind, newest: SharedEntry, here: string | null, old: SharedEntry | null, more: Partial<Parameters<typeof takeEntries>[0]> = {}) => {
  const entry: EntryToTake = { kind, id: String(newest.id), newest, at: SECOND, here, old }
  const taken = takeEntries({ entries: [entry], names: {}, ...more })
  return { ...taken, entry: taken.entries[0]!, value: taken.entries[0]?.content ? read(kind, entry.id, taken.entries[0].content) : null }
}

describe('a text of the company map in a project', () => {
  test.each(SHARED_KINDS.map((kind) => [kind] as const))('a %s is a complete file there, a draft, and says since when its text counts', (kind) => {
    const { entry, value, sources } = take(kind, { ...TEXTS[kind], state: 'approved', approved: APPROVED }, null, null)
    expect(entry).toMatchObject({ becomes: 'new', approveAgain: false })
    expect(SCHEMAS[kind].safeParse(value).error?.issues).toBeUndefined()
    expect([value!.company_map, value!.state, 'approved' in value!, isSameEntry(kind, value!, TEXTS[kind])]).toEqual([SECOND, 'draft', false, true])
    expect(unreadableBecause(pathOfShared({ kind, id: String(TEXTS[kind].id) }), bytesOfWords(entry.content!))).toEqual([])
    expect(sources).toEqual({ object: ['erp'], thing: ['crm', 'erp'], link: [], number: [], word: [], match: [] as string[] }[kind])
  })

  test('the words of a document stay in the map, and where they stand goes along', () => {
    const text = changed(TEXTS.number, (next) => { next.source = [{ kind: 'document', ref: 'prices.pdf', place: 'page 4', quote: 'Only board members know this.' }, { kind: 'person', ref: 'Mia', quote: 'I said so.' }] })
    const { entry, value } = take('number', text, null, null)
    expect(entry.content).not.toContain('board members')
    expect(value!.source).toEqual([{ kind: 'document', ref: 'prices.pdf', place: 'page 4' }, { kind: 'person', ref: 'Mia', quote: 'I said so.' }])
  })

  test('a later text in which only somebody else is responsible, or others see the rows, has nothing new for a project', () => {
    const PERSON = (n: number) => ({ kind: 'person', ref: `person:00000000-0000-4000-8000-00000000000${n}` })
    for (const kind of SHARED_KINDS) expect([kind, isSameForProjects(kind, TEXTS[kind], { ...TEXTS[kind], owner: 'role:sales' })]).toEqual([kind, true])
    expect(isSameForProjects('object', TEXTS.object, changed(TEXTS.object, (next) => { next.questions.rows = [{ who: 'role:finance', all: true }] }))).toBe(true)
    expect(isSameForProjects('number', { ...TEXTS.number, source: PERSON(1) }, { ...TEXTS.number, source: PERSON(2) })).toBe(true)
    for (const other of [{ title: 'Another one' }, { description: 'Something else.' }, { valid: { from: '2027-02-01', until: null } }, { source: { kind: 'database', ref: 'crm' } }]) expect([other, isSameForProjects('number', TEXTS.number, { ...TEXTS.number, ...other })]).toEqual([other, false])
  })

  test('it says the same whoever answers for it, from when it holds and what the project calls its database, and another thing when a word of it is another', () => {
    for (const own of [{ owner: 'role:sales' }, { state: 'approved' }, { approved: APPROVED }, { company_map: FIRST }, { valid: { from: '2027-02-01', until: null } }, { source: { kind: 'person', ref: 'Mia' } }]) expect(isSameEntry('number', { ...TEXTS.number, ...own }, TEXTS.number)).toBe(true)
    expect(isSameEntry('object', changed(TEXTS.object, (next) => { next.questions.rows = []; next.questions.connection = 'warehouse' }), TEXTS.object)).toBe(true)
    expect(isSameEntry('thing', changed(TEXTS.thing, (next) => { next.in.erp.source = 'warehouse' }), TEXTS.thing)).toBe(true)
    for (const [kind, change] of [
      ['number', (next: any) => (next.formula = 'sum(gross)')], ['number', (next: any) => (next.title = 'Sales')], ['number', (next: any) => delete next.where], ['number', (next: any) => next.also.push('income')], ['number', (next: any) => (next.known.is = '1')],
      ['object', (next: any) => (next.fields.net.agents_may = ['show'])], ['object', (next: any) => (next.questions.time_zone = 'UTC')], ['object', (next: any) => (next.table = 'sales.old_orders')],
      ['thing', (next: any) => (next.in.erp.key = 'other')], ['thing', (next: any) => (next.leading = 'erp')], ['link', (next: any) => (next.many = 'both')], ['word', (next: any) => (next.stands_for = { number: 'turnover' })],
      ['match', (next: any) => (next.sure = '0.9')], ['match', (next: any) => next.compare.pop()],
    ] as Array<[SharedKind, (next: any) => void]>) expect(isSameEntry(kind, changed(TEXTS[kind], change), TEXTS[kind])).toBe(false)
  })

  test('another name for its source goes into the table and into the parts of a thing, and comes out again', () => {
    const [names, keys] = [{ erp: 'warehouse' }, { warehouse: 'erp' }]
    const [object, thing] = [take('object', TEXTS.object, null, null, { names }), take('thing', TEXTS.thing, null, null, { names })]
    expect((object.value!.questions as any).connection).toBe('warehouse')
    expect([object.value!.source, take('number', { ...TEXTS.number, source: [{ kind: 'database', ref: 'erp' }, { kind: 'document', ref: 'erp' }] }, null, null, { names }).value!.source]).toEqual([
      { kind: 'database', ref: 'warehouse', place: 'sales.orders' }, [{ kind: 'database', ref: 'warehouse' }, { kind: 'document', ref: 'erp' }],
    ])
    expect((thing.value!.in as any).erp).toMatchObject({ source: 'warehouse', object: 'debtor' })
    expect([object.sources, thing.sources]).toEqual([['warehouse'], ['crm', 'warehouse']])
    expect([namesBetween('object', object.value!, TEXTS.object), namesBetween('thing', thing.value!, TEXTS.thing), namesBetween('number', TEXTS.number, TEXTS.number)]).toEqual([names, names, {}])
    expect(namesInCopies([{ kind: 'link', here: TEXTS.link, old: TEXTS.link }, { kind: 'thing', here: thing.value!, old: TEXTS.thing }])).toEqual(names)
    expect(isSameEntry('thing', forCompanyMap('thing', thing.value!, keys, null), TEXTS.thing)).toBe(true)
    expect(sourcesIn('thing', forCompanyMap('thing', thing.value!, keys, null))).toEqual(['crm', 'erp'])
    expect(forCompanyMap('thing', thing.value!, keys, null).in).toEqual(TEXTS.thing.in)
    expect(forCompanyMap('object', object.value!, keys, null)).toMatchObject({ source: TEXTS.object.source, questions: { connection: 'erp' } })
    expect(databasesIn('number', { ...TEXTS.number, source: { kind: 'database', ref: 'old' } })).toEqual(['old'])
  })

  test('a table without rules about its rows, as the map has it, says that everybody of the project sees them all', () => {
    const bare = changed(TEXTS.object, (next) => { next.questions.rows = [] })
    const rows = (entry: any) => entry.questions.rows
    expect(rows(take('object', bare, null, null, { rowsFor: 'role:sales' }).value)).toEqual([{ who: 'role:sales', all: true }])
    expect(rows(take('object', bare, null, null).value)).toEqual([])
    // what the map says itself, or the project, stays
    expect(rows(take('object', TEXTS.object, null, null, { rowsFor: 'role:other' }).value)).toEqual((TEXTS.object.questions as any).rows)
    const here = fileOf('object', bare, (next) => { next.questions.rows = [{ who: 'role:finance', all: true }] })
    expect(rows(take('object', changed(bare, (next) => { next.title = 'Sales orders' }), here, bare, { rowsFor: 'role:other' }).value)).toEqual([{ who: 'role:finance', all: true }])
  })
})

describe('a newer text', () => {
  test('who answers for it, who sees which rows and the name of its database stay as the project has them, and an approval does not', () => {
    const here = fileOf('object', TEXTS.object, (next) => { next.owner = 'role:finance'; next.questions.rows = [{ who: 'role:finance', all: true }]; next.questions.connection = 'warehouse'; next.source.ref = 'warehouse'; next.state = 'approved'; next.approved = APPROVED })
    const { entry, value } = take('object', changed(TEXTS.object, (next) => { next.fields.net.column = 'net_eur'; next.valid.from = '2027-01-01' }), here, TEXTS.object)
    expect(entry).toMatchObject({ becomes: 'newer', approveAgain: true })
    expect(value).toMatchObject({ owner: 'role:finance', company_map: SECOND, state: 'draft', valid: { from: '2027-01-01' }, source: { ref: 'warehouse' }, questions: { connection: 'warehouse', rows: [{ who: 'role:finance', all: true }] }, fields: { net: { column: 'net_eur' } } })
    expect(value).not.toHaveProperty('approved')
  })

  test('an approval stays when nothing is different for the one who gave it', () => {
    const here = fileOf('number', TEXTS.number, (next) => { next.state = 'approved'; next.approved = APPROVED })
    const { entry, value } = take('number', { ...TEXTS.number, state: 'approved' }, here, TEXTS.number)
    expect(entry).toMatchObject({ becomes: 'same', approveAgain: false })
    expect(value).toMatchObject({ state: 'approved', approved: APPROVED, company_map: SECOND })
  })

  test('only its source or its first day is another one: that comes in, and the project decides again', () => {
    const here = fileOf('number', TEXTS.number, (next) => { next.state = 'approved'; next.approved = APPROVED })
    const { entry, value } = take('number', changed(TEXTS.number, (next) => { next.valid.from = '2026-07-01' }), here, TEXTS.number)
    expect(entry).toMatchObject({ becomes: 'newer', approveAgain: true })
    expect(value!.valid).toEqual({ from: '2026-07-01', until: null })
  })

  test('both changed it in different places: both changes are in the file, with the comments of the project', () => {
    const here = `# What finance told us\n${fileOf('number', TEXTS.number, (next) => { next.unit = 'kEUR' })}`
    const { entry, value } = take('number', changed(TEXTS.number, (next) => { next.formula = 'sum(net) - sum(discount)' }), here, TEXTS.number)
    expect(entry.becomes).toBe('joined')
    expect(value).toMatchObject({ formula: 'sum(net) - sum(discount)', unit: 'kEUR', company_map: SECOND, state: 'draft' })
    expect(entry.content).toContain('# What finance told us')
  })

  const [mine, theirs] = [(next: any) => { next.formula = 'sum(gross)'; next.unit = 'kEUR' }, (next: any) => { next.formula = 'sum(net) - sum(discount)'; next.where = 'region == "DE"' }]
  const place = { file: 'ontology/numbers/turnover.yaml', path: ['formula'], what: 'value' as const }
  test('both changed the same place: nothing is written, and each place is named with the words of both', () => {
    const here = fileOf('number', TEXTS.number, mine)
    const { entry, conflicts } = take('number', changed(TEXTS.number, theirs), here, TEXTS.number)
    expect([entry.becomes, entry.content]).toEqual(['conflict', here])
    expect(conflicts).toEqual([{ ...place, base: 'sum(net)', theirs: 'sum(gross)', mine: 'sum(net) - sum(discount)' }])
  })

  test.each([['theirs', 'sum(gross)'], ['mine', 'sum(net) - sum(discount)']] as const)('a person decides at this place for %s, and every other change stays', (side, formula) => {
    const { entry, conflicts, value } = take('number', changed(TEXTS.number, theirs), fileOf('number', TEXTS.number, mine), TEXTS.number, { decisions: [{ ...place, take: side }] })
    expect([entry.becomes, conflicts]).toEqual(['joined', []])
    expect(value).toMatchObject({ formula, unit: 'kEUR', where: 'region == "DE"', company_map: SECOND })
  })

  test('a person decides about the whole file: what the project has stays and is a copy of this text from now on, or the map takes its place', () => {
    const [here, newest] = [fileOf('number', TEXTS.number, mine), changed(TEXTS.number, theirs)]
    const decided = (side: 'theirs' | 'mine') => take('number', newest, here, TEXTS.number, { decisions: [{ file: place.file, path: [], what: 'file', take: side }] })
    expect(decided('theirs')).toMatchObject({ entry: { becomes: 'kept' }, conflicts: [], value: { formula: 'sum(gross)', unit: 'kEUR', company_map: SECOND } })
    expect(decided('mine')).toMatchObject({ entry: { becomes: 'replaced' }, conflicts: [], value: { formula: 'sum(net) - sum(discount)', unit: 'EUR', company_map: SECOND } })
  })

  test('the project has an entry of its own with this id: it stays until a person says that the one of the map takes its place', () => {
    const here = fileOf('number', TEXTS.number, (next) => { next.formula = 'count()'; delete next.company_map })
    const own = take('number', TEXTS.number, here, null)
    expect([own.entry.becomes, own.entry.content, own.conflicts]).toEqual(['conflict', here, [{ file: place.file, path: [], what: 'file' }]])
    // whoever decides reads what it would be with the text of the map
    expect(own.entry.instead).toContain('formula: sum(net)')
    expect(own.entry.instead).toContain(`company_map: ${SECOND}`)
    const decide = (side: 'theirs' | 'mine') => take('number', TEXTS.number, here, null, { decisions: [{ file: place.file, path: [], what: 'file', take: side }] })
    expect(decide('theirs').entry).toMatchObject({ becomes: 'kept', content: null })
    expect(decide('mine')).toMatchObject({ entry: { becomes: 'replaced' }, value: { formula: 'sum(net)', company_map: SECOND } })
    // it says the same already: then it is a copy from now on, and nobody is asked
    expect(take('number', TEXTS.number, fileOf('number', TEXTS.number, (next) => { delete next.company_map; next.owner = 'role:own' }), null)).toMatchObject({ entry: { becomes: 'same' }, value: { owner: 'role:own', company_map: SECOND } })
  })

  test('a moment that the map never had is as good as none', () => {
    const here = fileOf('number', TEXTS.number, (next) => { next.formula = 'count()' })
    expect(take('number', TEXTS.number, here, null).entry.becomes).toBe('conflict')
  })

  test('a file that nobody can read is named, and the others come in', () => {
    const taken = takeEntries({ names: {}, entries: [{ kind: 'number', id: 'turnover', newest: TEXTS.number, at: SECOND, here: 'a: [', old: null }, { kind: 'word', id: 'dach', newest: TEXTS.word, at: SECOND, here: null, old: null }] })
    expect([taken.broken, taken.entries.map(({ id, becomes }) => [id, becomes])]).toEqual([[place.file], [['dach', 'new']]])
  })

  test('where it was found and from when it holds are joined like everything else', () => {
    const here = fileOf('number', TEXTS.number, (next) => { next.valid.until = '2027-12-31'; next.state = 'approved'; next.approved = APPROVED })
    // the map says nothing new: what the project has approved stays approved
    expect(take('number', TEXTS.number, here, TEXTS.number)).toMatchObject({ entry: { becomes: 'same', approveAgain: false }, value: { valid: { until: '2027-12-31' }, state: 'approved', approved: APPROVED, company_map: SECOND } })
    expect(take('number', changed(TEXTS.number, (next) => { next.source.place = 'sales.all_orders' }), here, TEXTS.number)).toMatchObject({ entry: { becomes: 'joined', approveAgain: true }, value: { valid: { until: '2027-12-31' }, source: { place: 'sales.all_orders' }, state: 'draft' } })
    expect(take('number', changed(TEXTS.number, (next) => { next.valid.until = '2028-12-31' }), here, TEXTS.number).conflicts).toMatchObject([{ path: ['valid'], theirs: { until: '2027-12-31' }, mine: { until: '2028-12-31' } }])
  })

  test('the map took over what the project had changed: nothing is different here, and an approval stays', () => {
    const own = (next: any) => { next.formula = 'sum(gross)' }
    const here = fileOf('number', TEXTS.number, (next) => { own(next); next.state = 'approved'; next.approved = APPROVED })
    expect(take('number', changed(TEXTS.number, own), here, TEXTS.number)).toMatchObject({ entry: { becomes: 'same', approveAgain: false }, value: { formula: 'sum(gross)', state: 'approved', approved: APPROVED, company_map: SECOND } })
  })
})

describe('given to the map', () => {
  test('without what was decided here, and over a text that is there without what its people say', () => {
    const here = read('object', 'order', fileOf('object', TEXTS.object, (next) => { next.owner = 'role:own'; next.questions.rows = []; next.state = 'approved'; next.approved = APPROVED }))
    const fresh = forCompanyMap('object', here, {}, null)
    expect(['state' in fresh, 'approved' in fresh, 'company_map' in fresh, fresh.owner]).toEqual([false, false, false, 'role:own'])
    const over = forCompanyMap('object', here, {}, TEXTS.object)
    expect(['owner' in over, 'valid' in over, (over.questions as any).rows]).toEqual([false, false, (TEXTS.object.questions as any).rows])
  })
})

/** mulberry32, with a fixed seed. */
function random(seed: number) {
  let a = seed
  const next = () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const below = (n: number) => Math.floor(next() * n)
  return { below, one: <T>(all: readonly T[]): T => all[below(all.length)]! }
}
type Random = ReturnType<typeof random>
type Path = Array<string | number>
const at = (value: unknown, path: Path): any => path.reduce<any>((inside, name) => inside?.[name], value)
/** Every place of an entry that says something, but for what each project says for itself: who answers for it, who sees which rows, and what it calls the source. */
function placesIn(value: unknown, path: Path = []): Path[] {
  if (path.length === 1 && ['id', 'state', 'approved', 'company_map', 'owner'].includes(String(path[0]))) return []
  if (path[0] === 'questions' && (path[1] === 'rows' || path[1] === 'connection')) return []
  if (Array.isArray(value)) return [path, ...value.flatMap((one, index) => (typeof one === 'object' ? placesIn(one, [...path, index]) : []))]
  if (typeof value === 'object' && value !== null) return [...(path.length > 0 ? [path] : []), ...Object.entries(value).flatMap(([name, one]) => placesIn(one, [...path, name]))]
  return [path]
}
/** A change that a person could make: another value, a word more or less, a field more, a field or a whole group out. */
function edit(rand: Random, entry: SharedEntry, side: string): void {
  const places = placesIn(entry).filter((path) => at(entry, path) !== undefined)
  const path = rand.one(places)
  const [inside, name] = [at(entry, path.slice(0, -1)), path.at(-1)!]
  const value = inside[name]
  const word = `${side} ${rand.below(1_000)}`
  if (rand.below(5) === 0 && !Array.isArray(inside)) { delete inside[name]; return }
  if (Array.isArray(value)) {
    const way = rand.below(3)
    if (way === 0) value.push(word)
    else if (way === 1) value.unshift(word)
    else value.splice(rand.below(value.length), 1, ...(rand.below(2) === 0 ? [word] : []))
  } else if (typeof value === 'object' && value !== null) value[`${side.toLowerCase()}_${rand.below(50)}`] = { title: word }
  else inside[name] = typeof value === 'boolean' ? !value : rand.below(4) === 0 ? `${word}\nand a second line\n` : word
}

/** What one side changed, as places with the value that has to be there now. Inside a list: the words that came and went. */
type Change = { path: Path } & ({ is: unknown } | { came: string[]; went: string[] })
function changesBetween(before: any, after: any, path: Path = []): Change[] {
  if (JSON.stringify(before) === JSON.stringify(after)) return []
  const isGroup = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value)
  if (isGroup(before) && isGroup(after)) return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((name) => changesBetween(before[name], after[name], [...path, name]))
  if (Array.isArray(before) && Array.isArray(after)) {
    const [was, is] = [before, after].map((list) => list.map((one) => JSON.stringify(one))) as [string[], string[]]
    return [{ path, came: is.filter((one) => !was.includes(one)), went: was.filter((one) => !is.includes(one)) }]
  }
  return [{ path, is: after }]
}
const isIn = (change: Change, value: SharedEntry): boolean => {
  const now = at(value, change.path)
  if ('is' in change) return JSON.stringify(now) === JSON.stringify(change.is)
  const list = Array.isArray(now) ? now.map((one) => JSON.stringify(one)) : []
  return change.came.every((one) => list.includes(one)) && change.went.every((one) => !list.includes(one))
}
const startsWith = (path: readonly unknown[], start: readonly unknown[]): boolean => start.every((name, index) => String(path[index]) === String(name))

describe('200 pairs of changes, for each kind', () => {
  test.each(SHARED_KINDS.map((kind, index) => [kind, index] as const))('a %s: each change of both is in the file, or a person is asked about exactly this place', (kind, index) => {
    const rand = random(1_000 + index)
    const seen = { joined: 0, conflict: 0, newer: 0, same: 0 } as Record<string, number>
    for (let pair = 0; pair < 200; pair++) {
      const old = TEXTS[kind]
      const [newest, ours] = [structuredClone(old), take(kind, old, null, null).value!]
      const before = structuredClone(ours)
      for (let count = 1 + rand.below(3); count > 0; count--) edit(rand, newest, 'Map')
      for (let count = 1 + rand.below(3); count > 0; count--) edit(rand, ours, 'Project')
      const here = Bun.YAML.stringify(ours, null, 2)
      // what a person types is what stands there
      expect(read(kind, String(old.id), here)).toEqual(ours)
      const { entry, conflicts, value } = take(kind, newest, here, old)
      seen[entry.becomes] = (seen[entry.becomes] ?? 0) + 1
      const all = [...changesBetween(before, ours), ...changesBetween(old, newest)]
      const wrong = `pair ${pair}\n${JSON.stringify(all)}\n${entry.content}`
      if (entry.becomes === 'conflict') {
        // nothing is written, and each place that is asked about is one that both changed, or something around it
        expect(conflicts.length, wrong).toBeGreaterThan(0)
        for (const { path } of conflicts) for (const side of [changesBetween(before, ours), changesBetween(old, newest)]) expect(side.some((one) => startsWith(one.path, path) || startsWith(path, one.path)), `${wrong}\n${JSON.stringify(conflicts)}`).toBe(true)
        // whoever decides for one side at each place loses nothing that the other changed somewhere else
        for (const side of ['theirs', 'mine'] as const) {
          const decided = take(kind, newest, here, old, { decisions: conflicts.map(({ file, path, what, nth }) => ({ file, path, what, ...(nth !== undefined && { nth }), take: side })) })
          expect(decided.conflicts, wrong).toEqual([])
          for (const change of all) if (!isIn(change, decided.value!)) expect(conflicts.some(({ path }) => startsWith(change.path, path) || startsWith(path, change.path)), `${wrong}\n${side}: ${JSON.stringify(change)}`).toBe(true)
        }
        continue
      }
      for (const change of all) expect(isIn(change, value!), `${wrong}\nlost: ${JSON.stringify(change)}`).toBe(true)
      expect(value!.company_map).toBe(SECOND)
    }
    expect(seen.joined, JSON.stringify(seen)).toBeGreaterThan(40)
    expect(seen.conflict, JSON.stringify(seen)).toBeGreaterThan(5)
  })
})
