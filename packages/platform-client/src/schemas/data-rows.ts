/**
 * Who sees which rows of a database (ACR-5; docs/cloud/data-rows.md): what is kept of the people of an organisation for it, the try as somebody, and the account that a person has in a
 * database of their own. The choice itself is a part of the connection (`rows`, data-connections.ts).
 *
 * GET    /api/v1/orgs/:orgId/data-people                                      data.people          data.manage
 * PUT    /api/v1/orgs/:orgId/data-people/:userId                              data.putPerson       data.manage
 * POST   /api/v1/orgs/:orgId/data-connections/:connectionId/row-tries         data.tryRows         data.manage
 * PUT    /api/v1/orgs/:orgId/data-connections/:connectionId/my-account        data.putMyAccount    data.ask
 * DELETE /api/v1/orgs/:orgId/data-connections/:connectionId/my-account        data.deleteMyAccount data.ask
 * POST   /api/v1/orgs/:orgId/data-connections/:connectionId/my-account/sign-in data.beginMyAccount data.ask
 *
 * While `cloud.data_agent` is off every route answers 403 `feature_disabled`. The first three answer it too while `cloud.company_map` is off and no database of the organisation has such a
 * rule. A rule that is there holds whatever a switch says, so whoever looks after it can go on with it.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, isOneLine, noBidiControls, Page, PageQuery } from './common.ts'
import { DATA_LIMITS, DataConnection, DataField } from './data-connections.ts'

const Value = z.string().trim().min(1).max(DATA_LIMITS.fieldValueChars).refine(isOneLine, { message: 'must be one line' }).refine(noBidiControls, { message: 'must not contain bidirectional control characters' })
/** A field of a person with its values, such as `region`: `North`, `East`. */
export const DataPersonFields = z.record(DataField, z.array(Value).min(1).max(DATA_LIMITS.fieldValues)).refine((fields) => Object.keys(fields).length <= DATA_LIMITS.fields, { message: `must have at most ${DATA_LIMITS.fields} fields` })
export type DataPersonFields = z.infer<typeof DataPersonFields>

export const DataPerson = z.strictObject({
  id: Id,
  name: z.string().max(200).nullable(),
  email: z.string().max(320).nullable(),
  /** An address that nobody has confirmed says of no row whose it is. */
  isConfirmed: z.boolean(),
  /** May ask a database at all. */
  mayAsk: z.boolean(),
  /** The names of their groups: those of the organisation, and those that its directory sends. */
  groups: z.array(z.string().max(300)).max(1_000),
  fields: z.record(z.string(), z.array(z.string())),
  /** 0: nothing was ever written for them. */
  version: z.number().int().min(0),
})
export type DataPerson = z.infer<typeof DataPerson>

/** Of a source: what a person would get there, and never a row. */
export const DataRowsTry = z.strictObject({
  /** `same`: everybody gets the same rows, so nothing was counted. `may_not`: they may not ask this database. `not_ready`: nobody can at the moment. */
  state: z.enum(['counted', 'same', 'may_not', 'not_ready', 'own_account']),
  message: z.string().max(2_000).nullable(),
  tables: z.array(z.strictObject({
    schema: z.string().max(300), name: z.string().max(300),
    /** So many rows they would get. Null: none could be counted, and `message` says why. */
    rows: z.number().int().min(0).nullable(),
    /** So many there are, as the database believes. */
    of: z.number().min(0).nullable(),
    /** What the rows have to have: the column with the values of this person. Null: the database itself decides. */
    only: z.strictObject({ column: z.string().max(300), values: z.array(z.string().max(1_000)).max(1_100) }).nullable(),
    message: z.string().max(2_000).nullable(),
  })).max(DATA_LIMITS.triedTables),
  /** Tables with a rule that were not counted, because there are so many. */
  more: z.number().int().min(0),
})
export type DataRowsTry = z.infer<typeof DataRowsTry>

const Org = z.strictObject({ orgId: Id })
const OfConnection = Org.extend({ connectionId: Id })
const at = '/api/v1/orgs/:orgId' as const
const people = { auth: 'session', scope: 'org' } as const

export const DATA_ROWS_ROUTES = {
  /** `fields`: every field that is kept for somebody. */
  'data.people': defineRoute({
    id: 'data.people', method: 'GET', path: `${at}/data-people`, params: Org, query: PageQuery.extend({ query: z.string().trim().min(1).max(200).optional() }),
    response: Page(DataPerson).extend({ fields: z.array(z.string().max(DATA_LIMITS.fieldChars)).max(1_000) }), ...people,
  }),
  /** All fields of this person anew: what is not in it is gone. */
  'data.putPerson': defineRoute({
    id: 'data.putPerson', method: 'PUT', path: `${at}/data-people/:userId`, params: Org.extend({ userId: Id }), body: z.strictObject({ expectedVersion: z.number().int().min(0).max(2_147_483_647), fields: DataPersonFields }),
    response: z.strictObject({ person: DataPerson }), ...people,
    idempotency: 'supported',
  }),
  'data.tryRows': defineRoute({ id: 'data.tryRows', method: 'POST', path: `${at}/data-connections/:connectionId/row-tries`, params: OfConnection, body: z.strictObject({ personId: Id }), response: z.strictObject({ try: DataRowsTry }), answerSeconds: 110, idempotency: 'supported', ...people }),
  'data.putMyAccount': defineRoute({
    id: 'data.putMyAccount', method: 'PUT', path: `${at}/data-connections/:connectionId/my-account`, params: OfConnection, body: z.strictObject({ secret: z.record(z.string().max(40), z.string().max(DATA_LIMITS.secretChars)) }),
    response: z.strictObject({ connection: DataConnection }), answerSeconds: 110, ...people,
  }),
  /** Where somebody signs in on a page of the system (`ownAccountBy`). The system sends them back to `SOURCE_CALLBACK_PATH`, and that to `OAUTH_DONE_PATH` with `kind=system` and `system=<the connection>`. */
  'data.beginMyAccount': defineRoute({
    id: 'data.beginMyAccount', method: 'POST', path: `${at}/data-connections/:connectionId/my-account/sign-in`, params: OfConnection, response: z.strictObject({ url: z.url().max(8_000) }), answerSeconds: 60, ...people,
  }),
  'data.deleteMyAccount': defineRoute({ id: 'data.deleteMyAccount', method: 'DELETE', path: `${at}/data-connections/:connectionId/my-account`, params: OfConnection, response: z.strictObject({ connection: DataConnection }), ...people, idempotency: 'supported' }),
} as const
