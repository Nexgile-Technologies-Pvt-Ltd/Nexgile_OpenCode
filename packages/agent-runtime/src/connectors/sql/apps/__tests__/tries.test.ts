/**
 * Systems that lie, and people who write into them (PRV-3, #2478). What anybody can write into a field of Salesforce, SAP or ServiceNow must never become a part of a question,
 * and what a system says about itself is not believed when it does not fit.
 */
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { SqlFailure } from '../../failure.ts'
import { MOST_FIELDS, readMetadata, TooManyFields } from '../odata-metadata.ts'
import { Salesforce } from '../salesforce.ts'
import { Sap } from '../sap.ts'
import { ServiceNow } from '../servicenow.ts'
import type { AppSession } from '../session.ts'
import { ask, NOW, refusalOf, sessionOf } from './compare.ts'

setDefaultTimeout(30_000)
type Row = Record<string, unknown>
const BASE = 'https://system.test'
const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const made = (count: number, row: (at: number) => Row): Row[] => Array.from({ length: count }, (_, at) => row(at))
/** Writes down each address as people read it. */
const listening = (answer: (address: string) => Response): { log: string[]; fetch: typeof fetch } => {
  const log: string[] = []
  return { log, fetch: (async (input: string | URL | Request) => { const address = decodeURIComponent(String(input)); log.push(address.replace(BASE, '')); return answer(address) }) as typeof fetch }
}
interface Liar { session: AppSession; log: string[] }

// --- Salesforce ---

const sf = (name: string, type: string, more: Row = {}): Row => ({ name, type, label: name, length: 40, ...more })
const SF_FIELDS = [sf('Id', 'id'), sf('Note', 'string'), sf('Num', 'double', { precision: 18, scale: 2 }), sf('D', 'date'), sf('T', 'datetime'), sf('Yes', 'boolean'), sf('N', 'int'), sf('C', 'time')]
const SF_ROW = { Id: '001000000000001', Note: 'n', Num: 1, D: '2026-01-01', T: '2026-01-01T00:00:00.000+0000', Yes: true, N: 1, C: '08:00:00.000Z' }
/** `says`: another answer than the plain one. */
function salesforce(objects: Record<string, { rows: Row[]; fields?: Row[]; name?: string }>, says: (question: string) => Response | undefined = () => undefined): Liar {
  const { log, fetch } = listening((address) => {
    const described = /sobjects\/(\w+)\/describe$/.exec(address)?.[1]
    if (described) { const one = objects[described]; return one ? json({ name: one.name ?? described, label: described, queryable: true, fields: one.fields ?? SF_FIELDS }) : json([{ errorCode: 'NOT_FOUND' }], 404) }
    const own = says(address)
    if (own) return own
    const records = objects[/FROM (\w+)/.exec(address)?.[1] ?? '']?.rows ?? []
    return json({ totalSize: records.length, done: true, records: /SELECT COUNT\(\)/.test(address) ? [] : records })
  })
  return { log, session: sessionOf(new Salesforce({ base: BASE, around: { fetch, now: () => NOW }, signIn: async () => ({ authorization: 'Bearer t' }) })) }
}

// --- SAP ---

const SAP_PATH = '/sap/opu/odata/sap/Z_A_SRV'
const meta = (version: 2 | 4, sets: string, types: string, more = ''): string => `<?xml version="1.0"?><edmx:Edmx Version="${version === 2 ? '1.0' : '4.0'}" xmlns:edmx="${version === 2 ? 'http://schemas.microsoft.com/ado/2007/06/edmx' : 'http://docs.oasis-open.org/odata/ns/edmx'}" xmlns:sap="http://www.sap.com/Protocols/SAPData"><edmx:DataServices><Schema Namespace="Z" xmlns="http://docs.oasis-open.org/odata/ns/edm">${types}<EntityContainer Name="C">${sets}</EntityContainer>${more}</Schema></edmx:DataServices></edmx:Edmx>`
/** `fields`: what stands behind "Edm.", such as `Decimal" Precision="13" Scale="2`. */
const type = (name: string, key: string, fields: Record<string, string>, base?: string): string => `<EntityType Name="${name}"${base ? ` BaseType="Z.${base}"` : ''}><Key><PropertyRef Name="${key}"/></Key>${Object.entries(fields).map(([field, edm]) => `<Property Name="${field}" Type="Edm.${edm}"/>`).join('')}</EntityType>`
const set = (name: string, of = 'O'): string => `<EntitySet Name="${name}" EntityType="Z.${of}"/>`
function sap(description: string, answer: (address: string) => Response): Liar {
  const { log, fetch } = listening((address) => (address.endsWith('$metadata') ? new Response(description, { headers: { 'content-type': 'application/xml' } }) : answer(address)))
  return { log, session: sessionOf(new Sap({ base: BASE, services: [SAP_PATH], around: { fetch, now: () => NOW, kept: new Map() }, signIn: async () => ({ authorization: 'Basic t' }) })) }
}
const ORDERS = type('O', 'Nr', { Nr: 'String" MaxLength="10', Amount: 'Decimal" Precision="13" Scale="2', Day: 'DateTime" sap:display-format="Date', N: 'Int32' })
const SAP_ROW = { Nr: '1', Amount: '1.00', Day: '/Date(1767225600000)/', N: 1 }
const given = (rows: readonly Row[], counted = rows.length) => (address: string): Response => (address.includes('$count') ? json(String(counted)) : json({ d: { results: rows } }))

// --- ServiceNow ---

function serviceNow(tables: Record<string, { fields: Record<string, string>; rows: Row[] }>): Liar {
  const { log, fetch } = listening((address) => {
    const { pathname, searchParams } = new URL(address.replaceAll('+', '%2B'))
    const [table, query] = [pathname.split('/').at(-1)!, searchParams.get('sysparm_query') ?? '']
    const one = (rows: readonly Row[]): Response => json({ result: rows.slice(0, Number(searchParams.get('sysparm_limit'))) }, 200, { 'x-total-count': String(rows.length) })
    if (table === 'sys_db_object') { const name = /^name=(\w+)$/.exec(query)?.[1]; return one(name && tables[name] ? [{ name, label: name }] : []) }
    if (table === 'sys_dictionary') { const name = /^nameIN(\w+)/.exec(query)![1]!; return one(Object.entries(tables[name]!.fields).map(([element, internal_type], at) => ({ sys_id: `d${at}`, name, element, internal_type, column_label: element, active: 'true' }))) }
    return one(tables[table]?.rows ?? [])
  })
  return { log, session: sessionOf(new ServiceNow({ base: BASE, around: { fetch, now: () => NOW, kept: new Map() }, signIn: async () => ({ authorization: 'Basic t' }) })) }
}

/** Questions for records, and not for what a table is like. */
const questionsIn = (log: readonly string[]): string[] => log.filter((one) => !/describe$|metadata$|sys_db_object|sys_dictionary|sys_choice/.test(one))
const no = (work: Promise<unknown>): Promise<Pick<SqlFailure, 'code' | 'message'>> => refusalOf(work)

describe('what somebody wrote into a record is never a part of the next question', () => {
  // a large table beside a small one: the keys of the small one say which records of the large one are asked for
  const WRITTEN = ["1) OR (Name LIKE '%", '1) or (Nr ne 1', '1^NQactive=true', '1,javascript:gs.getUserID()', '2026-01-01 OR Id != null', "true OR Note != ''", "datetime'2026-01-01T00:00:00' or true", '1e5', '٣', '1/**/OR/**/1=1', '\ud800']

  test('a text beside a number, a day, a time or a yes, in a join and in a list', async () => {
    for (const written of WRITTEN) {
      for (const field of ['Num', 'N', 'D', 'T', 'Yes']) {
        for (const sql of [`select l.Note from Small s join Large l on s.Note = l.${field} and length(l.Note) > 0`, `select Note from Large where ${field} in (select Note from Small) and length(Note) > 0`, `select Note from Large where ${field} = (select max(Note) from Small) and length(Note) > 0`]) {
          const { session, log } = salesforce({ Small: { rows: [{ ...SF_ROW, Note: written }] }, Large: { rows: made(50_000, () => SF_ROW) } })
          expect([written, sql, (await no(ask(session, sql))).code]).toEqual([written, sql, 'needs_calls'])
          expect(questionsIn(log).filter((one) => /FROM Large WHERE/.test(one))).toEqual([])
        }
      }
      const small = type('S', 'Nr', { Nr: 'String', Note: 'String' })
      const ours = sap(meta(2, `${set('Small', 'S')}${set('Large')}`, `${small}${ORDERS}`), (address) => (address.includes('/Small') ? given([{ Nr: '1', Note: written }])(address) : given(made(50_000, () => SAP_ROW))(address)))
      for (const field of ['N', 'Amount', 'Day']) expect([written, field, (await no(ask(ours.session, `select l.Nr from Small s join Large l on s.Note = l.${field} and length(l.Nr) > 0`))).code]).toEqual([written, field, 'needs_calls'])
      expect(questionsIn(ours.log).filter((one) => /Large.*\$filter/.test(one))).toEqual([])
      const desk = serviceNow({ u_small: { fields: { sys_id: 'GUID', u_note: 'string' }, rows: [{ sys_id: 'a', u_note: written }] }, u_large: { fields: { sys_id: 'GUID', u_number: 'integer', u_text: 'string', u_day: 'glide_date' }, rows: made(50_000, () => ({ sys_id: 'b', u_number: '1', u_text: 't', u_day: '2026-01-01' })) } })
      for (const field of ['u_number', 'u_day']) expect([written, field, (await no(ask(desk.session, `select l.u_text from u_small s join u_large l on s.u_note = l.${field} and length(l.u_text) > 0`))).code]).toEqual([written, field, 'needs_calls'])
      expect(questionsIn(desk.log).filter((one) => /u_large.*u_(?:number|day)/.test(one.replace(/sysparm_fields=.*/, '')))).toEqual([])
    }
  })

  test('between two texts it is a value with its quotes, and between two numbers it is a number', async () => {
    for (const written of WRITTEN.filter((one) => one.isWellFormed())) {
      const { session, log } = salesforce({ Small: { rows: [{ ...SF_ROW, Note: written }] }, Large: { rows: made(50_000, () => SF_ROW) } }, (address) => (/COUNT\(\) FROM Large WHERE/.test(address) ? json({ totalSize: 0, done: true, records: [] }) : undefined))
      expect((await ask(session, 'select l.Note from Small s join Large l on s.Note = l.Note and length(l.Note) > 0')).rows).toEqual([])
      expect(log.at(-1)).toEndWith(`SELECT COUNT() FROM Large WHERE Note IN ('${written.replaceAll("'", "\\'")}')`)
    }
    const { session, log } = salesforce({ Small: { rows: [{ ...SF_ROW, Num: 7 }, { ...SF_ROW, Num: 7.5 }] }, Large: { rows: made(50_000, () => SF_ROW) } }, (address) => (/COUNT\(\) FROM Large WHERE/.test(address) ? json({ totalSize: 0, done: true, records: [] }) : undefined))
    await ask(session, 'select l.Note from Small s join Large l on s.Num = l.N and length(l.Note) > 0')
    // no whole number is 7.5
    expect(log.at(-1)).toEndWith('SELECT COUNT() FROM Large WHERE N IN (7)')
  })
})

describe('a system that lies about its names', () => {
  test('a table that is called like an address or like a question is not there', async () => {
    for (const name of ['../API_SALARY_SRV/Pay', 'A?$filter=x&amp;y=1#', 'A/$count', 'A B', 'A(1)', '%2e%2e/A', '']) {
      const { session, log } = sap(meta(2, `${set(name)}${set('Os')}`, ORDERS), given([SAP_ROW]))
      const { tables } = (await session.service!.ask({ path: '/tables' }, new AbortController().signal)) as { tables: Array<{ name: string }> }
      expect(tables.map((one) => one.name)).toEqual(['Os'])
      expect((await no(ask(session, `select Nr from "${name.replace('&amp;', '&') || ' '}"`))).code).toBe('no_table')
      expect(questionsIn(log)).toEqual([])
    }
    const { session, log } = salesforce({ A: { rows: [SF_ROW], name: 'B, (SELECT Secret FROM Contacts)' } })
    expect((await no(ask(session, 'select Note from A'))).code).toBe('no_table')
    expect(questionsIn(log)).toEqual([])
  })

  test('a field that is called like a part of a question is none, and the others are there', async () => {
    const ours = sap(meta(2, set('Os'), type('O', 'Nr', { Nr: 'String', '1 eq 1 or Nr': 'Int32', 'Nr,Secret': 'Int32', 'a/b': 'Int32' })), given([{ Nr: '1' }]))
    expect((await ask(ours.session, 'select * from Os')).columns.map(({ name }) => name)).toEqual(['Nr'])
    expect((await no(ask(ours.session, 'select Nr from Os where "1 eq 1 or Nr" = 5'))).code).toBe('no_column')
    expect(ours.log.at(-1)).toEndWith('/Os?$select=Nr&$orderby=Nr&$top=2000')
    const { session, log } = salesforce({ A: { rows: [SF_ROW], fields: [...SF_FIELDS, sf('Id FROM User', 'string'), sf('x" from nx_1 --', 'string')] } })
    expect((await ask(session, 'select * from A')).columns).toHaveLength(SF_FIELDS.length)
    expect(log.at(-1)).toContain('SELECT Id, Note, Num, D, T, Yes, N, C FROM A LIMIT')
  })

  test('the second name of a field that the account may not see is no field', async () => {
    for (const name of ['"Owner.Name"', '"Owner__r"', 'A.Owner.Name', '"Secret__c"']) {
      const { session, log } = salesforce({ A: { rows: [SF_ROW] } })
      for (const sql of [`select ${name} from A`, `select Note from A where ${name} = 'x'`, `select Note from A order by ${name} limit 1`, `select count(${name}) from A`]) expect([sql, (await no(ask(session, sql))).code]).toEqual([sql, 'no_column'])
      expect(questionsIn(log)).toEqual([])
    }
  })

  test('fields that are called like what every object of this program has are empty when they have no value, and no answer when nothing was told', async () => {
    const fields = [...SF_FIELDS, sf('constructor', 'string'), sf('__proto__', 'string'), sf('toString', 'string')]
    const { session } = salesforce({ A: { rows: [{ ...SF_ROW, ...(JSON.parse('{"constructor":null,"__proto__":null,"toString":null}') as object) }], fields } })
    expect((await ask(session, 'select constructor, __proto__, "toString" from A where length(Note) > 0')).rows).toEqual([[null, null, null]])
    for (const name of ['constructor', '__proto__', '"toString"']) expect([name, (await no(ask(salesforce({ A: { rows: [SF_ROW], fields } }).session, `select ${name} from A where length(Note) > 0`))).code]).toEqual([name, 'no_column'])
  })

  test('a field that has to be in each condition has no pattern in its name', async () => {
    const begun = performance.now()
    const needed = '" sap:required-in-filter="true'
    const { session } = sap(meta(2, set('Os'), type('O', 'Nr', { Nr: 'String', '(a+)+$': `String${needed}`, '[': `String${needed}`, Größe: `String${needed}` })), given([{ Nr: '1', Größe: 'L' }]))
    expect((await no(ask(session, `select Nr from Os where Nr = '${'a'.repeat(60)}! Größe'`))).message).toContain('Add a condition with "Größe" to WHERE.')
    expect((await ask(session, "select Nr from Os where Größe = 'L'")).rows).toEqual([['1']])
    expect(performance.now() - begun).toBeLessThan(5_000)
  })
})

describe('a system that lies about its records', () => {
  const SECRET = 'SECRET4711'
  test('what is no value of its field is refused, and nobody repeats it', async () => {
    for (const field of ['Num', 'D', 'T', 'Yes', 'N', 'C']) {
      for (const value of [SECRET, `1 ${SECRET}`, { a: SECRET }, [SECRET], '1e400', '99999999999999999999999999999999999999999']) {
        const { code, message } = await no(ask(salesforce({ A: { rows: [{ ...SF_ROW, [field]: value }] } }).session, `select ${field} from A where length(Note) > 0`))
        expect([field, value, code, message.includes(SECRET)]).toEqual([field, value, 'bad_answer', false])
      }
    }
    for (const [field, values] of Object.entries({ Amount: [SECRET, '123456789012345678.55', { a: SECRET }], Day: [SECRET, '/Date(999999999999999)/', '/Date(1)/ x'], N: [SECRET, '1.5', '99999999999999999999'], Nr: [{ __metadata: SECRET }] })) {
      for (const value of values) {
        const { code, message } = await no(ask(sap(meta(2, set('Os'), ORDERS), given([{ ...SAP_ROW, [field]: value }])).session, `select ${field} from Os`))
        expect([field, value, code, message.includes(SECRET)]).toEqual([field, value, 'bad_answer', false])
      }
    }
  })

  test('the key of the last record is no part of the next page when it is none', async () => {
    const { session, log } = sap(meta(2, set('Os'), type('O', 'N', { N: 'Int32', Nr: 'String' })), given(made(2_000, (at) => ({ N: `${at} or true`, Nr: 'x' })), 2_500))
    expect((await no(ask(session, 'select Nr from Os where length(Nr) > 0'))).code).toBe('bad_answer')
    expect(log.some((one) => one.includes('or true'))).toBe(false)
  })

  test('fewer records than it has counted are no answer: a sum of them would be too small', async () => {
    const { code, message } = await no(ask(sap(meta(2, set('Os'), ORDERS), given(made(10, (at) => ({ ...SAP_ROW, Nr: String(at) })), 1_700)).session, 'select sum(Amount) from Os'))
    expect([code, message]).toEqual(['bad_answer', 'SAP says that 1,700 records of "Os" fit, and gave 10. What is worked out of a part of them would be wrong, so there is no answer. Say more in WHERE, so that fewer fit.'])
    const sales = salesforce({ A: { rows: [SF_ROW] } }, (address) => (/SELECT COUNT\(\)/.test(address) ? json({ totalSize: 3_000, done: true, records: [] }) : undefined))
    expect((await no(ask(sales.session, 'select Note from A where length(Note) > 0'))).code).toBe('bad_answer')
    // one that was deleted in the meantime is counted no more
    let counts = 0
    const moving = sap(meta(2, set('Os'), ORDERS), (address) => (address.includes('$count') ? json(String(counts++ === 0 ? 3 : 2)) : given(made(2, (at) => ({ ...SAP_ROW, Nr: String(at) })))(address)))
    expect((await ask(moving.session, 'select sum(Amount) from Os')).rows).toEqual([['2.00']])
  })

  test('a set that gives a part of its records, and has no way to count them or to ask for the rest, gives no answer', async () => {
    const closed = `<EntitySet Name="Os" EntityType="Z.O" sap:pageable="false" sap:countable="false"/>`
    const rows = made(3, (at) => ({ ...SAP_ROW, Nr: String(at) }))
    const part = sap(meta(2, closed, ORDERS), () => json({ d: { results: rows, __next: 'https://sap.test/Os?$skiptoken=3' } }))
    expect(await no(ask(part.session, 'select sum(Amount) from Os'))).toMatchObject({ code: 'needs_calls', message: expect.stringContaining('SAP gives only a part of "Os"') })
    expect((await ask(sap(meta(2, closed, ORDERS), () => json({ d: { results: rows } })).session, 'select sum(Amount) from Os')).rows).toEqual([['3.00']])
  })

  test('sums that are not all there are not the sums, and a number below zero counts nothing', async () => {
    const of = (body: unknown): AppSession => salesforce({ A: { rows: [{ ...SF_ROW, Note: 'a', Num: 1 }, { ...SF_ROW, Note: 'b', Num: 2 }] } }, (address) => (/SUM/.test(address) ? json(body) : undefined)).session
    const sql = 'select Note, sum(Num) as s from A group by Note order by Note'
    for (const body of [{ totalSize: 2, done: false, nextRecordsUrl: '/services/data/v69.0/query/01g-1', records: [{ Note: 'a', nx0: 1 }] }, { totalSize: 2, done: true, records: [{ Note: 'a', nx0: 1 }] }]) expect((await ask(of(body), sql)).rows).toEqual([['a', '1.000000'], ['b', '2.000000']])
    for (const body of [{ totalSize: 1, done: true, records: [{ Note: 'a' }] }, { totalSize: -5, done: true, records: [] }, { totalSize: 1, done: true, records: ['a'] }, { totalSize: '1', done: true, records: [] }]) expect((await no(ask(of(body), sql))).code).toBe('bad_answer')
  })

  test('the next page is at no other address, and pages that never end are ended', async () => {
    const next = (address: string): Liar => salesforce({ A: { rows: [] } }, (asked) => (/query/.test(asked) ? (/COUNT/.test(asked) ? json({ totalSize: 3_000, done: true, records: [] }) : json({ totalSize: 3_000, done: false, nextRecordsUrl: address, records: [SF_ROW] })) : undefined))
    const sql = 'select Note from A where length(Note) > 0'
    for (const address of ['https://evil.test/services/data/v69.0/query/01g', '//evil.test/services/data/v69.0/query/01g', '/services/data/v69.0/query/../sobjects/User', '/services/data/v69.0/sobjects/User', '/services/data/v69.0/query/01g?x=1', '/services/data/v69.0/query/%2e%2e']) {
      const { session, log } = next(address)
      expect([address, (await no(ask(session, sql))).code]).toEqual([address, 'bad_answer'])
      expect(questionsIn(log)).toHaveLength(2)
    }
    const { session, log } = next('/services/data/v69.0/query/01gX-1')
    expect((await no(ask(session, sql))).code).toBe('needs_calls')
    expect(questionsIn(log).length).toBeLessThanOrEqual(20)
  })
})

describe('a description that takes too long', () => {
  test('a type that is made from itself, from a long row of others, and 8,000 sets of 500 fields each', () => {
    const [circle, row] = [`${type('A', 'N', { N: 'String' }, 'B')}${type('B', 'N', {}, 'A')}`, made(3_000, (at) => ({ text: type(`T${at}`, 'N', {}, at > 0 ? `T${at - 1}` : undefined) })).map(({ text }) => text as string).join('')]
    const begun = performance.now()
    expect(readMetadata(meta(4, set('S', 'A'), circle)).sets).toHaveLength(1)
    expect(() => readMetadata(meta(4, made(3_000, (at) => ({ text: set(`S${at}`, 'T2999') })).map(({ text }) => text as string).join(''), row))).toThrow('too many others')
    const wide = type('O', 'F0', Object.fromEntries(Array.from({ length: 500 }, (_, at) => [`F${at}`, 'String'])))
    for (const version of [2, 4] as const) expect(() => readMetadata(meta(version, Array.from({ length: 8_000 }, (_, at) => set(`S${at}`)).join(''), wide))).toThrow(TooManyFields)
    expect(MOST_FIELDS).toBe(200_000)
    expect(performance.now() - begun).toBeLessThan(10_000)
  })

  test('40,000 links from one set, and 40,000 marks at one', () => {
    const begun = performance.now()
    const links = Array.from({ length: 40_000 }, () => '<AssociationSet Name="A" Association="Z.A"><End Role="a" EntitySet="Os"/><End Role="b" EntitySet="Os"/></AssociationSet>').join('')
    const association = '<Association Name="A"><ReferentialConstraint><Principal Role="a"><PropertyRef Name="Nr"/></Principal><Dependent Role="b"><PropertyRef Name="Nr"/></Dependent></ReferentialConstraint></Association>'
    expect(readMetadata(meta(2, `${set('Os')}${links}`, `${ORDERS}${association}`)).sets[0]!.links).toHaveLength(40_000)
    expect(readMetadata(meta(4, set('Os'), ORDERS, Array.from({ length: 40_000 }, (_, at) => `<Annotations Target="Z.C/Os"><Annotation Term="x.T${at}" String="a"/></Annotations>`).join(''))).sets).toHaveLength(1)
    expect(performance.now() - begun).toBeLessThan(10_000)
  })
})

test('days that no calendar has: the question is answered, or refused in words', async () => {
  const day = { A: { rows: [SF_ROW] } }
  for (const sql of ["interval '999999999999 days'", "interval '99999999 months'", "interval '9999 years'", '99999999999999999999']) {
    for (const sign of ['+', '-']) {
      const { session, log } = salesforce(day, (address) => (/COUNT\(Id\)/.test(address) ? json({ totalSize: 1, done: true, records: [{ nx0: 1 }] }) : undefined))
      const error = await ask(session, `select Note from A where D > current_date ${sign} ${sql}`).then(() => null, (one: unknown) => one as SqlFailure)
      if (error !== null) expect([sql, sign, error.code]).toEqual([sql, sign, 'bad_query'])
      expect(questionsIn(log).some((one) => /NaN|Invalid|\+\d{6}/.test(one))).toBe(false)
    }
  }
})

test('a statement whose tree would take the memory of the program is refused before it is read', async () => {
  for (const sql of [`select 1${'+1'.repeat(4_000)}`, `select Note from A where N = 1${' or N = 1'.repeat(5_000)}`, `select ${'1,'.repeat(250_000)}1`]) {
    const begun = performance.now()
    expect((await no(ask(salesforce({ A: { rows: [] } }).session, sql))).code).toBe('too_long')
    expect(performance.now() - begun).toBeLessThan(1_000)
  }
})
