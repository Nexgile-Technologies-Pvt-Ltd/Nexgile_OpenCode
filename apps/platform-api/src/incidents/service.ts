/**
 * Setting up an agent that looks into alarms (AUT-6). Its threads work with the rights of the person who saved it last, so everything that it may read is looked at with their rights: the
 * projects whose alarms it hears, the repositories, the workspace. Only switching it off asks for nothing.
 */
import type { OrgTx } from '@nexgile/db'
import { type AddIncidentAgentBody, type ChangeIncidentAgentBody, INCIDENT_LIMITS, type IncidentAgent, type IncidentAgentChoices, type IncidentProblem } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { Standing } from '../authz/own-roles.ts'
import { placeInRoom } from '../cowork/chat/kinds.ts'
import { runnableWorkspaces } from '../handoff/workspaces.ts'
import { ApiError } from '../http/errors.ts'
import type { OpenRepositories } from '../security/findings/access.ts'
import { byWhom } from '../security/findings/take.ts'
import type { FindingActor } from '../security/findings/types.ts'
import { readCommandProblem } from './access.ts'
import type { IncidentsEnv } from './env.ts'
import { encryptedAddress, lookedToday, readAgent, readAgents, textArray, uuidArray, type AgentRow } from './store.ts'
import { placeName } from './tell.ts'
import { viewable } from './view.ts'
import { webhookAddress } from './webhook.ts'

const L = INCIDENT_LIMITS
export interface Setter {
  actor: FindingActor & { userId: string }
  standing: Standing
}
export interface SetUpEnv extends IncidentsEnv {
  /** Which of these repositories somebody may open. */
  openFor: (orgId: string, userId: string | null, ids: readonly string[]) => Promise<OpenRepositories>
  /** Makes the workspace of a new agent, in the transaction that saves it. */
  createWorkspace: (tx: OrgTx, setter: Setter, name: string, repositoryIds: readonly string[], timeZone: string) => Promise<string>
  /** After the commit: its runner starts now. */
  kick: (orgId: string, workspaceId: string) => void
}

const wrong = (path: string, message: string): ApiError => new ApiError('validation_failed', undefined, { details: [{ path: `body.${path}`, message }] })
const refused = (reason: string, message: string, more: Record<string, unknown> = {}): ApiError => new ApiError('conflict', message, { details: { reason, ...more } })
const isTimeZone = (name: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: name })
    return true
  } catch {
    return false
  }
}
const unique = (list: readonly string[]): string[] => [...new Map(list.map((one) => [one.toLowerCase(), one])).values()]

type Body = z.output<typeof AddIncidentAgentBody>
/** What an agent is to be, whether it is new or changed. `address`: a new one for the webhook. */
interface Wanted extends Omit<Body, 'tell' | 'workspaceId'> {
  isOn: boolean
  workspaceId: string | null
  tell: { to: 'nobody' } | { to: 'webhook'; address: URL | null; host: string } | { to: 'channel'; roomId: string }
}

/** `before`: what stands there already may stay, also when it could not be chosen any more, as long as it lets nobody read more. */
async function look(tx: OrgTx, env: SetUpEnv, wanted: Wanted, setter: Setter, open: OpenRepositories, before: AgentRow | null): Promise<void> {
  if (!isTimeZone(wanted.timeZone)) throw wrong('timeZone', 'is not a time zone, such as Europe/Berlin')
  for (const [n, command] of wanted.readCommands.entries()) {
    const problem = readCommandProblem(command)
    if (problem) throw wrong(`readCommands.${n}`, problem)
  }
  const projects = await tx.named('incidents.set_up_projects')<{ id: string }>`select p.id from ${viewable(tx, { userId: setter.actor.userId, standing: setter.standing })} and p.id = any(${uuidArray(wanted.projectIds)}::uuid[])`
  const seen = new Set(projects.map(({ id }) => id))
  const strange = wanted.projectIds.findIndex((id) => !seen.has(id) && !before?.projectIds.includes(id))
  if (strange >= 0) throw wrong(`projectIds.${strange}`, 'is not a project that you may read')

  const repositories = await tx.named('incidents.set_up_repositories')<{ id: string; isImport: boolean }>`
    select id, provider = 'import' as "isImport" from repositories where org_id = ${tx.orgId} and removed_at is null and id = any(${uuidArray(wanted.repositoryIds)}::uuid[])`
  const there = new Set(repositories.filter(({ id, isImport }) => !isImport && (open.ids === null || open.ids.includes(id))).map(({ id }) => id))
  const missing = wanted.repositoryIds.findIndex((id) => !there.has(id))
  if (missing >= 0) throw wrong(`repositoryIds.${missing}`, 'is not a repository that is open to you')

  if (wanted.workspaceId) {
    const [workspace] = await runnableWorkspaces(tx, setter.actor.userId, wanted.repositoryIds, wanted.workspaceId)
    if (!workspace) throw wrong('workspaceId', 'is not a workspace with these repositories that you may work in')
    if (workspace.repositories.length < wanted.repositoryIds.length) throw wrong('workspaceId', 'does not hold all of these repositories')
  }
  const added = wanted.secrets.filter((name) => !before?.secrets.includes(name))
  if (added.length > 0) {
    const names = new Set(await secretNames(tx, wanted.workspaceId ? [wanted.workspaceId] : []))
    const unknown = added.find((name) => !names.has(name))
    if (unknown) throw wrong(`secrets.${wanted.secrets.indexOf(unknown)}`, 'is not the name of a secret that this workspace gets')
  }
  if (wanted.tell.to === 'channel' && wanted.tell.roomId !== before?.roomId) {
    if (!(await channels(tx, env)).some(({ id }) => wanted.tell.to === 'channel' && id === wanted.tell.roomId)) throw wrong('tell.roomId', 'is not a channel that the chat program is in')
  }
}
async function secretNames(tx: OrgTx, workspaceIds: readonly string[]): Promise<string[]> {
  const rows = await tx.named('incidents.secret_names')<{ name: string }>`
    select distinct name from secrets where org_id = ${tx.orgId} and kind = 'env' and (scope = 'org' and share_with_workspaces or workspace_id = any(${uuidArray(workspaceIds)}::uuid[])) order by name limit 500`
  return rows.map(({ name }) => name)
}
async function channels(tx: OrgTx, env: Pick<IncidentsEnv, 'chatOn'>): Promise<IncidentAgentChoices['channels']> {
  if (!env.chatOn(tx.orgId)) return []
  const rows = await tx.named('incidents.channels')<{ id: string; name: string; program: string; kind: string; outsideId: string; isPrivate: boolean }>`
    select r.id, coalesce(r.name, r.outside_id) as name, p.name as program, p.kind, r.outside_id as "outsideId", r.is_private as "isPrivate" from cowork_chat_rooms r join cowork_chat_programs p on p.org_id = r.org_id and p.id = r.program_id
    where r.org_id = ${tx.orgId} and r.is_there and not r.is_archived order by lower(coalesce(r.name, r.outside_id)), r.id limit 500`
  return rows.filter(({ kind, ...room }) => placeInRoom(kind, room) !== null).map(({ id, name, program }) => ({ id, name: `#${name.replace(/^#/, '')}`, program }))
}

const toTell = (tell: Body['tell'] | undefined, before: AgentRow | null): Wanted['tell'] => {
  if (tell === undefined) {
    if (before?.tell === 'webhook') return { to: 'webhook', address: null, host: before.tellHost! }
    // the channel is gone
    return before?.tell === 'channel' && before.roomId ? { to: 'channel', roomId: before.roomId } : { to: 'nobody' }
  }
  if (tell.to !== 'webhook') return tell
  const address = webhookAddress(tell.address)
  if (!address) throw wrong('tell.address', 'must be the whole address of a webhook, beginning with https://')
  return { to: 'webhook', address, host: address.hostname }
}
const tidy = (wanted: Wanted): Wanted => ({
  ...wanted, projectIds: [...new Set(wanted.projectIds.map((id) => id.toLowerCase()))], repositoryIds: [...new Set(wanted.repositoryIds.map((id) => id.toLowerCase()))], tools: [...new Set(wanted.tools)], severities: unique(wanted.severities),
  services: unique(wanted.services), environments: unique(wanted.environments), sources: [...new Set(wanted.sources)], readCommands: [...new Set(wanted.readCommands)], secrets: [...new Set(wanted.secrets)], note: wanted.note || null,
})

async function hold(tx: OrgTx, name: string, id: string | null): Promise<void> {
  await tx.named('incidents.agents_hold')`select pg_advisory_xact_lock(hashtextextended(${`incident_agents:${tx.orgId}`}, 0))`
  const [there] = await tx.named('incidents.agents_there')<{ n: number; sameName: boolean }>`
    select count(*)::int as n, coalesce(bool_or(lower(name) = lower(${name}) and id is distinct from ${id}::uuid), false) as "sameName" from incident_agents where org_id = ${tx.orgId}`
  if (id === null && there!.n >= L.agents) throw new ApiError('limit_reached', `An organisation has at most ${L.agents} agents for alarms.`, { details: { limit: 'incident_agents', max: L.agents } })
  if (there!.sameName) throw refused('name_taken', 'There is one with this name already.')
}
const detailsOf = (wanted: Wanted, workspaceId: string) => ({
  calledAs: wanted.name, isOn: wanted.isOn, projectIds: wanted.projectIds, repositoryIds: wanted.repositoryIds, workspaceId, sources: wanted.sources, readCommands: wanted.readCommands, mayRead: wanted.secrets, reportsTo: wanted.tell.to,
  mayRepair: wanted.mayRepair, budgetUsd: wanted.budgetUsd, perDay: wanted.perDay,
})

async function save(tx: OrgTx, env: SetUpEnv, id: string, wanted: Wanted, setter: Setter, before: AgentRow | null): Promise<string> {
  const now = new Date(env.now())
  const isNew = before === null
  const workspaceId = wanted.workspaceId ?? (await env.createWorkspace(tx, setter, wanted.name, wanted.repositoryIds, wanted.timeZone))
  const { tell } = wanted
  const address = tell.to !== 'webhook' ? tx.fragment`null` : tell.address ? tx.fragment`${await encryptedAddress(tx, env.encrypt, id, tell.address.href)}` : tx.fragment`tell_address`
  const [host, roomId] = [tell.to === 'webhook' ? tell.host : null, tell.to === 'channel' ? tell.roomId : null]
  const [projects, repositories, tools] = [uuidArray(wanted.projectIds), uuidArray(wanted.repositoryIds), textArray(wanted.tools)]
  const texts = { severities: textArray(wanted.severities), services: textArray(wanted.services), environments: textArray(wanted.environments), sources: textArray(wanted.sources), readCommands: textArray(wanted.readCommands), secrets: textArray(wanted.secrets) }
  if (isNew) {
    await tx.named('incidents.agent_insert')`
      insert into incident_agents (org_id, id, name, is_on, on_since, project_ids, tools, severities, services, environments, workspace_id, repository_ids, sources, read_commands, secrets, note, tell, tell_address, tell_host, room_id,
        may_repair, budget_usd, per_day, time_zone, acts_for, created_by, created_at, changed_at)
      values (${tx.orgId}, ${id}, ${wanted.name}, ${wanted.isOn}, ${now}, ${projects}::uuid[], ${tools}::text[], ${texts.severities}::text[], ${texts.services}::text[], ${texts.environments}::text[], ${workspaceId}, ${repositories}::uuid[],
        ${texts.sources}::text[], ${texts.readCommands}::text[], ${texts.secrets}::text[], ${wanted.note}, ${tell.to}, ${address}, ${host}, ${roomId}, ${wanted.mayRepair}, ${wanted.budgetUsd}, ${wanted.perDay}, ${wanted.timeZone},
        ${setter.actor.userId}, ${setter.actor.userId}, ${now}, ${now})`
  } else {
    await tx.named('incidents.agent_update')`
      update incident_agents set name = ${wanted.name}, is_on = ${wanted.isOn}, on_since = case when ${wanted.isOn} and not is_on then ${now} else on_since end, project_ids = ${projects}::uuid[], tools = ${tools}::text[],
        severities = ${texts.severities}::text[], services = ${texts.services}::text[], environments = ${texts.environments}::text[], workspace_id = ${workspaceId}, repository_ids = ${repositories}::uuid[], sources = ${texts.sources}::text[],
        read_commands = ${texts.readCommands}::text[], secrets = ${texts.secrets}::text[], note = ${wanted.note}, tell = ${tell.to}, tell_address = ${address}, tell_host = ${host}, room_id = ${roomId}, may_repair = ${wanted.mayRepair},
        budget_usd = ${wanted.budgetUsd}, per_day = ${wanted.perDay}, time_zone = ${wanted.timeZone}, acts_for = ${setter.actor.userId}, problem = null, problem_at = null, version = version + 1, changed_at = ${now}
      where org_id = ${tx.orgId} and id = ${id}`
  }
  await env.audit.record({ action: isNew ? 'incident.agent_added' : 'incident.agent_changed', orgId: tx.orgId, target: { type: 'incident_agent', id }, outcome: 'success', details: detailsOf(wanted, workspaceId), ...byWhom(setter.actor) }, tx)
  return workspaceId
}

export async function addAgent(env: SetUpEnv, orgId: string, setter: Setter, body: Body): Promise<string> {
  const id = Bun.randomUUIDv7()
  const wanted = tidy({ ...body, isOn: true, tell: toTell(body.tell, null) })
  const open = await env.openFor(orgId, setter.actor.userId, wanted.repositoryIds)
  const workspaceId = await env.db.withOrg(
    orgId,
    async (tx) => {
      await hold(tx, wanted.name, null)
      await look(tx, env, wanted, setter, open, null)
      return save(tx, env, id, wanted, setter, null)
    },
    { userId: setter.actor.userId, name: 'incidents.agent_add' },
  )
  if (!wanted.workspaceId) env.kick(orgId, workspaceId)
  return id
}

export async function changeAgent(env: SetUpEnv, orgId: string, setter: Setter, id: string, body: z.output<typeof ChangeIncidentAgentBody>): Promise<void> {
  const { version, tell, workspaceId, isOn, projectIds, ...rest } = body
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, work, { userId: setter.actor.userId, name })
  const stale = () => refused('changed', 'Somebody else changed this agent. Look at it again.')
  const was = await inOrg('incidents.agent_get', (tx) => readAgent(tx, id))
  if (!was) throw new ApiError('not_found')
  if (was.version !== version) throw stale()
  const onlyOff = isOn === false && Object.keys(body).every((key) => key === 'version' || key === 'isOn')
  const open = onlyOff ? null : await env.openFor(orgId, setter.actor.userId, rest.repositoryIds ?? was.repositoryIds)
  const made = await inOrg('incidents.agent_change', async (tx) => {
    const name = rest.name ?? was.name
    await hold(tx, name, id)
    const now = await readAgent(tx, id, { lock: true })
    if (!now) throw new ApiError('not_found')
    if (now.version !== version) throw stale()
    if (onlyOff) {
      if (!now.isOn) return null
      await tx.named('incidents.agent_off')`update incident_agents set is_on = false, version = version + 1, changed_at = ${new Date(env.now())} where org_id = ${tx.orgId} and id = ${id}`
      await env.audit.record({ action: 'incident.agent_changed', orgId, target: { type: 'incident_agent', id }, outcome: 'success', details: { calledAs: now.name, isOn: false }, ...byWhom(setter.actor) }, tx)
      return null
    }
    // projects of it that the person does not see are not in what they sent, and stay
    const seen = projectIds ? new Set((await tx.named('incidents.agent_projects_seen')<{ id: string }>`select p.id from ${viewable(tx, { userId: setter.actor.userId, standing: setter.standing })}`).map((p) => p.id)) : null
    const given = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined)) as Partial<Omit<Wanted, 'tell'>>
    const { tools, severities, services, environments, repositoryIds, sources, readCommands, secrets, note, mayRepair, budgetUsd, perDay, timeZone } = now
    const wanted = tidy({
      name: now.name, tools, severities, services, environments, repositoryIds, sources, readCommands, secrets, note, mayRepair, budgetUsd, perDay, timeZone, ...given,
      isOn: isOn ?? now.isOn, workspaceId: workspaceId === undefined ? now.workspaceId : workspaceId, tell: toTell(tell, now), projectIds: projectIds ? [...projectIds, ...now.projectIds.filter((one) => !seen!.has(one))] : now.projectIds,
    })
    if (wanted.projectIds.length > L.projects) throw wrong('projectIds', `may be at most ${L.projects}, with those of this agent that you do not see`)
    await look(tx, env, wanted, setter, open!, now)
    const used = await save(tx, env, id, wanted, setter, now)
    return wanted.workspaceId ? null : used
  })
  if (made) env.kick(orgId, made)
}

export async function removeAgent(env: SetUpEnv, orgId: string, setter: Setter, id: string): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const [gone] = await tx.named('incidents.agent_delete')<{ name: string }>`delete from incident_agents where org_id = ${orgId} and id = ${id} returning name`
      if (!gone) throw new ApiError('not_found')
      await env.audit.record({ action: 'incident.agent_removed', orgId, target: { type: 'incident_agent', id }, outcome: 'success', details: { calledAs: gone.name }, ...byWhom(setter.actor) }, tx)
    },
    { userId: setter.actor.userId, name: 'incidents.agent_remove' },
  )
}

// ── as people see them ──────────────────────────────────────────────────────

export interface AgentsReader {
  userId: string | null
  standing: Standing
  open: OpenRepositories
  mayManage: boolean
}
export async function shownAgents(tx: OrgTx, env: Pick<IncidentsEnv, 'now' | 'chatOn'>, reader: AgentsReader, id?: string): Promise<IncidentAgent[]> {
  const rows = id ? [await readAgent(tx, id)].filter((one) => one !== null) : await readAgents(tx)
  if (rows.length === 0) return []
  const projects = new Map((await tx.named('incidents.agents_projects')<{ id: string; key: string; name: string }>`
    select p.id, p.key, p.name from ${viewable(tx, reader)} and p.id = any(${uuidArray([...new Set(rows.flatMap((row) => row.projectIds))])}::uuid[])`).map((p) => [p.id, p]))
  const repositories = new Map((await tx.named('incidents.agents_repositories')<{ id: string; name: string }>`
    select id, full_name as name from repositories where org_id = ${tx.orgId} and removed_at is null and id = any(${uuidArray([...new Set(rows.flatMap((row) => row.repositoryIds))])}::uuid[])`).map((r) => [r.id, r]))
  const workspaces = new Map((await tx.named('incidents.agents_workspaces')<{ id: string; name: string }>`
    select id, name from workspaces where org_id = ${tx.orgId} and id = any(${uuidArray(rows.flatMap((row) => row.workspaceId ?? []))}::uuid[])`).map((w) => [w.id, w]))
  const today = await lookedToday(tx, new Date(env.now()))
  const shown: IncidentAgent[] = []
  for (const row of rows) {
    const mine = row.projectIds.flatMap((one) => projects.get(one) ?? [])
    shown.push({
      id: row.id, version: row.version, name: row.name, isOn: row.isOn, projects: mine, otherProjects: row.projectIds.length - mine.length, tools: row.tools, severities: row.severities, services: row.services, environments: row.environments,
      workspace: row.workspaceId ? (workspaces.get(row.workspaceId) ?? null) : null,
      repositories: row.repositoryIds.flatMap((one) => (reader.open.ids === null || reader.open.ids.includes(one) ? (repositories.get(one) ?? []) : [])),
      sources: row.sources, readCommands: reader.mayManage ? row.readCommands : [], secrets: reader.mayManage ? row.secrets : [], note: reader.mayManage ? row.note : null, tell: row.tell, tells: await placeName(tx, row), roomId: row.roomId,
      mayRepair: row.mayRepair, budgetUsd: row.budgetUsd, perDay: row.perDay, timeZone: row.timeZone, actsFor: row.actsFor ? { userId: row.actsFor, displayName: row.actsForName } : null, problem: row.problem as IncidentProblem | null,
      problemAt: row.problemAt?.toISOString() ?? null, today: today.get(row.id) ?? 0, mayManage: reader.mayManage,
    })
  }
  return shown
}

/** Repositories that somebody could choose: whether they may open them is asked before `choices`. */
export const repositoriesToChoose = async (tx: OrgTx): Promise<Array<{ id: string; name: string }>> =>
  tx.named('incidents.repositories_to_choose')<{ id: string; name: string }>`select id, full_name as name from repositories where org_id = ${tx.orgId} and removed_at is null and provider <> 'import' order by lower(full_name), id limit 1000`

export async function choices(tx: OrgTx, env: Pick<IncidentsEnv, 'chatOn' | 'mostUsd' | 'now'>, reader: AgentsReader & { userId: string }, repositories: ReadonlyArray<{ id: string; name: string }>): Promise<IncidentAgentChoices> {
  const projects = await tx.named('incidents.projects_to_choose')<{ id: string; key: string; name: string; hasAddress: boolean }>`
    select v.id, v.key, v.name, exists (select 1 from feedback_alarm_addresses a where a.org_id = ${tx.orgId} and a.project_id = v.id and a.enabled) as "hasAddress" from (select p.id, p.key, p.name, p.archived_at from ${viewable(tx, reader)}) v
    where v.archived_at is null order by lower(v.name), v.id limit 500`
  const open = repositories.filter(({ id }) => reader.open.ids === null || reader.open.ids.includes(id))
  const workspaces = await runnableWorkspaces(tx, reader.userId, open.map(({ id }) => id))
  const words = await tx.named('incidents.words_to_choose')<{ kind: 'severity' | 'service' | 'environment'; word: string }>`
    select kind, word from (
      select kind, word, row_number() over (partition by kind order by count(*) desc, word) as n from feedback_alarms a cross join lateral (values ('severity', a.severity), ('service', a.service), ('environment', a.environment)) as w(kind, word)
      where a.org_id = ${tx.orgId} and a.created_at > ${new Date(env.now() - 90 * 86_400_000)} and w.word is not null and char_length(w.word) <= ${L.word} and a.project_id = any(${uuidArray(projects.map(({ id }) => id))}::uuid[]) group by kind, word) x where n <= 50 order by word`
  const of = (kind: string) => words.filter((one) => one.kind === kind).map(({ word }) => word)
  return {
    projects: [...projects], repositories: open, workspaces: workspaces.map(({ id, name, repositories: held }) => ({ id, name, repositoryIds: held })), channels: await channels(tx, env),
    secrets: (await secretNames(tx, workspaces.map(({ id }) => id))).filter((name) => /^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(name)), severities: of('severity'), services: of('service'), environments: of('environment'), mostUsd: await env.mostUsd(tx),
  }
}
