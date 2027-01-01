/**
 * Which of a repository's packages have a known weakness (SCN-4). Each one comes into the list of findings like that of any scanner, with the source
 * "advisory", so that it has a state, a history and a repair; what a later look does not find any more is closed. It is compared after each reading of the
 * repository, and again when something is new among the weaknesses.
 *
 * Who hears of it: nobody at the first look at a repository, for what stands there is old. After a push, whoever hears of every new finding. When a weakness
 * became known, the organisation is told once, however many repositories it hits (news.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { CODE_FINDING_LIMITS, CODE_FINDING_SEVERITIES, type CodeFindingSeverity } from '@nexgile/platform-client'
import type { PackageEcosystem } from '@nexgile/shared/lock-packages'
import { compareVersionsIn, firstGood, isSamePackage, isWeak, purlType, type WeakVersions } from '@nexgile/shared/package-versions'
import { addFindings } from '../findings/index.ts'
import { readSettings } from '../findings/store.ts'
import type { FindingActor, IncomingFinding } from '../findings/types.ts'
import type { PackagesEnv } from './env.ts'

/** The platform itself, at the word of the open database. */
const BY_ADVISORY: FindingActor = { userId: null, audit: { type: 'system', id: null } }
/** The end of the key of a finding that a person brought into the list, by having a package repaired that no database names. */
export const BY_PERSON = 'person'
export const advisoryUrl = (id: string): string => `https://osv.dev/vulnerability/${encodeURIComponent(id)}`

export interface RangeRow {
  ecosystem: PackageEcosystem
  nameKey: string
  name: string
  weak: WeakVersions
  id: string
  aliases: string[]
  severity: CodeFindingSeverity | null
  isMalicious: boolean
  summary: string
  publishedAt: Date | null
}
export interface UsedPackage {
  ecosystem: PackageEcosystem
  nameKey: string
  name: string
  version: string
  isDirect: boolean | null
  isDev: boolean
  isGit: boolean
  through: string[] | null
  path: string
}
/** The same weakness under all of its names: each database gives it its own. */
export interface Weakness {
  /** The one that people know best. */
  id: string
  ids: string[]
  severity: CodeFindingSeverity | null
  isMalicious: boolean
  summary: string
  publishedAt: Date | null
  ranges: RangeRow[]
}

const PLACE = ['GHSA', 'CVE', 'MAL', 'RUSTSEC', 'GO', 'PYSEC']
const placeOf = (id: string): number => {
  const at = PLACE.indexOf(id.split('-', 1)[0]!)
  return at < 0 ? PLACE.length : at
}
const worst = (a: CodeFindingSeverity | null, b: CodeFindingSeverity | null): CodeFindingSeverity | null => (a === null ? b : b === null ? a : CODE_FINDING_SEVERITIES.indexOf(a) <= CODE_FINDING_SEVERITIES.indexOf(b) ? a : b)

/** Rows that name each other are one weakness. */
export function weaknessesOf(rows: readonly RangeRow[]): Weakness[] {
  const parent = new Map<string, string>()
  const top = (id: string): string => {
    let at = id
    while (parent.get(at) !== undefined && parent.get(at) !== at) at = parent.get(at)!
    return at
  }
  for (const { id, aliases } of rows) for (const other of [id, ...aliases]) parent.set(top(other), top(id))
  return [...Map.groupBy(rows, ({ id }) => top(id)).values()].map((all) => {
    const sorted = all.toSorted((a, b) => placeOf(a.id) - placeOf(b.id) || (a.id < b.id ? -1 : 1))
    const ids = [...new Set(sorted.flatMap(({ id, aliases }) => [id, ...aliases]))].sort((a, b) => placeOf(a) - placeOf(b) || (a < b ? -1 : 1))
    const first = sorted[0]!
    const dates = all.flatMap(({ publishedAt }) => (publishedAt ? [publishedAt.getTime()] : []))
    return {
      id: first.id, ids, severity: all.reduce<CodeFindingSeverity | null>((most, { severity }) => worst(most, severity), null), isMalicious: all.some((one) => one.isMalicious), summary: first.summary || (sorted.find((one) => one.summary)?.summary ?? ''),
      publishedAt: dates.length === 0 ? null : new Date(Math.min(...dates)), ranges: sorted,
    }
  })
}
/** What is known of one package, of every weakness. */
export const weakOf = (weakness: Weakness, p: Pick<UsedPackage, 'ecosystem' | 'name'>): WeakVersions[] => weakness.ranges.filter((one) => one.ecosystem === p.ecosystem && isSamePackage(p.ecosystem, one.name, p.name)).map(({ weak }) => weak)

/** What nobody rated: in the middle, and the words say that nobody did. */
export const severityOf = ({ severity, isMalicious }: Pick<Weakness, 'severity' | 'isMalicious'>): CodeFindingSeverity => (isMalicious ? 'critical' : (severity ?? 'medium'))

/** One finding for each package of a file and each weakness that hits one of its versions. */
export function findingsOf(packages: readonly UsedPackage[], weaknesses: readonly Weakness[]): Array<IncomingFinding & { weaknessId: string }> {
  const byName = new Map<string, Weakness[]>()
  for (const weakness of weaknesses) for (const key of new Set(weakness.ranges.map((one) => `${one.ecosystem}\0${one.nameKey}`))) byName.set(key, [...(byName.get(key) ?? []), weakness])
  const found: Array<IncomingFinding & { weaknessId: string }> = []
  for (const same of Map.groupBy(packages, (p) => `${p.ecosystem}\0${p.name}\0${p.path}`).values()) {
    const [{ ecosystem, nameKey, name, path }] = same as [UsedPackage]
    for (const weakness of byName.get(`${ecosystem}\0${nameKey}`) ?? []) {
      const weak = weakOf(weakness, { ecosystem, name })
      const hit = same.filter((p) => weak.some((one) => isWeak(ecosystem, p.version, one) === true)).sort((a, b) => compareVersionsIn(ecosystem, a.version, b.version) ?? 0)
      if (hit.length === 0) continue
      const [first] = hit as [UsedPackage]
      const severity = severityOf(weakness)
      const versions = hit.map((p) => p.version)
      const through = [...new Set(hit.flatMap((p) => p.through ?? []))].slice(0, 5)
      const isAsked = hit.some((p) => p.isDirect)
      found.push({
        weaknessId: weakness.id, area: 'security', kind: 'vulnerable_dependency', cwe: weakness.isMalicious ? [506] : [], rule: weakness.id, key: `${ecosystem}:${name}:${path}:${weakness.id}`.slice(0, 500), severity, confidence: first.isGit ? 'likely' : 'sure',
        title: `${name}: ${weakness.summary || (weakness.isMalicious ? 'harmful code in the package' : 'a known weakness')}`,
        description: [
          `${versions.length === 1 ? `Version ${versions[0]}` : `The versions ${versions.join(', ')}`} of ${name} ${versions.length === 1 ? 'is' : 'are'} affected.`,
          isAsked ? 'The project asks for the package itself.' : through.length > 0 ? `It came through ${through.join(', ')}.` : null,
          hit.every((p) => p.isDev) ? 'It is only used for the work on the project.' : null,
          first.isGit ? 'It comes from a repository: its number says which version it was there, not which changes it has.' : null,
          weakness.isMalicious ? 'The package itself was made or changed to do harm: whoever installed it should also look at what it could reach.' : null,
          weakness.severity === null && !weakness.isMalicious ? 'The database does not say how bad it is.' : null,
        ].filter((line) => line !== null).join('\n'),
        path, dependency: { ecosystem: purlType(ecosystem), name, version: first.version, fixedIn: firstGood(ecosystem, first.version, weak) }, advisories: weakness.ids.slice(0, 20), url: advisoryUrl(weakness.id),
      })
    }
  }
  return found.sort((a, b) => CODE_FINDING_SEVERITIES.indexOf(a.severity) - CODE_FINDING_SEVERITIES.indexOf(b.severity) || (a.title < b.title ? -1 : 1))
}

interface Looked {
  repositoryId: string
  branch: string
  commitSha: string
  advisoriesAt: Date | null
  newest: Date | null
}

/** Compares the default branch of a repository with the known weaknesses, when it was not compared with the newest ones yet. Answers whether it did. */
export async function lookAt(env: PackagesEnv, orgId: string, placeId: string): Promise<boolean> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const [place] = await tx.named('security.packages_look')<Looked>`
        select p.repository_id as "repositoryId", r.default_branch as branch, p.commit_sha as "commitSha", p.advisories_at as "advisoriesAt", (select max(changed_at) from advisory_reads) as newest
        from security_package_places p join repositories r on r.org_id = p.org_id and r.id = p.repository_id and r.removed_at is null and r.default_branch is not null
        where p.org_id = ${orgId} and p.id = ${placeId} and p.kind = 'main' and p.commit_sha is not null and p.first_read_at is not null for update of p`
      if (!place || place.newest === null || (place.advisoriesAt !== null && place.advisoriesAt >= place.newest)) return false
      const { packages, ranges } = await usedAndWeak(tx, placeId)
      const weaknesses = weaknessesOf(ranges)
      const all = findingsOf(packages, weaknesses)
      const findings = all.slice(0, CODE_FINDING_LIMITS.perTake)
      const before = await beforeThis(tx, place)
      const taken = await addFindings(
        tx,
        // a weakness that became known is told once for the organisation, and not once for each repository
        { ...env.findings, tell: async (inner, news) => (before === 'push' ? env.findings.tell(inner, news) : undefined) },
        BY_ADVISORY,
        { repositoryId: place.repositoryId, branch: place.branch, commit: place.commitSha, seenAt: new Date(env.now()), source: { kind: 'advisory', name: 'advisory' }, findings, whole: all.length > findings.length ? null : { areas: ['security'] } },
      )
      await endNamed(tx, env, place, placeId)
      if (before === 'known') await noteNews(tx, env, place.advisoriesAt!, findings.filter((_, i) => taken.findings[i]!.isNew || taken.findings[i]!.isBack))
      await tx.named('security.packages_looked')`update security_package_places set advisories_at = ${place.newest} where org_id = ${orgId} and id = ${placeId}`
      return true
    },
    { name: 'security.packages_look' },
  )
}

/** `first`: nobody looked at this repository before; `push`: its packages are others now; `known`: the packages are the same, and the weaknesses are not. */
async function beforeThis(tx: OrgTx, { repositoryId, advisoriesAt }: Looked): Promise<'first' | 'push' | 'known'> {
  if (advisoriesAt !== null) return 'known'
  const [take] = await tx.named('security.packages_taken')<{ id: string }>`select id from security_takes where org_id = ${tx.orgId} and repository_id = ${repositoryId} and source_kind = 'advisory' limit 1`
  return take ? 'push' : 'first'
}

/** The packages of a place that somebody knows a weakness of, in whatever version, and these weaknesses. */
export async function usedAndWeak(tx: OrgTx, placeId: string): Promise<{ packages: UsedPackage[]; ranges: RangeRow[] }> {
  const ranges = await tx.named('security.packages_weak')<RangeRow>`
    select r.ecosystem, r.name_key as "nameKey", r.name, r.weak, a.id, to_jsonb(a.aliases) as aliases, a.severity, a.is_malicious as "isMalicious", a.summary, a.published_at as "publishedAt"
    from (select distinct k.ecosystem, k.name_key from security_package_files f join security_packages k on k.org_id = f.org_id and k.file_id = f.id where f.org_id = ${tx.orgId} and f.place_id = ${placeId} and k.version <> '') n
      join advisory_ranges r on r.ecosystem = n.ecosystem and r.name_key = n.name_key join advisories a on a.ecosystem = r.ecosystem and a.id = r.advisory_id
    where not a.is_withdrawn`
  if (ranges.length === 0) return { packages: [], ranges }
  const names = [...new Map(ranges.map((one) => [`${one.ecosystem}\0${one.nameKey}`, { ecosystem: one.ecosystem, name_key: one.nameKey }])).values()]
  const packages = await tx.named('security.packages_used')<UsedPackage>`
    select k.ecosystem, k.name_key as "nameKey", k.name, k.version, k.is_direct as "isDirect", k.is_dev as "isDev", k.is_git as "isGit", to_jsonb(k.through) as through, f.path
    from jsonb_to_recordset(${JSON.stringify(names)}::text::jsonb) as n(ecosystem text, name_key text) join security_packages k on k.org_id = ${tx.orgId} and k.name_key = n.name_key and k.ecosystem = n.ecosystem
      join security_package_files f on f.org_id = k.org_id and f.id = k.file_id
    where f.place_id = ${placeId} and k.version <> ''`
  return { packages, ranges }
}

/** Packages that a person had repaired without a weakness that the database names: gone when their version stands in the file no more. */
async function endNamed(tx: OrgTx, env: PackagesEnv, { repositoryId, branch, commitSha }: Looked, placeId: string): Promise<void> {
  const gone = await tx.named('security.packages_named_gone')<{ id: string }>`
    select f.id from security_finding_places s join security_findings f on f.org_id = s.org_id and f.id = s.finding_id and f.is_open
    where s.org_id = ${tx.orgId} and f.repository_id = ${repositoryId} and s.source_kind = 'person' and s.branch = ${branch} and s.gone_at is null and s.source_key like ${`%:${BY_PERSON}`} and f.dependency is not null and not exists (
      select 1 from security_package_files x join security_packages k on k.org_id = x.org_id and k.file_id = x.id
      where x.org_id = s.org_id and x.place_id = ${placeId} and x.path = s.path and k.name = f.dependency ->> 'name' and k.version = f.dependency ->> 'version')`
  if (gone.length === 0) return
  await addFindings(tx, env.findings, BY_ADVISORY, {
    repositoryId, branch, commit: commitSha, seenAt: new Date(env.now()), source: { kind: 'person', name: 'person' }, findings: [], whole: { areas: ['security'], only: gone.map(({ id }) => id) },
  })
}

/** Weaknesses that hit a repository since the last look, as bad as the organisation wants to hear. What was there before its file was read the first time is no news. */
async function noteNews(tx: OrgTx, env: PackagesEnv, since: Date, news: ReadonlyArray<IncomingFinding & { weaknessId: string }>): Promise<void> {
  const { tellFrom } = await readSettings(tx)
  if (tellFrom === 'nothing' || news.length === 0) return
  const late = new Set((await tx.named('security.packages_late')<{ ecosystem: PackageEcosystem }>`select ecosystem from advisory_reads where first_read_at > ${since}`).map(({ ecosystem }) => purlType(ecosystem)))
  const rows = new Map<string, { advisory_id: string; severity: CodeFindingSeverity }>()
  for (const { weaknessId, severity, dependency } of news) {
    if (CODE_FINDING_SEVERITIES.indexOf(severity) <= CODE_FINDING_SEVERITIES.indexOf(tellFrom) && !late.has(dependency!.ecosystem)) rows.set(weaknessId, { advisory_id: weaknessId, severity })
  }
  if (rows.size === 0) return
  await tx.named('security.packages_news')`
    insert into security_package_notices (org_id, advisory_id, severity, found_at)
    select ${tx.orgId}::uuid, n.advisory_id, n.severity, ${new Date(env.now())} from jsonb_to_recordset(${JSON.stringify([...rows.values()])}::text::jsonb) as n(advisory_id text, severity text) order by n.advisory_id
    on conflict (org_id, advisory_id) do update set severity = excluded.severity, found_at = case when security_package_notices.told_at is null then security_package_notices.found_at else excluded.found_at end, told_at = null`
}
