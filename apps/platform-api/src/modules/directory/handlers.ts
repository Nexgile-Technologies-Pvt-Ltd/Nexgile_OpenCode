/**
 * The company's directory over SCIM 2.0, and what the owners see of it (schemas: `@nexgile/platform-client` schemas/directory.ts; what it
 * does to a membership: service.ts; what each directory sends: scim.ts; the guide: docs/cloud/directory.md).
 *
 * For the directory, with a service token of the scope `directory:sync` and nothing else (`directory.sync`), below
 * /api/v1/orgs/:orgId/scim/v2, 1,800 requests a minute for the token (modules/api-tokens/auth.ts):
 *
 * GET                     /ServiceProviderConfig, /ResourceTypes, /Schemas
 * GET, POST               /Users, /Groups
 * GET, PUT, PATCH, DELETE /Users/:id, /Groups/:id
 *
 * For the owners (`org.sso.manage`), signed in:
 *
 * GET    /api/v1/orgs/:orgId/directory         sso.directory.get
 * GET    /api/v1/orgs/:orgId/directory/people  sso.directory.people
 * POST   /api/v1/orgs/:orgId/directory/tokens  sso.directory.token   a sign-in within 5 minutes; the plan's `features.sso`
 * DELETE /api/v1/orgs/:orgId/directory         sso.directory.forget  a sign-in within 5 minutes
 *
 * A change of a person runs in two transactions: the first reads who they are, so that their account can be looked for outside the
 * organisation, the second changes them under a lock of their row. The sessions of somebody who was switched off are closed after it.
 */
import type { OrgTx } from '@nexgile/db'
import { DIRECTORY_GROUPS_SHOWN, DIRECTORY_SCOPE, DIRECTORY_TOKENS_MAX, type ROUTES } from '@nexgile/platform-client'
import { cutTitle } from '../../audit/activity.ts'
import type { AuditEventInput } from '../../audit/sink.ts'
import { orgScope } from '../../authz/authorize.ts'
import { betaSignupGate } from '../../beta/allowlist.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { tokenMaker, tokensWithScope } from '../api-tokens/handlers.ts'
import { revokeWhere } from '../api-tokens/store.ts'
import { requireRecentAuth } from '../identity/recent-auth.ts'
import { cut, IdentityStore } from '../identity/store.ts'
import { roleOfGroups } from '../sso/group-roles.ts'
import { READS, SSO_RECENT_AUTH_SECONDS, ssoCounters, userIdOf, WRITES } from '../sso/handlers.ts'
import { activeProvider } from '../sso/providers-store.ts'
import { requireSsoFeature } from '../sso/service.ts'
import { budgetsGoWith } from '../usage/group-budgets.ts'
import { groupBody, listBody, readFilter, readGroup, readGroupPatch, readPage, readPerson, readPersonPatch, resourceTypes, schemas, SCIM_CONTENT_TYPE, serviceProviderConfig, taken, userBody, wantsMembers, type DirectoryPerson, type StoredGroup } from './scim.ts'
import { accountOf, followDirectory, isLastOwner, removePerson, settlePerson, signOutOf, type Account, type Caller, type DirectoryEnv, type Settled } from './service.ts'
import {
  addMembers,
  countGroups,
  countPeople,
  deleteGroup,
  findGroups,
  findPeople,
  forgetAll,
  getGroup,
  getPerson,
  groupsWithCounts,
  insertGroup,
  insertPerson,
  listStandings,
  membersOfGroups,
  removeMembers,
  standings,
  unknownMembers,
  updateGroup,
  updatePerson,
  type PersonRow,
} from './store.ts'

type Routes = typeof ROUTES
type ScimRoute = Extract<keyof Routes, `scim.${string}`>

/** Far above what a directory sends of one company; a directory that assigns everybody it has by mistake stops here. */
export const DIRECTORY_PEOPLE_MAX = 50_000
export const DIRECTORY_GROUPS_MAX = 2_000
/** Requests of one directory a minute. Entra ID and Okta send several at once, and wait when they are told to (429). */
const SYNC: RateLimitRule = { key: 'org', limit: 3000, windowSeconds: 60 }

const OWN_AUDIT = 'the directory module writes its own rows (directory.*) in the transaction of each change'
const noPerson = () => new ApiError('not_found', 'There is no such user.')
const noGroup = () => new ApiError('not_found', 'There is no such group.')

const PERSON_FIELDS = { externalId: 'external_id', userName: 'user_name', email: 'email', displayName: 'display_name', givenName: 'given_name', familyName: 'family_name', active: 'active' } as const satisfies Record<keyof DirectoryPerson, string>
const changedFields = (a: DirectoryPerson, b: DirectoryPerson) => (Object.keys(PERSON_FIELDS) as Array<keyof DirectoryPerson>).filter((f) => a[f] !== b[f]).map((f) => PERSON_FIELDS[f])
const personOf = (row: PersonRow): DirectoryPerson => ({ externalId: row.externalId, userName: row.userName, email: row.email, displayName: row.displayName, givenName: row.givenName, familyName: row.familyName, active: row.active })

export function directoryHandlers(deps: AppDeps): { [K in ScimRoute | Extract<keyof Routes, `sso.directory.${string}`>]: HandlerDef<Routes[K]> } {
  const env: DirectoryEnv = {
    db: deps.db,
    auditSink: deps.auditSink,
    notifier: deps.notifier,
    limits: deps.config.orgs,
    now: deps.now,
    identities: new IdentityStore(deps.db, deps.config.identity, deps.now, deps.logger, deps.auditSink, betaSignupGate(deps.flags)),
  }
  const { orgWrite } = ssoCounters(deps)
  const baseOf = (orgId: string) => `${deps.config.publicUrl}/api/v1/orgs/${orgId}/scim/v2`

  /** Only the directory's own token: a person, whatever their role, changes members on the Members page, where they see what it does. */
  function callerOf(ctx: RequestContext): Caller {
    const p = ctx.principal
    if (p.kind !== 'api_token' || p.tokenKind !== 'service') throw new ApiError('forbidden', "Only the token of the company's directory may do this. An owner makes one under Settings, Single sign-on.")
    return { tokenId: p.tokenId, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }
  }

  const record = (tx: OrgTx, caller: Caller, event: Pick<AuditEventInput, 'action' | 'target' | 'outcome' | 'details'>) =>
    deps.auditSink.record({ ...event, orgId: tx.orgId, actor: { type: 'api_token', id: caller.tokenId }, requestId: caller.requestId, ip: caller.ip, userAgent: caller.userAgent }, tx)
  const personRecord = (tx: OrgTx, caller: Caller, id: string, userId: string | null, change: 'added' | 'changed' | 'switched_on' | 'switched_off' | 'removed', fields: string[]) =>
    record(tx, caller, { action: 'directory.person_changed', target: { type: 'directory_person', id }, outcome: 'success', details: { change, fields, user_id: userId } })

  const answer = (body: unknown, status?: number) => ({ body: JSON.stringify(body), contentType: `${SCIM_CONTENT_TYPE}; charset=utf-8`, ...(status ? { status } : {}) })

  async function bodyOf(stream: ReadableStream<Uint8Array> | undefined): Promise<unknown> {
    const text = await new Response(stream ?? null).text()
    try {
      return JSON.parse(text)
    } catch {
      throw new ApiError('validation_failed', 'The body is not valid JSON.', { details: { scimType: 'invalidSyntax' } })
    }
  }

  const read = <T>(orgId: string, name: string, fn: (tx: OrgTx) => Promise<T>) => deps.db.withOrg(orgId, fn, { name })

  /** A change of somebody, with what has to follow it. The refusal for the last owner is written down, since the change it stopped left no trace. */
  async function change<T extends { settled: Settled }>(orgId: string, caller: Caller, about: () => { id: string; userId: string | null } | null, fn: (tx: OrgTx) => Promise<T>): Promise<T> {
    let done: T
    try {
      done = await deps.db.withOrg(orgId, fn, { name: 'directory.change_person' })
    } catch (err) {
      const person = about()
      if (!isLastOwner(err) || !person) throw err
      await read(orgId, 'directory.refused', (tx) => record(tx, caller, { action: 'directory.refused', target: { type: 'directory_person', id: person.id }, outcome: 'failure', details: { reason: 'last_owner', user_id: person.userId } }))
      throw new ApiError('conflict', 'This person is the only owner of the organisation in Nexgile. Make somebody else an owner there first, then this change goes through.', { cause: err })
    }
    if (done.settled.signOut) await signOutOf(env, orgId, caller, done.settled.signOut)
    return done
  }

  async function changePerson(ctx: RequestContext, orgId: string, id: string, nextOf: (now: DirectoryPerson) => DirectoryPerson) {
    const caller = callerOf(ctx)
    const seen = await read(orgId, 'directory.person', (tx) => getPerson(tx, id))
    if (!seen) throw noPerson()
    const account = seen.userId ? { userId: seen.userId, proven: true } : await accountOf(env, orgId, nextOf(personOf(seen)))
    const { row } = await change(orgId, caller, () => ({ id: seen.id, userId: account?.userId ?? null }), async (tx) => {
      const before = await getPerson(tx, id, true)
      if (!before) throw noPerson()
      const next = nextOf(personOf(before))
      const fields = changedFields(before, next)
      if (fields.length === 0) return { row: before, settled: { signOut: null } }
      const updated = await updatePerson(tx, id, next, new Date(deps.now()))
      if (!updated) throw taken(`Another user has the userName ${next.userName} already.`)
      const settled = await settlePerson(env, tx, caller, updated, before.active, account)
      await personRecord(tx, caller, id, updated.userId ?? account?.userId ?? null, before.active === updated.active ? 'changed' : updated.active ? 'switched_on' : 'switched_off', fields)
      return { row: updated, settled }
    })
    return answer(userBody(row, baseOf(orgId)))
  }

  async function changeGroup(ctx: RequestContext, orgId: string, id: string, fn: (tx: OrgTx, before: StoredGroup, at: Date) => Promise<{ after: StoredGroup | null; joined: string[]; left: string[] }>): Promise<StoredGroup | null> {
    const caller = callerOf(ctx)
    return deps.db.withOrg(
      orgId,
      async (tx) => {
        const before = await getGroup(tx, id, true)
        if (!before) throw noGroup()
        const { after, joined, left } = await fn(tx, before, new Date(deps.now()))
        const renamed = !after || after.displayName !== before.displayName || after.externalId !== before.externalId
        if (!renamed && joined.length === 0 && left.length === 0) return after
        const names = (g: StoredGroup) => [g.displayName, ...(g.externalId ? [g.externalId] : [])]
        // a new name can give another role to everybody in the group
        const all = after && renamed ? [...((await membersOfGroups(tx, [id])).get(id) ?? [])].map((m) => m.id) : []
        await followDirectory(env, tx, [...new Set([...joined, ...left, ...all])], names(before))
        await record(tx, caller, { action: 'directory.group_changed', target: { type: 'directory_group', id }, outcome: 'success', details: { change: after ? 'changed' : 'removed', group: cutTitle((after ?? before).displayName), joined: joined.length, left: left.length } })
        return after
      },
      { name: 'directory.change_group' },
    )
  }

  const sync = { action: 'directory.sync', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
  const reads = { authz: sync, rateLimit: SYNC, audit: null } as const
  const writes = { authz: sync, rateLimit: SYNC, audit: { none: OWN_AUDIT } } as const
  const manage = { action: 'org.sso.manage', orgFrom: 'params.orgId' } as const
  const noStore = (ctx: RequestContext) => ctx.responseHeaders.set('Cache-Control', 'no-store')

  return {
    'scim.config': { ...reads, handle: async (ctx, { params }) => (callerOf(ctx), answer(serviceProviderConfig(baseOf(params.orgId)))) },
    'scim.resourceTypes': { ...reads, handle: async (ctx, { params }) => (callerOf(ctx), answer(resourceTypes(baseOf(params.orgId)))) },
    'scim.schemas': { ...reads, handle: async (ctx, { params }) => (callerOf(ctx), answer(schemas(baseOf(params.orgId)))) },

    'scim.users.list': {
      ...reads,
      async handle(ctx, { params, query }) {
        callerOf(ctx)
        const page = readPage(query)
        const conditions = readFilter(query.filter, 'User')
        const { total, people } = await read(params.orgId, 'directory.people', (tx) => findPeople(tx, conditions, page))
        return answer(listBody(people.map((p) => userBody(p, baseOf(params.orgId))), total, page.startIndex))
      },
    },
    'scim.users.get': {
      ...reads,
      async handle(ctx, { params }) {
        callerOf(ctx)
        const person = await read(params.orgId, 'directory.person', (tx) => getPerson(tx, params.id))
        if (!person) throw noPerson()
        return answer(userBody(person, baseOf(params.orgId)))
      },
    },
    'scim.users.create': {
      ...writes,
      async handle(ctx, { params, bodyStream }) {
        const caller = callerOf(ctx)
        const next = readPerson(await bodyOf(bodyStream))
        const account: Account | null = await accountOf(env, params.orgId, next)
        let made: { id: string; userId: string | null } | null = null
        const { row } = await change(params.orgId, caller, () => made, async (tx) => {
          if ((await countPeople(tx)) >= DIRECTORY_PEOPLE_MAX) throw new ApiError('validation_failed', `An organisation keeps at most ${DIRECTORY_PEOPLE_MAX} people of its directory. Assign only those who need Nexgile.`)
          const person = await insertPerson(tx, next, new Date(deps.now()))
          if (!person) throw taken(`A user with the userName ${next.userName} exists already.`)
          made = { id: person.id, userId: account?.userId ?? null }
          const settled = await settlePerson(env, tx, caller, person, null, account)
          await personRecord(tx, caller, person.id, account?.userId ?? null, 'added', [])
          return { row: person, settled }
        })
        const body = userBody(row, baseOf(params.orgId))
        ctx.responseHeaders.set('Location', body.meta.location)
        return answer(body, 201)
      },
    },
    'scim.users.replace': {
      ...writes,
      async handle(ctx, { params, bodyStream }) {
        const next = readPerson(await bodyOf(bodyStream))
        return changePerson(ctx, params.orgId, params.id, () => next)
      },
    },
    'scim.users.update': {
      ...writes,
      async handle(ctx, { params, bodyStream }) {
        const changes = readPersonPatch(await bodyOf(bodyStream))
        return changePerson(ctx, params.orgId, params.id, (now) => ({ ...now, ...changes }))
      },
    },
    'scim.users.remove': {
      ...writes,
      async handle(ctx, { params }) {
        const caller = callerOf(ctx)
        const seen = await read(params.orgId, 'directory.person', (tx) => getPerson(tx, params.id))
        if (!seen) throw noPerson()
        const account = seen.userId ? { userId: seen.userId, proven: true } : await accountOf(env, params.orgId, seen)
        if (seen.externalId && account) await env.identities.rememberDirectoryNumber(params.orgId, seen.externalId, account.userId)
        await change(params.orgId, caller, () => ({ id: seen.id, userId: account?.userId ?? null }), async (tx) => {
          const person = await getPerson(tx, params.id, true)
          if (!person) throw noPerson()
          const settled = await removePerson(env, tx, caller, person, account)
          await personRecord(tx, caller, person.id, account?.userId ?? null, 'removed', [])
          return { settled }
        })
        return undefined
      },
    },

    'scim.groups.list': {
      ...reads,
      async handle(ctx, { params, query }) {
        callerOf(ctx)
        const page = readPage(query)
        const conditions = readFilter(query.filter, 'Group')
        const { total, groups, members } = await read(params.orgId, 'directory.groups', async (tx) => {
          const found = await findGroups(tx, conditions, page)
          return { ...found, members: wantsMembers(query) ? await membersOfGroups(tx, found.groups.map((g) => g.id)) : null }
        })
        return answer(listBody(groups.map((g) => groupBody(g, baseOf(params.orgId), members && (members.get(g.id) ?? []))), total, page.startIndex))
      },
    },
    'scim.groups.get': {
      ...reads,
      async handle(ctx, { params, query }) {
        callerOf(ctx)
        const found = await read(params.orgId, 'directory.group', async (tx) => {
          const group = await getGroup(tx, params.id)
          return group && { group, members: wantsMembers(query) ? ((await membersOfGroups(tx, [group.id])).get(group.id) ?? []) : null }
        })
        if (!found) throw noGroup()
        return answer(groupBody(found.group, baseOf(params.orgId), found.members))
      },
    },
    'scim.groups.create': {
      ...writes,
      async handle(ctx, { params, bodyStream }) {
        const caller = callerOf(ctx)
        const next = readGroup(await bodyOf(bodyStream))
        const made = await read(params.orgId, 'directory.group_create', async (tx) => {
          if ((await countGroups(tx)) >= DIRECTORY_GROUPS_MAX) throw new ApiError('validation_failed', `An organisation keeps at most ${DIRECTORY_GROUPS_MAX} groups of its directory. Push only those that give a role.`)
          const group = await insertGroup(tx, next, new Date(deps.now()))
          if (!group) throw taken(`A group with the displayName ${next.displayName} exists already.`)
          const joined = await addMembers(tx, group.id, next.members)
          await followDirectory(env, tx, joined)
          await record(tx, caller, { action: 'directory.group_changed', target: { type: 'directory_group', id: group.id }, outcome: 'success', details: { change: 'added', group: cutTitle(group.displayName), joined: joined.length, left: 0 } })
          return { group, members: (await membersOfGroups(tx, [group.id])).get(group.id) ?? [] }
        })
        const body = groupBody(made.group, baseOf(params.orgId), made.members)
        ctx.responseHeaders.set('Location', body.meta.location)
        return answer(body, 201)
      },
    },
    'scim.groups.replace': {
      ...writes,
      async handle(ctx, { params, query, bodyStream }) {
        const next = readGroup(await bodyOf(bodyStream))
        const group = await changeGroup(ctx, params.orgId, params.id, async (tx, _before, at) => {
          const left = await removeMembers(tx, params.id, { except: next.members })
          const joined = await addMembers(tx, params.id, next.members)
          return { after: await renamed(tx, params.id, next, at), joined, left }
        })
        const members = wantsMembers(query) ? await read(params.orgId, 'directory.group_members', async (tx) => (await membersOfGroups(tx, [params.id])).get(params.id) ?? []) : null
        return answer(groupBody(group!, baseOf(params.orgId), members))
      },
    },
    'scim.groups.update': {
      ...writes,
      async handle(ctx, { params, bodyStream }) {
        const changes = readGroupPatch(await bodyOf(bodyStream))
        await changeGroup(ctx, params.orgId, params.id, async (tx, before, at) => {
          const joined = new Set<string>()
          const left = new Set<string>()
          const note = (into: Set<string>, outOf: Set<string>, ids: readonly string[]) => ids.forEach((one) => !outOf.delete(one) && into.add(one))
          for (const { how, ids } of changes.members) {
            if (how !== 'add') note(left, joined, await removeMembers(tx, params.id, how === 'set' ? { except: ids } : { ids }))
            if (how !== 'remove') note(joined, left, await addMembers(tx, params.id, ids))
          }
          const next = { displayName: changes.displayName ?? before.displayName, externalId: changes.externalId === undefined ? before.externalId : changes.externalId }
          const same = next.displayName === before.displayName && next.externalId === before.externalId
          return { after: same ? before : await renamed(tx, params.id, next, at), joined: [...joined], left: [...left] }
        })
        return undefined
      },
    },
    'scim.groups.remove': {
      ...writes,
      async handle(ctx, { params }) {
        await changeGroup(ctx, params.orgId, params.id, async (tx) => {
          const left = await removeMembers(tx, params.id, { except: [] })
          for (const details of await budgetsGoWith(tx, [params.id])) await record(tx, callerOf(ctx), { action: 'budgets.group_deleted', target: { type: 'organization', id: tx.orgId }, outcome: 'success', details })
          await deleteGroup(tx, params.id)
          return { after: null, joined: [], left }
        })
        return undefined
      },
    },

    'sso.directory.get': {
      authz: manage,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        await requireSsoFeature(deps.usage.quotas, tx)
        const provider = await activeProvider(tx)
        const people = await standings(tx)
        const some = people.member + people.waiting + people.off + people.removed > 0
        return {
          url: baseOf(params.orgId),
          tokens: await tokensWithScope(tx, DIRECTORY_SCOPE, DIRECTORY_TOKENS_MAX, deps.now()),
          people,
          unknownMembers: some ? await unknownMembers(tx) : 0,
          groups: {
            total: await countGroups(tx),
            items: (await groupsWithCounts(tx, DIRECTORY_GROUPS_SHOWN)).map((g) => ({ id: g.id, name: g.name, people: g.people, role: roleOfGroups(provider?.groupRoles ?? [], [g.name, ...(g.externalId ? [g.externalId] : [])])?.role ?? null })),
          },
          signInOn: provider !== null,
        }
      },
    },
    'sso.directory.people': {
      authz: manage,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        await requireSsoFeature(deps.usage.quotas, tx)
        const after = query.cursor === undefined ? null : Buffer.from(query.cursor, 'base64url').toString('utf8')
        const rows = await listStandings(tx, { state: query.state ?? null, search: query.q ?? null, after, limit: query.limit })
        const items = rows.slice(0, query.limit).map((p) => ({ ...p, since: p.since.toISOString() }))
        return { items, nextCursor: rows.length > query.limit ? Buffer.from(items.at(-1)!.userName, 'utf8').toString('base64url') : null }
      },
    },
    'sso.directory.token': {
      authz: manage,
      rateLimit: WRITES,
      audit: { none: 'the API tokens module writes api_token.created in the transaction of the change' },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await requireSsoFeature(deps.usage.quotas, tx)
        requireRecentAuth(ctx, SSO_RECENT_AUTH_SECONDS)
        await orgWrite(params.orgId)
        const { lockFor, create } = tokenMaker(deps)
        await lockFor(tx, 'service')
        const working = (await tokensWithScope(tx, DIRECTORY_SCOPE, DIRECTORY_TOKENS_MAX, deps.now())).filter((t) => t.state === 'active')
        if (working.length >= DIRECTORY_TOKENS_MAX) throw new ApiError('conflict', `At most ${DIRECTORY_TOKENS_MAX} tokens for the directory work at once: remove one first.`, { details: { reason: 'token_limit' } })
        return create(ctx, tx, { kind: 'service', userId: null, name: body.name, scopes: [DIRECTORY_SCOPE], role: 'admin', expiresInDays: body.expiresInDays, createdBy: userIdOf(ctx) })
      },
    },
    'sso.directory.forget': {
      authz: manage,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        requireRecentAuth(ctx, SSO_RECENT_AUTH_SECONDS)
        const userId = userIdOf(ctx)
        const at = new Date(deps.now())
        const { audit } = tokenMaker(deps)
        const tokens = (await tokensWithScope(tx, DIRECTORY_SCOPE, 1000, deps.now())).filter((t) => t.state === 'active')
        let revoked = 0
        for (const { id } of tokens) {
          for (const row of await revokeWhere(tx, { orgId: tx.orgId, id }, 'revoked', userId, at)) {
            revoked += 1
            await audit(ctx, tx, 'api_token.revoked', row, { kind: row.kind, reason: 'revoked' })
          }
        }
        const by = { orgId: tx.orgId, actor: { type: 'user', id: userId }, target: { type: 'organization', id: tx.orgId }, outcome: 'success', requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) } as const
        for (const details of await budgetsGoWith(tx, null)) await deps.auditSink.record({ ...by, action: 'budgets.group_deleted', details }, tx)
        const gone = await forgetAll(tx)
        // nothing was left to forget, or somebody else did it at the same moment
        if (revoked + gone.people + gone.groups === 0) return undefined
        await deps.auditSink.record({ ...by, action: 'directory.forgotten', details: { ...gone, connections: revoked } }, tx)
        return undefined
      },
    },
  }

  async function renamed(tx: OrgTx, id: string, next: { displayName: string; externalId: string | null }, at: Date): Promise<StoredGroup> {
    const after = await updateGroup(tx, id, next, at)
    if (!after) throw taken(`Another group has the displayName ${next.displayName} already.`)
    return after
  }
}
