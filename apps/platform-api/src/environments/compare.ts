/**
 * What changed from one build to another (MCH-4): the descriptions, the packages and the commits. All of it is code of the repositories, so the caller
 * has asked whether it is open to the person (handlers.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { ENVIRONMENTS_LIMITS, isActiveBuild, type EnvironmentComparison } from '@nexgile/platform-client'
import { differenceOf, type ChangedPackage, type ListedPackage } from '@nexgile/shared/lock-packages'
import { ApiError } from '../http/errors.ts'
import { comparePage } from '../specs/repo-sync/host-pages.ts'
import type { StoredPackage } from './answer.ts'
import { readBuildOfNumber, readPackages, uuids, type BuildRow } from './store.ts'
import { buildJson, namesOf } from './view.ts'

const VERSIONS_MAX = 50
const listed = (packages: readonly StoredPackage[]): ListedPackage[] => packages.map(([ecosystem, name, version, isDirect]) => ({ ecosystem, name, version, isDirect: isDirect === 1 }))
const shown = (packages: readonly ChangedPackage[]) => packages.slice(0, ENVIRONMENTS_LIMITS.comparedPackages).map((p) => ({ ...p, from: p.from.slice(0, VERSIONS_MAX), to: p.to.slice(0, VERSIONS_MAX) }))

/** The files whose text differs. One whose text was too large to keep counts as the same, unless it is new or gone. */
function filesOf(from: BuildRow, to: BuildRow): EnvironmentComparison['files'] {
  const of = (build: BuildRow) => new Map((build.reading?.files ?? []).map((file) => [JSON.stringify([file.repository, file.path]), file]))
  const [old, now] = [of(from), of(to)]
  return [...new Set([...now.keys(), ...old.keys()])].flatMap((key) => {
    const [a, b] = [old.get(key), now.get(key)]
    if (a && b && a.text === b.text) return []
    const { repository, path } = (b ?? a)!
    return [{ repository, path, from: a?.text ?? null, to: b?.text ?? null }]
  })
}

async function commitsOf(tx: OrgTx, from: BuildRow, to: BuildRow): Promise<EnvironmentComparison['commits']> {
  const ids = [...new Set([...to.commits, ...from.commits].map((c) => c.repositoryId))]
  if (ids.length === 0) return []
  const rows = await tx.named('environments.compared_repositories')<{ id: string; fullName: string; htmlUrl: string | null; provider: string }>`
    select id, full_name as "fullName", html_url as "htmlUrl", provider from repositories where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`
  const at = (build: BuildRow, id: string) => build.commits.find((c) => c.repositoryId === id)?.commit ?? null
  return ids.map((id) => {
    const repository = rows.find((r) => r.id === id)
    const [a, b] = [at(from, id), at(to, id)]
    return { repositoryId: id, fullName: repository?.fullName ?? null, from: a, to: b, url: repository && a && b && a !== b ? comparePage(repository, a, b) : null }
  })
}

export async function compareBuilds(tx: OrgTx, environmentId: string, numbers: { from: number; to: number }): Promise<EnvironmentComparison> {
  const read = async (number: number): Promise<BuildRow> => {
    const build = await readBuildOfNumber(tx, environmentId, number, { whole: true })
    if (!build) throw new ApiError('not_found', `There is no version ${number} of this environment, or its record is older than ${ENVIRONMENTS_LIMITS.recordDays} days.`, { details: { reason: 'no_build', number } })
    if (isActiveBuild(build.state)) throw new ApiError('conflict', `Version ${number} is still being built.`, { details: { reason: 'still_building', number } })
    return build
  }
  const from = await read(numbers.from)
  const to = await read(numbers.to)
  const [before, now] = [await readPackages(tx, from.id), await readPackages(tx, to.id)]
  const difference = before && now ? differenceOf(listed(before), listed(now)) : null
  const names = await namesOf(tx, [from, to])
  return {
    from: buildJson(from, names),
    to: buildJson(to, names),
    files: filesOf(from, to),
    packages: difference && {
      changed: shown(difference.changed),
      added: shown(difference.added),
      removed: shown(difference.removed),
      counts: { changed: difference.changed.length, added: difference.added.length, removed: difference.removed.length },
    },
    commits: await commitsOf(tx, from, to),
  }
}
