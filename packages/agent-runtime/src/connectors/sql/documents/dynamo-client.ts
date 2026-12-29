/**
 * The calls to DynamoDB over its own interface: https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_Operations_Amazon_DynamoDB.html (read on
 * 28 December 2026). Each one is signed with the identity of the connection. Only those of `Operations` can be sent.
 */
import { hostOfDynamo } from '@nexgile/agent-connectors/secrets'
import type { Fetch } from '../../../http/index.ts'
import { signedForAws } from '../../../http/aws.ts'
import { AwsIdentities, isNoToAwsKey } from '../../http/sign-ins/aws.ts'
import type { Around } from '../driver.ts'
import type { DatabaseSecret } from '../secret.ts'
import { type SettingsOf, wayOf } from '../settings.ts'
import { Caller, type Said } from '../warehouse/caller.ts'
import { baseOf, trusting } from '../warehouse/service.ts'
import { SaidNo } from '../warehouse/session.ts'
import type { Item } from './dynamo-plan.ts'

type Settings = SettingsOf<'dynamodb'>
export const TITLE = 'DynamoDB'

const hostOf = ({ host, region }: Pick<Settings, 'host' | 'region'>): string => host ?? hostOfDynamo(region)
export const addressOf = (settings: Settings): string => baseOf({ ...settings, host: hostOf(settings) })

interface KeyPart { AttributeName: string; KeyType: 'HASH' | 'RANGE' }
interface IndexAt { IndexName: string; KeySchema: KeyPart[]; Projection?: { ProjectionType?: 'ALL' | 'KEYS_ONLY' | 'INCLUDE'; NonKeyAttributes?: string[] }; IndexStatus?: string; Backfilling?: boolean }
export interface TableAt {
  TableName: string
  TableStatus?: string
  KeySchema: KeyPart[]
  AttributeDefinitions: { AttributeName: string; AttributeType: 'S' | 'N' | 'B' }[]
  ItemCount?: number
  TableSizeBytes?: number
  GlobalSecondaryIndexes?: IndexAt[]
  LocalSecondaryIndexes?: IndexAt[]
}
interface Taken { CapacityUnits?: number }
export interface Page { Items?: Item[]; LastEvaluatedKey?: Item; ConsumedCapacity?: Taken }
export interface Batch { Responses?: Record<string, Item[]>; UnprocessedKeys?: Record<string, { Keys: Item[] }>; ConsumedCapacity?: Taken[] }

interface Reads {
  ListTables: { TableNames?: string[]; LastEvaluatedTableName?: string }
  DescribeTable: { Table?: TableAt }
  Query: Page
  Scan: Page
  BatchGetItem: Batch
}
/** They are sent to be refused. Each one names a table that is not there, or a condition that nothing can meet, so nothing changes also when the account may do it (dynamo-rights.ts). */
type Probes = Record<'PutItem' | 'UpdateItem' | 'DeleteItem' | 'BatchWriteItem' | 'ExecuteStatement' | 'CreateTable' | 'UpdateTable' | 'DeleteTable', object>
export type Operations = Reads & Probes

/** The table or the account has no more reads left for this second. */
const TOO_MANY = /^(?:ProvisionedThroughputExceeded|Throttling|RequestLimitExceeded|LimitExceeded)/
const wordOf = ({ body }: Said): string => {
  const { __type: type } = (body ?? {}) as { __type?: unknown }
  return typeof type === 'string' ? type.split('#').at(-1)! : ''
}

export class Client {
  private readonly caller: Caller

  constructor(private readonly settings: Settings, secret: DatabaseSecret, { fetch, now, kept }: Around) {
    const { region, role, external_id, sts_url } = settings
    const own: Fetch = trusting(fetch, { host: hostOf(settings), ...(settings.ca !== undefined && { ca: settings.ca }) })
    const identities = (kept.get('aws') as AwsIdentities | undefined) ?? new AwsIdentities(fetch, now)
    kept.set('aws', identities)
    const base = addressOf(settings)
    const { host } = new URL(base)
    const place = { service: 'dynamodb', region }
    this.caller = new Caller({
      base, fetch: own, now, title: TITLE,
      signIn: async (_, { body = '', headers }) => {
        const who = await identities.of({ ...place, access: wayOf(settings) === 'machine' ? 'machine' : 'keys', ...(role !== undefined && { role }), ...(external_id !== undefined && { external_id }), ...(sts_url !== undefined && { sts_url }) }, secret.access ?? {}, TITLE)
        const { host: _host, ...signed } = signedForAws({ method: 'POST', host, path: '/', headers: { ...headers }, body }, who, { ...place, now: now() })
        return signed
      },
      mayPass: (said) => (TOO_MANY.test(wordOf(said)) ? 'too_many' : said.status >= 500),
      isSignedOut: ({ status, body }) => isNoToAwsKey({ status, headers: new Headers() }, body as never, null),
    })
  }

  /** Rejects with a `SaidNo` that has the word of AWS. All of them read, or change nothing, so one whose answer was lost is asked again. */
  async ask<Name extends keyof Operations>(name: Name, body: object, signal: AbortSignal): Promise<Operations[Name]> {
    const said = await this.caller.call({ method: 'POST', path: '/', headers: { 'content-type': 'application/x-amz-json-1.0', 'x-amz-target': `DynamoDB_20120810.${name}` }, body }, signal, true)
    if (said.status === 200) return said.body as Operations[Name]
    throw this.no(name, said, (body as { IndexName?: string }).IndexName)
  }

  private no(name: string, said: Said, index?: string): SaidNo {
    const own = wordOf(said)
    const { region } = this.settings
    const message = String((said.body as { message?: unknown; Message?: unknown } | undefined)?.message ?? '')
    const refused = (code: string, words: string) => new SaidNo('refused', code, words, own)
    if (isNoToAwsKey({ status: said.status, headers: new Headers() }, said.body as never, null)) {
      return refused('no_login', /Signature (?:expired|not yet current)/i.test(message) ? 'AWS does not accept the signature of the connection, because the clock of this machine is wrong.' : `AWS does not accept the access key of the connection (${own}).`)
    }
    if (/^AccessDenied/.test(own)) return refused('no_access', `The account of the connection may not do this: it has no right "dynamodb:${name}" for ${index === undefined ? 'this table' : `the index "${index}" of this table`}.`)
    if (/^(?:ResourceNotFound|TableNotFound)/.test(own)) return refused('no_table', `DynamoDB has no such table in ${region}, or it is not ready yet.`)
    if (/^MissingAuthenticationToken|^IncompleteSignature|^OptInRequired|^SubscriptionRequired/.test(own)) return refused('no_login', `AWS does not accept the account of the connection (${own}).`)
    // its words can hold a value
    return refused('failed', `DynamoDB could not finish this read (${/^\w{1,60}$/.test(own) ? own : `HTTP ${said.status}`}).`)
  }
}
