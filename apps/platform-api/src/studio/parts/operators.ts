/**
 * What operators do with the new parts of Studio (RDY-1, `bun run admin studio parts|open|close`; docs/runbooks/kill-switches.md#the-new-parts-of-studio):
 * they open a part for one organisation, for an environment or for everybody, and see who has what.
 *
 * To open a part is not to turn it on: that is for the Owners and Admins of each organisation (service.ts). It is a change of the rules of its flag
 * (`open` in flags/flags.ts), so `feature_flag_changes` and `admin.flag_changed` say who did it and why, and every instance hears of it at once. The
 * audit log of an organisation says it too when it was named. Whoever asked for a part hears that it is open.
 */
import type { Db } from '@nexgile/db'
import { STUDIO_GROUPS } from '@nexgile/agent-spec/parts'
import { STUDIO_GAPS_GROUPS, type StudioGapsGroup } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { FlagService, standingOf, type FlagEnvironment, type FlagRules } from '../../flags/flags.ts'
import { flagDefinition } from '../../flags/registry.ts'
import { changeFlag, dbFlagSource, FlagChangeError } from '../../flags/store.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { Logger } from '../../observability/logger.ts'

/** For whom: organisations by their ids, all of an environment, or everybody. */
export type PartReach = { orgs: readonly string[] } | { environment: FlagEnvironment } | { everybody: true }

const keyOf = (part: StudioGapsGroup) => `studio.gaps.${part}` as const
export const isPart = (value: string): value is StudioGapsGroup => (STUDIO_GAPS_GROUPS as readonly string[]).includes(value)
const without = <T>(list: readonly T[] | undefined, gone: readonly T[]): T[] | undefined => {
  const left = (list ?? []).filter((one) => !gone.includes(one))
  return left.length > 0 ? left : undefined
}
const also = <T>(list: readonly T[] | undefined, more: readonly T[]): T[] | undefined => {
  const all = [...new Set([...(list ?? []), ...more])]
  return all.length > 0 ? all : undefined
}

/** The rules without fields that say nothing, so that the same rules are always the same text. */
function tidy({ open, denyOrgs, allowOrgs, ...rules }: { [Field in keyof FlagRules]: FlagRules[Field] | undefined } & { enabled: boolean }): FlagRules {
  const left = { ...(open?.everybody && { everybody: open.everybody }), ...(open?.environments && { environments: open.environments }), ...(open?.orgs && { orgs: open.orgs }) }
  return { ...(rules as FlagRules), ...(denyOrgs && { denyOrgs }), ...(allowOrgs && { allowOrgs }), ...(Object.keys(left).length > 0 && { open: left }) }
}

/** The rules after a part was opened. One that is shut for everybody stays so, and the operator hears it. */
export function openedFor(part: StudioGapsGroup, before: FlagRules | null, to: PartReach): FlagRules {
  const rules = before ?? { enabled: true }
  if (!rules.enabled) throw new FlagChangeError(`${keyOf(part)} is off everywhere; say "flags set ${keyOf(part)} --enabled true" first`)
  const { open } = rules
  if ('everybody' in to) return tidy({ ...rules, open: { ...open, everybody: true } })
  if ('environment' in to) return tidy({ ...rules, open: { ...open, environments: also(open?.environments, [to.environment]) } })
  const { orgs } = to
  return tidy({ ...rules, denyOrgs: without(rules.denyOrgs, orgs), open: { ...open, orgs: also(open?.orgs, orgs.filter((id) => !rules.allowOrgs?.includes(id))) } })
}

/** The rules after it was closed again. An organisation that has it because everybody does, or because it began with it (`fromStart`), is named as the one that does not. */
export function closedFor(part: StudioGapsGroup, before: FlagRules | null, to: PartReach, env: FlagEnvironment, fromStart: ReadonlySet<string> = new Set()): FlagRules {
  const rules = before ?? { enabled: true }
  const { open } = rules
  if ('everybody' in to) return tidy({ ...rules, open: { ...open, everybody: undefined } })
  if ('environment' in to) return tidy({ ...rules, open: { ...open, environments: without(open?.environments, [to.environment]) } })
  const { orgs } = to
  const left = tidy({ ...rules, allowOrgs: without(rules.allowOrgs, orgs), open: { ...open, orgs: without(open?.orgs, orgs) } })
  const def = flagDefinition(keyOf(part))!
  const still = orgs.filter((orgId) => standingOf(def, left, env, { orgId }, fromStart.has(orgId)) !== 'closed')
  return tidy({ ...left, denyOrgs: also(left.denyOrgs, still) })
}

export interface OpenDeps {
  db: Db
  audit: AuditSink
  notifier: Notifier
  logger: Logger
  env: FlagEnvironment
  operator: string
  reason: string
  now?: () => Date
}

/** Opens or closes one part. True: the rules are other ones now. */
export async function changeReach(d: OpenDeps, part: StudioGapsGroup, isOpen: boolean, to: PartReach): Promise<boolean> {
  // what an organisation began with never changes, so it may be read before the lock of the flag
  const fromStart = new Set([...((await dbFlagSource(d.db).choices!()).get(keyOf(part)) ?? [])].flatMap(([orgId, choice]) => (choice.fromStart ? [orgId] : [])))
  const { changed, changeId, before, after } = await changeFlag(d.db, keyOf(part), (rules) => (isOpen ? openedFor(part, rules, to) : closedFor(part, rules, to, d.env, fromStart)), {
    audit: d.audit, operator: d.operator, reason: d.reason, ...(d.now && { now: d.now }),
    async also(tx, was, is) {
      const def = flagDefinition(keyOf(part))!
      for (const orgId of 'orgs' in to ? to.orgs : []) {
        const isOpenBy = (rules: FlagRules | undefined) => standingOf(def, rules, d.env, { orgId }, fromStart.has(orgId)) !== 'closed'
        if (isOpenBy(was ?? undefined) === isOpenBy(is)) continue
        await d.audit.record({ action: 'studio.part.opened', orgId, actor: { type: 'operator', id: d.operator }, target: { type: 'organization', id: orgId }, outcome: 'success', details: { part, isOpen, reason: d.reason.slice(0, 200) } }, tx)
      }
    },
  })
  if (changed) d.logger.info('A feature flag changed', { event: 'flags.changed', flag: keyOf(part), kill_switch: false, reason: d.reason.slice(0, 1000), change_id: changeId, before, after })
  return changed
}

/**
 * Says to whoever asked for a part that it is open now, once: the person, or the Owners and Admins when they are gone. The question goes with it. What
 * an earlier command could not say because it stopped in between is said here too. How many heard it.
 */
export async function tellThoseWhoAsked({ db, notifier, env }: Pick<OpenDeps, 'db' | 'notifier' | 'env'>): Promise<number> {
  const rules = await dbFlagSource(db).load()
  const asked = await db.system('flags', (tx) => tx.named('studio.parts.asked')<{ orgId: string; part: string }>`
    select p.org_id as "orgId", p.part from org_studio_parts p join organizations o on o.id = p.org_id and o.deleted_at is null where p.asked_at is not null order by p.asked_at`, { name: 'studio.parts.asked' })
  let told = 0
  for (const { orgId, part } of asked) {
    if (!isPart(part) || standingOf(flagDefinition(keyOf(part))!, rules.get(keyOf(part)) as FlagRules | undefined, env, { orgId }) === 'closed') continue
    told += await db.withOrg(orgId, async (tx) => {
      const [ask] = await tx.named('studio.parts.answer')<{ by: string | null; at: Date }>`
        with was as (select asked_by, asked_at from org_studio_parts where org_id = ${orgId} and part = ${part} and asked_at is not null for update)
        update org_studio_parts p set asked_at = null, asked_by = null, asked_for = null from was where p.org_id = ${orgId} and p.part = ${part} returning was.asked_by as by, was.asked_at as at`
      if (!ask) return 0
      const people = await tx.named('studio.parts.who_decides')<{ id: string }>`select user_id::text as id from memberships where org_id = ${orgId} and role in ('owner', 'admin') and (ends_at is null or ends_at > now()) order by user_id`
      const recipients = people.some(({ id }) => id === ask.by) ? [ask.by!] : people.map(({ id }) => id)
      if (recipients.length === 0) return 0
      await notifier.notify(tx, { type: 'studio.part.opened', orgId, recipients, actorId: null, payload: { part, name: STUDIO_GROUPS[part].title }, dedupeKey: `studio:part:opened:${orgId}:${part}:${ask.at.getTime()}` })
      return 1
    }, { name: 'studio.parts.answer' })
  }
  return told
}

export interface PartInOrg {
  orgId: string
  slug: string
  part: StudioGapsGroup
  standing: 'closed' | 'open' | 'on'
  isOn: boolean
  /** It began with the part when it was made. */
  fromStart: boolean
  /** Studio itself is on for the organisation: without it a part does nothing. */
  hasStudio: boolean
  turned: { isOn: boolean; by: string | null; at: Date; reason: string } | null
  asked: { by: string | null; at: Date; for: string } | null
}

/** Every organisation with every part, in the order of the parts, or only those of one. The people are named by their email addresses, as everywhere in these commands. */
export async function whoHasWhat(db: Db, env: FlagEnvironment, logger: Logger, only: { orgId: string | null; part: StudioGapsGroup | null }): Promise<PartInOrg[]> {
  const flags = new FlagService({ env, source: dbFlagSource(db), logger })
  if (!(await flags.refresh())) throw new Error('the rules of the flags cannot be read')
  type Said = { orgId: string; part: string; isOn: boolean | null; reason: string | null; turnedBy: string | null; turnedAt: Date | null; askedFor: string | null; askedBy: string | null; askedAt: Date | null }
  const { orgs, said } = await db.system('flags', async (tx) => ({
    orgs: await tx.named('studio.parts.orgs')<{ id: string; slug: string }>`select id, slug::text as slug from organizations where deleted_at is null and (${only.orgId}::uuid is null or id = ${only.orgId}) order by slug`,
    said: await tx.named('studio.parts.said')<Said>`
      select p.org_id as "orgId", p.part, p.is_on as "isOn", p.reason, t.primary_email::text as "turnedBy", p.turned_at as "turnedAt", p.asked_for as "askedFor", a.primary_email::text as "askedBy", p.asked_at as "askedAt"
      from org_studio_parts p left join users t on t.id = p.turned_by left join users a on a.id = p.asked_by where ${only.orgId}::uuid is null or p.org_id = ${only.orgId}`,
  }), { name: 'studio.parts.who' })
  const by = new Map(said.map((row) => [`${row.orgId} ${row.part}`, row]))
  return (only.part ? [only.part] : STUDIO_GAPS_GROUPS).flatMap((part) => orgs.map(({ id: orgId, slug }): PartInOrg => {
    const row = by.get(`${orgId} ${part}`)
    return {
      orgId, slug, part, standing: flags.standing(keyOf(part), orgId), isOn: flags.isEnabled(keyOf(part), { orgId }), fromStart: flags.isFromStart(keyOf(part), orgId), hasStudio: flags.isEnabled('studio.enabled', { orgId }),
      turned: row?.turnedAt ? { isOn: row.isOn!, by: row.turnedBy, at: row.turnedAt, reason: row.reason! } : null,
      asked: row?.askedAt ? { by: row.askedBy, at: row.askedAt, for: row.askedFor! } : null,
    }
  }))
}

const many = (n: number) => `${n} organisation${n === 1 ? '' : 's'}`
/** Why no text of a person breaks the lines of a list. */
const line = (text: string) => text.replaceAll(/\s+/g, ' ')

/** The list for operators: what each part is, for whom it is open, and how many use it. */
export function describeParts(all: readonly PartInOrg[]): string[] {
  const of = Map.groupBy(all, ({ part }) => part)
  return [...of].map(([part, rows]) => {
    const open = rows.filter(({ standing }) => standing !== 'closed')
    const uses = rows.filter(({ isOn, hasStudio }) => isOn && hasStudio)
    const idle = rows.filter(({ isOn, hasStudio }) => isOn && !hasStudio)
    return [part, STUDIO_GROUPS[part].title, `open for ${open.length === rows.length && rows.length > 0 ? `all ${many(rows.length)}` : `${open.length} of ${many(rows.length)}`}`, `used by ${uses.length}`,
      `asked for by ${rows.filter(({ asked, standing }) => asked && standing === 'closed').length}`, ...(idle.length > 0 ? [`on for ${idle.length} more without Studio`] : [])].join('\t')
  })
}

/** One line for each organisation that has a part, or could have it, or asks for it. */
export function describeWho(all: readonly PartInOrg[], isAll = false): string[] {
  return all.flatMap(({ slug, part, standing, isOn, fromStart, hasStudio, turned, asked }) => {
    if (!isAll && standing === 'closed' && !asked) return []
    const state = isOn ? 'on' : standing === 'closed' ? 'not open' : 'open, off'
    const who = turned && `turned ${turned.isOn ? 'on' : 'off'} ${turned.at.toISOString()} by ${turned.by ?? 'somebody who is gone'}: ${line(turned.reason)}`
    const wish = asked && standing === 'closed' ? `asked for ${asked.at.toISOString()} by ${asked.by ?? 'somebody who is gone'}: ${line(asked.for)}` : null
    return [[slug, part, STUDIO_GROUPS[part].title, `${state}${hasStudio ? '' : ' (Studio is off)'}`, ...(fromStart ? ['began with it'] : []), ...(who ? [who] : []), ...(wish ? [wish] : [])].join('\t')]
  })
}
