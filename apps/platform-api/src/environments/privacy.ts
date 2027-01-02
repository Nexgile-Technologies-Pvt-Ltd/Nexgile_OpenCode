/**
 * Environments in exports and when an organisation goes (MCH-3).
 *
 * `tables/environment*.jsonl` of an organisation holds each environment with its builds: what was understood of the descriptions, the steps and why
 * one failed. That is code of the repositories, so only of those that whoever asked may open. What the steps printed is not in it: it is kept for 30
 * days, and can be read on the page. The proposals of "Write it for me" are there with each text that was tried; the hidden environments of their tries
 * are not: the proposal says what became of them. `environments.json` of a person holds what they added, which builds they started and which proposals they asked for.
 *
 * The rows go with the organisation (`on delete cascade`). The copies of the disks are outside of the database: `environments.org` deletes them
 * first, after the machines and their disks are gone, because some hosts give up a copy only then.
 */
import type { OrgTx } from '@nexgile/db'
import type { PersonAccessDeps } from '../modules/repository-rights/person-access.ts'
import { registerDeletionStep } from '../privacy/deletion-job.ts'
import { TABLE_COUNT, type TableFile, writeTableFile } from '../privacy/export-tables.ts'
import { type ExportPartContext, registerExportPart } from '../privacy/index.ts'
import { openOf } from '../security/findings/access.ts'
import { deleteCopiesOfOrg } from './clean.ts'
import type { EnvironmentsEnv } from './env.ts'
import { ENVIRONMENT_ORG_COLUMNS } from './export-columns.ts'

export const ENVIRONMENTS_PART = 'environments'
export const ENVIRONMENTS_DELETION_STEP = 'environments.org'
const MINE_FILE = 'environments.json'
const PAGE = 1_000

type Row = Record<string, unknown>
const at = (after: Row | null, key = 'id') => (after ? (after[key] as string) : null)

/** SQL: whether no repository of the environment `id` is outside of `ids`; true when that is null. */
const isOpen = (tx: OrgTx, id: ReturnType<OrgTx['fragment']>, ids: readonly string[] | null) =>
  ids === null
    ? tx.fragment`true`
    : tx.fragment`not exists (select 1 from environment_repositories er where er.org_id = t.org_id and er.environment_id = ${id}
        and er.repository_id <> all(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))))`

const files = (ids: readonly string[] | null): Record<string, TableFile> => ({
  environments: {
    columns: ENVIRONMENT_ORG_COLUMNS.environments,
    pageRows: 100,
    page: (tx, after, limit) => tx.named('privacy.export_t_environments')<Row>`
      select t.org_id, t.id, t.name, t.folder, t.description, t.resource_class, t.time_zone, to_jsonb(t.rebuild) as rebuild, to_jsonb(t.watch) as watch, t.next_night_at, t.pinned_number, t.pinned_by, t.pinned_at, t.version, t.created_by, t.created_at, t.changed_at
      from environments t where t.org_id = ${tx.orgId} and t.deleted_at is null and not t.is_trial and ${isOpen(tx, tx.fragment`t.id`, ids)} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  environment_repositories: {
    columns: ENVIRONMENT_ORG_COLUMNS.environment_repositories,
    page: (tx, after, limit) => tx.named('privacy.export_t_environment_repositories')<Row>`
      select t.org_id, t.environment_id, t.repository_id, t.position from environment_repositories t join environments e on e.org_id = t.org_id and e.id = t.environment_id
      where t.org_id = ${tx.orgId} and e.deleted_at is null and not e.is_trial and ${isOpen(tx, tx.fragment`t.environment_id`, ids)}
        and (${at(after, 'environment_id')}::uuid is null or (t.environment_id, t.repository_id) > (${at(after, 'environment_id')}::uuid, ${at(after, 'repository_id')}::uuid))
      order by t.environment_id, t.repository_id limit ${limit}`,
  },
  environment_builds: {
    columns: ENVIRONMENT_ORG_COLUMNS.environment_builds,
    pageRows: 20,
    // the numbers of a commit are read by programs
    exact: ['cause_commit'],
    page: (tx, after, limit) => tx.named('privacy.export_t_environment_builds')<Row>`
      select t.org_id, t.id, t.environment_id, t.number, t.state, t.cause, t.cause_repository, t.cause_path, t.cause_commit, t.asked_by, t.asked_at, t.resource_class, t.commits, t.reading, t.steps, t.times, t.error_code,
        t.error_message, t.error_step, t.started_at, t.ended_at, t.bytes, t.packages
      from environment_builds t join environments e on e.org_id = t.org_id and e.id = t.environment_id
      where t.org_id = ${tx.orgId} and e.deleted_at is null and not e.is_trial and ${isOpen(tx, tx.fragment`t.environment_id`, ids)} and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
  environment_proposals: {
    columns: ENVIRONMENT_ORG_COLUMNS.environment_proposals,
    pageRows: 50,
    exact: ['commit_sha'],
    page: (tx, after, limit) => tx.named('privacy.export_t_environment_proposals')<Row>`
      select t.org_id, t.id, t.repository_id, t.folder, t.resource_class, t.time_zone, t.state, t.commit_sha, t.tries, t.text, t.reasons, t.model, t.questions, t.usd::float8 as usd, t.tokens_in, t.tokens_out, t.error_code,
        t.error_message, t.hosts, t.pr_number, t.pr_url, t.pr_state, t.added_id, t.asked_by, t.asked_at, t.ended_at
      from environment_proposals t
      where t.org_id = ${tx.orgId} and ${ids === null ? tx.fragment`true` : tx.fragment`t.repository_id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`}
        and (${at(after)}::uuid is null or t.id > ${at(after)}::uuid) order by t.id limit ${limit}`,
  },
})

export async function orgPart(ctx: ExportPartContext, git: PersonAccessDeps['git']): Promise<void> {
  const orgId = ctx.orgId!
  const used = await ctx.db.withOrg(orgId, (tx) => tx.named('environments.export_repositories')<{ id: string }>`
    select repository_id as id from environment_repositories where org_id = ${tx.orgId} union select repository_id from environment_proposals where org_id = ${tx.orgId} order by 1`, { name: 'environments.export_repositories' })
  const open = await openOf({ db: ctx.db, git, now: () => ctx.now.getTime() }, { orgId, userId: ctx.userId }, used.map(({ id }) => id))
  for (const [table, file] of Object.entries(files(open.ids))) ctx.count(`${TABLE_COUNT}${table}`, await writeTableFile(ctx, table, file))
  if (open.ids !== null) ctx.note(ENVIRONMENTS_PART, 'only the environments of repositories that the person who asked may open on the Git host, as the organisation says')
}

export async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('environments.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'environments.export_orgs' },
  )
  const added: object[] = []
  const builds: object[] = []
  const proposals: object[] = []
  for (const { id: orgId } of orgs) {
    await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const mine = await tx.named('environments.export_mine')<{ id: string; name: string | null; createdAt: Date }>`
          select id, name, created_at as "createdAt" from environments where org_id = ${tx.orgId} and created_by = ${ctx.userId} and deleted_at is null and not is_trial order by id`
        added.push(...mine.map((e) => ({ orgId, ...e, createdAt: e.createdAt.toISOString() })))
        const asked = await tx.named('environments.export_my_proposals')<{ id: string; repositoryId: string; folder: string; state: string; askedAt: Date; endedAt: Date | null }>`
          select id, repository_id as "repositoryId", folder, state, asked_at as "askedAt", ended_at as "endedAt" from environment_proposals where org_id = ${tx.orgId} and asked_by = ${ctx.userId} order by id`
        proposals.push(...asked.map((p) => ({ orgId, ...p, askedAt: p.askedAt.toISOString(), endedAt: p.endedAt?.toISOString() ?? null })))
        for (let after: string | null = null; ; ) {
          const page: Array<{ id: string; environmentId: string; number: number; state: string; cause: string; askedAt: Date }> = await tx.named('environments.export_my_builds')`
            select id, environment_id as "environmentId", number, state, cause, asked_at as "askedAt" from environment_builds
            where org_id = ${tx.orgId} and asked_by = ${ctx.userId} and (${after}::uuid is null or id > ${after}::uuid) order by id limit ${PAGE}`
          builds.push(...page.map(({ id: _, askedAt, ...b }) => ({ orgId, ...b, askedAt: askedAt.toISOString() })))
          if (page.length < PAGE) break
          after = page.at(-1)!.id
        }
      },
      { name: 'environments.export_mine' },
    )
  }
  ctx.archive.addRedactedJson(MINE_FILE, { added, builds, proposals })
  ctx.count('environments', added.length)
  ctx.count('environmentBuilds', builds.length)
  ctx.count('environmentProposals', proposals.length)
}

let isRegistered = false

/** Adds the parts of the exports and the step of the deletion, once in a process (main.ts, at the start of the worker). */
export function registerEnvironmentsPrivacy(git: PersonAccessDeps['git'], env: () => Pick<EnvironmentsEnv, 'machines'>): void {
  if (isRegistered) return
  registerExportPart('org', ENVIRONMENTS_PART, (ctx) => orgPart(ctx, git))
  registerExportPart('personal', ENVIRONMENTS_PART, minePart)
  registerDeletionStep(
    ENVIRONMENTS_DELETION_STEP,
    async (ctx) => {
      if (ctx.request.subjectType !== 'org') return
      return { copies_deleted: await deleteCopiesOfOrg({ db: ctx.deps.db, machines: env().machines }, ctx.request.subjectId) }
    },
    { subjects: ['org'] },
  )
  isRegistered = true
}
