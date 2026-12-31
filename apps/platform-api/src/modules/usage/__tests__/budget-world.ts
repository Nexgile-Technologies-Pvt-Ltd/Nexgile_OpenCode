/** Two organisations with budgets, groups and use, for the tests of CTL-2: every change through its route, a day in October 2026, and a clock that is moved by hand. */
import { BudgetAskToAnswer, BudgetReport, GroupBudget, GroupBudgetList, OwnAsks, type AskForMoreBody, type Budget, type BudgetAsk, type BudgetReportBy, type CreateBudgetBody, type CreateGroupBudgetBody, type SpendWork } from '@nexgile/platform-client'
import type { RunnerSpendAnswer, RunnerSpendPurse } from '@nexgile/platform-client/internal'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { MemoryRateLimitStore } from '../../../http/middleware/rate-limit.ts'
import type { AiUse } from '../ai-use.ts'
import { BUDGETS_FLAG } from '../budgets.ts'

/** The 14th of October 2026, 12:00 in Berlin: a Wednesday. */
export const NOON = Date.parse('2026-10-14T10:00:00Z')
export const HOUR = 3_600_000
export const DAY = 24 * HOUR
export const micro = (usd: number): number => Math.round(usd * 1e6)
const TABLES = ['spend_requests', 'spend_group_notices', 'spend_group_choices', 'spend_group_budgets', 'spend_groups', 'spend_notices', 'spend_budgets', 'spend_entries', 'spend_buckets', 'spend_purses', 'spend_orgs', 'usage_events', 'usage_daily', 'notifications', 'person_deputies', 'org_groups', 'org_directory_groups', 'org_directory_people']

export type BudgetWorld = Awaited<ReturnType<typeof budgetWorld>>

export async function budgetWorld(tag: string) {
  const w: OrgsWorld = await orgsWorld()
  const ctx: TwoOrgContext = await twoOrgs(w, tag)
  // The limit of calls a minute goes by a clock of its own, because each test begins at the same noon
  let minutes = 0
  const nextMinute = () => void (minutes += 2)
  const app: WorldApp = w.app({ deps: { rateLimitStore: new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => NOON + minutes * 60_000 }) } })
  const [A, B] = [ctx.orgA.id, ctx.orgB.id]
  const { admin } = ctx.members.A
  const RUNNER = Bun.randomUUIDv7()
  /** The last line of the audit log before the test: nobody can delete one. */
  let logged: string | null = null

  async function flag(key: string, on: boolean): Promise<void> {
    await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: on, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    // twice: a read that began by itself just before does not see it yet
    for (let i = 0; i < 2; i++) await app.deps.flags.refresh()
  }
  for (const key of [BUDGETS_FLAG, 'studio.enabled', 'studio.gaps.org']) await flag(key, true)

  const path = (rest = '', orgId = A) => `/api/v1/orgs/${orgId}/budgets${rest}`
  const call = (who: Person, method: string, rest: string, body?: unknown, orgId = A): Promise<Answer> => app.call(who, method, path(rest, orgId), body)
  /** For an answer that has to be a success. */
  async function ok(who: Person, method: string, rest: string, body?: unknown, orgId = A): Promise<any> {
    const answer = await call(who, method, rest, body, orgId)
    if (answer.status >= 300) throw new Error(`${method} ${rest} answered ${answer.status} ${answer.text.slice(0, 600)}`)
    return answer.body
  }
  const inOrg = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1], orgId = A) => w.t.db.withOrg(orgId, fn, { name: 'test' })
  const services = () => app.deps.usage

  return {
    w, ctx, app, A, B, RUNNER, flag, path, call, ok, inOrg, services, nextMinute,
    async empty(): Promise<void> {
      nextMinute()
      logged = (await w.t.admin`select id from audit_events order by id desc limit 1`)[0]?.id ?? null
      for (const table of TABLES) await w.t.admin.unsafe(`delete from ${table}`)
      await w.t.admin`update organizations set settings = coalesce(settings, '{}'::jsonb) || '{"timeZone":"Europe/Berlin"}'::jsonb where id in (${A}, ${B})`
      w.clock.now = NOON
    },
    async member(name: string, role: 'owner' | 'admin' | 'editor' | 'viewer' = 'editor'): Promise<Person> {
      const person = await w.signIn(uniqueEmail(name.toLowerCase().replace(/[^a-z]+/g, '-'), 'a.test'))
      await addMember(w, A, person, role)
      await w.t.admin`update users set display_name = ${name} where id = ${person.userId}`
      return person
    },
    async group(name: string, people: readonly Person[], orgId = A): Promise<string> {
      const by = orgId === A ? admin : ctx.members.B.admin
      const at = `/api/v1/orgs/${orgId}/studio/groups`
      const made = await app.call(by, 'POST', at, { name })
      if (made.status >= 300) throw new Error(`the group answered ${made.status} ${made.text}`)
      for (const { userId } of people) await app.call(by, 'PUT', `${at}/${made.body.group.id}/people/${userId}`)
      return made.body.group.id
    },
    joins: (group: string, person: Person) => app.call(admin, 'PUT', `/api/v1/orgs/${A}/studio/groups/${group}/people/${person.userId}`),
    leaves: (group: string, person: Person) => app.call(admin, 'DELETE', `/api/v1/orgs/${A}/studio/groups/${group}/people/${person.userId}`),
    /** A group of the company's directory, as its calls write it. */
    async directoryGroup(name: string, people: readonly Person[], orgId = A): Promise<string> {
      const id = Bun.randomUUIDv7()
      await w.t.admin`insert into org_directory_groups (id, org_id, external_id, display_name) values (${id}, ${orgId}, ${id}, ${name})`
      for (const person of people) await this.directoryJoins(id, person, orgId)
      return id
    },
    async directoryJoins(group: string, { userId, email }: Person, orgId = A): Promise<void> {
      const [known] = await w.t.admin`select id from org_directory_people where org_id = ${orgId} and user_id = ${userId}`
      const id = known?.id ?? Bun.randomUUIDv7()
      if (!known) await w.t.admin`insert into org_directory_people (id, org_id, external_id, user_name, email, active, user_id) values (${id}, ${orgId}, ${id}, ${email}, ${email}, true, ${userId})`
      await w.t.admin`insert into org_directory_members (org_id, group_id, person_id) values (${orgId}, ${group}, ${id})`
    },
    async directoryLeaves(group: string, { userId }: Person): Promise<void> {
      await w.t.admin`delete from org_directory_members where org_id = ${A} and group_id = ${group} and person_id in (select id from org_directory_people where org_id = ${A} and user_id = ${userId})`
    },
    async setGroup(groupId: string, body: Omit<CreateGroupBudgetBody, 'groupId'>, orgId = A): Promise<GroupBudget> {
      return GroupBudget.parse((await ok(orgId === A ? admin : ctx.members.B.admin, 'POST', '/groups', { groupId, ...body }, orgId)).budget)
    },
    set: async (body: CreateBudgetBody): Promise<Budget> => (await ok(admin, 'POST', '', body)).budget,
    groups: async (query = '', who: Person = admin) => GroupBudgetList.parse(await ok(who, 'GET', `/groups${query}`)),
    asks: async (who: Person) => OwnAsks.parse(await ok(who, 'GET', '/mine/asks')),
    ask: async (who: Person, body: Partial<AskForMoreBody> = {}): Promise<BudgetAsk> =>
      (await ok(who, 'POST', '/requests', { scope: 'person', work: 'all', period: 'day', amountUsd: 20, untilDay: '2026-10-14', reason: 'The release is tonight.', ...body })).ask,
    requests: async (who: Person): Promise<BudgetAskToAnswer[]> => ((await ok(who, 'GET', '/requests')).items as unknown[]).map((r) => BudgetAskToAnswer.parse(r)),
    report: async (by: BudgetReportBy, query = '') => BudgetReport.parse(await ok(admin, 'GET', `/report?by=${by}${query}`)),
    async use(who: Person | null, usd: number, over: Partial<AiUse> = {}, orgId = A): Promise<number> {
      return inOrg(
        (tx) =>
          services().aiUse.record(tx, {
            key: `runner-event:${crypto.randomUUID()}`, source: 'test', at: new Date(w.clock.now), model: 'claude-sonnet-5-5', connectionKind: 'byok', tokens: { input: 1000, output: 100, cacheRead: 0, cacheWrite: 0 },
            costUsd: usd, userId: who?.userId ?? null, workspaceId: null, ...over,
          }),
        orgId,
      )
    },
    async workspace(owner: Person, also: readonly Person[] = []): Promise<string> {
      const id = Bun.randomUUIDv7()
      await w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider) values (${id}, ${A}, ${`ws-${id.slice(-8)}`}, ${owner.userId}, 'interactive', 'running', 'running', 'fake')`
      for (const p of [owner, ...also]) await w.t.admin`insert into workspace_access (org_id, workspace_id, user_id, role) values (${A}, ${id}, ${p.userId}, ${p === owner ? 'owner' : 'editor'})`
      return id
    },
    /** What a workspace asks for before a call to a model. `knowsGroups`: its runner is one of a release with the budgets of groups. */
    async purse(workspaceId: string, payer: Person, over: Partial<RunnerSpendPurse> = {}, knowsGroups = false): Promise<RunnerSpendAnswer> {
      const { purses } = await inOrg((tx) =>
        services().budgets.ask(tx, { workspaceId, runnerInstanceId: RUNNER }, [{ id: crypto.randomUUID(), payer: payer.userId, work: 'chat', usedMicrousd: 0, heldMicrousd: 0, needMicrousd: micro(0.1), ...over }], knowsGroups),
      )
      return purses[0]!
    },
    end: (who: Person, work: SpendWork = 'chat') => inOrg((tx) => services().budgets.endFor(tx, { userId: who.userId, work })),
    state: () => inOrg((tx) => services().budgets.stateFor(tx)),
    minute: () => services().spendMinute(),
    told: async (who: Person): Promise<Array<{ type: string; payload: Record<string, any> }>> => [
      ...(await w.t.admin`select type, payload from notifications where user_id = ${who.userId} and type like 'budget.%' order by created_at, id`),
    ],
    log: async (): Promise<Array<{ action: string; actor_id: string; details: Record<string, any> }>> => [
      ...(await w.t.admin`select action, actor_id::text as actor_id, details from audit_events where org_id = ${A} and action like 'budgets.%' and (${logged}::uuid is null or id > ${logged}::uuid) order by id`),
    ],
  }
}
