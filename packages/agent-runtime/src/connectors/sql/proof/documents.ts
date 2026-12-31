/**
 * The check of a database of documents, MongoDB or DynamoDB (RDY-4). A package reads its collections like tables, so the steps are the same ones
 * (`tables.ts`). It takes no query of a package and no question in plain language, and it needs a place: a value can stand nowhere else.
 */
import type { Json } from '../../../contracts/index.ts'
import { notTried } from '../../../proof/noted.ts'
import type { ProofPlan, ProofStep } from '../../../proof/proof.ts'
import type { StepName } from '../../../proof/results.ts'
import { answersAgain, MANY_ROWS, PEOPLE, ROWS_OF_EACH, TABLES, tableSteps, textOfRow, tooLargeStep } from './tables.ts'
import { firstSteps, PAGE, stepWith } from './asking.ts'
import type { DatabaseRead } from './door.ts'
import type { DatabaseProof } from './plan.ts'
import { LEFT_OUT, type Reads, SIGNS, type TypeOf } from './types.ts'

export type DocumentName = 'mongodb' | 'dynamodb'
const DOCUMENT_TABLES = { ...TABLES, big: 'nexgile_big' } as const
type DocumentTable = Exclude<keyof typeof DOCUMENT_TABLES, 'own'>
/** Without a point: it would be a database and its collection. */
const nameOf = (place: string, which: DocumentTable): string => `${place}_${DOCUMENT_TABLES[which]}`

const is = (value: Json): Reads => ({ is: value })
const OUT = LEFT_OUT
const LONG = 'ä'.repeat(100_000)
/** `written`: as the maker writes such a value in JSON. */
type Written = Record<string, [written: unknown, reads: Reads]>
const of = (type: string, values: Written): TypeOf & { written: Record<string, unknown> } => ({
  type, values: Object.entries(values).map(([at, [, reads]]) => ({ at, written: '', reads })), written: Object.fromEntries(Object.entries(values).map(([at, [written]]) => [at, written])),
})
const zeros = (many: number): string => '0'.repeat(many)

/** https://www.mongodb.com/docs/manual/reference/bson-types/, written as https://www.mongodb.com/docs/manual/reference/mongodb-extended-json/ has it. */
const BSON_TYPES = [
  of('double', {
    smallest: [{ $numberDouble: '-1.7976931348623157E+308' }, is('-1.7976931348623157e+308')], largest: [{ $numberDouble: '1.7976931348623157E+308' }, is('1.7976931348623157e+308')],
    fraction: [{ $numberDouble: '0.30000000000000004' }, is('0.30000000000000004')], no_number: [{ $numberDouble: 'NaN' }, OUT],
  }),
  of('int', { smallest: [{ $numberInt: '-2147483648' }, is(-2147483648)], largest: [{ $numberInt: '2147483647' }, is(2147483647)] }),
  of('long', { smallest: [{ $numberLong: '-9223372036854775808' }, is('-9223372036854775808')], largest: [{ $numberLong: '9223372036854775807' }, is('9223372036854775807')] }),
  of('decimal', {
    smallest: [{ $numberDecimal: `-${'9'.repeat(34)}` }, is(`-${'9'.repeat(34)}`)], largest: [{ $numberDecimal: '9.999999999999999999999999999999999E+40' }, is(`${'9'.repeat(34)}${zeros(7)}`)],
    fraction: [{ $numberDecimal: '1234567890123456789012345678.901234' }, is('1234567890123456789012345678.901234')], no_number: [{ $numberDecimal: 'NaN' }, OUT],
  }),
  of('string', { smallest: ['', is('')], largest: [LONG, is(LONG)], signs: [SIGNS, is(SIGNS)] }),
  of('bool', { smallest: [false, is(false)], largest: [true, is(true)] }),
  of('date', {
    smallest: [{ $date: { $numberLong: '-62135596800000' } }, is('0001-01-01T00:00:00Z')], largest: [{ $date: { $numberLong: '253402300799999' } }, is('9999-12-31T23:59:59.999Z')],
    twice: [{ $date: { $numberLong: '1793496600000' } }, is('2026-11-01T01:30:00Z')], beyond: [{ $date: { $numberLong: '253402300800000' } }, OUT],
  }),
  of('timestamp', { smallest: [{ $timestamp: { t: 1, i: 1 } }, is('1970-01-01T00:00:01Z')], largest: [{ $timestamp: { t: 4_294_967_295, i: 1 } }, is('2106-02-07T06:28:15Z')] }),
  of('objectId', { smallest: [{ $oid: zeros(24) }, is(zeros(24))], largest: [{ $oid: 'f'.repeat(24) }, is('f'.repeat(24))] }),
  of('uuid', { smallest: [{ $uuid: '00000000-0000-0000-0000-000000000000' }, is('00000000-0000-0000-0000-000000000000')], largest: [{ $uuid: 'ffffffff-ffff-4fff-bfff-ffffffffffff' }, is('ffffffff-ffff-4fff-bfff-ffffffffffff')] }),
  of('array', { smallest: [[], is([])], largest: [[{ $numberInt: '1' }, null, 'ä', [true]], is([1, null, 'ä', [true]])] }),
  of('object', { smallest: [{}, is({})], largest: [{ n: { $numberLong: '9007199254740993' }, t: 'ä', o: { l: [] } }, is({ n: '9007199254740993', t: 'ä', o: { l: [] } })] }),
  of('null', { empty: [null, is(null)] }),
  of('binData', { smallest: [{ $binary: { base64: '', subType: '00' } }, OUT], largest: [{ $binary: { base64: 'AP8=', subType: '00' } }, OUT] }),
]

/** https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.NamingRulesDataTypes.html */
const DYNAMO_TYPES = [
  of('S', { smallest: [{ S: '' }, is('')], largest: [{ S: LONG }, is(LONG)], signs: [{ S: SIGNS }, is(SIGNS)] }),
  of('N', {
    smallest: [{ N: `-${'9'.repeat(38)}${zeros(88)}` }, is(`-${'9'.repeat(38)}${zeros(88)}`)], largest: [{ N: `${'9'.repeat(38)}${zeros(88)}` }, is(`${'9'.repeat(38)}${zeros(88)}`)],
    nearest_to_0: [{ N: `0.${zeros(129)}1` }, is(`0.${zeros(129)}1`)], fraction: [{ N: '1234567890123456789012345678.9012345678' }, is('1234567890123456789012345678.9012345678')],
  }),
  of('BOOL', { smallest: [{ BOOL: false }, is(false)], largest: [{ BOOL: true }, is(true)] }),
  of('NULL', { empty: [{ NULL: true }, is(null)] }),
  of('L', { smallest: [{ L: [] }, is([])], largest: [{ L: [{ N: '1' }, { NULL: true }, { S: 'ä' }, { L: [{ BOOL: true }] }] }, is([1, null, 'ä', [true]])] }),
  of('M', { smallest: [{ M: {} }, is({})], largest: [{ M: { n: { N: '9007199254740993' }, t: { S: 'ä' }, o: { M: { l: { L: [] } } } } }, is({ n: '9007199254740993', t: 'ä', o: { l: [] } })] }),
  // a set gives its items in an order of its own
  of('SS', { smallest: [{ SS: ['ä'] }, is(['ä'])] }),
  of('NS', { smallest: [{ NS: ['-1.5'] }, is(['-1.5'])] }),
  of('B', { smallest: [{ B: '' }, OUT], largest: [{ B: 'AP8=' }, OUT] }),
]

export const DOCUMENT_TYPES: Readonly<Record<DocumentName, ReadonlyArray<ReturnType<typeof of>>>> = { mongodb: BSON_TYPES, dynamodb: DYNAMO_TYPES }

/** Together more than one answer may hold. */
const [BIG_DOCUMENTS, BIG_SIGNS] = [15, 300_000]
/** DynamoDB keeps the documents with one of these numbers beside each other, and takes only so many of them in a second. */
const IN_ONE_PART = 1_000
const partOf = (n: number): string => `part ${Math.floor(n / IN_ONE_PART)}`
/** So many go over there at once. */
const AT_ONCE = { mongodb: 10_000, dynamodb: 1_000 }

/** What stands in each collection, as plain values. */
function documentsOf(system: DocumentName): Record<DocumentTable, Array<Record<string, unknown>>> {
  const types = DOCUMENT_TYPES[system]
  const ids = [...new Set(types.flatMap(({ written }) => Object.keys(written)))]
  return {
    types: ids.map((id) => ({ id, ...Object.fromEntries(types.flatMap(({ written }, at) => (id in written ? [[`c${at + 1}`, new Own(written[id])]] : []))) })),
    rows: Array.from({ length: MANY_ROWS }, (_, n) => ({ part: partOf(n), n, t: textOfRow(n) })),
    people: PEOPLE.flatMap((owner, own) => Array.from({ length: ROWS_OF_EACH }, (_, at) => ({ owner, n: own + at * PEOPLE.length }))),
    big: Array.from({ length: BIG_DOCUMENTS }, (_, n) => ({ part: partOf(0), n, big: 'z'.repeat(BIG_SIGNS) })),
  }
}
/** A value that is written already as the maker has it. */
class Own { constructor(readonly value: unknown) {} }
const attribute = (value: unknown): unknown => (value instanceof Own ? value.value : typeof value === 'number' ? { N: String(value) } : { S: value })
const inDynamo = (document: Record<string, unknown>): unknown => ({ PutRequest: { Item: Object.fromEntries(Object.entries(document).map(([name, value]) => [name, attribute(value)])) } })
const inMongo = (document: Record<string, unknown>): unknown => Object.fromEntries(Object.entries(document).map(([name, value]) => [name, value instanceof Own ? value.value : value]))
const KEYS: Record<DocumentTable, ReadonlyArray<readonly [name: string, type: 'S' | 'N']>> = { types: [['id', 'S']], rows: [['part', 'S'], ['n', 'N']], people: [['owner', 'S'], ['n', 'N']], big: [['part', 'S'], ['n', 'N']] }
const EVERY = Object.keys(KEYS) as DocumentTable[]

/** Commands of the database as JSON, one after the other. Whoever makes them may make a collection; what the connection may read is not changed. */
export function documentsToMake(system: DocumentName, place: string): string[] {
  const all = documentsOf(system)
  return EVERY.flatMap((which): object[] => {
    const name = nameOf(place, which)
    const parts = Array.from({ length: Math.ceil(all[which].length / AT_ONCE[system]) }, (_, at) => all[which].slice(at * AT_ONCE[system], (at + 1) * AT_ONCE[system]))
    if (system === 'dynamodb') {
      return [
        { CreateTable: { TableName: name, BillingMode: 'PAY_PER_REQUEST', KeySchema: KEYS[which].map(([one], at) => ({ AttributeName: one, KeyType: at === 0 ? 'HASH' : 'RANGE' })), AttributeDefinitions: KEYS[which].map(([one, type]) => ({ AttributeName: one, AttributeType: type })) } },
        ...parts.map((documents) => ({ BatchWriteItem: { RequestItems: { [name]: documents.map(inDynamo) } } })),
      ]
    }
    return [
      ...parts.map((documents) => ({ insert: name, documents: documents.map(inMongo) })),
      ...(which === 'rows' ? [{ createIndexes: name, indexes: [{ key: { n: 1 }, name: 'n' }, { key: { t: 1 }, name: 't' }] }] : []),
    ]
  }).map((one) => JSON.stringify(one))
}
export const documentsToDrop = (system: DocumentName, place: string): string[] => EVERY.map((which) => JSON.stringify(system === 'dynamodb' ? { DeleteTable: { TableName: nameOf(place, which) } } : { drop: nameOf(place, which) }))

/** So many rows at a time that none of the reads goes over the end of a part. */
const wholeParts = (page: number): number => [1_000, 500, 250, 200, 125, 100, 50, 40, 25, 20, 10, 8, 5, 4, 2, 1].find((one) => one <= page)!

export function documentsPlan({ door, place, make, takeAway, close, mostRows = PAGE }: DatabaseProof): ProofPlan {
  const system = door.system as DocumentName
  const isDynamo = system === 'dynamodb'
  let version: string | null = null
  const step = stepWith(door)
  const page = wholeParts(Math.min(PAGE, mostRows))
  const table = (which: keyof typeof DOCUMENT_TABLES): string => nameOf(place?.name ?? '', which as DocumentTable)
  const own = tableSteps({ step, zone: door.zone, page, table, ...(isDynamo && { among: { column: 'part', valueOf: partOf } }), ...(make && { make }) })
  const inPlace = (one: ProofStep): ProofStep => (place ? { ...one, needs: [...(one.needs ?? []), 'schema'] } : { ...one, run: () => Promise.resolve({ why: 'no_place', ms: null }) })
  const notThere = (name: StepName<'database'>): ProofStep => notTried(name, 'not_there')
  /** It looks at every document, because nothing helps it to find this text. */
  const slow: DatabaseRead = { operation: { table: table('rows'), columns: { n: 'n' }, where: [{ column: isDynamo ? 't' : 'part', is: 'equals', value: 'nobody has this' }], limit: 1, ...(isDynamo && { whole_table: true }) } }
  const one: DatabaseRead = { operation: { table: table('rows'), columns: { one: 'n' }, where: [...(isDynamo ? [{ column: 'part', is: 'equals', value: partOf(1) }] : []), { column: 'n', is: 'equals', value: 1 }], limit: 1 } }
  const steps: ProofStep[] = [
    ...firstSteps(door, (said) => { version = said }),
    place ? own.schema() : notTried('schema', 'no_place'),
    ...DOCUMENT_TYPES[system].map((type, at) => inPlace(own.type(type, at))),
    notThere('zone'), notThere('clock'),
    inPlace(own.rows()), notThere('count'), inPlace(own.find()), inPlace(own.more()),
    inPlace(tooLargeStep(step, page, { operation: { table: table('big'), columns: { big: 'big' }, ...(isDynamo && { where: [{ column: 'part', is: 'equals', value: partOf(0) }] }), limit: BIG_DOCUMENTS } })),
    inPlace(step('too_slow', async (asking) => {
      const outcome = await asking.outcome({ ...slow, timeoutMs: TOO_SHORT_MS })
      if (outcome.kind === 'done') asking.apart('taken', null, 'timeout', 'an answer')
      else if (outcome.code !== 'timeout') asking.apart('refusal', null, 'timeout', outcome.code)
      await answersAgain(asking, one, 1)
    })),
    inPlace(step('stop', async (asking) => {
      const over = new AbortController()
      const running = asking.outcome(slow, AbortSignal.any([asking.signal, over.signal]))
      over.abort()
      const begun = performance.now()
      if ((await running).kind === 'done') asking.apart('taken', null, 'canceled', 'an answer')
      const after = Math.round(performance.now() - begun)
      await answersAgain(asking, one, 1)
      return { facts: { ended_after_ms: after } }
    })),
    inPlace(own.person()),
    notThere('row_rights'), notThere('question'),
  ]
  return { kind: 'database', system, title: door.title, steps, version: () => version, isWhole: place?.isMade ?? false, ...(takeAway && { takeAway }), ...(close && { close }) }
}
/** No database looks through 100,000 documents in it. */
const TOO_SHORT_MS = 5
