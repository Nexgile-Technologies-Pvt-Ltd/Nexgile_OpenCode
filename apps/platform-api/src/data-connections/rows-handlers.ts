/**
 * ACR-5 (#2460): the routes around the rule whose rows a question gets (schemas: `@nexgile/platform-client` schemas/data-rows.ts; docs/cloud/data-rows.md): what is kept of people for it, the
 * try as somebody, and the account that a person has in a database of their own. The rule itself is a part of the connection (handlers.ts).
 */
import { SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'
import type { OrgTx } from '@nexgile/db'
import { DATA_LIMITS, dataFieldKey, type DataPersonFields, type DataRowsTry, ownAccountBy, type ROUTES } from '@nexgile/platform-client'
import { standingIn } from '../authz/own-roles.ts'
import { memberAllows } from '../authz/policy.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import { ApiError } from '../http/errors.ts'
import { packEncrypted } from '../notifications/email-data.ts'
import { ask, countOf, notReady } from './ask.ts'
import { type DataEnv, MAP_FLAG } from './env.ts'
import type { NoteKit } from './notes-handlers.ts'
import { dropOwnAccount, lockedSecret, OWN_ACCOUNT_LABEL, type OwnAccount, putOwnAccount } from './own-accounts.ts'
import { beginOwnSignIn, dropOwnSignIn, openWithOwn, triedOut } from './own-sign-in.ts'
import { fieldNames, peoplePage, personById, putFields } from './people.ts'
import { type Place, placeFrom, secretFrom } from './place.ts'
import { accessTo, factsOf, NOTHING_KNOWN, type RowsFor } from './rows-of-person.ts'
import { MayWrite } from './sessions.ts'
import * as store from './store.ts'
import { connectionViews } from './views.ts'

type Routes = typeof ROUTES
export type RowRouteId = 'data.people' | 'data.putPerson' | 'data.tryRows' | 'data.putMyAccount' | 'data.beginMyAccount' | 'data.deleteMyAccount'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const TABLES = DATA_LIMITS.triedTables
/** They wait for each other, because one person has three places (ask.ts). */
const AT_ONCE = 3
const PLACE_MS = 60_000
const SIGN_IN_MS = 60_000

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const conflict = (reason: string, message?: string, more: object = {}) => new ApiError('conflict', message, { details: { reason, ...more } })

/** Each field once, whatever its capitals, and each value once. */
function fieldsFrom(given: DataPersonFields): DataPersonFields {
  const keys = new Set<string>()
  for (const name of Object.keys(given)) {
    if (keys.has(dataFieldKey(name))) throw invalid(`body.fields.${name}`, 'is there twice')
    keys.add(dataFieldKey(name))
  }
  return Object.fromEntries(Object.entries(given).map(([name, values]) => [name.normalize('NFC'), [...new Set(values)]]))
}

/** Runs them with so many at the same time, and gives the answers in their order. */
async function fewAtOnce<T, R>(all: readonly T[], most: number, work: (one: T) => Promise<R>): Promise<R[]> {
  const found = new Array<R>(all.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(most, all.length) }, async () => {
    while (next < all.length) {
      const at = next++
      found[at] = await work(all[at]!)
    }
  }))
  return found
}

export function rowHandlers(env: DataEnv, { now, viewer, person, inOrg, connectionOf, noted, decodeCursor, encodeCursor }: NoteKit): { [Id in RowRouteId]: HandlerDef<Routes[Id]> } {
  const manage = { action: 'data.manage', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
  const mine = { action: 'data.ask', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
  const IN_HANDLER = { none: 'the handler writes the audit row in the transaction of the change' } as const

  /** A rule that is there goes on, whatever the switch says, and so does what belongs to it. */
  const mustBeOn = async (tx: OrgTx): Promise<void> => {
    if (!env.mapIsOn(tx.orgId) && !(await store.hasRowRules(tx))) throw new ApiError('feature_disabled', undefined, { details: { flag: MAP_FLAG } })
  }

  return {
    'data.people': {
      authz: manage, rateLimit: { key: 'user', limit: 240, windowSeconds: 60 }, audit: null,
      handle: (ctx, { params, query }) => inOrg(ctx, params.orgId, 'people', async (tx) => {
        viewer(ctx)
        await mustBeOn(tx)
        const after = decodeCursor(query.cursor, (_, id) => UUID.test(id))
        const { people, next } = await peoplePage(tx, { limit: query.limit, ...(query.query ? { query: query.query } : {}), ...(after ? { after: { key: after[0], id: after[1] } } : {}) })
        return { items: people, nextCursor: next && encodeCursor([next.key, next.id]), fields: await fieldNames(tx) }
      }),
    },
    'data.putPerson': {
      authz: manage, rateLimit: { key: 'user', limit: 60, windowSeconds: 60 }, audit: IN_HANDLER,
      handle: (ctx, { params, body }) => inOrg(ctx, params.orgId, 'put_person', async (tx) => {
        viewer(ctx)
        await mustBeOn(tx)
        const fields = fieldsFrom(body.fields)
        const before = await personById(tx, params.userId)
        if (!before) throw new ApiError('not_found')
        if (before.version !== body.expectedVersion) throw conflict('version_conflict', undefined, { currentVersion: before.version })
        const names = new Set([...Object.keys(before.fields), ...Object.keys(fields)])
        const changed = [...names].filter((name) => JSON.stringify(before.fields[name]) !== JSON.stringify(fields[name]))
        if (changed.length === 0) return { person: before }
        if (!(await putFields(tx, { id: params.userId, fields, expectedVersion: body.expectedVersion, by: person(ctx), at: now() }))) throw conflict('version_conflict', undefined, { currentVersion: (await personById(tx, params.userId))?.version ?? 0 })
        await env.audit.record({ action: 'data.person_fields_changed', orgId: tx.orgId, actor: { type: 'user', id: person(ctx) }, target: { type: 'user', id: params.userId }, outcome: 'success', details: { fields: changed.sort().slice(0, 40) }, ip: ctx.clientIp, requestId: ctx.requestId }, tx)
        return { person: (await personById(tx, params.userId))! }
      }),
    },
    'data.tryRows': {
      // one for each database of the organisation, and there can be fifty
      authz: manage, rateLimit: { key: 'user', limit: 60, windowSeconds: 60 }, audit: IN_HANDLER,
      async handle(ctx, { params, body }) {
        const { orgId, connectionId } = params
        const { personId } = body
        const begun = await inOrg(ctx, orgId, 'try_rows', async (tx) => {
          const row = await connectionOf(ctx, tx, connectionId)
          await mustBeOn(tx)
          const who = await personById(tx, personId)
          if (!who) throw invalid('body.personId', 'is nobody of this organisation')
          const standing = await standingIn(tx, personId)
          const manages = standing !== null && memberAllows(standing, 'data.manage')
          const mayAsk = who.mayAsk && (await store.connectionFor(tx, connectionId, { userId: personId, manages })) !== null
          const as: RowsFor = { facts: (await factsOf(tx, [personId])).get(personId) ?? NOTHING_KNOWN, manages }
          const bound = mayAsk && row.rowRules.by !== 'everyone' ? (await store.allTables(tx, connectionId)).filter(({ state }) => state === 'own_rows').map((table) => ({ table, access: accessTo(row.rowRules, table, as) })) : []
          const said = tried(row, { mayAsk, bound: bound.length })
          await noted(ctx, tx, 'data.rows_tried', connectionId, { connection: row.name, person: personId, state: said.state, tables: said.state === 'counted' ? Math.min(TABLES, bound.length) : 0 })
          return { row, said, bound }
        })
        const { row, said, bound } = begun
        if (said.state !== 'counted') return { try: said }
        const tables = await fewAtOnce(bound.slice(0, TABLES), AT_ONCE, async ({ table, access }): Promise<DataRowsTry['tables'][number]> => {
          const of = { schema: table.schema, name: table.name }
          const only = access.sees === 'own' && access.rows?.column ? { column: access.rows.column.name, values: access.rows.column.values.slice(0, 1_100).map((value) => value.slice(0, 1_000)) } : null
          if (access.sees === 'none') return { ...of, rows: null, of: table.rows, only, message: access.message }
          const { question, answer } = await ask(env, {
            orgId, connectionId, questionId: Bun.randomUUIDv7(), userId: person(ctx), manages: true, workspaceId: null, sessionId: null, rowsOf: personId, waitsForPlaceMs: PLACE_MS, title: `Try it as somebody: how many rows of ${table.schema}.${table.name}`.slice(0, 200), statement: countOf(row, table),
          }, ctx.signal)
          const counted = answer ? Number(answer.rows[0]?.[0] ?? 0) : null
          // the database counts its tables now and then, so its number can be an old one
          return { ...of, rows: counted, of: counted !== null && table.rows !== null && table.rows < counted ? null : table.rows, only, message: counted === null ? (question.message ?? 'The database gave no answer.') : null }
        })
        return { try: { ...said, tables, more: Math.max(0, bound.length - TABLES) } }
      },
    },
    'data.putMyAccount': {
      // each goes to a database of a customer with a password that somebody typed
      authz: mine, rateLimit: { key: 'user', limit: 10, windowSeconds: 300 }, audit: IN_HANDLER,
      async handle(ctx, { params, body }) {
        const { orgId, connectionId: id } = params
        const userId = person(ctx)
        const row = await inOrg(ctx, orgId, 'my_account_for', (tx) => withOwnAccounts(ctx, tx, id, 'typed'))
        const given: Place = { system: row.system, way: row.way, settings: { ...row.settings, user: body.secret.user ?? '' } }
        const { user: _, ...parts } = body.secret
        // what stands there already was checked when it was entered
        const place = placeFrom(given, { mayBePlain: true, at: 'body.secret', isRelayed: row.relaySystemId !== null })
        const secret = secretFrom(place, parts)
        const account: OwnAccount = { id: Bun.randomUUIDv7(), userId, account: String(place.settings.user), setAt: now(), isEnded: false }
        try {
          await triedOut(env, { ...openWithOwn(env, orgId, row, account), secret: () => Promise.resolve(secret) }, row, userId, AbortSignal.any([ctx.signal, AbortSignal.timeout(SIGN_IN_MS)]))
        } catch (error) {
          ctx.signal.throwIfAborted()
          env.sessions.forgetPerson(orgId, id, userId)
          if (error instanceof MayWrite) throw conflict('may_write', 'This account can change something in the database, so nobody asks with it. Ask whoever looks after the database for one that can only read.')
          if (error instanceof SqlFailure) throw conflict('not_accepted', error.message.slice(0, 1_000))
          if (error instanceof Error && error.name === 'TimeoutError') throw conflict('not_accepted', 'The database did not answer in time.')
          throw error
        }
        return inOrg(ctx, orgId, 'my_account_in', async (tx) => {
          await store.lockConnection(tx, id)
          const today = await withOwnAccounts(ctx, tx, id, 'typed')
          // it was tried at the place of before
          if (today.placeVersion !== row.placeVersion) throw conflict('changed', 'The connection was changed at this moment. Try again.')
          await putOwnAccount(tx, id, account, packEncrypted(await env.encryptForOrg(tx, { label: OWN_ACCOUNT_LABEL, id: account.id }, secret)))
          await noted(ctx, tx, 'data.person_account_set', id, { connection: row.name })
          return { connection: await answer(ctx, tx, id) }
        })
      },
    },
    'data.beginMyAccount': {
      authz: mine, rateLimit: { key: 'user', limit: 20, windowSeconds: 300 }, audit: { none: 'the sign-in is written down when the person comes back (own-sign-in.ts)' },
      async handle(ctx, { params: { orgId, connectionId: id } }) {
        const row = await inOrg(ctx, orgId, 'my_account_at', (tx) => withOwnAccounts(ctx, tx, id, 'page'))
        try {
          return { url: await beginOwnSignIn(env, orgId, row, person(ctx)) }
        } catch (error) {
          if (error instanceof SqlFailure) throw conflict('not_accepted', error.message.slice(0, 1_000))
          throw error
        }
      },
    },
    'data.deleteMyAccount': {
      authz: mine, rateLimit: { key: 'user', limit: 30, windowSeconds: 60 }, audit: IN_HANDLER,
      async handle(ctx, { params }) {
        const { orgId, connectionId: id } = params
        const { row, kept, ...gone } = await inOrg(ctx, orgId, 'my_account_out', async (tx) => {
          await store.lockConnection(tx, id)
          const row = await connectionOf(ctx, tx, id)
          const kept = ownAccountBy(row.system, row.way) === 'page' ? await lockedSecret(tx, { connectionId: id, userId: person(ctx) }) : null
          if (await dropOwnAccount(tx, id, person(ctx))) await noted(ctx, tx, 'data.person_account_removed', id, { connection: row.name })
          return { row, kept, connection: await answer(ctx, tx, id) }
        })
        env.sessions.forgetPerson(orgId, id, person(ctx))
        // it is gone here, whatever the system says
        if (kept?.value) await dropOwnSignIn(env, orgId, row, { id: kept.id, value: kept.value }).catch((error: unknown) => { if (!(error instanceof SqlFailure)) throw error })
        return gone
      },
    },
  }

  async function answer(ctx: Parameters<NoteKit['connectionOf']>[0], tx: OrgTx, id: string) {
    return (await connectionViews(tx, [await connectionOf(ctx, tx, id)], viewer(ctx), now(), env.mapIsOn(tx.orgId)))[0]!
  }
  /** `by`: how somebody signs in there with an account of their own. */
  async function withOwnAccounts(ctx: Parameters<NoteKit['connectionOf']>[0], tx: OrgTx, id: string, by: 'typed' | 'page'): Promise<store.ConnectionRow> {
    const row = await connectionOf(ctx, tx, id)
    const relay = row.relaySystemId === null ? null : (await store.relaysOf(tx, [row.relaySystemId])).get(row.relaySystemId)
    if (row.rowRules.by !== 'own_account') throw conflict('not_own_account', 'Nobody asks this database with an account of their own.')
    const has = relay?.signsIn ? null : ownAccountBy(row.system, row.way)
    if (has === null) throw conflict('not_own_account', 'This way to sign in has one account for a program and none for a person.')
    if (has !== by) throw conflict('not_own_account', by === 'typed' ? 'Each person signs in on a page of this system, and nothing is typed here.' : 'This system has no page of its own for that. Enter an account instead.')
    if (row.isPaused) throw conflict('paused', 'This connection is paused.')
    return row
  }
}

/** What a try can say before a table is counted. */
function tried(row: store.ConnectionRow, { mayAsk, bound }: { mayAsk: boolean; bound: number }): DataRowsTry {
  const says = (state: DataRowsTry['state'], message: string | null): DataRowsTry => ({ state, message, tables: [], more: 0 })
  if (!mayAsk) return says('may_not', null)
  if (row.rowRules.by === 'everyone' || bound === 0) return says('same', null)
  if (row.rowRules.by === 'own_account') return says('own_account', null)
  const why = notReady(row)
  return why === null ? says('counted', null) : says('not_ready', why)
}
