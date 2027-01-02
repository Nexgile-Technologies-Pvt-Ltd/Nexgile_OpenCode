/** Servicely, the made-up service desk, with the small company of `random-questions.ts` in tables that somebody has made there. */
import { DEV_SERVICELY, type FakeBusiness, type World } from '../../../../../../../infra/dev/fake-business.ts'
import { sysId } from '../../../../../../../infra/dev/fake-business/servicely.ts'
import { ServiceNow } from '../servicenow.ts'
import { NOW } from './compare.ts'
import { addedAs, isRate, type MadeUpTable } from './made-up-app.ts'
import type { TableName } from './random-questions.ts'

/** What the fields of the small company are called there. */
export const NAMES = {
  Account: 'u_customer', Person: 'u_seller', Opportunity: 'u_deal', Id: 'sys_id', Name: 'u_name', Region__c: 'u_region', Revenue: 'u_revenue', IsActive: 'u_is_active', CreatedDate: 'u_made_at', ParentId: 'u_parent', City: 'u_city', AccountId: 'u_account',
  StageName: 'u_stage', Amount: 'u_amount', CloseDate: 'u_closes', IsWon: 'u_is_won', OwnerId: 'u_owner', Seats: 'u_seats', Notes: 'u_notes', Chance: 'u_chance', Level: 'u_level', Invoice: 'u_invoice', Moved: 'u_moved', Entered: 'u_entered',
  ...addedAs((name) => `u_${name}`),
} as const
const named = (name: string): string => NAMES[name as keyof typeof NAMES]
export const idOf = (table: TableName, at: number): string => sysId(`small company:${table}:${at}`)
const TYPES: Readonly<Record<string, string>> = { decimal: 'decimal', whole: 'integer', double: 'float', yes_no: 'boolean', day: 'glide_date', moment: 'glide_date_time' }

/** As `start` of Servicely takes it. */
export function startOf(tables: readonly MadeUpTable[], more: Record<string, unknown> = {}) {
  return {
    ...more,
    own_tables: Object.fromEntries(tables.map(({ name, fields, rows }) => [named(name), {
      label: { Account: 'Customer', Person: 'Seller', Opportunity: 'Deal' }[name]!,
      fields: Object.fromEntries(fields.filter((field) => field.name !== 'Id').map((field) => [named(field.name), field.to ? { type: 'reference', reference: named(field.to[0]!.table) } : { type: TYPES[field.type] ?? 'string', label: field.name, ...(isRate(field) && { attributes: `edge_encryption_enabled=true,scale=${field.digits![1]}` }) }])),
      records: rows.map((row) => Object.fromEntries(fields.map((field, at) => [named(field.name), field.type === 'moment' ? (row[at]?.slice(0, 19).replace('T', ' ') ?? '') : (row[at] ?? '')]))),
    }])),
  }
}

export type User = keyof typeof DEV_SERVICELY.users
export interface ServiceNowWorld {
  world: World
  app: ServiceNow
  /** One more, which has asked nothing yet. */
  another(change?: { user?: User; fetch?: typeof fetch; password?: string }): ServiceNow
  /** What it left out of a question without a word. */
  ignored(): string[]
}
export function serviceNowWorld(business: FakeBusiness, start?: Record<string, unknown>): ServiceNowWorld {
  const world = business.openWorld(start && ({ servicely: start } as never))
  const another: ServiceNowWorld['another'] = ({ user = 'victor.viewer', fetch: by = fetch, password = DEV_SERVICELY.users[user].password } = {}) =>
    new ServiceNow({ base: world.urls.servicely, around: { fetch: by, now: () => NOW, kept: new Map() }, signIn: async () => ({ authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` }) })
  return { world, app: another(), another, ignored: () => (world.state() as unknown as { servicely: { ignored: Array<{ part: string; why: string }> } }).servicely.ignored.map(({ part, why }) => `${part}: ${why}`) }
}
