/** The made-up Dynamics 365 with the small company of `random-questions.ts` in tables that somebody has made there, or with any other ones. */
import type { FakeApps, World } from '../../../../../../../infra/dev/fake-apps.ts'
import { uuidOf } from '../../../../../../../infra/dev/fake-apps/core.ts'
import { DYNAMICS_HOST } from '../../../../../../../infra/dev/fake-apps/microsoft/entra.ts'
import { Dynamics } from '../dynamics.ts'
import { NOW } from './compare.ts'
import { addedAs, isRate, type MadeUpTable } from './made-up-app.ts'
import type { TableName } from './random-questions.ts'

/** What the fields of the small company are called there. Each table has a key with its own name. */
export const NAMES = {
  Account: 'new_customer', Person: 'new_seller', Opportunity: 'new_deal', Id: 'new_number', Name: 'new_name', Region__c: 'new_region', Revenue: 'new_revenue', IsActive: 'new_isactive', CreatedDate: 'new_madeat', ParentId: 'new_parent', City: 'new_city', AccountId: 'new_account',
  StageName: 'new_stage', Amount: 'new_amount', CloseDate: 'new_closes', IsWon: 'new_iswon', OwnerId: 'new_seller_of', Seats: 'new_seats', Notes: 'new_notes', Chance: 'new_chance', Level: 'new_level', Invoice: 'new_invoice', Moved: 'new_moved', Entered: 'new_entered',
  ...addedAs((name) => `new_${name}`),
} as const
const named = (name: string): string => NAMES[name as keyof typeof NAMES]
export const idOf = (table: TableName, at: number): string => uuidOf(`small company/${table}/${at}`)
const TYPES: Readonly<Record<string, object>> = { decimal: { type: 'Money' }, whole: { type: 'Integer' }, double: { type: 'Double', digits: 5 }, yes_no: { type: 'Boolean' }, day: { type: 'DateTime', day: true }, moment: { type: 'DateTime' }, text: { type: 'String', most: 200 } }

/** A GUID is one in capitals too. */
export const asInDynamics = (tables: readonly MadeUpTable[]): MadeUpTable[] => tables.map((table) => ({ ...table, fields: table.fields.map(({ keepsCase: _, ...field }) => field) }))

/** As `begin` of the made-up Dynamics takes it. */
export function startOf(tables: readonly MadeUpTable[], more: Record<string, unknown> = {}) {
  return {
    dynamics: {
      ...more,
      tables: Object.fromEntries(tables.map(({ name, fields, rows }) => [named(name), {
        label: { Account: 'Customer', Person: 'Seller', Opportunity: 'Deal' }[name]!, title: 'new_name',
        // a key of its own beside the one of the system, so that it has the same name in each table
        columns: Object.fromEntries(fields.map((field) => [named(field.name), field.name === 'Id' ? { type: 'Uniqueidentifier' } : field.to ? { type: 'Lookup', to: named(field.to[0]!.table) } : { ...(isRate(field) ? { type: 'Decimal', digits: field.digits![1] } : TYPES[field.type]), label: field.name }])),
        rows: rows.map((row, index) => Object.fromEntries([[`${named(name)}id`, row[0]], ['createdon', new Date(Date.UTC(2026, 0, 1, index * 7)).toISOString()], ...fields.map((field, at) => [named(field.name), row[at] !== null && field.type === 'yes_no' ? row[at] === 'true' : row[at] ?? null])])),
      }])),
    },
  }
}

export interface DynamicsWorld {
  world: World
  app: Dynamics
  /** One more, which has asked nothing yet. */
  another(change?: { /** Without one, the program in its own name. */ person?: string | null; fetch?: typeof fetch; token?: () => Promise<string>; kept?: Map<string, unknown> }): Dynamics
  token(person?: string | null): Promise<string>
}
export function dynamicsWorld(apps: FakeApps, start: Record<string, unknown> = {}): DynamicsWorld {
  const world = apps.openWorld(start)
  const token = async (person: string | null = null): Promise<string> => ((await world.do('dynamics', 'token', person === null ? {} : { person })) as { access_token: string }).access_token
  const another: DynamicsWorld['another'] = ({ person = 'victor', fetch: by = fetch, token: of = () => token(person), kept = new Map() } = {}) =>
    new Dynamics({ base: world.at(DYNAMICS_HOST), around: { fetch: by, now: () => NOW, kept }, signIn: async () => ({ authorization: `Bearer ${await of()}` }) })
  return { world, app: another(), another, token }
}
