/**
 * AUT-2: what a person can have a task listen to: only what they may open themselves, and of a system of the team only what is connected. Everything
 * is read in their transaction. Rights are asked by the same rules as at an event (`access.ts`); a list asks them in one question.
 */
import type { OrgTx } from '@nexgile/db'
import {
  hasEvent, NUMBER_WATCH_LIMITS, TASK_TRIGGER_LIMITS, TASK_TRIGGER_TYPES, TRIGGER_CATALOGUE, type TaskTriggerChoice, type TaskTriggerChoiceOf, type TaskTriggerChoices, type TaskTriggerOffers, type TrackerConnectionKind, type TriggerSystem,
} from '@nexgile/platform-client'
import { memberAllows, type Standing } from '../../authz/policy.ts'
import { ruleInWords } from '../../company-map/watched-numbers/says.ts'
import { countWatches, watchesOf } from '../../company-map/watched-numbers/store.ts'
import { ApiError } from '../../http/errors.ts'
import { listRepositories } from '../../modules/git/github/store.ts'
import { mayCreateProjects, mayManageGit, wholeProjectCondition } from '../../specs/authz.ts'
import { type Access, placeOf, SYSTEM_OF_TRACKER, systemOfChat, systemOfHost } from './access.ts'

const L = TASK_TRIGGER_LIMITS
/** The newest tickets of a tracker, in which its labels and people are looked for. */
const TICKETS_LOOKED_AT = 5_000

export const like = (q: string | undefined): string | null => (q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null)
/** `p`: a project that the person may open as a whole, `alarms`: one that takes alarms. */
const openTo = (tx: OrgTx, who: Standing) => tx.fragment`p.org_id = ${tx.orgId} and p.archived_at is null and ${wholeProjectCondition(tx, who)}`
const memberOf = (tx: OrgTx, userId: string) => tx.fragment`left join spec_project_members pm on pm.org_id = p.org_id and pm.project_id = p.id and pm.user_id = ${userId}`
const takesAlarms = (tx: OrgTx) => tx.fragment`exists (select 1 from feedback_alarm_addresses a where a.org_id = p.org_id and a.project_id = p.id and a.enabled)`

async function personOf(access: Access): Promise<Standing> {
  const who = await access.who()
  if (!who) throw new ApiError('forbidden')
  return who
}

/** Every trigger of the catalogue that is switched on here, and whether there is something to listen to. */
export async function offersFor(tx: OrgTx, access: Access): Promise<TaskTriggerOffers> {
  const who = await personOf(access)
  const specsOn = !(await access.specsOff())
  const [there] = specsOn
    ? await tx.named('cowork.trigger_offers')<{ projects: boolean; alarms: boolean; tools: string[] | null; trackers: string[] | null }>`
        with open as materialized (select p.id, p.org_id, ${takesAlarms(tx)} as alarms from spec_projects p ${memberOf(tx, access.userId)} where ${openTo(tx, who)})
        select exists (select 1 from open) as projects, exists (select 1 from open where alarms) as alarms,
          (select to_jsonb(array_agg(distinct f.tool)) from feedback_alarms f join open o on o.id = f.project_id and o.alarms where f.org_id = ${tx.orgId}) as tools,
          (select to_jsonb(array_agg(distinct t.kind)) from tracker_projects t join open o on o.id = t.project_id where t.org_id = ${tx.orgId} and t.state = 'active') as trackers`
    : [{ projects: false, alarms: false, tools: null, trackers: null }]
  const mayRepositories = memberAllows(who, 'repo.list')
  const hosts = mayRepositories
    ? await tx.named('cowork.trigger_hosts')<{ provider: string; server: string | null }>`
        select distinct r.provider, c.host as server from repositories r join git_installations g on g.org_id = r.org_id and g.id = r.installation_id and g.removed_at is null and g.suspended_at is null
          left join git_token_credentials c on c.org_id = r.org_id and c.installation_id = r.installation_id
        where r.org_id = ${tx.orgId} and r.removed_at is null and r.provider <> 'import'`
    : []
  const places = [...new Set(hosts.map((h) => placeOf(h.provider, h.server)).filter((place) => place !== null))]
  const makesProjects = mayCreateProjects(who)
  const chats = await chatsFor(tx, access)
  const watches = (await countWatches(tx, access.userId)) > 0
  const systems = {
    code: [...new Set(hosts.flatMap((h) => systemOfHost(h.provider) ?? []))],
    tickets: [...new Set((there!.trackers ?? []).flatMap((kind): TriggerSystem[] => (kind in SYSTEM_OF_TRACKER ? [SYSTEM_OF_TRACKER[kind as TrackerConnectionKind]] : [])))],
    alarms: (there!.tools ?? []).flatMap((tool) => TRIGGER_CATALOGUE.alarm.systems.find((system) => system === tool) ?? []),
  }
  const triggers = TASK_TRIGGER_TYPES.flatMap((type) => {
    const { group, systems: having } = TRIGGER_CATALOGUE[type]
    if (type === 'chat_message' || type === 'chat_marked') return chats === null ? [] : [chatOffer(type, chats, memberAllows(who, 'knowledge.connect'))]
    // the watch is made on the page of the number, by whoever may ask for it
    if (type === 'number_watched') return access.numbersOn() && memberAllows(who, 'data.ask') ? [{ type, state: watches ? ('ready' as const) : ('connect' as const), connected: [] }] : []
    if ((group !== 'code' && !specsOn) || !access.isOn(type)) return []
    // a host that has no such event is not connected for it
    const code = having.filter((system) => systems.code.includes(system) && places.some((place) => place.startsWith(system) && hasEvent(place, type)))
    const connected = group === 'code' ? code : group === 'tickets' ? systems.tickets : group === 'alarms' ? systems.alarms : []
    const isReady = group === 'code' ? connected.length > 0 : group === 'tickets' ? connected.length > 0 : group === 'alarms' ? there!.alarms : there!.projects
    const mayConnect = group === 'code' ? mayManageGit(who) : there!.projects || makesProjects
    return [{ type, state: isReady ? ('ready' as const) : mayConnect ? ('connect' as const) : ('ask' as const), connected }]
  })
  return { triggers, left: TASK_TRIGGER_TYPES.length - triggers.length, places }
}

interface Chat {
  system: TriggerSystem
  /** The person has an account of theirs in it. */
  isLinked: boolean
  hasMarks: boolean
}
/** The chat programs that work; null: they are switched off. */
async function chatsFor(tx: OrgTx, access: Access): Promise<Chat[] | null> {
  const programs = await access.chatPrograms()
  if (programs === null) return null
  const linked = new Set((await access.chatAccounts()).map((one) => one.programId))
  return programs.flatMap(({ program, kind }) => {
    const system = systemOfChat(program.kind)
    return system && kind?.listens ? [{ system, isLinked: linked.has(program.id), hasMarks: kind.listens.hasMarks }] : []
  })
}
function chatOffer(type: 'chat_message' | 'chat_marked', chats: readonly Chat[], mayConnect: boolean): TaskTriggerOffers['triggers'][number] {
  const able = chats.filter((one) => type === 'chat_message' || one.hasMarks)
  const state = able.some((one) => one.isLinked) ? ('ready' as const) : able.length > 0 ? ('link' as const) : mayConnect ? ('connect' as const) : ('ask' as const)
  return { type, state, connected: [...new Set(able.map((one) => one.system))] }
}

const named = (name: string, more: string | null = null, system: TriggerSystem | null = null): TaskTriggerChoice => ({ value: name.slice(0, 300), name: name.slice(0, 300), more, system })
const NEEDS_PROJECT: ReadonlySet<TaskTriggerChoiceOf> = new Set(['specs', 'phases', 'labels', 'themes', 'severities', 'services', 'environments'])
const NEEDS_TRACKER: ReadonlySet<TaskTriggerChoiceOf> = new Set(['ticket_labels', 'ticket_statuses', 'ticket_types', 'ticket_people'])

export async function choicesFor(tx: OrgTx, access: Access, { of, in: at, q, system }: { of: Exclude<TaskTriggerChoiceOf, 'chat_rooms' | 'chat_rooms_marks'>; in?: string | undefined; q?: string | undefined; system?: TriggerSystem | undefined }): Promise<TaskTriggerChoices> {
  const who = await personOf(access)
  const limit = L.choices + 1
  const answer = (rows: readonly TaskTriggerChoice[]): TaskTriggerChoices => ({ choices: rows.slice(0, L.choices), more: rows.length > L.choices })
  const pattern = like(q)
  if (of === 'repositories') {
    if (!memberAllows(who, 'repo.list')) return answer([])
    const rows = await listRepositories(tx, { limit: L.choices, readable: await access.readable(), ...(q ? { query: q } : {}), ...(system ? { provider: system } : {}) })
    const servers = new Map((await tx.named('cowork.trigger_servers')<{ id: string; host: string }>`select installation_id as id, host from git_token_credentials where org_id = ${tx.orgId}`).map((c) => [c.id, c.host]))
    return answer(
      rows.flatMap((r) => {
        const place = placeOf(r.provider, servers.get(r.installationId) ?? null)
        return place ? [{ value: r.id, name: r.fullName.slice(0, 300), more: r.defaultBranch, system: systemOfHost(r.provider), place }] : []
      }),
    )
  }
  if (of === 'watched_numbers') {
    const all = access.numbersOn() ? await watchesOf(tx, access.userId, { limit: NUMBER_WATCH_LIMITS.ofPerson }) : []
    const offers = all.length === 0 ? null : await access.numbers()
    const named = all.flatMap((watch): TaskTriggerChoice[] => {
      const offer = offers?.get(watch.numberId)
      return offer && (!q || offer.title.toLowerCase().includes(q.toLowerCase())) ? [{ value: watch.id, name: offer.title.slice(0, 300), more: ruleInWords(watch), system: null }] : []
    })
    return answer(named)
  }
  if (await access.specsOff()) return answer([])
  if (of === 'projects' || of === 'alarms') {
    return answer(
      await tx.named('cowork.trigger_projects')<TaskTriggerChoice>`
        select p.id as value, left(p.name, 300) as name, p.key as more, null as system from spec_projects p ${memberOf(tx, access.userId)}
        where ${openTo(tx, who)} and ${of === 'alarms' ? takesAlarms(tx) : tx.fragment`true`} and (${pattern}::text is null or p.name ilike ${pattern}::text or p.key ilike ${pattern}::text)
        order by p.updated_at desc, p.id limit ${limit}`,
    )
  }
  if (of === 'trackers') {
    const rows = await tx.named('cowork.trigger_trackers')<{ value: string; name: string; more: string; kind: TrackerConnectionKind }>`
      select t.id as value, left(t.name, 300) as name, left(p.name, 300) as more, t.kind from tracker_projects t join spec_projects p on p.org_id = t.org_id and p.id = t.project_id ${memberOf(tx, access.userId)}
      where t.org_id = ${tx.orgId} and t.state = 'active' and ${openTo(tx, who)} and (${pattern}::text is null or t.name ilike ${pattern}::text or t.key ilike ${pattern}::text or p.name ilike ${pattern}::text)
      order by p.updated_at desc, t.created_at, t.id limit ${limit}`
    return answer(rows.map(({ kind, ...r }) => ({ ...r, system: SYSTEM_OF_TRACKER[kind] })))
  }
  if (!at) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.in', message: 'is needed: the project or the tracker in which to look' }] })
  const tracker = NEEDS_TRACKER.has(of) ? await access.tracker(at) : null
  const projectId = NEEDS_PROJECT.has(of) ? at : tracker && tracker.state !== 'removing' ? tracker.projectId : null
  if (!projectId || typeof (await access.project(projectId)) === 'string') throw new ApiError('not_found')
  const texts = async (rows: Promise<ReadonlyArray<{ name: string }>>) => answer((await rows).map((r) => named(r.name)))
  switch (of) {
    case 'specs':
      return answer(
        await tx.named('cowork.trigger_specs')<TaskTriggerChoice>`
          select id as value, left(title, 300) as name, null as more, null as system from specs
          where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null and (${pattern}::text is null or title ilike ${pattern}::text) order by updated_at desc, id limit ${limit}`,
      )
    case 'phases':
      return answer(
        await tx.named('cowork.trigger_phases')<TaskTriggerChoice>`
          select id as value, name, null as more, null as system from spec_project_phases
          where org_id = ${tx.orgId} and project_id = ${projectId} and (${pattern}::text is null or name ilike ${pattern}::text) order by position, id limit ${limit}`,
      )
    case 'themes':
      return answer(
        await tx.named('cowork.trigger_themes')<TaskTriggerChoice>`
          select id as value, title as name, null as more, null as system from feedback_themes
          where org_id = ${tx.orgId} and project_id = ${projectId} and status <> 'archived' and (${pattern}::text is null or title ilike ${pattern}::text) order by updated_at desc, id limit ${limit}`,
      )
    case 'labels':
      return texts(
        tx.named('cowork.trigger_labels')<{ name: string }>`
          select name from work_item_labels where org_id = ${tx.orgId} and project_id = ${projectId} and (${pattern}::text is null or name ilike ${pattern}::text) order by lower(name), id limit ${limit}`,
      )
    case 'severities':
    case 'services':
    case 'environments': {
      const column = of === 'severities' ? tx.fragment`a.severity` : of === 'services' ? tx.fragment`a.service` : tx.fragment`a.environment`
      return texts(
        tx.named('cowork.trigger_alarm_words')<{ name: string }>`
          select ${column} as name from feedback_alarms a where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and ${column} <> '' and (${pattern}::text is null or ${column} ilike ${pattern}::text)
          group by 1 order by count(*) desc, 1 limit ${limit}`,
      )
    }
    case 'ticket_statuses':
    case 'ticket_types': {
      const words = [...new Set(((of === 'ticket_types' ? tracker!.shape.types : tracker!.shape.statuses) ?? []).map((one) => one.name))]
      return answer(words.filter((name) => !q || name.toLowerCase().includes(q.toLowerCase())).slice(0, limit).map((name) => named(name)))
    }
    case 'ticket_labels':
      return texts(
        tx.named('cowork.trigger_ticket_labels')<{ name: string }>`
          select l.name from (select facts->'labels' as labels from tracker_items where org_id = ${tx.orgId} and tracker_id = ${at} and state = 'here' order by changed_on desc limit ${TICKETS_LOOKED_AT}) t
            cross join lateral jsonb_array_elements_text(case when jsonb_typeof(t.labels) = 'array' then t.labels else '[]'::jsonb end) as l (name)
          where ${pattern}::text is null or l.name ilike ${pattern}::text group by l.name order by count(*) desc, l.name limit ${limit}`,
      )
    case 'ticket_people':
      return texts(
        tx.named('cowork.trigger_ticket_people')<{ name: string }>`
          select t.name from (select facts->>'assignee' as name from tracker_items where org_id = ${tx.orgId} and tracker_id = ${at} and state = 'here' order by changed_on desc limit ${TICKETS_LOOKED_AT}) t
          where t.name <> '' and (${pattern}::text is null or t.name ilike ${pattern}::text) group by t.name order by count(*) desc, t.name limit ${limit}`,
      )
  }
}

