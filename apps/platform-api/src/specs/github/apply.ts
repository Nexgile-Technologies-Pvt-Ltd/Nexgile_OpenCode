/**
 * Applying one pull request as its Git host shows it now to the work items of an organisation (SPC-12 steps 2 to 4). Every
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
 *    A cloud run links its pull request to every task of its story (origin `thread`, HND-02) before anybody has read
 *    what the pull request says. The link of a task that the description leaves out (`leftOut`) is taken away here,
 *    and the task is Ready again when the run had moved it: the merge would otherwise finish work that the agent says
 *    it did not do (#1835). The run does not link it again.
 *    A pull request that takes another one back (`Revert "NEX-12 …"`) is linked to the items of that one as such (`takesBack`), also to
 *    those that only the link of the other names: its merge finishes nothing, and a Done that the merge had set ends with it.
 * 3. Each active link of the pull request in those projects gets the pull request's `ref`; a pull request the host no
 *    longer returns keeps its state and gets `staleSince`.
 * 4. The status rules (`status-rules.ts`) run for the items whose link is new or whose state changed, with the
 *    project's switches; a change is written with the host as its source and the pull request. A backfill's read of a merged
 *    pull request runs them only where the link was known as open or a draft, or was never read (`ApplyOptions.rules`).
 *
 * The organisation comes from the installation or the connection (each delivery goes to the organisation that owns it), so a
 * pull request of one organisation's repository never reaches another organisation's items, whatever their keys.
 */
import type { OrgTx } from '@nexgile/db'
import type { PullRequestHost, WorkItemStatus } from '@nexgile/platform-client'
import { queueVerdictsAbout } from '../../feedback/verdict-queue.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { tellTogether } from '../../notifications/together.ts'
import { readOnlyRow } from '../authz.ts'
import { isExportBranch } from '../repo-sync/store.ts'
import { notifyTakenBack } from '../work-items/notify.ts'
import { keyOf, lockItems, type WorkItemRow } from '../work-items/records.ts'
import { uuidArray } from '../work-items/rules.ts'
import type { FollowedRequest } from '../repo-sync/followed-request.ts'
import { pullRequestName } from '../repo-sync/host-pages.ts'
import { applyStatusFromPullRequest, linkMentioned, unlinkLeftOut, type PullRequestSource, type WorkItemsContext } from '../work-items/service.ts'
import { leftOut, MENTIONS_PER_PR, mentionedKeys, requestsTakenBack, type Mention } from './mentions.ts'
import { pullRequestRef, type PullRequestRefData } from './queries.ts'
import { countingStates, nextStatusFromPullRequests, prSyncSettingsOf, type LinkedRequestState, type PrSyncSettings } from './status-rules.ts'

/** A repository as the sync reads it (PLT-05's `repositories` row). */
export interface SyncRepository {
  id: string
  provider: PullRequestHost
  /** `owner/name` as the host spells it now. */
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
  /** Keys of the tasks a cloud run linked whose link this read took away: the description leaves them out. */
  leftOut: string[]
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
   * draft, whose merge is news that no webhook brought, and for one that was made on the item (by a person, an agent
   * or a cloud run) and could not be read until now.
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

export const isOpen = (state: string | null | undefined): boolean => state === 'open' || state === 'draft'

/** Every link (active or not) of the pull request on items of `projectIds`. */
async function linksOf(tx: OrgTx, repo: SyncRepository, number: number, projectIds: readonly string[]): Promise<LinkRow[]> {
  if (projectIds.length === 0) return []
  return tx.named('specs.pr_sync.links_of_pr')<LinkRow>`
    select id, item_id as "itemId", project_id as "projectId", ref, origin, unlinked_at as "unlinkedAt"
    from work_item_links
    where org_id = ${tx.orgId} and kind = 'pull_request' and coalesce(ref->>'provider', 'github') = ${repo.provider} and lower(ref->>'repo') = lower(${repo.fullName}) and ref->>'number' = ${String(number)}
      and project_id = any(${uuidArray(projectIds)}::uuid[])
    order by created_at, id`
}

type ItemForRules = Pick<WorkItemRow, 'status' | 'blockedSource' | 'projectId' | 'projectKey' | 'number' | 'assigneeId' | 'createdBy' | 'blockedReason'>

export interface MentionedItem {
  id: string
  projectId: string
  key: string
  /** The pull request takes the item's change out of the code. */
  takesBack: boolean
}

/**
 * The items of `mentions` that exist in `projects` (by key), in mention order, at most `MENTIONS_PER_PR`. An item the
 * description names only in passing ("GOV-16 stays a separate task") counts when no other item is named: otherwise the
 * merge of this pull request would make work Done that nobody has started.
 */
export async function mentionedItems(tx: OrgTx, mentions: readonly Mention[], projects: readonly Pick<ConnectedProject, 'projectId' | 'key'>[]): Promise<{ items: MentionedItem[]; overLimit: string[]; claimed: string[]; inPassing: string[] }> {
  const byKey = new Map(projects.map((p) => [p.key, p.projectId]))
  const wanted = mentions.filter((m) => byKey.has(m.projectKey))
  if (wanted.length === 0) return { items: [], overLimit: [], claimed: [], inPassing: [] }
  const rows = await tx.named('specs.pr_sync.mentioned_items')<{ id: string; projectId: string; number: number }>`
    select w.id, w.project_id as "projectId", w.number
    from work_items w left join specs s on s.id = w.spec_id and s.org_id = w.org_id
    where w.org_id = ${tx.orgId} and w.project_id = any(${uuidArray([...new Set(wanted.map((m) => byKey.get(m.projectKey)!))])}::uuid[])
      and w.number = any(${intArray(wanted.map((m) => m.number))}::int[]) and s.deleted_at is null`
  const found = new Map(rows.map((r) => [`${r.projectId}:${r.number}`, r]))
  const rowOf = (m: Mention) => found.get(`${byKey.get(m.projectKey)}:${m.number}`)
  const claimsOne = wanted.some((m) => !m.inPassing && rowOf(m))
  const items: MentionedItem[] = []
  const overLimit: string[] = []
  for (const m of wanted) {
    const row = rowOf(m)
    if (!row || (m.inPassing && claimsOne)) continue
    if (items.length < MENTIONS_PER_PR) items.push({ id: row.id, projectId: row.projectId, key: m.key, takesBack: !!m.takesBack })
    else overLimit.push(m.key)
  }
  // every item the pull request says it does, and every one it only names: `leftOut` reads both, past the limit too
  const named = (inPassing: boolean) => wanted.flatMap((m) => (!!m.inPassing === inPassing ? [rowOf(m)?.id] : [])).filter((id): id is string => id !== undefined)
  return { items, overLimit, claimed: named(false), inPassing: named(true) }
}

/**
 * The named items, and those whose linked pull request this one takes back by its number: the item of a pull request that was linked by hand or by an agent is
 * named in no title. What takes back a pull request that took the item's change back does the work again.
 */
async function withTakenBack(tx: OrgTx, repo: SyncRepository, pr: FollowedRequest, named: readonly MentionedItem[], projects: readonly ConnectedProject[]): Promise<MentionedItem[]> {
  const out = new Map(named.map((item) => [item.id, item]))
  for (const number of requestsTakenBack(pr, repo.fullName)) {
    if (number === pr.number) continue
    for (const link of await linksOf(tx, repo, number, projects.map((p) => p.projectId))) {
      const known = out.get(link.itemId)
      // the item that this pull request says it does itself: `NEX-20 Revert "NEX-12 …"` with the number of NEX-20's own pull request
      if (link.unlinkedAt !== null || (known && !known.takesBack && !link.ref.takesBack)) continue
      const [row] = known ? [known] : await tx.named('specs.pr_sync.taken_back_item')<{ key: string }>`
        select p.key || '-' || w.number as key from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id where w.org_id = ${tx.orgId} and w.id = ${link.itemId}`
      if (row && (known || out.size < MENTIONS_PER_PR)) out.set(link.itemId, { id: link.itemId, projectId: link.projectId, key: row.key, takesBack: !link.ref.takesBack })
    }
  }
  return [...out.values()]
}

/** The PR's `ref` fields that matter for a change (everything but the read time). */
function sameRef(a: Partial<PullRequestRefData>, b: Partial<PullRequestRefData>): boolean {
  const keys: (keyof PullRequestRefData)[] = ['repo', 'url', 'title', 'state', 'checks', 'review', 'headRef', 'author', 'updatedAt', 'mergedAt', 'staleSince', 'takesBack']
  return keys.every((k) => (a[k] ?? null) === (b[k] ?? null))
}

/** The history's source of a change that this pull request made: `acme/web#12`, or `acme/api!42` as GitLab and Azure DevOps write it. */
export const sourceOf = (repo: SyncRepository, number: number): PullRequestSource => ({ host: repo.provider, name: pullRequestName(repo, number).slice(0, 300) })

/**
 * Apply `pr` (null: the host did not return pull request `number`) of `repo` inside `tx` (an organisation
 * transaction of the repository's organisation). See the file comment.
 */
export async function applyPullRequest(tx: OrgTx, c: WorkItemsContext, repo: SyncRepository, number: number, pr: FollowedRequest | null, opts: ApplyOptions): Promise<ApplyResult> {
  await tx.named('specs.pr_sync.lock')`select pg_advisory_xact_lock(hashtextextended(${`specs.pr:${repo.id}:${number}`}, 0))`
  const projects = await connectedProjects(tx, repo.id)
  const out: ApplyResult = { result: 'applied', linked: [], moved: [], leftOut: [], refreshed: 0, overLimit: [], projects: [] }
  if (projects.length === 0) return { ...out, result: 'not_connected' }
  const findLinks = () => linksOf(tx, repo, number, projects.map((p) => p.projectId))
  let links = await findLinks()
  // The items before their links, and all at once: somebody who deletes one of them, or takes this pull request off it, has the item and then asks
  // for the link. What they did while this waited is read again.
  const lockAll = async (named: readonly MentionedItem[]) => {
    const ids = [...links.filter((l) => l.unlinkedAt === null).map((l) => l.itemId), ...named.map((item) => item.id)]
    if (ids.length === 0) return
    await lockItems(tx, ids)
    links = await findLinks()
  }
  const at = opts.at.toISOString()
  const ref: PullRequestRefData | null = pr ? pullRequestRef(repo, pr) : null
  const source = sourceOf(repo, number)

  // 2. links from mentions
  const fresh = new Set<string>()
  /** By item: whether this pull request takes its change back (true) or does its work (false), of those that it names. */
  const takesBack = new Map<string, boolean>()
  const exported = !!pr && (await isExportBranch(tx, repo.id, pr.headRef))
  const named = new Set<string>()
  if (pr && ref) {
    const { items: mentioned, overLimit, claimed, inPassing } = await mentionedItems(tx, mentionedKeys(exported ? { ...pr, body: null } : pr), projects)
    out.overLimit = overLimit
    const items = exported ? mentioned : await withTakenBack(tx, repo, pr, mentioned, projects)
    await lockAll(items)
    for (const item of items) {
      named.add(item.id)
      takesBack.set(item.id, item.takesBack)
    }
    // what a cloud run linked for its story and the description leaves out (before the mentions: such a link is never
    // made again by one)
    const byRun = links.filter((l) => l.unlinkedAt === null && l.origin === 'thread')
    for (const itemId of leftOut(byRun.map((l) => l.itemId), new Set(claimed), new Set(inPassing))) {
      const link = byRun.find((l) => l.itemId === itemId)!
      const gone = await unlinkLeftOut(tx, c, itemId, link.id, source)
      if (!gone) continue
      link.unlinkedAt = opts.at
      out.leftOut.push(gone.key)
      if (gone.from) out.moved.push({ itemId, key: gone.key, from: gone.from, to: 'ready' })
    }
    for (const item of items) {
      // linked already with any origin, or a link a person removed: never added again by a mention
      if (links.some((l) => l.itemId === item.id)) continue
      const own = { ...ref, ...(item.takesBack ? { takesBack: true as const } : {}) }
      const link = await linkMentioned(tx, c, item.id, own, source)
      if (!link) continue
      fresh.add(link.id)
      out.linked.push(item.key)
      links.push({ id: link.id, itemId: item.id, projectId: item.projectId, ref: own, origin: 'mention', unlinkedAt: null })
    }
  } else await lockAll([])

  // 3. each active link's ref
  const active = links.filter((l) => l.unlinkedAt === null)
  const changedItems = new Set<string>()
  /** Items whose link was known as open or a draft, or was never read, and whose pull request is neither open nor a draft now. */
  const endedItems = new Set<string>()
  /** Items whose change this pull request takes back, and it was merged since the last read. */
  const takenBackItems = new Set<string>()
  /** By project: the items that a merge made live, or whose merge is another one now (FDB-1: feedback about them may be answered, or be back again). */
  const mergedItems = new Map<string, string[]>()
  for (const link of active) {
    const before = link.ref
    const next: Partial<PullRequestRefData> & { repo: string; number: number } = ref
      ? { ...ref, ...((takesBack.get(link.itemId) ?? before.takesBack) ? { takesBack: true as const } : {}) }
      : { ...before, repo: repo.fullName, staleSince: before.staleSince ?? at }
    if (!fresh.has(link.id) && sameRef(before, next)) continue
    await tx.named('specs.pr_sync.link_ref')`
      update work_item_links set ref = ${JSON.stringify(next)}::text::jsonb where id = ${link.id} and org_id = ${tx.orgId}`
    if (!fresh.has(link.id)) out.refreshed += 1
    link.ref = next
    if ((fresh.has(link.id) ? null : (before.mergedAt ?? null)) !== (next.mergedAt ?? null)) mergedItems.set(link.projectId, [...(mergedItems.get(link.projectId) ?? []), link.itemId])
    // the description of an export linked the item, before such descriptions stopped counting: its merge finishes nothing
    if (exported && link.origin === 'mention' && !named.has(link.itemId)) continue
    if (next.takesBack) {
      // only its merge says something about the item: whoever opened the item again does not find it Done because somebody opens or closes this one
      if (next.state !== 'merged' || (!fresh.has(link.id) && before.state === 'merged')) continue
      takenBackItems.add(link.itemId)
    }
    if (fresh.has(link.id) || (before.state ?? null) !== (next.state ?? null) || (before.takesBack && !next.takesBack)) changedItems.add(link.itemId)
    if (!fresh.has(link.id) && (!before.state || isOpen(before.state)) && !isOpen(next.state)) endedItems.add(link.itemId)
  }

  // 4. the status rules
  if (pr) {
    // a pull request that takes back one of many items tells each person once
    const together = c.notifier ? tellTogether(c.notifier, ['itemKey']) : null
    for (const itemId of opts.rules ? changedItems : endedItems) {
      const link = active.find((l) => l.itemId === itemId)!
      const project = projects.find((p) => p.projectId === link.projectId)!
      const move = await moveItem(tx, c, itemId, project.settings, source, takenBackItems.has(itemId), together?.notifier)
      if (move) out.moved.push(move)
    }
    await together?.send(tx)
  }
  for (const [projectId, workItemIds] of mergedItems) await queueVerdictsAbout(tx, projectId, { workItemIds }, opts.at.getTime())
  const linkedProjects = new Set(active.map((l) => l.projectId))
  out.projects = projects.filter((p) => linkedProjects.has(p.projectId))
  return out
}

/**
 * The item's status by the rules over all its active pull request links; written with the pull request as its source. Where the pull request took
 * the item's change back, whoever has the item is told, also when it keeps its status.
 */
async function moveItem(tx: OrgTx, c: WorkItemsContext, itemId: string, settings: PrSyncSettings, source: PullRequestSource, isTakenBack: boolean, notifier: SpecsNotifier | undefined): Promise<StatusMove | null> {
  if (!settings.moveItems && !isTakenBack) return null
  // The lock that every other change of an item takes, and not more. `for update` also waits for whoever only names the item: a cloud run that
  // reports this pull request at the same moment has written a row that does, and waits for the item, which this transaction has changed already
  const rows = await tx.named('specs.pr_sync.item_for_rules')<ItemForRules>`
    select w.status, w.blocked_source as "blockedSource", w.project_id as "projectId", p.key as "projectKey", w.number, w.assignee_user_id as "assigneeId",
      w.created_by as "createdBy", w.blocked_reason as "blockedReason"
    from work_items w join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
    where w.id = ${itemId} and w.org_id = ${tx.orgId}
    for no key update of w`
  const item = rows[0]
  if (!item) return null
  const prs = await tx.named('specs.pr_sync.item_pr_states')<LinkedRequestState>`
    select ref->>'state' as state, ref->>'mergedAt' as "mergedAt", ref->>'takesBack' = 'true' as "takesBack" from work_item_links
    where org_id = ${tx.orgId} and item_id = ${itemId} and kind = 'pull_request' and unlinked_at is null`
  const to = nextStatusFromPullRequests(item, prs, settings, isTakenBack)
  const after = to && (await applyStatusFromPullRequest(tx, c, itemId, to, source))
  // whoever opened the item again knows it already, and what was merged once more after it is in the code
  if (isTakenBack && (after || item.status === 'done' || item.status === 'in_review') && !countingStates(prs).includes('merged')) await notifyTakenBack(tx, notifier, item, source.name, !after && item.status === 'done')
  return after ? { itemId, key: keyOf(item), from: item.status, to: after.status } : null
}
