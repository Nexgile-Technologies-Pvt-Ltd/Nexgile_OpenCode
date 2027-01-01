/**
 * AUT-2: what a trigger may hear. It hears for the person who made it: whoever may not open a project of Specs is told nothing of it by a task
 * either. It is asked when a trigger is made, again at every event, and for its line on the page. The same answer has its name there, and null for a
 * person who may not open what it listens to.
 *
 * What a project tells has its own rights: its documents and items are for whoever may open the project; its tests, its feedback and its alarms
 * for whoever may read those; and a role on a part of a project, or a guest's, hears nothing of it (SGN-7, SGN-2). Of an event itself a file of
 * Knowledge or a document that is closed to the person stays closed, because it is read in a transaction of theirs (`specs.ts`).
 *
 * A channel of a chat program is heard for whoever has connected their account there, reads the channel there too, and may start something in it by
 * the channel's own settings (DOR-4). Whether they read it is asked of the chat program (`chat-rooms.ts`); here stands what it said last.
 *
 * A watched number of the company map is heard only by whoever watches it (USE-6).
 */
import type { OrgTx } from '@nexgile/db'
import { isRepositoryTrigger, type GitPlace, type RepositoryEventType, type TaskTrigger, type TaskTriggerOf, type TaskTriggerProblem, type TaskTriggerSource, type TaskTriggerType, type TrackerConnectionKind, type TriggerSystem } from '@nexgile/platform-client'
import { type Hearing, hearingOf, numbersOf } from '../../company-map/watched-numbers/hearing.ts'
import { watchById, type WatchRow } from '../../company-map/watched-numbers/store.ts'
import { switchesOf } from '../../data-connections/env.ts'
import { standingIn } from '../../authz/own-roles.ts'
import { memberAllows, type Standing } from '../../authz/policy.ts'
import type { FlagKey } from '../../flags/registry.ts'
import { feedbackActionsOf } from '../../feedback/authz.ts'
import { BITBUCKET_CLOUD_HOST, productOf } from '../../modules/git/bitbucket/place.ts'
import { getRepository, type RepositoryRow } from '../../modules/git/github/store.ts'
import type { ReadLimit } from '../../modules/repository-rights/service.ts'
import { effectiveAccess, findLiveProject, type SpecsRole } from '../../specs/authz.ts'
import { testsActionsOf } from '../../testing/authz.ts'
import { findTracker, type TrackerRow } from '../../trackers/store.ts'
import { offBy } from '../access.ts'
import type { ChatProgramKind } from '../chat/kinds.ts'
import { accountsOf, isHeardIn, listPrograms, type OwnAccount, type ProgramRow, readProgram, readRoom, type RoomRow } from '../chat/store.ts'
import type { TaskStartsEnv } from '../task-starts/env.ts'

type ProjectType = Exclude<TaskTriggerType, 'code_push' | 'ticket_labeled' | 'ticket_assigned' | 'ticket_status' | 'chat_message' | 'chat_marked' | 'number_watched' | RepositoryEventType>
/** The switch of a part of Specs that a trigger hears from, besides the switches of Specs in Cowork (`offBy`). */
const SWITCH: Partial<Record<TaskTriggerType, FlagKey>> = {
  alarm: 'specs.feedback_alarms',
  ticket_labeled: 'specs.trackers',
  ticket_assigned: 'specs.trackers',
  ticket_status: 'specs.trackers',
  knowledge_file_added: 'specs.knowledge',
  knowledge_file_changed: 'specs.knowledge',
  test_case_created: 'specs.tests',
  test_case_edited: 'specs.tests',
  test_run_completed: 'specs.tests',
  bug_reported: 'specs.tests',
  release_frozen: 'specs.releases',
}
const OF_TESTS: ReadonlySet<TaskTriggerType> = new Set<ProjectType>(['test_case_created', 'test_case_edited', 'test_run_completed', 'bug_reported'])
const OF_FEEDBACK: ReadonlySet<TaskTriggerType> = new Set<ProjectType>(['feedback_created', 'alarm'])

export const SYSTEM_OF_TRACKER: Readonly<Record<TrackerConnectionKind, TriggerSystem>> = {
  jira_cloud: 'jira', jira_datacenter: 'jira', azure_devops: 'azure_boards', github_issues: 'github', gitlab_issues: 'gitlab', linear: 'linear',
}
const HOSTS = ['github', 'gitlab', 'azure_devops', 'bitbucket'] as const
export const systemOfHost = (provider: string): TriggerSystem | null => HOSTS.find((host) => host === provider) ?? null
/** AUT-3: where a repository lies. `server`: that of its connection, which tells the two products of Bitbucket apart. */
export function placeOf(provider: string, server: string | null): GitPlace | null {
  const system = systemOfHost(provider)
  return system === 'bitbucket' ? (productOf(server ?? BITBUCKET_CLOUD_HOST) === 'cloud' ? 'bitbucket_cloud' : 'bitbucket_server') : (system as Exclude<GitPlace, 'bitbucket_cloud' | 'bitbucket_server'> | null)
}

export const systemOfChat = (kind: string): TriggerSystem | null => (['slack', 'teams'] as const).find((one) => one === kind) ?? null
/** A channel, with its program. */
export interface ChatPlace {
  room: RoomRow
  program: ProgramRow
  kind: ChatProgramKind | undefined
}
/** Whether somebody reads a channel there, as far as anybody asked. */
export const readsThere = ({ room, kind }: Pick<ChatPlace, 'kind'> & { room: Pick<RoomRow, 'id' | 'isPrivate'> }, account: OwnAccount | undefined): boolean =>
  account !== undefined && (account.sees[room.id] ?? (kind?.listens?.hasOpenRooms === true && !room.isPrivate))

export interface OpenProject {
  id: string
  key: string
  name: string
  role: SpecsRole
}

/** What one person may hear of, in one transaction: each question is put once, however many triggers ask it. */
export class Access {
  private member?: Promise<Standing | null>
  private isOff?: Promise<boolean>
  private readonly projects = new Map<string, Promise<OpenProject | 'gone' | 'closed'>>()
  private readonly repositories = new Map<string, Promise<RepositoryRow | null>>()
  private readonly trackers = new Map<string, Promise<TrackerRow | null>>()
  private readonly chatRooms = new Map<string, Promise<ChatPlace | null>>()
  private accounts?: Promise<OwnAccount[]>

  constructor(
    private readonly tx: OrgTx,
    private readonly env: Pick<TaskStartsEnv, 'flags' | 'chat' | 'rights' | 'now'>,
    readonly userId: string,
  ) {}

  /** Their place in the organisation; null: they left. */
  who(): Promise<Standing | null> {
    return (this.member ??= standingIn(this.tx, this.userId))
  }
  /** Specs, or what Cowork knows of it, is switched off for the person or the organisation. */
  specsOff(): Promise<boolean> {
    return (this.isOff ??= offBy(this.env.flags, this.tx, this.userId).then((by) => by !== null))
  }
  isOn(type: TaskTriggerType): boolean {
    const flag = SWITCH[type]
    return flag === undefined || this.env.flags.isEnabled(flag, { orgId: this.tx.orgId, userId: this.userId })
  }
  project(id: string): Promise<OpenProject | 'gone' | 'closed'> {
    const known = this.projects.get(id)
    if (known) return known
    const asked = (async () => {
      const project = await findLiveProject(this.tx, id)
      if (!project) return 'gone'
      const { role, areas, guest } = await effectiveAccess(this.tx, { userId: this.userId }, project)
      if (!role || areas || guest) return 'closed'
      const [row] = await this.tx.named('cowork.trigger_project')<{ key: string; name: string }>`select key, name from spec_projects where org_id = ${this.tx.orgId} and id = ${id}`
      return row ? { id, role, key: row.key, name: row.name } : 'gone'
    })()
    this.projects.set(id, asked)
    return asked
  }
  /** CTL-5: the repositories that they may read at the Git host; null: every one. */
  readable(): Promise<ReadLimit | null> {
    return this.env.rights.limitIn(this.tx, this.userId)
  }
  /** Null also for one that they may not read at the Git host. */
  repository(id: string): Promise<RepositoryRow | null> {
    const asked = this.repositories.get(id) ?? this.env.rights.isUnread(this.tx, this.userId, [id]).then((isUnread) => (isUnread ? null : getRepository(this.tx, id)))
    this.repositories.set(id, asked)
    return asked
  }
  tracker(id: string): Promise<TrackerRow | null> {
    const asked = this.trackers.get(id) ?? findTracker(this.tx, id)
    this.trackers.set(id, asked)
    return asked
  }

  chatRoom(id: string): Promise<ChatPlace | null> {
    const asked = this.chatRooms.get(id) ?? (async () => {
      const room = await readRoom(this.tx, id)
      const program = room && (await readProgram(this.tx, room.programId))
      return room && program ? { room, program, kind: this.env.chat.kinds.get(program.kind) } : null
    })()
    this.chatRooms.set(id, asked)
    return asked
  }
  /** Those that are connected and not paused; null: they are switched off. */
  async chatPrograms(): Promise<Array<Omit<ChatPlace, 'room'>> | null> {
    if (!this.env.chat.enabled(this.tx.orgId)) return null
    return (await listPrograms(this.tx)).filter((one) => one.pausedAt === null).map((program) => ({ program, kind: this.env.chat.kinds.get(program.kind) }))
  }
  /** Their own accounts in the chat programs. */
  chatAccounts(): Promise<OwnAccount[]> {
    return (this.accounts ??= accountsOf(this.tx, this.userId))
  }
  private async chatProblem(trigger: TaskTriggerOf<'chat_message' | 'chat_marked'>, who: Standing): Promise<TaskTriggerProblem | null> {
    if (!this.env.chat.enabled(this.tx.orgId)) return 'off'
    const at = await this.chatRoom(trigger.roomId)
    if (!at) return 'gone'
    const { room, program, kind } = at
    const what = trigger.type === 'chat_marked' ? 'marks' : 'words'
    if (!kind?.listens || (what === 'marks' && !kind.listens.hasMarks)) return 'off'
    const account = (await this.chatAccounts()).find((one) => one.programId === program.id)
    if (!account) return 'not_linked'
    if (!isHeardIn(room, this.userId, who) || !readsThere(at, account)) return 'rights'
    if (program.pausedAt) return 'paused'
    if (program.problem === 'login' || !room.isThere || room.isArchived) return 'not_connected'
    return kind.listens.rights(room, what).some((right) => program.missing.includes(right)) ? 'missing_right' : null
  }

  /** Numbers of the map can be watched here. */
  numbersOn(): boolean {
    const { isOn, mapIsOn } = switchesOf(this.env)
    return isOn(this.tx.orgId) && mapIsOn(this.tx.orgId)
  }
  /** The numbers that they may ask for; null: none. */
  numbers(): ReturnType<typeof numbersOf> {
    return numbersOf(this.env, this.tx, this.userId)
  }
  /** A watch of theirs, and its number while they may ask for it. */
  async watched(id: string): Promise<{ watch: WatchRow; hearing: Hearing | null } | 'gone' | 'rights'> {
    const watch = await watchById(this.tx, id)
    if (!watch) return 'gone'
    return watch.personId === this.userId ? { watch, hearing: await hearingOf(this.env, this.tx, this.userId, watch.numberId) } : 'rights'
  }

  private async projectProblem(id: string, type: TaskTriggerType): Promise<TaskTriggerProblem | null> {
    if ((await this.specsOff()) || !this.isOn(type)) return 'off'
    const project = await this.project(id)
    if (project === 'gone') return 'gone'
    if (project === 'closed') return 'rights'
    if (OF_TESTS.has(type) && !testsActionsOf(project.role)?.has('tests.read')) return 'rights'
    if (OF_FEEDBACK.has(type) && !feedbackActionsOf(project.role)?.has('feedback.read')) return 'rights'
    return null
  }

  /** Why the trigger hears nothing for this person now; null: it does. */
  async problem(trigger: TaskTrigger): Promise<TaskTriggerProblem | null> {
    const who = await this.who()
    if (!who) return 'maker_left'
    if ('repositoryId' in trigger) {
      if (!memberAllows(who, 'repo.list')) return 'rights'
      const repository = await this.repository(trigger.repositoryId)
      // an import is seen through its project only
      if (!repository && (await this.env.rights.isUnread(this.tx, this.userId, [trigger.repositoryId]))) return 'rights'
      if (!repository || (isRepositoryTrigger(trigger) && !systemOfHost(repository.provider))) return 'gone'
      const ofProject = trigger.type === 'code_push' && trigger.projectId ? await this.projectProblem(trigger.projectId, trigger.type) : null
      if (ofProject) return ofProject
      if (repository.removedAt || !(await this.isConnected(repository.installationId))) return 'not_connected'
      return null
    }
    if ('roomId' in trigger) return this.chatProblem(trigger, who)
    if ('watchId' in trigger) {
      if (!this.numbersOn()) return 'off'
      const at = await this.watched(trigger.watchId)
      return typeof at === 'string' ? at : at.watch.paused === 'no_right' ? 'rights' : at.watch.paused !== null ? 'paused' : at.hearing ? null : 'rights'
    }
    if ('trackerId' in trigger) {
      const tracker = await this.tracker(trigger.trackerId)
      if (!tracker || tracker.state === 'removing') return 'gone'
      const ofProject = await this.projectProblem(tracker.projectId, trigger.type)
      if (ofProject) return ofProject
      return tracker.state === 'active' ? null : tracker.state === 'disconnected' ? 'not_connected' : 'paused'
    }
    const problem = await this.projectProblem(trigger.projectId, trigger.type)
    if (problem || trigger.type !== 'alarm') return problem
    return (await this.takesAlarms(trigger.projectId)) ? null : 'not_connected'
  }

  private async isConnected(installationId: string): Promise<boolean> {
    const [row] = await this.tx.named('cowork.trigger_installation')<{ on: boolean }>`
      select removed_at is null and suspended_at is null as on from git_installations where org_id = ${this.tx.orgId} and id = ${installationId}`
    return row?.on === true
  }
  /** The server of a connection with a token; null: GitHub's App. */
  async serverOf(installationId: string): Promise<string | null> {
    const [row] = await this.tx.named('cowork.trigger_server')<{ host: string }>`select host from git_token_credentials where org_id = ${this.tx.orgId} and installation_id = ${installationId}`
    return row?.host ?? null
  }
  private async takesAlarms(projectId: string): Promise<boolean> {
    const [row] = await this.tx.named('cowork.trigger_alarm_address')<{ on: boolean }>`select enabled as on from feedback_alarm_addresses where org_id = ${this.tx.orgId} and project_id = ${projectId}`
    return row?.on === true
  }

  /** What it listens to, by name; null: the person may not open it, or it is gone. */
  async source(trigger: TaskTrigger): Promise<TaskTriggerSource | null> {
    const who = await this.who()
    if (!who) return null
    const open = async (id: string): Promise<OpenProject | null> => {
      const project = await this.project(id)
      return typeof project === 'string' ? null : project
    }
    if ('repositoryId' in trigger) {
      const repository = memberAllows(who, 'repo.list') ? await this.repository(trigger.repositoryId) : null
      const projectId = trigger.type === 'code_push' ? trigger.projectId : undefined
      const project = projectId ? await open(projectId) : null
      if (!repository || (projectId && !project)) return null
      const place = placeOf(repository.provider, await this.serverOf(repository.installationId))
      return { name: repository.fullName.slice(0, 300), project: project?.name ?? null, system: systemOfHost(repository.provider), ...(place ? { place } : {}), about: {} }
    }
    if ('roomId' in trigger) {
      const at = await this.chatRoom(trigger.roomId)
      if (!at) return null
      const { room, program } = at
      // the name of a closed channel is for whoever reads it, and for those who see it in the settings
      const isNamed = !room.isPrivate || memberAllows(who, 'knowledge.connect') || readsThere(at, (await this.chatAccounts()).find((one) => one.programId === program.id))
      return isNamed ? { name: (room.name ?? room.outsideId).slice(0, 300), project: null, system: systemOfChat(program.kind), about: {} } : null
    }
    if ('watchId' in trigger) {
      const at = this.numbersOn() ? await this.watched(trigger.watchId) : 'rights'
      return typeof at === 'string' || !at.hearing ? null : { name: at.hearing.offer.title.slice(0, 300), project: null, system: null, about: {} }
    }
    if ('trackerId' in trigger) {
      const tracker = await this.tracker(trigger.trackerId)
      const project = tracker && tracker.state !== 'removing' ? await open(tracker.projectId) : null
      return tracker && project ? { name: tracker.name.slice(0, 300), project: project.name, system: SYSTEM_OF_TRACKER[tracker.kind], about: {} } : null
    }
    const project = await open(trigger.projectId)
    if (!project) return null
    // a list of tests or of feedback that is closed to them has no names either
    if ((await this.projectProblem(trigger.projectId, trigger.type)) === 'rights') return null
    const at = trigger as { specId?: string; phaseId?: string; themeId?: string }
    return { name: project.name, project: null, system: null, about: await namesOfFilters(this.tx, trigger.projectId, at) }
  }
}

/** The names of the spec, the phase and the theme that a trigger names, by their ids; one that is gone has none. */
export async function namesOfFilters(tx: OrgTx, projectId: string, { specId, phaseId, themeId }: { specId?: string | null | undefined; phaseId?: string | null | undefined; themeId?: string | null | undefined }): Promise<Record<string, string>> {
  if (!specId && !phaseId && !themeId) return {}
  const rows = await tx.named('cowork.trigger_names')<{ id: string; name: string }>`
    select id, left(title, 300) as name from specs where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${specId ?? null}::uuid and deleted_at is null
    union all select id, left(name, 300) from spec_project_phases where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${phaseId ?? null}::uuid
    union all select id, left(title, 300) from feedback_themes where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${themeId ?? null}::uuid`
  return Object.fromEntries(rows.map((r) => [r.id, r.name]))
}
