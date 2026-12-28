/**
 * What was merged in the day before an alarm began and touches its service (BTN-4), so that the item can say "Began 12
 * minutes after pull request 219 was merged". A fact about times, never that one is the cause of the other.
 *
 * A pull request touches a service when its repository has the service's name, when its title or its branch names it, or
 * when it changed a file where the design says that the service's code lies, or in a folder with the service's name.
 *
 * The pull requests are the ones linked to the project's work items, and the merged ones of its connected repositories, read
 * from their hosts. A host that refuses, or whose reading is switched off, gives none; one that is down is an error, and the
 * job tries again. Nothing of a changed file is kept but whether it touches the service.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { AlarmMerge } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import { GitHubInstallationUnavailableError } from '../../modules/git/github/tokens.ts'
import { nameKey } from '../../specs/design-map/build.ts'
import { listPullRequests } from '../../specs/github/queries.ts'
import type { ConnectedHost } from '../../specs/repo-sync/host-error-types.ts'
import { hostOn, pullRequestsHost } from '../../specs/repo-sync/hosts.ts'
import { readChangedFiles, reading, urgentFixHost, type HostRepository } from '../../specs/urgent-fixes/host.ts'
import { serviceKey, type Place } from './parts.ts'

/** Merged pull requests read of one repository, and of how many of them the files are read. */
const LISTED = 50
const FILES_READ = 25
const REPOSITORIES = 10

/** How many merged ones of a repository are read at most: with so many there may be more. */
export const mostMerged = (provider: string): number => (provider === 'github' ? LISTED : FILES_READ)

export interface MergedRequest {
  repository: string
  number: number
  title: string
  url: string | null
  branch: string | null
  mergedAt: number
}

/** The hosts as this file reads them; a test gives its own. Null: nobody may read it. */
export interface MergeHosts {
  isOn(orgId: string, provider: string): boolean
  merged(orgId: string, repo: HostRepository, since: Date): Promise<MergedRequest[] | null>
  files(orgId: string, repo: HostRepository, number: number): Promise<string[] | null>
}

export function mergeHosts(deps: AppDeps): MergeHosts {
  const files = urgentFixHost(deps)
  const requests = pullRequestsHost(deps)
  const isOn = hostOn(deps)
  return {
    isOn: (orgId, provider) => provider !== 'generic' && provider !== 'import' && deps.flags.isEnabled('specs.pr_sync', { orgId }) && isOn(orgId, provider),
    async merged(orgId, repo, since) {
      const read = await reading(async (): Promise<MergedRequest[]> => {
        if (repo.provider === 'github') {
          if (!deps.git.tokens) throw new GitHubInstallationUnavailableError('removed')
          const { token } = await deps.git.tokens.installationToken({ orgId, installationId: repo.installationId, repositoryIds: [repo.id], permissionSet: 'spec_pr_sync', purpose: 'platform' })
          // the most recently updated first: one that was not touched since cannot have been merged since
          const found = (await listPullRequests(deps.git.client, token, repo.fullName, { states: ['MERGED'], max: LISTED, keep: (n) => Date.parse(n.updatedAt) >= since.getTime() })) ?? []
          return found.flatMap((n) => (n.mergedAt ? [{ repository: repo.fullName, number: n.number, title: n.title, url: n.url, branch: n.headRefName, mergedAt: Date.parse(n.mergedAt) }] : []))
        }
        const host = requests(orgId, { id: repo.id, installationId: repo.installationId, provider: repo.provider as ConnectedHost })
        const out: MergedRequest[] = []
        for (const { number } of await host.followedRequests({ state: 'merged', since }, FILES_READ)) {
          const pr = await host.followedRequest(number)
          if (pr?.mergedAt) out.push({ repository: repo.fullName, number, title: pr.title, url: pr.url, branch: pr.headRef, mergedAt: Date.parse(pr.mergedAt) })
        }
        return out
      })
      return typeof read === 'string' ? null : read
    },
    async files(orgId, repo, number) {
      const read = await readChangedFiles(files, orgId, repo, number)
      return typeof read === 'string' ? null : read.files.map((f) => f.path)
    },
  }
}

const isSame = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** Whether the names alone say that it is about the service. */
export function namesService(pr: Pick<MergedRequest, 'repository' | 'title' | 'branch'>, service: string): boolean {
  const key = serviceKey(service)
  if (serviceKey(pr.repository.split('/').at(-1)!) === key) return true
  // whole words: `cart` is not in "Shopping cartography"
  const words = (text: string): string[] => text.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean).map((w) => nameKey(w))
  return [pr.title, pr.branch ?? ''].some((text) => {
    const all = words(text)
    return all.some((_, i) => [1, 2, 3, 4].some((n) => i + n <= all.length && serviceKey(all.slice(i, i + n).join('')) === key))
  })
}

/** Whether a changed file lies with the service's code: at a place the design names, or in a folder with its name. */
export function touchesService(repository: string, files: readonly string[], service: string, code: readonly Place[]): boolean {
  const key = serviceKey(service)
  const places = code.filter((p) => (p.path !== '' || p.repository !== null) && (p.repository === null || isSame(p.repository, repository)))
  return files.some((file) => places.some((p) => p.path === '' || file === p.path || file.startsWith(`${p.path}/`)) || file.split('/').slice(0, -1).some((folder) => serviceKey(folder) === key))
}

const repositoriesOf = (tx: OrgTx, projectId: string) => tx.named('feedback.alarm_repositories')<HostRepository>`
  select r.id, r.installation_id as "installationId", r.full_name as "fullName", r.provider from spec_project_repositories c
    join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id and r.removed_at is null
  where c.org_id = ${tx.orgId} and c.project_id = ${projectId} order by c.created_at, c.id limit ${REPOSITORIES}`

/** The merged pull requests that the project's work items are linked to. */
async function linkedMerges(tx: OrgTx, projectId: string, since: Date): Promise<MergedRequest[]> {
  const rows = await tx.named('feedback.alarm_linked_merges')<{ repository: string; number: number; title: string | null; url: string | null; branch: string | null; mergedAt: string }>`
    select distinct on (lower(l.ref ->> 'repo'), l.ref ->> 'number') l.ref ->> 'repo' as repository, (l.ref ->> 'number')::int as number, l.ref ->> 'title' as title,
      l.ref ->> 'url' as url, l.ref ->> 'headRef' as branch, l.ref ->> 'mergedAt' as "mergedAt"
    from work_item_links l
    where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.kind = 'pull_request' and l.unlinked_at is null and l.ref ->> 'state' = 'merged'
      and l.ref ->> 'mergedAt' >= ${since.toISOString()} and l.ref ->> 'number' ~ '^[1-9][0-9]{0,8}$' and l.ref ->> 'repo' is not null
    order by lower(l.ref ->> 'repo'), l.ref ->> 'number', l.ref ->> 'mergedAt' desc limit 500`
  return rows.map((r) => ({ ...r, title: r.title ?? '', mergedAt: Date.parse(r.mergedAt) })).filter((r) => !Number.isNaN(r.mergedAt))
}

export interface MergesOfProject {
  /** Null: no repository is connected, or nobody could read one, and no work item is linked to a merged pull request. */
  before(service: string | null, beganAt: Date, code: readonly Place[]): Promise<AlarmMerge[] | null>
}

/**
 * The merges of a project since `since`, read once for all its alarms. With `isLast` an error of a host (it is down) leaves that
 * repository out instead of being thrown.
 */
export async function mergesOfProject(
  db: Db,
  hosts: MergeHosts,
  at: { orgId: string; projectId: string; since: Date; isLast: boolean },
  limits: { withinMs: number; most: number },
  failed: (err: unknown) => void,
): Promise<MergesOfProject> {
  const { repositories, linked } = await db.withOrg(at.orgId, async (tx) => ({ repositories: await repositoriesOf(tx, at.projectId), linked: await linkedMerges(tx, at.projectId, at.since) }), { name: 'feedback.alarm_repositories' })
  const orLeaveOut = async <T>(read: () => Promise<T>): Promise<T | null> => {
    try {
      return await read()
    } catch (err) {
      if (!at.isLast) throw err
      failed(err)
      return null
    }
  }
  const all = new Map(linked.map((m) => [`${m.repository.toLowerCase()}#${m.number}`, m]))
  let couldRead = linked.length > 0
  for (const repo of repositories) {
    if (!hosts.isOn(at.orgId, repo.provider)) continue
    const found = await orLeaveOut(() => hosts.merged(at.orgId, repo, at.since))
    couldRead ||= found !== null
    for (const m of found ?? []) all.set(`${m.repository.toLowerCase()}#${m.number}`, m)
  }
  const newest = [...all.values()].sort((a, b) => b.mergedAt - a.mergedAt)
  const files = new Map<MergedRequest, string[] | null>()
  const filesOf = async (m: MergedRequest): Promise<string[] | null> => {
    if (files.has(m)) return files.get(m)!
    const repo = repositories.find((r) => isSame(r.fullName, m.repository))
    const read = files.size < FILES_READ && repo && hosts.isOn(at.orgId, repo.provider) ? await orLeaveOut(() => hosts.files(at.orgId, repo, m.number)) : null
    files.set(m, read)
    return read
  }
  return {
    async before(service, beganAt, code) {
      // without a service nobody can say which of them touch it
      if (!couldRead || !service) return null
      const out: AlarmMerge[] = []
      const began = beganAt.getTime()
      for (const m of newest) {
        if (out.length >= limits.most) break
        if (m.mergedAt > began || m.mergedAt < began - limits.withinMs) continue
        if (!namesService(m, service) && !touchesService(m.repository, (await filesOf(m)) ?? [], service, code)) continue
        out.push({ repository: m.repository.slice(0, 400), number: m.number, title: m.title.slice(0, 1000), url: m.url && m.url.startsWith('https://') ? m.url.slice(0, 2048) : null, mergedAt: new Date(m.mergedAt).toISOString(), minutesBefore: Math.floor((began - m.mergedAt) / 60_000) })
      }
      return out
    },
  }
}
