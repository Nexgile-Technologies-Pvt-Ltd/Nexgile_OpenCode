/**
 * Applying one pull request as GitHub shows it now to the work items of an organisation (SPC-12 steps 2 to 4). Every
 * read of a pull request ends here, whatever started it (a delivery, a link made on the item, the reconciliation, a
 * backfill), so the order of deliveries does not matter: the state stored on each link is compared with the state read,
 * and the status rules run only when it changed or the link is new.
 *
 * One organisation transaction per pull request, under an advisory lock on it, so two reads of the same pull request
 * at the same moment apply one after the other and the second finds nothing changed:
 *
 * 1. The projects of the organisation connected to the repository (not archived). None: nothing is done.
 * 2. Mentions (`mentions.ts`) whose key is one of those projects' and whose item exists are linked (origin `mention`),
 *    at most `MENTIONS_PER_PR`. A pull request linked to the item already (any origin), or whose link to it a person
 *    removed, is not linked again. The description of an export (SPC-13) is Nexgile's own text, with every work item of
 *    the documents in it: it says nothing about work that the pull request does, so only its title and branch count.
 * 3. Each active link of the pull request in those projects gets the pull request's `ref`; a pull request GitHub no
 *    longer returns keeps its state and gets `staleSince`.
 * 4. The status rules (`status-rules.ts`) run for the items whose link is new or whose state changed, with the
 *    project's switches; a change is written with source `github` and the pull request. A backfill's read of a merged
 *    pull request runs them only where the link was known as open or a draft (`ApplyOptions.rules`).
 *
 * The organisation comes from the installation (PLT-05 routes each delivery to the organisation that owns it), so a
 * pull request of one organisation's repository never reaches another organisation's items, whatever their keys.
 */
import type { OrgTx } from '@nexgile/db'
import type { WorkItemStatus } from '@nexgile/platform-client'
import { readOnlyRow } from '../authz.ts'
import { isExportBranch } from '../repo-sync/store.ts'
import { uuidArray } from '../work-items/rules.ts'
import { applyStatusFromGitHub, linkPullRequestFromGitHub } from '../work-items/service.ts'
import type { WorkItemsContext } from '../work-items/service.ts'
import { MENTIONS_PER_PR, mentionedKeys, type Mention } from './mentions.ts'
import { pullRequestRef, type PullRequestNode, type PullRequestRefData } from './queries.ts'
import { nextStatusFromPullRequests, prSyncSettingsOf, type PrSyncSettings, type PullRequestState } from './status-rules.ts'

/** A repository as the sync reads it (PLT-05's `repositories` row). */
export interface SyncRepository {
  id: string
  /** `owner/name` as GitHub spells it now. */
  fullName: string
  installationId: string
}

export interface ConnectedProject {
  projectId: string
  key: string
  settings: PrSyncSettings
}

interface LinkRow {
  id: string
  itemId: string
  projectId: string
  ref: Partial<PullRequestRefData> & { repo: string; number: number }
  origin: string
  unlinkedAt: Date | null
}

export interface StatusMove {
  itemId: string
  key: string
  from: WorkItemStatus
  to: WorkItemStatus
}

export interface ApplyResult {
  /** `not_connected`: no project of the organisation is connected to the repository. */
  result: 'applied' | 'not_connected'
  /** Keys linked by this read (origin `mention`). */
  linked: string[]
  /** Status changes this read made. */
  moved: StatusMove[]
  /** Active links whose `ref` changed (state, checks, review, title, ...). */
  refreshed: number
  /** Keys the pull request names beyond `MENTIONS_PER_PR` items (the PR comment's note). */
  overLimit: string[]
  /** The projects whose items the pull request is linked to now, with their switches. */
  projects: ConnectedProject[]
}

export interface ApplyOptions {
  /**
   * Run the status rules for every link that is new or changed. A backfill sets it for open pull requests only, so an
   * old merge does not close an item: without it, the rules run only for a link that this app knew as open or a
   * draft, whose merge is news that GitHub's webhook did not bring.
   */
  rules: boolean
  /** When the read happened (the clock of `staleSince`). */
  at: Date
}

// Arrays are bound as PostgreSQL array literals (`'{a,b}'::uuid[]`), as elsewhere in Specs.

/** `{1,2}` for `::int[]`. */
export function intArray(values: readonly number[]): string {
  for (const v of values) if (!Number.isSafeInteger(v)) throw new TypeError('pr_sync: not a whole number')
  return `{${values.join(',')}}`
}
/** `{"a","b\\"c"}` for `::text[]`: every element quoted, backslashes and double quotes escaped. */
/** `{"a","b \\"c\\""}` for `::text[]`: every element quoted, backslashes and double quotes escaped. */
export function quotedTextArray(values: readonly string[]): string {
  return `{${values.map((v) => `"${v.replace(/[\\"]/g, (ch) => `\\${ch}`)}"`).join(',')}}`
}

/** The projects of the transaction's organisation connected to the repository, not archived and not read only (RPL-9). */
export async function connectedProjects(tx: OrgTx, repositoryId: string): Promise<ConnectedProject[]> {
  const rows = await tx.named('specs.pr_sync.connected_projects')<{ projectId: string; key: string; settings: unknown }>`
    select p.id as "projectId", p.key, p.settings
    from spec_project_repositories c join spec_projects p on p.id = c.project_id and p.org_id = c.org_id
    where c.org_id = ${tx.orgId} and c.git_repository_id = ${repositoryId} and p.archived_at is null and not ${readOnlyRow(tx)}
    order by p.key`
  return rows.map((r) => ({ projectId: r.projectId, key: r.key, settings: prSyncSettingsOf(r.settings) }))
}

const isOpen = (state: PullRequestState | null | undefined): boolean => state === 'open' || state === 'draft'

/** Every link (active or not) of the pull request on items of `projectIds`. */
async function linksOf(tx: OrgTx, repo: string, number: number, projectIds: readonly string[]): Promise<LinkRow[]> {
  if (projectIds.length === 0) return []
  return tx.named('specs.pr_sync.links_of_pr')<LinkRow>`
    select id, item_id as "itemId", project_id as "projectId", ref, origin, unlinked_at as "unlinkedAt"
    from work_item_links
    where org_id = ${tx.orgId} and kind = 'pull_request' and lower(ref->>'repo') = lower(${repo}) and ref->>'number' = ${String(number)}
      and project_id = any(${uuidArray(projectIds)}::uuid[])
    order by created_at, id`
}

/**
 * The items of `mentions` that exist in `projects` (by key), in mention order, at most `MENTIONS_PER_PR`. An item the
 * description names only in passing ("GOV-16 stays a separate task") counts when no other item is named: otherwise the
 * merge of this pull request would make work Done that nobody has started.
 */
export async function mentionedItems(tx: OrgTx, mentions: readonly Mention[], projects: readonly Pick<ConnectedProject, 'projectId' | 'key'>[]): Promise<{ items: { id: string; projectId: string; key: string }[]; overLimit: string[] }> {
  const byKey = new Map(projects.map((p) => [p.key, p.projectId]))
  const wanted = mentions.filter((m) => byKey.has(m.projectKey))
  if (wanted.length === 0) return { items: [], overLimit: [] }
  const rows = await tx.named('specs.pr_sync.mentioned_items')<{ id: string; projectId: string; number: number }>`
    select w.id, w.project_id as "projectId", w.number
    from work_items w left join specs s on s.id = w.spec_id and s.org_id = w.org_id
    where w.org_id = ${tx.orgId} and w.project_id = any(${uuidArray([...new Set(wanted.map((m) => byKey.get(m.projectKey)!))])}::uuid[])
      and w.number = any(${intArray(wanted.map((m) => m.number))}::int[]) and s.deleted_at is null`
  const found = new Map(rows.map((r) => [`${r.projectId}:${r.number}`, r]))
  const rowOf = (m: Mention) => found.get(`${byKey.get(m.projectKey)}:${m.number}`)
  const claimsOne = wanted.some((m) => !m.inPassing && rowOf(m))
  const items: { id: string; projectId: string; key: string }[] = []
  const overLimit: string[] = []
  for (const m of wanted) {
    const row = rowOf(m)
    if (!row || (m.inPassing && claimsOne)) continue
    if (items.length < MENTIONS_PER_PR) items.push({ id: row.id, projectId: row.projectId, key: m.key })
    else overLimit.push(m.key)
  }
  return { items, overLimit }
}

/** The PR's `ref` fields that matter for a change (everything but the read time). */
function sameRef(a: Partial<PullRequestRefData>, b: Partial<PullRequestRefData>): boolean {
  const keys: (keyof PullRequestRefData)[] = ['repo', 'url', 'title', 'state', 'checks', 'review', 'headRef', 'author', 'updatedAt', 'mergedAt', 'staleSince']
  return keys.every((k) => (a[k] ?? null) === (b[k] ?? null))
}

/** `<owner>/<repo>#<number>`: the history's `source_ref` of a change this pull request made. */
export const pullRequestSourceRef = (repo: string, number: number) => `${repo}#${number}`.slice(0, 300)

/**
 * Apply `node` (null: GitHub did not return pull request `number`) of `repo` inside `tx` (an organisation
 * transaction of the repository's organisation). See the file comment.
 */
export async function applyPullRequest(tx: OrgTx, c: WorkItemsContext, repo: SyncRepository, number: number, node: PullRequestNode | null, opts: ApplyOptions): Promise<ApplyResult> {
  await tx.named('specs.pr_sync.lock')`select pg_advisory_xact_lock(hashtextextended(${`specs.pr:${repo.id}:${number}`}, 0))`
  const projects = await connectedProjects(tx, repo.id)
  const out: ApplyResult = { result: 'applied', linked: [], moved: [], refreshed: 0, overLimit: [], projects: [] }
  if (projects.length === 0) return { ...out, result: 'not_connected' }
  const links = await linksOf(tx, repo.fullName, number, projects.map((p) => p.projectId))
  const at = opts.at.toISOString()
  const ref: PullRequestRefData | null = node ? pullRequestRef(repo.fullName, node, at) : null

  // 2. links from mentions
  const fresh = new Set<string>()
  const exported = !!node && (await isExportBranch(tx, repo.id, node.headRefName))
  const named = new Set<string>()
  if (node && ref) {
    const { items, overLimit } = await mentionedItems(tx, mentionedKeys({ title: node.title, body: exported ? null : node.body, headRef: node.headRefName }), projects)
    out.overLimit = overLimit
    for (const item of items) named.add(item.id)
    for (const item of items) {
      // linked already with any origin, or a link a person removed: never added again by a mention
      if (links.some((l) => l.itemId === item.id)) continue
      const link = await linkPullRequestFromGitHub(tx, c, item.id, { ...ref }, pullRequestSourceRef(repo.fullName, number))
      if (!link) continue
      fresh.add(link.id)
      out.linked.push(item.key)
      links.push({ id: link.id, itemId: item.id, projectId: item.projectId, ref: { ...ref }, origin: 'mention', unlinkedAt: null })
    }
  }

  // 3. each active link's ref
  const active = links.filter((l) => l.unlinkedAt === null)
  const changedItems = new Set<string>()
  /** Items whose link was known as open or a draft and is neither any more. */
  const endedItems = new Set<string>()
  for (const link of active) {
    const before = link.ref
    const next: Partial<PullRequestRefData> & { repo: string; number: number } = ref ? { ...ref } : { ...before, repo: repo.fullName, staleSince: before.staleSince ?? at }
    if (!fresh.has(link.id) && sameRef(before, next)) continue
    await tx.named('specs.pr_sync.link_ref')`
      update work_item_links set ref = ${JSON.stringify(next)}::text::jsonb where id = ${link.id} and org_id = ${tx.orgId}`
    if (!fresh.has(link.id)) out.refreshed += 1
    link.ref = next
    // the description of an export linked the item, before such descriptions stopped counting: its merge finishes nothing
    if (exported && link.origin === 'mention' && !named.has(link.itemId)) continue
    if (fresh.has(link.id) || (before.state ?? null) !== (next.state ?? null)) changedItems.add(link.itemId)
    if (!fresh.has(link.id) && isOpen(before.state) && !isOpen(next.state)) endedItems.add(link.itemId)
  }

  // 4. the status rules
  if (node) {
    for (const itemId of opts.rules ? changedItems : endedItems) {
      const link = active.find((l) => l.itemId === itemId)!
      const project = projects.find((p) => p.projectId === link.projectId)!
      const move = await moveItem(tx, c, itemId, project.settings, pullRequestSourceRef(repo.fullName, number))
      if (move) out.moved.push(move)
    }
  }
  const linkedProjects = new Set(active.map((l) => l.projectId))
  out.projects = projects.filter((p) => linkedProjects.has(p.projectId))
  return out
}

/** The item's status by the rules over all its active pull request links; written with source `github`. */
async function moveItem(tx: OrgTx, c: WorkItemsContext, itemId: string, settings: PrSyncSettings, sourceRef: string): Promise<StatusMove | null> {
  if (!settings.moveItems) return null
  const rows = await tx.named('specs.pr_sync.item_for_rules')<{ status: WorkItemStatus; blockedSource: string | null; key: string }>`
    select w.status, w.blocked_source as "blockedSource", p.key || '-' || w.number as key
    from work_items w join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
    where w.id = ${itemId} and w.org_id = ${tx.orgId}
    for update of w`
  const item = rows[0]
  if (!item) return null
  const prs = await tx.named('specs.pr_sync.item_pr_states')<{ state: PullRequestState | null }>`
    select ref->>'state' as state from work_item_links
    where org_id = ${tx.orgId} and item_id = ${itemId} and kind = 'pull_request' and unlinked_at is null`
  const to = nextStatusFromPullRequests(item, prs, settings)
  if (!to) return null
  const after = await applyStatusFromGitHub(tx, c, itemId, to, sourceRef)
  return after ? { itemId, key: item.key, from: item.status, to } : null
}
