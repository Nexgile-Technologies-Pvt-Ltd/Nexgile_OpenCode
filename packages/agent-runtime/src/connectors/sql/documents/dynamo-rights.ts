/**
 * What the account of a connection may change in DynamoDB. AWS tells nobody their own rights, so the account is tried: with calls that are refused when the
 * rights are as they should be, and that change nothing when they are not. Each one names a table that is not there, or it changes a document only under a
 * condition that no document can meet.
 */
import { randomBytes } from 'node:crypto'
import type { Around } from '../driver.ts'
import { keptFor } from '../warehouse/asked.ts'
import { SaidNo } from '../warehouse/session.ts'
import type { Client, Operations, TableAt } from './dynamo-client.ts'
import type { Attribute } from './dynamo-plan.ts'

/** So long nobody asks again. */
const RIGHTS_FOR_MS = 10 * 60_000
const NEVER = 'attribute_exists(#k) and attribute_not_exists(#k)'

type Try = readonly [right: string, name: keyof Operations, body: object]

const key = [{ AttributeName: 'id', KeyType: 'HASH' }]
const fields = [{ AttributeName: 'id', AttributeType: 'S' }]
/** An empty table that is only paid for what is read and written. */
export const emptyTable = (TableName: string): object => ({ TableName, KeySchema: key, AttributeDefinitions: fields, BillingMode: 'PAY_PER_REQUEST' })

const unknownName = (): string => `nexgile_not_there_${randomBytes(8).toString('hex')}`
/** A right that is given for every table holds for one that is not there too. */
const anywhere = (isThorough: boolean): Try[] => {
  const TableName = unknownName()
  const Item = { id: { S: '1' } }
  const [put, drop]: Try[] = [['PutItem', 'PutItem', { TableName, Item }], ['DeleteTable', 'DeleteTable', { TableName }]]
  if (!isThorough) return [put!, drop!]
  const inWords = (right: string, Statement: string): Try => [right, 'ExecuteStatement', { Statement }]
  return [
    put!, drop!,
    ['UpdateItem', 'UpdateItem', { TableName, Key: Item, UpdateExpression: 'remove #a', ExpressionAttributeNames: { '#a': 'a' } }],
    ['DeleteItem', 'DeleteItem', { TableName, Key: Item }],
    ['BatchWriteItem', 'BatchWriteItem', { RequestItems: { [TableName]: [{ DeleteRequest: { Key: Item } }] } }],
    ['UpdateTable', 'UpdateTable', { TableName, BillingMode: 'PAY_PER_REQUEST' }],
    inWords('PartiQLInsert', `insert into "${TableName}" value {'id': '1'}`),
    inWords('PartiQLUpdate', `update "${TableName}" set a = 1 where id = '1'`),
    inWords('PartiQLDelete', `delete from "${TableName}" where id = '1'`),
  ]
}

/** `isThorough`: also whether it may make a table. A table of this name is there already, so none is made. */
function atTable({ TableName, KeySchema, AttributeDefinitions }: Pick<TableAt, 'TableName' | 'KeySchema' | 'AttributeDefinitions'>, isThorough: boolean): Try[] {
  const word = randomBytes(12)
  const values: Record<string, Attribute> = { S: { S: `nexgile-${word.toString('hex')}` }, N: { N: `-${BigInt(`0x${word.toString('hex')}`)}` }, B: { B: word.toString('base64') } }
  const Key = Object.fromEntries(KeySchema.map(({ AttributeName: name }) => [name, values[AttributeDefinitions.find((one) => one.AttributeName === name)?.AttributeType ?? 'S']!]))
  const never = { ConditionExpression: NEVER, ExpressionAttributeNames: { '#k': KeySchema[0]!.AttributeName } }
  return [
    ['PutItem', 'PutItem', { TableName, Item: Key, ...never }],
    ['UpdateItem', 'UpdateItem', { TableName, Key, ...never }],
    ['DeleteItem', 'DeleteItem', { TableName, Key, ...never }],
    ...(isThorough ? [['CreateTable', 'CreateTable', emptyTable(TableName)] as const] : []),
  ]
}

export class Rights {
  constructor(private readonly client: Client, private readonly around: Around) {}

  /** A right to change any table, such as an administrator has. */
  everywhere(signal: AbortSignal, isThorough: boolean): Promise<string | null> {
    return this.known(`*${isThorough}`, isThorough, async () => { const right = await this.firstOf(anywhere(isThorough), signal); return right === null ? null : `${right} on every table` })
  }

  at(table: Pick<TableAt, 'TableName' | 'KeySchema' | 'AttributeDefinitions'>, signal: AbortSignal, isThorough = false): Promise<string | null> {
    return this.known(`${table.TableName} ${isThorough}`, isThorough, async () => { const right = await this.firstOf(atTable(table, isThorough), signal); return right === null ? null : `${right} on ${table.TableName}` })
  }

  private known(what: string, isFresh: boolean, ask: () => Promise<string | null>): Promise<string | null> {
    return keptFor(this.around.kept, `right ${what}`, { now: this.around.now().getTime(), forMs: RIGHTS_FOR_MS, isFresh }, ask)
  }

  private async firstOf(tries: readonly Try[], signal: AbortSignal): Promise<string | null> {
    const may = await Promise.all(tries.map(([, name, body]) => this.may(name, body, signal)))
    return tries.find((_, at) => may[at])?.[0] ?? null
  }

  /** Any other no than "you may not" comes from behind the look at the rights. */
  private async may(name: keyof Operations, body: object, signal: AbortSignal): Promise<boolean> {
    try {
      await this.client.ask(name, body, signal)
      return true
    } catch (error) {
      if (!(error instanceof SaidNo) || error.code === 'no_login') throw error
      return error.code !== 'no_access'
    }
  }
}
