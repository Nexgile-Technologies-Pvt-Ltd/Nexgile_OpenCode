/**
 * A made-up DynamoDB: its interface over HTTP, with the signature and the rights of AWS before it. It follows, as read on 28 December 2026:
 *
 *   https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_Operations_Amazon_DynamoDB.html
 *   https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Programming.Errors.html                 its errors
 *   https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Query.KeyConditionExpressions.html      what a condition on a key can say
 *   https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.NamingRulesDataTypes.html    values
 *   https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/read-write-operations.html              what a read takes
 *   https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazondynamodb.html              rights
 *
 * The tables are kept in memory. With `behind` they are in the program that AWS gives for a machine of a developer (`amazon/dynamodb-local`), which takes
 * every signature and knows no rights, so that this file adds both to the real one.
 */
import { randomBytes } from 'node:crypto'
import { type AwsAccount, type AwsIdentity, identityReply, keyOf } from './aws.ts'
import { type Call, isText, pause, Refusal, startHttp, type HttpFake, type Reply } from './core.ts'

type Attribute = Record<string, unknown>
type Item = Record<string, Attribute>
type Body = Record<string, unknown>
export interface DynamoKey extends AwsIdentity {
  /** The statements of its policy: `Query`, `*` or `Batch*` for tables such as `orders`, `orders/index/*` or `*`. Without a resource it holds for every one. */
  may: Array<{ actions: string[]; on?: string[]; isDenied?: boolean }>
}
export interface FakeDynamo extends HttpFake {
  api: AwsAccount<DynamoKey>
  /** Somebody new with these rights. */
  keyFor(role: string, may: DynamoKey['may'], more?: Partial<DynamoKey>): DynamoKey
  /** As an administrator. */
  run(operation: string, body: object): Promise<Body>
  /** What came in, with who asked it. */
  asked: Array<{ role: string; operation: string; body: Body; /** By the clock, in milliseconds. */ at: number }>
  /** No page is larger, and no answer to a list of keys has more of them. */
  most: { pageBytes: number; keys: number }
  /** Each read waits so long. */
  waits: { ms: number }
}
/** For an account that may read these tables, as the page of the product says it. */
export const readsOnly = (...tables: string[]): DynamoKey['may'] => [
  { actions: ['ListTables'] },
  { actions: ['DescribeTable', 'BatchGetItem', 'Query', 'Scan'], on: tables.flatMap((table) => [table, `${table}/index/*`]) },
]

const JSON_10 = { 'content-type': 'application/x-amz-json-1.0' }
const own = (code: string, message: string) => new Refusal(400, { __type: `com.amazonaws.dynamodb.v20120810#${code}`, message }, JSON_10)
const coral = (code: string, message: string) => new Refusal(400, { __type: `com.amazon.coral.service#${code}`, message }, JSON_10)
const invalid = (message: string) => new Refusal(400, { __type: 'com.amazon.coral.validate#ValidationException', message }, JSON_10)
/** What the check of a signature says, in the words of this service. */
const SIGNED: Record<string, string> = { MissingAuthenticationToken: 'MissingAuthenticationTokenException', InvalidClientTokenId: 'UnrecognizedClientException', SignatureDoesNotMatch: 'InvalidSignatureException' }

// --- numbers and texts ---

const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d{1,4})?$/
/** 38 digits, and no larger or smaller than the real one takes. In whole pieces of 1E-130. */
function piecesOf(text: string): bigint {
  if (!NUMBER.test(text)) throw invalid('The parameter cannot be converted to a numeric value')
  const [mantissa = '', exponent = '0'] = text.toLowerCase().split('e')
  const [whole = '', fraction = ''] = mantissa.replace(/^[+-]/, '').split('.')
  const digits = `${whole}${fraction}`.replace(/^0+/, '')
  const significant = digits.replace(/0+$/, '')
  if (significant.length > 38) throw invalid('Attempting to store more than 38 significant digits in a Number')
  if (significant === '') return 0n
  const shift = Number(exponent) - fraction.length + (digits.length - significant.length)
  if (shift + significant.length > 126) throw invalid('Number overflow. Attempting to store a number with magnitude larger than supported range')
  if (shift + significant.length < -129 || shift < -130 - 38) throw invalid('Number underflow. Attempting to store a number with magnitude smaller than supported range')
  return (text.startsWith('-') ? -1n : 1n) * BigInt(significant) * 10n ** BigInt(shift + 170)
}
/** Without a sign too many: 80.10 comes back as 80.1. */
function plainOf(text: string): string {
  const pieces = piecesOf(text)
  const digits = String(pieces < 0n ? -pieces : pieces).padStart(171, '0')
  const fraction = digits.slice(-170).replace(/0+$/, '')
  return `${pieces < 0n ? '-' : ''}${digits.slice(0, -170)}${fraction && `.${fraction}`}`
}
const inBytes = (a: string, b: string, as: BufferEncoding): number => Buffer.compare(Buffer.from(a, as), Buffer.from(b, as))
const typeOf = (value: Attribute): string => Object.keys(value)[0] ?? ''
function compared(a: Attribute, b: Attribute): number {
  if (isText(a.S)) return inBytes(a.S, b.S as string, 'utf8')
  if (isText(a.B)) return inBytes(a.B, b.B as string, 'base64')
  const [one, other] = [piecesOf(a.N as string), piecesOf(b.N as string)]
  return one < other ? -1 : one > other ? 1 : 0
}

const TYPES = ['S', 'N', 'B', 'BOOL', 'NULL', 'M', 'L', 'SS', 'NS', 'BS']
/** As it is kept: each number in one way of writing. */
function kept(value: unknown): Attribute {
  if (typeof value !== 'object' || value === null || Object.keys(value).length !== 1 || !TYPES.includes(typeOf(value as Attribute))) throw invalid('Supplied AttributeValue has more than one datatypes set, must contain exactly one of the supported datatypes')
  const one = value as Attribute
  if (one.N !== undefined) return { N: plainOf(String(one.N)) }
  if (one.NS !== undefined) return { NS: (one.NS as string[]).map(plainOf) }
  if (one.L !== undefined) return { L: (one.L as unknown[]).map(kept) }
  if (one.M !== undefined) return { M: keptItem(one.M) }
  if (['SS', 'BS'].includes(typeOf(one)) && (one.SS ?? one.BS as unknown[] as string[]) instanceof Array && ((one.SS ?? one.BS) as string[]).length === 0) throw invalid('An string set  may not be empty')
  return one
}
const keptItem = (item: unknown): Item => Object.fromEntries(Object.entries(item as Item).map(([name, value]) => [name, kept(value)]))
function bytesOf(value: Attribute): number {
  const type = typeOf(value)
  const inside = value[type]
  if (type === 'S') return Buffer.byteLength(inside as string)
  if (type === 'N') return Math.ceil((inside as string).replace(/[-.]/g, '').length / 2) + 1
  if (type === 'B') return Buffer.from(inside as string, 'base64').length
  if (type === 'M') return 3 + sizeOf(inside as Item)
  if (type === 'L') return 3 + (inside as Attribute[]).reduce((sum, one) => sum + 1 + bytesOf(one), 0)
  return Array.isArray(inside) ? inside.reduce<number>((sum, one) => sum + String(one).length, 0) : 1
}
const sizeOf = (item: Item): number => Object.entries(item).reduce((sum, [name, value]) => sum + Buffer.byteLength(name) + bytesOf(value), 0)

// --- tables ---

interface KeyPart { AttributeName: string; KeyType: string }
interface IndexAt { IndexName: string; KeySchema: KeyPart[]; Projection: { ProjectionType: string; NonKeyAttributes?: string[] } }
interface Table {
  name: string
  schema: KeyPart[]
  attributes: Array<{ AttributeName: string; AttributeType: string }>
  global: IndexAt[]
  local: IndexAt[]
  status: string
  items: Map<string, Item>
}
const namesOf = (schema: readonly KeyPart[], type?: string): string[] => schema.filter(({ KeyType }) => type === undefined || KeyType === type).map(({ AttributeName }) => AttributeName)

function memory(most: FakeDynamo['most']) {
  const tables = new Map<string, Table>()
  const tableAt = (name: unknown): Table => {
    if (!isText(name) || !/^[\w.-]{3,255}$/.test(name)) throw invalid("1 validation error detected: Value at 'tableName' failed to satisfy constraint: Member must satisfy regular expression pattern: [a-zA-Z0-9_.-]+")
    const found = tables.get(name)
    if (!found) throw own('ResourceNotFoundException', 'Requested resource not found')
    return found
  }
  const typeIn = ({ attributes }: Table, name: string): string => attributes.find(({ AttributeName }) => AttributeName === name)!.AttributeType
  const wordOf = (table: Table, item: Item): string => JSON.stringify(namesOf(table.schema).map((name) => item[name]))
  /** The key alone, of the right types and lengths. */
  function goodKey(table: Table, key: unknown): Item {
    const item = keptItem(key ?? {})
    const names = namesOf(table.schema)
    if (Object.keys(item).length !== names.length || names.some((name) => item[name] === undefined || typeOf(item[name]) !== typeIn(table, name))) throw invalid('The provided key element does not match the schema')
    for (const { AttributeName: name, KeyType } of table.schema) if (KeyType === 'HASH' ? bytesOf(item[name]!) > 2_048 : bytesOf(item[name]!) > 1_024) throw invalid(`One or more parameter values were invalid: Size of ${KeyType === 'HASH' ? 'hashkey' : 'rangekey'} has exceeded the maximum size limit`)
    if (names.some((name) => item[name]!.S === '')) throw invalid('One or more parameter values are not valid. The AttributeValue for a key attribute cannot contain an empty string value.')
    return item
  }
  /** Every name and every value that is given has to be used, and each one that is used has to be given. */
  function words({ ExpressionAttributeNames: names = {}, ExpressionAttributeValues: values = {} }: Body, texts: unknown[]) {
    const used = new Set(texts.filter(isText).flatMap((text) => text.match(/[#:]\w+/g) ?? []))
    for (const [given, what] of [[names, 'Names'], [values, 'Values']] as const) {
      const unused = Object.keys(given as object).filter((word) => !used.has(word))
      if (unused.length > 0) throw invalid(`Value provided in ExpressionAttribute${what} unused in expressions: keys: {${unused.join(', ')}}`)
    }
    const from = <Of>(given: unknown, word: string): Of => { const found = (given as Record<string, Of>)[word]; if (found === undefined) throw invalid(`Invalid expression: An expression attribute used in expression is not defined; attribute: ${word}`); return found }
    return { name: (word: string) => (word.startsWith('#') ? from<string>(names, word) : word), value: (word: string) => kept(from<Attribute>(values, word)) }
  }
  function shown({ ProjectionExpression: text }: Body, name: (word: string) => string): ((item: Item) => Item) & { names: string[] | null } {
    const names = isText(text) ? text.split(',').map((word) => name(word.trim())) : null
    if (names && new Set(names).size !== names.length) throw invalid('Invalid ProjectionExpression: Two document paths overlap with each other')
    return Object.assign((item: Item): Item => (names ? Object.fromEntries(names.flatMap((one) => (item[one] === undefined ? [] : [[one, item[one]]]))) : item), { names })
  }
  /** Reads documents in their order until the page is full or so many were looked at. */
  function paged(all: readonly Item[], keyNames: readonly string[], show: (item: Item) => Item, body: Body, isCurrent: boolean): Body {
    const { ExclusiveStartKey: start, Limit: limit, TableName } = body
    if (limit !== undefined && !(Number(limit) >= 1)) throw invalid("1 validation error detected: Value '0' at 'limit' failed to satisfy constraint: Member must have value greater than or equal to 1")
    const word = (item: Item) => JSON.stringify(keyNames.map((name) => item[name]))
    let from = 0
    if (start !== undefined) {
      if (Object.keys(start as Item).toSorted().join() !== [...keyNames].toSorted().join()) throw invalid('The provided starting key is invalid')
      from = all.findIndex((item) => word(item) === word(start as Item)) + 1
      if (from === 0) throw invalid('The provided starting key is invalid')
    }
    const page: Item[] = []
    let [bytes, last] = [0, null as Item | null]
    for (const item of all.slice(from)) {
      page.push(item)
      bytes += sizeOf(item)
      // with a full page it says that there may be more, also when there is nothing
      if (page.length === limit || bytes >= most.pageBytes) { last = item; break }
    }
    const units = Math.max(1, Math.ceil(bytes / 4_096)) * (isCurrent ? 1 : 0.5)
    return { Items: page.map(show), Count: page.length, ScannedCount: page.length, ...(last && { LastEvaluatedKey: Object.fromEntries(keyNames.map((name) => [name, last[name]])) }), ...(body.ReturnConsumedCapacity === 'TOTAL' && { ConsumedCapacity: { TableName, CapacityUnits: units } }) }
  }

  /** `#a = :b and #c between :d and :e`, in this order of the parts of the key. */
  function conditionsIn(text: string, { name, value }: ReturnType<typeof words>) {
    const parts = text.replace(/ between (\S+) and (\S+)/g, ' between $1 & $2').split(' and ')
    return parts.map((part) => {
      const [, first, sign, second, third] = /^(#\w+) (=|<|<=|>|>=|between) (:\w+)(?: & (:\w+))?$/.exec(part) ?? []
      if (first && (sign === 'between') === (third !== undefined)) return { name: name(first), is: sign!, values: [value(second!), ...(third === undefined ? [] : [value(third)])] }
      const [, begins, by] = /^begins_with\((#\w+), (:\w+)\)$/.exec(part) ?? []
      if (!begins) throw invalid(`Invalid KeyConditionExpression: Syntax error; token: "${part}"`)
      return { name: name(begins), is: 'begins_with', values: [value(by!)] }
    })
  }
  const HOLDS: Record<string, (item: Attribute, values: readonly Attribute[]) => boolean> = {
    '=': (item, [value]) => compared(item, value!) === 0, '<': (item, [value]) => compared(item, value!) < 0, '<=': (item, [value]) => compared(item, value!) <= 0, '>': (item, [value]) => compared(item, value!) > 0, '>=': (item, [value]) => compared(item, value!) >= 0,
    between: (item, [low, high]) => compared(item, low!) >= 0 && compared(item, high!) <= 0,
    begins_with: (item, [value]) => (item.S as string).startsWith(value!.S as string),
  }

  const operations: Record<string, (body: Body) => Body> = {
    ListTables({ ExclusiveStartTableName: start, Limit: limit = 100 }) {
      const names = [...tables.keys()].toSorted().filter((name) => start === undefined || name > (start as string))
      return { TableNames: names.slice(0, Number(limit)), ...(names.length > Number(limit) && { LastEvaluatedTableName: names[Number(limit) - 1] }) }
    },
    DescribeTable({ TableName }) {
      const { name, schema, attributes, global, local, status, items } = tableAt(TableName)
      const all = [...items.values()]
      const counts = { ItemCount: all.length, TableSizeBytes: all.reduce((sum, item) => sum + sizeOf(item), 0) }
      return { Table: { TableName: name, TableStatus: status, KeySchema: schema, AttributeDefinitions: attributes, ...counts, ...(global.length > 0 && { GlobalSecondaryIndexes: global.map((index) => ({ IndexStatus: 'ACTIVE', ...index })) }), ...(local.length > 0 && { LocalSecondaryIndexes: local }) } }
    },
    CreateTable({ TableName, KeySchema, AttributeDefinitions, GlobalSecondaryIndexes = [], LocalSecondaryIndexes = [] }) {
      if (!isText(TableName)) throw invalid('TableName')
      if (tables.has(TableName)) throw own('ResourceInUseException', `Table already exists: ${TableName}`)
      const table: Table = { name: TableName, schema: KeySchema as KeyPart[], attributes: AttributeDefinitions as Table['attributes'], global: GlobalSecondaryIndexes as IndexAt[], local: LocalSecondaryIndexes as IndexAt[], status: 'CREATING', items: new Map() }
      const inKeys = new Set([table.schema, ...[...table.global, ...table.local].map((index) => index.KeySchema)].flatMap((schema) => namesOf(schema)))
      if (inKeys.size !== table.attributes.length || table.attributes.some(({ AttributeName }) => !inKeys.has(AttributeName))) throw invalid('One or more parameter values were invalid: Number of attributes in KeySchema does not exactly match number of attributes defined in AttributeDefinitions')
      tables.set(TableName, table)
      setTimeout(() => { table.status = 'ACTIVE' }, 30).unref()
      return { TableDescription: { TableName, TableStatus: 'CREATING' } }
    },
    UpdateTable({ TableName }) {
      tableAt(TableName)
      return { TableDescription: { TableName, TableStatus: 'UPDATING' } }
    },
    DeleteTable({ TableName }) {
      const table = tableAt(TableName)
      if (table.status !== 'ACTIVE') throw own('ResourceInUseException', `Attempt to change a resource which is still in use: Table is being created: ${table.name}`)
      tables.delete(table.name)
      return { TableDescription: { TableName, TableStatus: 'DELETING' } }
    },
    PutItem(body) {
      const table = tableAt(body.TableName)
      const item = keptItem(body.Item)
      const names = namesOf(table.schema)
      const key = goodKey(table, Object.fromEntries(names.flatMap((name) => (item[name] === undefined ? [] : [[name, item[name]]]))))
      for (const { AttributeName: name, AttributeType: type } of table.attributes) if (item[name] !== undefined && typeOf(item[name]) !== type) throw invalid(`One or more parameter values were invalid: Type mismatch for Index Key ${name} Expected: ${type} Actual: ${typeOf(item[name])}`)
      onlyIf(body, table.items.get(wordOf(table, key)))
      table.items.set(wordOf(table, key), item)
      return {}
    },
    UpdateItem(body) {
      const table = tableAt(body.TableName)
      const key = goodKey(table, body.Key)
      onlyIf(body, table.items.get(wordOf(table, key)))
      if (!table.items.has(wordOf(table, key))) table.items.set(wordOf(table, key), key)
      return {}
    },
    DeleteItem(body) {
      const table = tableAt(body.TableName)
      const key = goodKey(table, body.Key)
      onlyIf(body, table.items.get(wordOf(table, key)))
      table.items.delete(wordOf(table, key))
      return {}
    },
    BatchWriteItem({ RequestItems }) {
      for (const [TableName, asks] of Object.entries(RequestItems as Record<string, Array<Record<'PutRequest' | 'DeleteRequest', Body>>>)) {
        if (asks.length > 25) throw invalid('Too many items requested for the BatchWriteItem call')
        for (const { PutRequest, DeleteRequest } of asks) if (PutRequest) operations.PutItem!({ TableName, ...PutRequest }); else operations.DeleteItem!({ TableName, ...DeleteRequest })
      }
      return { UnprocessedItems: {} }
    },
    ExecuteStatement({ Statement }) {
      tableAt(/"([^"]+)"/.exec(String(Statement))?.[1])
      throw invalid('The made-up one runs no statement.')
    },
    BatchGetItem({ RequestItems, ReturnConsumedCapacity }) {
      const [[TableName, asked], another] = Object.entries(RequestItems as Record<string, Body>) as [[string, Body], unknown]
      if (another !== undefined) throw invalid('The made-up one takes one table for each call.')
      const table = tableAt(TableName)
      const keys = (asked.Keys as unknown[]).map((key) => goodKey(table, key))
      if (keys.length < 1 || keys.length > 100) throw invalid('Too many items requested for the BatchGetItem call')
      if (new Set(keys.map((key) => wordOf(table, key))).size !== keys.length) throw invalid('Provided list of item keys contains duplicates')
      const show = shown(asked, words(asked, [asked.ProjectionExpression]).name)
      const [now, later] = [keys.slice(0, most.keys), keys.slice(most.keys)]
      const found = now.map((key) => table.items.get(wordOf(table, key)))
      const units = found.reduce((sum, item) => sum + Math.max(1, Math.ceil(item ? sizeOf(item) / 4_096 : 0)) * (asked.ConsistentRead === true ? 1 : 0.5), 0)
      // in no order that somebody could rely on
      const items = found.filter((item) => item !== undefined).map(show).reverse()
      return { Responses: { [TableName]: items }, UnprocessedKeys: later.length > 0 ? { [TableName]: { ...asked, Keys: later } } : {}, ...(ReturnConsumedCapacity === 'TOTAL' && { ConsumedCapacity: [{ TableName, CapacityUnits: units }] }) }
    },
    Scan(body) {
      const table = tableAt(body.TableName)
      const show = shown(body, words(body, [body.ProjectionExpression]).name)
      // by a number made out of the first part, so in no order that somebody could rely on
      const all = [...table.items].toSorted(([a], [b]) => { const [one, other] = [Bun.hash(a), Bun.hash(b)]; return one < other ? -1 : one > other ? 1 : 0 }).map(([, item]) => item)
      return paged(all, namesOf(table.schema), show, body, body.ConsistentRead === true)
    },
    Query(body) {
      const table = tableAt(body.TableName)
      const { IndexName, KeyConditionExpression: text, ScanIndexForward: isForward = true, ConsistentRead: isCurrent = false } = body
      const global = table.global.find((index) => index.IndexName === IndexName)
      const index = global ?? table.local.find((one) => one.IndexName === IndexName)
      if (IndexName !== undefined && !index) throw invalid(`The table does not have the specified index: ${String(IndexName)}`)
      if (global && isCurrent) throw invalid('Consistent reads are not supported on global secondary indexes')
      const schema = index?.KeySchema ?? table.schema
      const known = words(body, [text, body.ProjectionExpression])
      const show = shown(body, known.name)
      const conditions = conditionsIn(String(text), known)
      const [first, second] = [namesOf(schema, 'HASH'), namesOf(schema, 'RANGE')]
      const parts = [...first, ...second]
      if (conditions.some(({ name, is }, at) => name !== parts[at] || (at < first.length && is !== '=') || (is !== '=' && at < conditions.length - 1)) || conditions.length < first.length) throw invalid(`Query condition missed key schema element: ${parts[conditions.length] ?? parts.at(-1)}`)
      for (const { name, is, values } of conditions) {
        if (values.some((value) => typeOf(value) !== typeIn(table, name))) throw invalid('One or more parameter values were invalid: Condition parameter type does not match schema type')
        if (values.some((value) => value.S === '')) throw invalid('One or more parameter values are not valid. The AttributeValue for a key attribute cannot contain an empty string value.')
        if (values.some((value) => bytesOf(value) > (first.includes(name) ? 2_048 : 1_024))) throw invalid('One or more parameter values were invalid: Aggregated size of all range keys has exceeded the size limit of 1024 bytes')
        if (is === 'begins_with' && typeIn(table, name) === 'N') throw invalid('Invalid KeyConditionExpression: Incorrect operand type for operator or function; operator or function: begins_with, operand type: N')
        if (is === 'between' && compared(values[0]!, values[1]!) > 0) throw invalid('Invalid KeyConditionExpression: The BETWEEN operator requires upper bound to be greater than or equal to lower bound')
      }
      const keyNames = [...new Set([...parts, ...namesOf(table.schema)])]
      if (global && global.Projection.ProjectionType !== 'ALL') {
        const has = new Set([...keyNames, ...(global.Projection.NonKeyAttributes ?? [])])
        const none = show.names?.find((name) => !has.has(name))
        if (none !== undefined) throw invalid(`One or more parameter values were invalid: Global secondary index ${global.IndexName} does not project [${none}]`)
      }
      const found = [...table.items.values()].filter((item) => parts.every((name) => item[name] !== undefined) && conditions.every(({ name, is, values }) => HOLDS[is]!(item[name]!, values)))
      const order = [...second, ...namesOf(table.schema)]
      found.sort((a, b) => { for (const name of order) { const sign = compared(a[name]!, b[name]!); if (sign !== 0) return isForward === false ? -sign : sign } return 0 })
      return paged(found, keyNames, show, body, isCurrent === true)
    },
  }
  return (operation: string, body: Body): Body => {
    const known = operations[operation]
    if (!known) throw coral('UnknownOperationException', '')
    return known(body)
  }
}

/** The one condition that the product sends holds for no document. Any other one is not known here. */
function onlyIf({ ConditionExpression: text, ExpressionAttributeNames: names = {} }: Body, item: Item | undefined): void {
  if (text === undefined) return
  const [, there, away] = /^attribute_exists\((#\w+)\) and attribute_not_exists\((#\w+)\)$/.exec(String(text)) ?? []
  if (!there || !away) throw invalid(`The made-up one does not know this condition: ${String(text)}`)
  const has = (word: string) => item?.[(names as Record<string, string>)[word]!] !== undefined
  if (!has(there) || has(away)) throw own('ConditionalCheckFailedException', 'The conditional request failed')
}

/** The rights that a call needs, each with what it is for. */
function rightsFor(operation: string, body: Body): Array<[action: string, on: string | null]> {
  if (operation === 'ListTables') return [[operation, null]]
  if (operation === 'BatchGetItem' || operation === 'BatchWriteItem') return Object.keys(body.RequestItems as object).map((table) => [operation, table])
  if (operation === 'ExecuteStatement') {
    const [, verb = '', table = ''] = /^(\w+)[^"]*"([^"]+)"/.exec(String(body.Statement)) ?? []
    return [[`PartiQL${verb.charAt(0).toUpperCase()}${verb.slice(1).toLowerCase()}`, table]]
  }
  return [[operation, `${String(body.TableName)}${body.IndexName === undefined ? '' : `/index/${String(body.IndexName)}`}`]]
}
const fits = (pattern: string, text: string): boolean => new RegExp(`^${pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(text)
function checkRights({ role, may }: DynamoKey, region: string, operation: string, body: Body): void {
  for (const [action, on] of rightsFor(operation, body)) {
    const about = may.filter(({ actions, on: resources }) => actions.some((one) => fits(one, action)) && (resources === undefined || (on !== null && resources.some((one) => fits(one, on)))))
    const [who, what] = [`User: arn:aws:sts::123456789012:assumed-role/${role}/x`, `dynamodb:${action} on resource: arn:aws:dynamodb:${region}:123456789012:${on === null ? 'table/*' : `table/${on}`}`]
    if (about.some(({ isDenied }) => isDenied)) throw coral('AccessDeniedException', `${who} is not authorized to perform: ${what} with an explicit deny in an identity-based policy`)
    if (about.length === 0) throw coral('AccessDeniedException', `${who} is not authorized to perform: ${what} because no identity-based policy allows the dynamodb:${action} action`)
  }
}

export async function startDynamo({ port, behind }: { port?: number; /** `http://127.0.0.1:8000`. */ behind?: string } = {}): Promise<FakeDynamo> {
  const api: FakeDynamo['api'] = { region: 'eu-central-1', keys: [], roles: [] }
  const most: FakeDynamo['most'] = { pageBytes: 1_048_576, keys: 100 }
  const waits = { ms: 0 }
  const asked: FakeDynamo['asked'] = []
  const inMemory = memory(most)
  const work = async (operation: string, body: Body): Promise<Reply> => {
    if (behind === undefined) return { status: 200, headers: JSON_10, body: inMemory(operation, body) }
    const authorization = `AWS4-HMAC-SHA256 Credential=madeup/20261228/${api.region}/dynamodb/aws4_request, SignedHeaders=host, Signature=${'0'.repeat(64)}`
    const response = await fetch(behind, { method: 'POST', headers: { ...JSON_10, authorization, 'x-amz-target': `DynamoDB_20120810.${operation}` }, body: JSON.stringify(body) })
    return { status: response.status, headers: JSON_10, body: await response.text() }
  }
  const http = await startHttp({
    ...(port !== undefined && { port }),
    async answer(call: Call) {
      const identity = identityReply(api, call)
      if (identity) return identity
      if (call.method !== 'POST' || call.path !== '/' || call.headers['content-type'] !== JSON_10['content-type']) return { status: 404, body: '<UnknownOperationException/>' }
      const operation = /^DynamoDB_20120810\.(\w+)$/.exec(String(call.headers['x-amz-target'] ?? ''))?.[1]
      if (!operation) throw coral('UnknownOperationException', '')
      const key = keyOf(api, call, 'dynamodb', (_, code, message) => coral(SIGNED[code] ?? code, message))
      const body = JSON.parse(call.text) as Body
      asked.push({ role: key.role, operation, body, at: Date.now() })
      if (asked.length > 10_000) asked.shift()
      checkRights(key, api.region, operation, body)
      if (waits.ms > 0) await pause(waits.ms)
      return await work(operation, body)
    },
    faultBody: (fault) => ({
      too_many: { status: 400, headers: JSON_10, body: { __type: 'com.amazonaws.dynamodb.v20120810#ProvisionedThroughputExceededException', message: 'The level of configured provisioned throughput for the table was exceeded.' } },
      unavailable: { status: 503, headers: JSON_10, body: { __type: 'com.amazonaws.dynamodb.v20120810#ServiceUnavailable' } },
      broken: { status: 500, headers: JSON_10, body: { __type: 'com.amazonaws.dynamodb.v20120810#InternalServerError', message: 'Internal server error' } },
      token_over: { status: 400, headers: JSON_10, body: { __type: 'com.amazon.coral.service#ExpiredTokenException', message: 'The security token included in the request is expired' } },
    })[fault],
  })
  return {
    ...http, api, asked, most, waits,
    keyFor(role, may, more = {}) {
      const key = { accessKeyId: `AKIA${randomBytes(8).toString('hex').toUpperCase()}`, secretAccessKey: randomBytes(20).toString('hex'), role, may, ...more }
      api.keys.push(key)
      return key
    },
    async run(operation, body) {
      const reply = await work(operation, body as Body)
      const said = (isText(reply.body) ? JSON.parse(reply.body) : reply.body) as Body
      if (reply.status !== 200) throw new Error(`${operation}: ${JSON.stringify(said)}`)
      return said
    },
  }
}
