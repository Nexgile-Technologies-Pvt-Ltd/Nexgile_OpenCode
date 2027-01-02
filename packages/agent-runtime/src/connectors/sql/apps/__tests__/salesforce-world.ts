/** The made-up Salesforce with the small company of `random-questions.ts`, or with any other records. */
import { type FakeApps, startFakeApps, type World } from '../../../../../../../infra/dev/fake-apps.ts'
import { DEV_SALESFORCE } from '../../../../../../../infra/dev/fake-apps/salesforce.ts'
import { wholeId } from '../../../../../../../infra/dev/fake-apps/salesforce/objects.ts'
import { Salesforce } from '../salesforce.ts'
import { NOW } from './compare.ts'
import { addedAs, type MadeUpTable } from './made-up-app.ts'
import type { TableName } from './random-questions.ts'

/** What the fields of the small company are called in Salesforce. */
export const NAMES = { Person: 'User', City: 'City__c', Revenue: 'Revenue__c', IsActive: 'IsActive__c', ParentId: 'Partner__c', Seats: 'Seats__c', Notes: 'Description', Chance: 'Chance__c', ...addedAs((name) => `${name}__c`) } as const
const PREFIXES: Readonly<Record<TableName, string>> = { Account: '001', Person: '005', Opportunity: '006' }
export const idOf = (table: TableName, at: number): string => wholeId(PREFIXES[table], 100_000 + at)
const FIELDS = {
  Account: [{ name: 'City__c' }, { name: 'Seats__c', type: 'int' }, { name: 'Since__c', type: 'date' }, { name: 'Moved__c' }, { name: 'Entered__c', type: 'datetime' }, { name: 'Region__c' }, { name: 'Revenue__c', type: 'currency' }, { name: 'IsActive__c', type: 'boolean' }, { name: 'Partner__c', type: 'reference', to: 'Account' }, ...Object.entries(addedAs((name) => `${name}__c`)).map(([id, name]) => ({ name, ...(/_(?:by|per)$/.test(id) && { type: 'double', digits: 9 }) }))],
  User: [{ name: 'City__c' }],
  Opportunity: [{ name: 'Seats__c', type: 'int' }, { name: 'Chance__c', type: 'double' }],
}

/** As `begin` of the made-up Salesforce takes it. */
export function startOf(tables: readonly MadeUpTable[]) {
  const named = (name: string): string => (Object.hasOwn(NAMES, name) ? NAMES[name as keyof typeof NAMES] : name)
  const records = Object.fromEntries(tables.map(({ name, fields, rows }) => [named(name), rows.map((row) => Object.fromEntries(fields.flatMap((field, at) => {
    const value = row[at] ?? null
    return field.name === 'Id' ? [] : [[named(field.name), value === null ? null : field.type === 'yes_no' ? value === 'true' : ['decimal', 'whole', 'double'].includes(field.type) ? Number(value) : value]]
  })))]))
  return { salesforce: { fields: FIELDS, records } }
}

export interface SalesforceWorld {
  apps: FakeApps
  world: World
  app: Salesforce
  /** One more, which has asked nothing yet. */
  another(change?: { token?: () => Promise<string>; fetch?: typeof fetch }): Salesforce
  token(person?: string): Promise<string>
}
export async function salesforceWorld(apps: FakeApps, start: Record<string, unknown>): Promise<SalesforceWorld> {
  const world = apps.openWorld(start)
  const base = world.at(`${DEV_SALESFORCE.site}.my.salesforce.com`)
  await world.do('salesforce', 'program', { person: 'victor' })
  const token = async (): Promise<string> => {
    const answer = await fetch(`${base}/services/oauth2/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: DEV_SALESFORCE.clientId, client_secret: DEV_SALESFORCE.clientSecret }) })
    return ((await answer.json()) as { access_token: string }).access_token
  }
  const another: SalesforceWorld['another'] = ({ token: of = token, fetch: by = fetch } = {}) => new Salesforce({ base, around: { fetch: by, now: () => NOW }, signIn: async () => ({ authorization: `Bearer ${await of()}` }) })
  return { apps, world, app: another(), another, token }
}
export const fakeApps = (): Promise<FakeApps> => startFakeApps({ port: 0, now: () => NOW })
