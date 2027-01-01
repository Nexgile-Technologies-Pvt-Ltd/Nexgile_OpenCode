/**
 * What the tests of the triggers of tasks share: the world of the task starts (`task-starts/__tests__/world.ts`), with projects of Specs, repositories
 * and trackers in it, what listens as `main.ts` starts it, and the jobs of all of them, run one after the other at the world's clock.
 */
import type { ShownTaskTrigger, TaskOverview, TaskTrigger, TaskTriggerOf } from '@nexgile/platform-client'
import type { TaskStart } from '@nexgile/shared/threads/task-starts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import type { GitEvent } from '../../../modules/git/event-bus.ts'
import { approvalsEnv, startApprovals } from '../../../specs/approvals.ts'
import { recordSpecsEvent, registerSpecsActivityJobs, specsActivityJobKind, type SpecsVerb } from '../../../specs/activity.ts'
import type { SpecsRole } from '../../../specs/authz.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../../specs/store.ts'
import type { ReadTicket } from '../../../trackers/client.ts'
import { rowOf, storeTickets } from '../../../trackers/items.ts'
import { startsWorld, task, type StartsWorld } from '../../task-starts/__tests__/world.ts'
import type { newsEnvOf } from '../../repository-news/env.ts'
import { LOOK_JOB } from '../../repository-news/look.ts'
import { ALARMS_JOB } from '../alarms-queue.ts'
import { CHATS_JOB } from '../chats-queue.ts'
import { registerTaskTriggerJobs, startTaskTriggers } from '../index.ts'
import { NUMBERS_JOB } from '../numbers-queue.ts'
import { PUSH_FILES_JOB } from '../push.ts'
import { EDIT_JOB, SPECS_SUBSCRIBER } from '../specs.ts'
import { TICKETS_JOB } from '../tickets-queue.ts'

export const ACTIVITY_JOB = specsActivityJobKind(SPECS_SUBSCRIBER)
export const KINDS = [ACTIVITY_JOB, EDIT_JOB, PUSH_FILES_JOB, ALARMS_JOB, CHATS_JOB, TICKETS_JOB, NUMBERS_JOB, LOOK_JOB]
type Who = 'owner' | 'admin' | 'editor' | 'viewer' | 'none'

export interface Project {
  id: string
  key: string
}

/** `on`: as in `startsWorld`; `newsEnv`: what the looks at repositories work with. */
export async function triggersWorld(tag: string, { newsEnv, ...o }: NonNullable<Parameters<typeof startsWorld>[1]> & { newsEnv?: typeof newsEnvOf } = {}) {
  const s = await startsWorld(tag, o)
  const { w, A, P, app } = s
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
  const stops = [startApprovals(approvalsEnv(app.deps)), startTaskTriggers(app.deps, app.deps.git.bus)]
  registerSpecsActivityJobs(s.registry)
  registerTaskTriggerJobs(s.registry, () => app.deps, newsEnv)
  let made = 0
  const org = `/api/v1/orgs/${A}`

  const world = {
    ...s,
    s: s as StartsWorld,
    sctx,
    org,
    /** Sees people with their sessions of now (`signInAgain`). */
    get P() {
      return s.P
    },
    must(answer: Answer, status = 200): any {
      if (answer.status !== status) throw new Error(`answered ${answer.status} ${answer.text.slice(0, 600)}`)
      return answer.body
    },
    /** The routes of Specs, whose rights this app asks for its workspaces only. */
    specs: (who: Person, method: string, path: string, body?: unknown) => w.call(who, method, `${org}${path}`, body),
    /** A private project of the owner, with the roles of others in it. */
    async project(roles: Partial<Record<Who, SpecsRole>> = { editor: 'editor', viewer: 'viewer' }): Promise<Project> {
      const key = `TA${String.fromCharCode(65 + (made % 26))}${String.fromCharCode(65 + (Math.floor(made / 26) % 26))}`
      made++
      return w.t.db.withOrg(
        A,
        async (tx) => {
          const actor = { userId: P.owner.userId, source: 'person' as const }
          const p = await createProject(tx, sctx, actor, { name: `Shop ${key}`, key, description: 'AUT-2', visibility: 'private' })
          for (const [who, role] of Object.entries(roles) as Array<[Who, SpecsRole]>) await putMember(tx, sctx, actor, p.id, P[who].userId, role)
          return { id: p.id, key }
        },
        { userId: P.owner.userId },
      )
    },
    /** A workspace of the owner with tasks in it. */
    async tasks(ids = ['t1'], more: Parameters<typeof task>[1] = {}): Promise<string> {
      const ws = await s.workspace()
      const told = await s.tell(ws, ids.map((id) => task(id, more)))
      if (told.status >= 300) throw new Error(`the tasks were not told: ${told.text}`)
      return ws
    },
    /** `branches` of a push may be left out, as in the API: the default branch. */
    async add(ws: string, taskId: string, trigger: TaskTrigger | (Omit<TaskTriggerOf<'code_push'>, 'branches'> & { branches?: string[] }), who: Person = s.P.owner): Promise<ShownTaskTrigger> {
      return world.must(await s.call(who, 'POST', s.path(ws, taskId, '/triggers'), { trigger }), 201).trigger
    },
    overview: async (ws: string, taskId: string, who: Person = s.P.owner): Promise<TaskOverview> => world.must(await s.call(who, 'GET', s.path(ws, taskId))),
    /** The jobs of what happened, those that they plan and are due, and the starts. */
    async settle(o: { waits?: boolean } = {}): Promise<void> {
      for (let i = 0; i < 400; i++) {
        let done = 0
        // a job that is planned for "now" has the database's time; the world has a clock of its own, which an edit's job goes by
        await w.t.admin`update jobs set run_at = ${new Date(w.clock.now)} where kind = any(${`{${KINDS.filter((kind) => kind !== EDIT_JOB).join(',')}}`}::text[]) and status = 'queued' and attempts = 0 and run_at > ${new Date(w.clock.now)}`
        for (const kind of KINDS) done += await s.jobs(kind)
        done += await s.jobs()
        if (done > 0) continue
        // what a chat program put off is done when it asked for it
        const [next] = (await w.t.admin`select min(run_at) as at from jobs where kind = ${CHATS_JOB} and org_id = ${A} and status = 'queued'`) as unknown as Array<{ at: Date | null }>
        if (!next?.at || o.waits === false) return
        world.later(next.at.getTime() - w.clock.now)
      }
      throw new Error('the jobs never end')
    },
    /** What the runs of a task were started with. */
    runs: (ws: string, taskId = 't1'): TaskStart[] => (s.spaces.runs.get(ws) ?? []).filter((one) => one.taskId === taskId),
    fields: (start: TaskStart | undefined): Record<string, string> => Object.fromEntries((start?.fields ?? []).map((f) => [f.name, f.value])),
    queued: async (kind: string): Promise<number> => ((await w.t.admin`select count(*)::int as n from jobs where kind = ${kind} and status = 'queued' and org_id = ${A}`) as unknown as Array<{ n: number }>)[0]!.n,
    /** An activity of a project as Specs records it, for what has no quick way through the API. */
    async activity<V extends SpecsVerb>(p: Project, verb: V, objectType: string, objectId: string, data: Record<string, unknown>, more: { sourceRef?: string; chainDepth?: number; at?: number } = {}): Promise<string> {
      const { id } = await w.t.db.withOrg(A, (tx) =>
        recordSpecsEvent(tx, sctx, {
          projectId: p.id, verb, objectType, objectId, source: more.sourceRef ? 'agent' : 'person', actorUserId: P.editor.userId, data: data as never,
          ...(more.sourceRef ? { sourceRef: more.sourceRef } : {}), ...(more.chainDepth === undefined ? {} : { chainDepth: more.chainDepth }),
        }),
      )
      // the row has the database's time; the world has a clock of its own
      await w.t.admin`update spec_activity set at = ${new Date(more.at ?? w.clock.now)} where id = ${id}::bigint`
      return id
    },
    /** The workspace belongs to somebody else from now on; who had it stays an editor of it. */
    async own(ws: string, who: Person): Promise<void> {
      const now = new Date(w.clock.now)
      await w.t.admin`update workspace_access set role = 'editor' where workspace_id = ${ws} and role = 'owner'`
      await w.t.admin`update workspaces set owner_user_id = ${who.userId} where id = ${ws}`
      await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${ws}, ${A}, ${who.userId}, 'owner', ${P.owner.userId}, ${now}) on conflict (workspace_id, user_id) do update set role = 'owner'`
    },
    /** What was done last with this happened now, by the world's clock. */
    justNow: async (objectId: string): Promise<void> => void (await w.t.admin`update spec_activity set at = ${new Date(w.clock.now)} where id = (select max(id) from spec_activity where object_id = ${objectId})`),
    /** A repository of the organisation at a host, connected to the projects. `server`: a server of the customer's own, connected with a token. */
    async repository(o: { provider?: GitEvent['provider']; server?: string; projects?: Project[]; defaultBranch?: string } = {}): Promise<{ id: string; fullName: string; provider: GitEvent['provider']; installation: string }> {
      const n = ++made
      const [installation, id, now, provider] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(w.clock.now), o.provider ?? 'github']
      const fullName = `acme-${n}/shop-app`
      await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at) values (${installation}, ${A}, ${provider}, ${`${tag}-${n}`}, ${`acme-${n}`}, 'organization', 'selected', ${now}, ${now})`
      await w.t.admin`
        insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
        values (${id}, ${A}, ${installation}, ${provider}, ${`${tag}-${n}`}, ${fullName}, ${o.defaultBranch ?? 'main'}, true, ${`https://git.example/${fullName}`}, ${`https://git.example/${fullName}.git`}, ${now})`
      if (o.server) {
        await w.t.admin`
          insert into git_token_credentials (installation_id, org_id, base_url, host, username, label, token_encrypted, state, validated_at)
          values (${installation}, ${A}, ${`https://${o.server}`}, ${o.server}, 'svc', 'Made up', ${Buffer.from('x')}, 'valid', ${now})`
      }
      for (const p of o.projects ?? []) await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id, created_at) values (${Bun.randomUUIDv7()}, ${A}, ${p.id}, ${id}, ${now})`
      return { id, fullName, provider, installation }
    },
    /** A push as the module of its host tells it on the bus. */
    async push(repo: { id: string; provider: GitEvent['provider'] }, branch: string, o: { deliveryId?: string; files?: string[]; complete?: boolean; change?: 'created' | 'updated' | 'deleted'; sender?: string; after?: string } = {}): Promise<void> {
      await app.deps.git.bus.publish({
        provider: repo.provider, orgId: A, repositoryId: repo.id, event: 'push', action: null, deliveryId: o.deliveryId ?? crypto.randomUUID(), payload: o.sender ? { sender: { type: o.sender } } : {},
        push: {
          branch, tag: null, change: o.change ?? 'updated', forced: null, before: o.change === 'created' ? null : 'a'.repeat(40), after: o.change === 'deleted' ? null : (o.after ?? 'b'.repeat(40)), defaultBranch: 'main',
          files: o.files ?? [], complete: o.complete ?? true,
        },
      })
    },
    /** A tracker of a project that is read. */
    async tracker(p: Project, o: { kind?: string; name?: string; state?: string } = {}): Promise<string> {
      const id = Bun.randomUUIDv7()
      const shape = { types: [{ id: '1', name: 'Bug' }, { id: '2', name: 'Story' }], statuses: [{ id: '1', name: 'To Do', category: 'todo' }, { id: '2', name: 'In Progress', category: 'in_progress' }, { id: '3', name: 'Done', category: 'done' }] }
      await w.t.admin`
        insert into tracker_projects (id, org_id, project_id, kind, address, external_id, key, name, state, shape)
        values (${id}, ${A}, ${p.id}, ${o.kind ?? 'jira_cloud'}, 'https://acme.atlassian.example', ${String(++made)}, 'SHOP', ${o.name ?? 'Web shop'}, ${o.state ?? 'active'}, ${shape}::jsonb)`
      return id
    },
    /** What a look at the tracker, or its webhook, stores of a ticket. */
    ticket: (trackerId: string, number: number, more: Partial<ReadTicket> = {}): Promise<void> => world.manyTickets(trackerId, [number], more),
    async manyTickets(trackerId: string, numbers: number[], more: Partial<ReadTicket> = {}): Promise<void> {
      const now = new Date(w.clock.now)
      const ticket = (number: number): ReadTicket => ({
        externalId: String(10_000 + number), key: `SHOP-${number}`, title: `Ticket ${number}`, typeId: '1', statusId: '1', type: 'Bug', status: 'To Do', category: 'todo', resolution: null, priority: 'High',
        body: 'Customers cannot pay.', parentKey: null, links: [], labels: [], components: [], fixVersions: [], affectsVersions: [], reporter: 'Eddie Editor', assignee: null, assigneeId: null, sprint: null, dueOn: null,
        createdAt: now, changedAt: now, resolvedAt: null, fields: {}, history: [], comments: null, files: null, ...more,
      })
      await w.t.db.withOrg(A, (tx) => storeTickets(tx, trackerId, numbers.map((n) => rowOf(ticket(n), null, null)), now))
    },
    later: (ms: number) => void (w.clock.now += ms),
    async close() {
      for (const stop of stops) stop()
      await s.close()
    },
  }
  return world
}
export type TriggersWorld = Awaited<ReturnType<typeof triggersWorld>>
