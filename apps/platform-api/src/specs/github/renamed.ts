/**
 * QAL-1: what Specs keeps with the name or the address of a repository follows it to another one (`git.repositories.renamed`,
 * modules/git/renamed.ts):
 *
 * - the pull requests linked to work items, also those that a person took away: a link names its repository, and a merge or a check finds the
 *   item by that name. An item that got the same pull request under the new name meanwhile keeps the link that it had. The open ones are read
 *   again at once: what happened between the rename and this job reached no link;
 * - the pull request addresses of cloud runs, exports and urgent fixes;
 * - what stopped workspaces wait for;
 * - the code that requirements and open points name, with what makes two of these sources the same.
 *
 * The name is the one that the repository has now, not the one of the message: two renames in a row come out right in any order. A name that
 * another repository of the organisation has taken since is followed for what is older than the rename only.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { PullRequestHost } from '@nexgile/platform-client'
import type { JobRegistry } from '../../jobs/registry.ts'
import { RENAMED_JOB, renamedOf, type EarlierName } from '../../modules/git/renamed.ts'
import { renameWatches } from '../../modules/runners/watches.ts'
import { codeIdentity } from '../rule-evidence/rows.ts'
import { uuidArray } from '../work-items/rules.ts'

/** The lines of code of one transaction. */
const LINES_AT_ONCE = 500
/** The open pull requests that are read at once; the others are read by the next look and the next event. */
const READS_MAX = 200

export interface LinkedRequest {
  repositoryId: string
  provider: PullRequestHost
  number: number
}

interface Renamed {
  id: string
  provider: string
  was: string
  wasUrl: string
  name: string
  url: string
  /** Another repository has the earlier name now. */
  isTaken: boolean
}

export interface FollowedNames {
  links: number
  addresses: number
  watches: number
  code: number
}

/** The repositories that are called something else than `earlier` says, with what they are called now. */
async function renamedNow(tx: OrgTx, earlier: readonly EarlierName[]): Promise<Renamed[]> {
  return tx.named('specs.renamed.repositories')<Renamed>`
    select r.id, r.provider, x.full_name as was, rtrim(x.html_url, '/') as "wasUrl", r.full_name as name, rtrim(r.html_url, '/') as url,
      exists (select 1 from repositories o where o.org_id = r.org_id and o.provider = r.provider and o.id <> r.id and o.removed_at is null and lower(o.full_name) = lower(x.full_name)) as "isTaken"
    from jsonb_to_recordset((${{ rows: earlier.map((e) => ({ id: e.id, full_name: e.fullName, html_url: e.htmlUrl })) }}::jsonb) -> 'rows') as x(id uuid, full_name text, html_url text)
    join repositories r on r.org_id = ${tx.orgId} and r.id = x.id
    where (r.full_name, rtrim(r.html_url, '/')) is distinct from (x.full_name, rtrim(x.html_url, '/'))`
}

const relationOf = (tx: OrgTx, renamed: readonly Renamed[]) => tx.fragment`
  jsonb_to_recordset((${{ rows: renamed }}::jsonb) -> 'rows') as x(id uuid, provider text, was text, "wasUrl" text, name text, url text, "isTaken" boolean)`

/** An address below the repository's earlier page, below its present one. */
const movedSql = (tx: OrgTx) => tx.fragment`x.url || substr(t.pr_url, length(x."wasUrl") + 1)`

/** Gives the links their present name and address; the open pull requests among them. */
async function followLinks(tx: OrgTx, renamed: readonly Renamed[], at: Date, now: Date): Promise<{ links: number; open: LinkedRequest[] }> {
  // of an item that has the pull request under both names, the later link goes: the earlier says who linked it, and when
  await tx.named('specs.renamed.linked_twice')`
    update work_item_links l set unlinked_at = ${now}
    from ${relationOf(tx, renamed)}, work_item_links o
    where l.org_id = ${tx.orgId} and l.kind = 'pull_request' and l.unlinked_at is null and coalesce(l.ref->>'provider', 'github') = x.provider
      and lower(l.ref->>'repo') = lower(x.name) and lower(x.name) <> lower(x.was) and not x."isTaken"
      and o.org_id = l.org_id and o.item_id = l.item_id and o.kind = 'pull_request' and o.unlinked_at is null and o.id <> l.id
      and coalesce(o.ref->>'provider', 'github') = x.provider and lower(o.ref->>'repo') = lower(x.was) and o.ref->>'number' = l.ref->>'number'`
  const rows = await tx.named('specs.renamed.links')<{ repositoryId: string; provider: PullRequestHost; number: number; isOpen: boolean }>`
    update work_item_links l set ref = l.ref || jsonb_build_object('repo', x.name)
      || case when starts_with(lower(l.ref->>'url'), lower(x."wasUrl") || '/') then jsonb_build_object('url', x.url || substr(l.ref->>'url', length(x."wasUrl") + 1)) else '{}'::jsonb end
    from ${relationOf(tx, renamed)}
    where l.org_id = ${tx.orgId} and l.kind = 'pull_request' and coalesce(l.ref->>'provider', 'github') = x.provider and lower(l.ref->>'repo') = lower(x.was)
      and (not x."isTaken" or l.created_at <= ${at})
    returning x.id as "repositoryId", x.provider, (l.ref->>'number')::int as number,
      l.unlinked_at is null and (l.ref->>'state' is null or l.ref->>'state' in ('open', 'draft') or l.ref->>'staleSince' is not null) as "isOpen"`
  const open = new Map<string, LinkedRequest>()
  for (const { isOpen, ...request } of rows) if (isOpen && open.size < READS_MAX) open.set(`${request.repositoryId}:${request.number}`, request)
  return { links: rows.length, open: [...open.values()] }
}

/** The addresses of pull requests that Specs kept by itself: each row has the repository's id. */
async function followAddresses(tx: OrgTx, renamed: readonly Renamed[]): Promise<number> {
  const runs = await tx.named('specs.renamed.runs')<{ id: string }>`
    update work_item_runs t set pr_url = ${movedSql(tx)} from ${relationOf(tx, renamed)}
    where t.org_id = ${tx.orgId} and t.repository_id = x.id and starts_with(lower(t.pr_url), lower(x."wasUrl") || '/') returning t.id`
  const exported = await tx.named('specs.renamed.exports')<{ id: string }>`
    update spec_exports t set pr_url = ${movedSql(tx)} from ${relationOf(tx, renamed)}, spec_project_repositories c
    where t.org_id = ${tx.orgId} and c.org_id = t.org_id and c.id = t.repository_id and c.git_repository_id = x.id and starts_with(lower(t.pr_url), lower(x."wasUrl") || '/')
    returning t.id`
  const fixes = await tx.named('specs.renamed.urgent_fixes')<{ id: string }>`
    update urgent_fixes t set pr_url = ${movedSql(tx)} from ${relationOf(tx, renamed)}
    where t.org_id = ${tx.orgId} and t.repository_id = x.id and starts_with(lower(t.pr_url), lower(x."wasUrl") || '/') returning t.id`
  return runs.length + exported.length + fixes.length
}

interface CodeRow {
  sourceId: string
  name: string
  path: string
  lineFrom: number
  lineTo: number
  lines: string | null
}

/** The next `LINES_AT_ONCE` sources of code with the earlier name; how many there were. */
async function followCode(tx: OrgTx, renamed: readonly Renamed[]): Promise<number> {
  const named = tx.fragment`${relationOf(tx, renamed)}
    join spec_project_repositories c on c.org_id = ${tx.orgId} and c.git_repository_id = x.id
    join requirement_source_code s on s.org_id = c.org_id and s.repository_id = c.id and lower(s.repository) = lower(x.was) and s.repository <> x.name`
  const found = await tx.named('specs.renamed.code')<{ id: string }>`select s.source_id as id from ${named} order by s.source_id limit ${LINES_AT_ONCE}`
  if (found.length === 0) return 0
  const ids = uuidArray(found.map((f) => f.id))
  // the sources before their lines, as a push to the repository and "Still right" have them
  await tx.named('specs.renamed.hold_sources')`select 1 from requirement_sources where org_id = ${tx.orgId} and id = any(${ids}::uuid[]) order by id for no key update`
  const rows = await tx.named('specs.renamed.code_lines')<CodeRow>`
    select s.source_id as "sourceId", x.name, s.path, s.line_from as "lineFrom", s.line_to as "lineTo", s.lines
    from ${named} where s.source_id = any(${ids}::uuid[]) order by s.source_id for no key update of s`
  const now = rows.map((r) => ({
    id: r.sourceId,
    name: r.name,
    sha: codeIdentity({ repository: r.name, path: r.path, lineFrom: r.lineFrom, lineTo: r.lineTo, text: r.lines }),
  }))
  await tx.named('specs.renamed.code_name')`
    update requirement_source_code s set repository = x.name from jsonb_to_recordset((${{ now }}::jsonb) -> 'now') as x(id uuid, name text)
    where s.org_id = ${tx.orgId} and s.source_id = x.id`
  await tx.named('specs.renamed.code_identity')`
    update requirement_sources s set quote_sha256 = x.sha from jsonb_to_recordset((${{ now }}::jsonb) -> 'now') as x(id uuid, sha text)
    where s.org_id = ${tx.orgId} and s.id = x.id and s.kind = 'code' and s.quote_sha256 is not null`
  return found.length
}

/** Does all of it for one organisation. `read` queues the read of an open pull request, in the transaction that gave its links the name. */
export async function followRenamed(
  deps: { db: Db; now: () => Date; read: (tx: OrgTx, request: LinkedRequest) => Promise<void> },
  orgId: string,
  earlier: readonly EarlierName[],
  at: Date,
): Promise<FollowedNames> {
  const out: FollowedNames = { links: 0, addresses: 0, watches: 0, code: 0 }
  const renamed = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const found = await renamedNow(tx, earlier)
      if (found.length === 0) return found
      const { links, open } = await followLinks(tx, found, at, deps.now())
      for (const request of open) await deps.read(tx, request)
      out.links = links
      out.addresses = await followAddresses(tx, found)
      out.watches = await renameWatches(tx, found.map((r) => ({ repositoryId: r.id, was: r.was, name: r.name })))
      await tx.named('specs.renamed.points')`
        update open_point_code t set repository = x.name from ${relationOf(tx, found)}, spec_project_repositories c
        where t.org_id = ${tx.orgId} and c.org_id = t.org_id and c.id = t.repository_id and c.git_repository_id = x.id and lower(t.repository) = lower(x.was)`
      return found
    },
    { name: 'specs.renamed.follow' },
  )
  if (renamed.length === 0) return out
  for (let some = LINES_AT_ONCE; some === LINES_AT_ONCE; out.code += some) some = await deps.db.withOrg(orgId, (tx) => followCode(tx, renamed), { name: 'specs.renamed.code' })
  return out
}

/** The job (worker role). */
export function registerRenamed(registry: JobRegistry, read: (tx: OrgTx, request: LinkedRequest) => Promise<void>): void {
  registry.register(RENAMED_JOB, {
    samplePayload: { repositories: [{ id: '01a2273d-97a2-7000-9e62-0000000000d1', full_name: 'acme/before', html_url: 'https://github.com/acme/before' }], at: '2026-12-29T14:00:00.000Z' },
    maxAttempts: 8,
    async handler(payload, ctx) {
      const renamed = renamedOf(payload)
      if (!ctx.orgId || !renamed) throw new Error(`${RENAMED_JOB} needs the job's organisation, payload.repositories and payload.at`)
      const followed = await followRenamed({ db: ctx.db, now: ctx.now, read }, ctx.orgId, renamed.earlier, renamed.at)
      ctx.log.info('Repositories have another name: what was kept with the earlier one follows', { event: 'specs.renamed', org_id: ctx.orgId, repositories: renamed.earlier.length, ...followed })
    },
  })
}
