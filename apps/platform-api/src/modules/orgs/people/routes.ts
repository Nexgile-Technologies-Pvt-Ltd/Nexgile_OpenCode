/** The routes of the people of an organisation with what each one uses (SEE-5, `ORG_PEOPLE_ROUTES`; docs/agents/members.md). For Owners and Admins. */
import type { OrgTx } from '@nexgile/db'
import {
  PEOPLE_COLUMNS_ALWAYS, PEOPLE_LIMITS, peopleFilters, type ORG_PEOPLE_ROUTES, type PeopleColumn, type PeopleNumberColumn, type PeopleQuery, type PersonLine, type PersonNumbers,
} from '@nexgile/platform-client'
import { authorize, fileReaderOf, orgScope } from '../../../authz/authorize.ts'
import { memberAllows } from '../../../authz/policy.ts'
import type { Handlers, RateLimitRule } from '../../../http/bind-routes.ts'
import type { RequestContext } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import { useCsv } from '../../../studio/all-runtimes/use-file.ts'
import { notArrived } from '../../../notifications/email/not-arrived.ts'
import { setShowsPeople } from '../../../studio/builders/store.ts'
import { runExportFileName } from '../../../testing/run-csv.ts'
import { slugForFile } from '../file-name.ts'
import { rolesOfPeople } from '../../own-roles/store.ts'
import { actorOf, invitationJson, memberJson } from '../answers.ts'
import { membershipEnd } from '../ending.ts'
import { auditedAs, OrgStore } from '../store.ts'
import { changePeople, type Doing } from './change.ts'
import { peopleColumnsAsked, peopleTable } from './file.ts'
import { LOOKS_AFTER, monthsOf, placesOf, readNumbers, type NumberPart } from './numbers.ts'
import { aboutPeople, findPeople, isNumber, readPeople, type About, type PersonRow } from './store.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const FILES: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const ADMINS = { action: 'member.role.update', orgFrom: 'params.orgId' } as const
const OWN_AUDIT = 'the organisations module writes a row for each person who is changed, in the same transaction'
const MONTHS = 12

const wrong = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
/** Dollars from millionths of them, without a digit too many. */
const usd = (micros: number): string => (micros / 1_000_000).toFixed(6).replace(/\.?0+$/, '')

function numbersOf(columns: readonly PeopleNumberColumn[], theirs: ReadonlyMap<NumberPart, string> | undefined): PersonNumbers {
  const n = (part: NumberPart): number => Number(theirs?.get(part) ?? 0)
  return Object.fromEntries(columns.map((column) => {
    if (column === 'looks_after') return ['looksAfter', Object.fromEntries(LOOKS_AFTER.map((part) => [part, n(part)]))]
    return column === 'cost' ? ['costUsd', usd(n('cost'))] : [column, n(column)]
  }))
}

export function orgPeopleHandlers(deps: AppDeps): Handlers<typeof ORG_PEOPLE_ROUTES> {
  const store = new OrgStore(deps.db, deps.now, deps.config.orgs, deps.auditSink)

  /** What of the columns there is: nothing about single people while the organisation shows it to nobody, and no runs that no Runtime tells. */
  const there = (columns: readonly PeopleColumn[], about: About): PeopleColumn[] =>
    columns.filter((column) => (about.shown || PEOPLE_COLUMNS_ALWAYS.includes(column)) && (column !== 'runs' || about.hasRuns))

  function questionOf(query: Omit<PeopleQuery, 'after'>, about: About) {
    const columns = peopleColumnsAsked(query.columns)
    if (!columns) throw wrong('query.columns', 'names a column that there is not')
    const { filters, wrong: bad } = peopleFilters(query.where)
    if (bad !== null) throw wrong('query.where', `"${bad.slice(0, 80)}" is no filter`)
    const isHidden = (column: PeopleColumn): boolean => there([column], about).length === 0
    const hidden = 'is not shown: this organisation does not show what single people do'
    if (query.sort !== 'name' && isHidden(query.sort)) throw wrong('query.sort', hidden)
    if (filters.some(({ column }) => isHidden(column))) throw wrong('query.where', hidden)
    if (!about.shown && (query.group === 'active' || query.group === 'never')) throw wrong('query.group', hidden)
    return { columns: there(columns, about), filters }
  }

  /** Whether they are told whom somebody has invited. */
  const seesInvitations = (ctx: RequestContext): boolean => memberAllows(ctx.org!.standing, 'member.invite')

  async function lines(ctx: RequestContext, tx: OrgTx, rows: readonly PersonRow[], columns: readonly PeopleColumn[], about: About): Promise<{ items: PersonLine[]; withoutNumbers: boolean }> {
    const wanted = columns.filter(isNumber)
    const members = rows.flatMap(({ member }) => (member ? [member.userId] : []))
    let numbers: Awaited<ReturnType<typeof readNumbers>> | null = null
    await tx.named('orgs.people_numbers_begin')`savepoint numbers`
    try {
      numbers = await readNumbers(tx, wanted, { today: about.today, ids: members })
      await tx.named('orgs.people_numbers_done')`release savepoint numbers`
    } catch (err) {
      await tx.named('orgs.people_numbers_undo')`rollback to savepoint numbers`
      ctx.log.warn('The numbers of the people could not be read', { event: 'orgs.people_numbers_failed', err })
    }
    const own = await rolesOfPeople(tx, members)
    const lost = await notArrived(tx, 'invitation.received', rows.flatMap(({ invitation }) => invitation ?? []))
    const [caller, me] = [ctx.org!.standing, actorOf(ctx).userId]
    return {
      withoutNumbers: numbers === null,
      items: rows.map(({ id, member, invitation, invitedBy, signedIn, activeOn }): PersonLine => ({
        id, member: member && memberJson(member, caller, me, own.get(id)), invitation: invitation && invitationJson(invitation, deps.now(), lost), invitedBy,
        signedIn: about.shown ? signedIn : null, activeOn: about.shown ? activeOn : null, numbers: member && numbers ? numbersOf(wanted, numbers.get(id)) : {},
      })),
    }
  }

  return {
    'orgs.people.list': {
      authz: ADMINS, rateLimit: READS, audit: null,
      async handle(ctx, { query }) {
        const { tx } = orgScope(ctx)
        const about = await aboutPeople(tx, deps.now())
        const { columns, filters } = questionOf(query, about)
        const { ids, total, tiles } = await findPeople(tx, { query, filters, invitations: seesInvitations(ctx), after: query.after, limit: PEOPLE_LIMITS.page }, about, deps.now())
        const { items, withoutNumbers } = await lines(ctx, tx, await readPeople(tx, ids, about), columns, about)
        const most = (await deps.usage.quotas.planOf(tx)).limits['members.max'] ?? null
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const { used, active, never, ...others } = tiles
        return {
          tiles: { ...others, active: about.shown ? active : null, never: about.shown ? never : null, seats: { used, most } },
          items, total, next: query.after + ids.length < total && ids.length > 0 ? query.after + ids.length : null,
          shown: about.shown, today: about.today, daysSince: about.shown ? about.since : null, hasRuns: about.shown && about.hasRuns, withoutNumbers,
        }
      },
    },

    'orgs.people.file': {
      authz: { ...ADMINS, transaction: 'authz-only' }, rateLimit: FILES, audit: { none: 'member.exported is recorded with the columns and the number of its lines' },
      async handle(ctx, { params, query: { separator, ...query } }) {
        const actor = actorOf(ctx)
        const invitations = seesInvitations(ctx)
        const { table, today, slug } = await deps.db.withOrg(params.orgId, async (tx) => {
          const about = await aboutPeople(tx, deps.now())
          const { columns, filters } = questionOf(query, about)
          const { ids, total } = await findPeople(tx, { query, filters, invitations, after: 0, limit: PEOPLE_LIMITS.fileLines }, about, deps.now())
          if (total > PEOPLE_LIMITS.fileLines) throw wrong('query.where', `leaves more than ${PEOPLE_LIMITS.fileLines} people, which is the most for one file`)
          const { items, withoutNumbers } = await lines(ctx, tx, await readPeople(tx, ids, about), columns, about)
          // a file without them would look like a file of people who did nothing
          if (withoutNumbers) throw new ApiError('unavailable', 'The numbers could not be read just now. Try again in a moment.')
          await deps.auditSink.record({
            orgId: tx.orgId, ...auditedAs(actor), action: 'member.exported', target: { type: 'organization', id: tx.orgId }, outcome: 'success', details: { columns: [...columns], lines: items.length },
          }, tx)
          return { table: peopleTable(items, columns, separator !== undefined), today: about.today, slug: await slugForFile(tx) }
        }, { userId: actor.userId, files: fileReaderOf(ctx.principal), name: 'orgs.people.file' })
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: useCsv(table, separator), contentType: 'text/csv; charset=utf-8', fileName: runExportFileName(`${slug} members ${today}`) }
      },
    },

    'orgs.people.get': {
      authz: ADMINS, rateLimit: READS, audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const about = await aboutPeople(tx, deps.now())
        const [row] = about.shown ? await readPeople(tx, [params.userId], about) : []
        if (!row?.member) throw new ApiError('not_found')
        const { items: [person] } = await lines(ctx, tx, [row], there(['projects', 'looks_after', 'tries', 'releases', 'answers', 'tokens', 'cost', 'tasks', 'runs'], about), about)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return {
          person: person!, daysSince: about.since, hasRuns: about.hasRuns,
          months: (await monthsOf(tx, { userId: params.userId, today: about.today, months: MONTHS })).map(({ costMicros, ...month }) => ({ ...month, costUsd: usd(costMicros) })),
          ...(await placesOf(tx, params.userId, PEOPLE_LIMITS.named)),
        }
      },
    },

    'orgs.people.change': {
      authz: { action: ({ body: { does } }) => (does === 'take_out' ? 'member.remove' : does === 'remind' ? 'member.invite' : 'member.role.update'), orgFrom: 'params.orgId' },
      rateLimit: CHANGES, audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        if (body.does === 'end' && body.endsOn && !deps.flags.isEnabled('specs.project_guests', { orgId: params.orgId, userId: actor.userId })) {
          throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.project_guests' } })
        }
        const doing: Doing = body.does === 'role' ? { does: 'role', role: body.role! } : body.does === 'end' ? { does: 'end', endsAt: body.endsOn ? membershipEnd(body.endsOn, deps.now()) : null } : { does: body.does }
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return changePeople(tx, {
          deps, store, actor, caller: orgScope(ctx).standing, people: body.people, doing, look: body.look,
          mayInvite: (await authorize(ctx, 'member.invite', { orgId: params.orgId })).allow,
          onRefused: (refusal) => deps.auditSink.record({
            orgId: tx.orgId, ...auditedAs(actor), action: 'authz.denied', outcome: 'denied',
            details: { action: refusal.action, reason: refusal.reason },
          }, tx),
        })
      },
    },

    'orgs.people.setShown': {
      authz: { action: 'studio.runtime.manage', orgFrom: 'params.orgId' }, rateLimit: CHANGES, audit: { none: 'studio.builders.people_set is recorded when it changed' },
      async handle(ctx, { body: { shown } }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        if ((await setShowsPeople(tx, shown)) !== shown) {
          await deps.auditSink.record({
            orgId: tx.orgId, ...auditedAs(actor), action: 'studio.builders.people_set', target: { type: 'organization', id: tx.orgId }, outcome: 'success',
            details: { shown },
          }, tx)
        }
        return { shown }
      },
    },
  }
}
