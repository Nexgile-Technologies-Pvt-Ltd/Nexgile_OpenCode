/**
 * "Are we affected?" (SCN-4): which repositories have a package in one of the versions that somebody asks for, or that a weakness names. It is answered from
 * what was read after the last push, and nobody outside is asked.
 *
 * Every repository of the organisation is looked at, and the answer is made of those that the person may open. How many of the others are affected is only
 * counted, for whoever looks after the security of the organisation.
 */
import type { OrgTx } from '@nexgile/db'
import { PACKAGE_ANSWER_LIMITS as L, CODE_FINDING_SEVERITIES, type CodeFindingState, type PackageAnswer, type PackageHit, type PackageWeakness } from '@nexgile/platform-client'
import type { PackageEcosystem } from '@nexgile/shared/lock-packages'
import { canMeet, compareVersionsIn, firstGood, isInRange, isSamePackage, isWeak, packageKey, type PackageQuestion, purlType, readPackageQuestion, readVersionRange, type VersionRange, type VersionSpan, weakSpans } from '@nexgile/shared/package-versions'
import type { OpenRepositories } from '../findings/access.ts'
import { ADVISORY_ECOSYSTEMS } from './advisories.ts'
import { advisoryUrl, type RangeRow, weaknessesOf, weakOf, type Weakness } from './look.ts'

/** Rows of one answer: a package that thousands of repositories use in dozens of files. */
const MOST_ROWS = 200_000

export interface UsedRow {
  ecosystem: PackageEcosystem
  name: string
  version: string
  asks: string | null
  isDirect: boolean | null
  isDev: boolean
  isGit: boolean
  through: string[] | null
  sinceAt: Date
  isSinceLeast: boolean
  path: string
  owners: string[]
  placeId: string
  kind: 'main' | 'marked'
  refType: 'branch' | 'tag' | 'commit'
  refName: string
  repositoryId: string
  repositoryName: string
}
/** One package of one place, with the versions that are affected. */
export interface Hit {
  repository: { id: string; fullName: string }
  place: PackageHit['place']
  ecosystem: PackageEcosystem
  name: string
  isSure: boolean
  rows: UsedRow[]
  fixedIn: string | null
}
export interface Found {
  asked: PackageAnswer['asked']
  question: PackageQuestion | null
  /** The one that was asked for, or what is known of the package in the versions that are there. */
  weaknesses: Weakness[]
  rows: UsedRow[]
  hits: Hit[]
  systems: PackageEcosystem[]
}

const json = (value: unknown): string => JSON.stringify(value)

/** What the weaknesses with these numbers say, under whatever name, and those that name one of them. */
export async function weaknessById(tx: OrgTx, id: string): Promise<Weakness | null> {
  const ids = async (known: readonly string[]) => (await tx.named('security.packages_advisory_names')<{ id: string; aliases: string[] }>`
    select id, to_jsonb(aliases) as aliases from advisories where not is_withdrawn and (id = any(array(select jsonb_array_elements_text(${json(known)}::text::jsonb))) or aliases && array(select jsonb_array_elements_text(${json(known)}::text::jsonb)))`).flatMap((one) => [one.id, ...one.aliases])
  const near = [...new Set(await ids([id]))]
  if (near.length === 0) return null
  const all = [...new Set([...near, ...(await ids(near))])]
  const rows = await tx.named('security.packages_advisory')<RangeRow>`
    select r.ecosystem, r.name_key as "nameKey", r.name, r.weak, a.id, to_jsonb(a.aliases) as aliases, a.severity, a.is_malicious as "isMalicious", a.summary, a.published_at as "publishedAt"
    from advisories a join advisory_ranges r on r.ecosystem = a.ecosystem and r.advisory_id = a.id where not a.is_withdrawn and a.id = any(array(select jsonb_array_elements_text(${json(all)}::text::jsonb)))`
  return weaknessesOf(rows).find((one) => one.ids.includes(id)) ?? null
}

/** What is known of packages with these names. */
async function weaknessesFor(tx: OrgTx, names: ReadonlyArray<{ ecosystem: string; name_key: string }>): Promise<Weakness[]> {
  return weaknessesOf(await tx.named('security.packages_known_weak')<RangeRow>`
    select r.ecosystem, r.name_key as "nameKey", r.name, r.weak, a.id, to_jsonb(a.aliases) as aliases, a.severity, a.is_malicious as "isMalicious", a.summary, a.published_at as "publishedAt"
    from jsonb_to_recordset(${json(names)}::text::jsonb) as n(ecosystem text, name_key text) join advisory_ranges r on r.ecosystem = n.ecosystem and r.name_key = n.name_key join advisories a on a.ecosystem = r.ecosystem and a.id = r.advisory_id where not a.is_withdrawn`)
}

const usedColumns = (tx: OrgTx) => tx.fragment`
  k.ecosystem, k.name, k.version, k.asks, k.is_direct as "isDirect", k.is_dev as "isDev", k.is_git as "isGit", to_jsonb(k.through) as through, k.since_at as "sinceAt", k.is_since_least as "isSinceLeast", f.path, to_jsonb(f.owners) as owners,
  p.id as "placeId", p.kind, p.ref_type as "refType", p.ref_name as "refName", r.id as "repositoryId", r.full_name as "repositoryName"`
const usedFrom = (tx: OrgTx) => tx.fragment`
  join security_package_files f on f.org_id = k.org_id and f.id = k.file_id join security_package_places p on p.org_id = f.org_id and p.id = f.place_id join repositories r on r.org_id = p.org_id and r.id = p.repository_id and r.removed_at is null`

const byNames = (tx: OrgTx, names: ReadonlyArray<{ ecosystem: string; name_key: string }>): Promise<UsedRow[]> => tx.named('security.packages_by_name')<UsedRow>`
  select ${usedColumns(tx)} from jsonb_to_recordset(${json(names)}::text::jsonb) as n(ecosystem text, name_key text) join security_packages k on k.org_id = ${tx.orgId} and k.name_key = n.name_key and k.ecosystem = n.ecosystem ${usedFrom(tx)} limit ${MOST_ROWS}`
/** `log4j-core`, without the group that publishes it. */
const byShortName = (tx: OrgTx, name: string): Promise<UsedRow[]> => tx.named('security.packages_by_short_name')<UsedRow>`
  select ${usedColumns(tx)} from security_packages k ${usedFrom(tx)} where k.org_id = ${tx.orgId} and k.short_key = ${name} limit ${MOST_ROWS}`

type Judge = (row: UsedRow) => boolean | null

/** Whether a row is affected: `null`, when nobody can say it. */
function judged(row: UsedRow, { isHit, spans }: { isHit: (ecosystem: PackageEcosystem, version: string) => boolean | null; spans: (ecosystem: PackageEcosystem) => readonly VersionSpan[] }): boolean | null {
  if (row.version === '') {
    const asked = readVersionRange(row.asks ?? '')
    return asked && !canMeet(row.ecosystem, asked.any, spans(row.ecosystem)) ? false : null
  }
  const found = isHit(row.ecosystem, row.version)
  // The number of a package from a repository says which version it was there, not which changes it has
  return found === true && row.isGit ? null : found
}

/** What is there of it, in every repository of the organisation. */
export async function look(tx: OrgTx, text: string): Promise<Found> {
  const question = readPackageQuestion(text)
  if ('problem' in question) return { asked: { kind: 'unclear', why: question.problem === 'range' ? 'range' : 'name' }, question: null, weaknesses: [], rows: [], hits: [], systems: [] }
  if (question.kind === 'advisory') {
    const weakness = await weaknessById(tx, question.id)
    const asked = { kind: 'weakness' as const, id: question.id, isKnown: weakness !== null }
    if (!weakness) return { asked, question, weaknesses: [], rows: [], hits: [], systems: [] }
    const names = [...new Map(weakness.ranges.map((one) => [`${one.ecosystem}\0${one.nameKey}`, { ecosystem: one.ecosystem, name_key: one.nameKey }])).values()]
    const rows = (await byNames(tx, names)).filter((row) => weakOf(weakness, row).length > 0)
    const hits = hitsOf(rows, (row) => {
      const weak = weakOf(weakness, row)
      return judged(row, { isHit: (ecosystem, version) => any(weak.map((one) => isWeak(ecosystem, version, one))), spans: (ecosystem) => weak.flatMap((one) => weakSpans(ecosystem, one)) })
    })
    for (const hit of hits) hit.fixedIn = fixedIn(hit, [weakness])
    return { asked, question, weaknesses: [weakness], rows, hits, systems: [] }
  }
  const { ecosystem, name, range } = question
  const systems = ecosystem ? [ecosystem] : ADVISORY_ECOSYSTEMS
  const isShort = systems.includes('Maven') && !name.includes(':')
  const [exact, short] = [await byNames(tx, systems.map((one) => ({ ecosystem: one, name_key: packageKey(one, name) }))), isShort ? await byShortName(tx, name.toLowerCase()) : []]
  // Whoever types small letters finds a package with large ones, where none is written just so
  const rows = [...Map.groupBy([...exact, ...short], (row) => row.ecosystem).values()].flatMap((own) => {
    const same = own.filter((row) => isSamePackage(row.ecosystem, row.name, name))
    return same.length > 0 ? same : own
  })
  const wanted: VersionRange = range ?? { any: [], except: [] }
  const hits = hitsOf(rows, (row) =>
    range === null ? (row.version === '' ? null : true) : judged(row, { isHit: (eco, version) => isInRange(eco, version, wanted), spans: () => wanted.any }))
  const known = await weaknessesFor(tx, [...new Map(rows.map((row) => [`${row.ecosystem}\0${row.name}`, { ecosystem: row.ecosystem, name_key: packageKey(row.ecosystem, row.name) }])).values()])
  const isThere = (weakness: Weakness): boolean => hits.some((hit) => hit.rows.some((row) => weakOf(weakness, row).some((one) => isWeak(row.ecosystem, row.version, one) === true)))
  const weaknesses = known.filter(isThere).sort((a, b) => rank(a) - rank(b) || (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0))
  for (const hit of hits) hit.fixedIn = fixedIn(hit, weaknesses) ?? (range ? endOf(hit, wanted) : null)
  return { asked: { kind: 'package', system: ecosystem, name, everyVersion: range === null }, question, weaknesses, rows, hits, systems: [...new Set(rows.map((row) => row.ecosystem))].sort() }
}

const rank = ({ severity }: Weakness): number => (severity === null ? CODE_FINDING_SEVERITIES.length : CODE_FINDING_SEVERITIES.indexOf(severity))
const any = (all: ReadonlyArray<boolean | null>): boolean | null => (all.includes(true) ? true : all.includes(null) ? null : false)

const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
function hitsOf(rows: readonly UsedRow[], judge: Judge): Hit[] {
  const hits: Hit[] = []
  for (const own of Map.groupBy(rows, (row) => `${row.placeId}\0${row.ecosystem}\0${row.name}`).values()) {
    const said = own.map((row) => ({ row, is: judge(row) }))
    const sure = said.filter(({ is }) => is === true)
    const isSure = sure.length > 0
    // by file, so that what is said of it stands in the same order whenever somebody looks
    const mine = (isSure ? sure : said.filter(({ is }) => is === null)).map(({ row }) => row).sort((a, b) => order(a.path, b.path) || order(a.version, b.version))
    if (mine.length === 0) continue
    const [{ placeId, kind, refType, refName, repositoryId, repositoryName, ecosystem, name }] = mine as [UsedRow]
    hits.push({ repository: { id: repositoryId, fullName: repositoryName }, place: { id: placeId, kind, type: refType, name: refName }, ecosystem, name, isSure, rows: mine, fixedIn: null })
  }
  return hits.sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1))
}
/** Those that are sure first, then by repository, its default branch before the others. */
const keyOf = ({ isSure, repository, place, ecosystem, name }: Hit): string => [isSure ? 0 : 1, repository.fullName.toLowerCase(), repository.id, place.kind, place.name, place.id, ecosystem, name].join('\0')

const versionsOf = ({ rows, ecosystem }: Hit): string[] => [...new Set(rows.flatMap(({ version }) => (version === '' ? [] : [version])))].sort((a, b) => compareVersionsIn(ecosystem, a, b) ?? (a < b ? -1 : 1))

function fixedIn(hit: Hit, weaknesses: readonly Weakness[]): string | null {
  const weak = weaknesses.flatMap((one) => weakOf(one, hit))
  const highest = versionsOf(hit).at(-1)
  return weak.length === 0 || highest === undefined ? null : firstGood(hit.ecosystem, highest, weak)
}
/** "before 2.4.1" says itself which version is good. */
function endOf(hit: Hit, range: VersionRange): string | null {
  const highest = versionsOf(hit).at(-1)
  if (highest === undefined) return null
  const ends = range.any.flatMap(({ to }) => (to && !to.isIn && isInRange(hit.ecosystem, to.version, range) === false && (compareVersionsIn(hit.ecosystem, to.version, highest) ?? 0) > 0 ? [to.version] : []))
  return ends.sort((a, b) => compareVersionsIn(hit.ecosystem, a, b) ?? 0)[0] ?? null
}

interface FoundFinding {
  id: string
  repositoryId: string
  groupKey: string
  state: CodeFindingState
  advisories: string[]
  isGiven: boolean
}
export const groupKeyOf = ({ ecosystem, name }: Pick<Hit, 'ecosystem' | 'name'>): string => `package:${purlType(ecosystem)}:${name}`

/** What the list of findings has of these: the one that somebody repairs before the one that is open, and that before one that is over. */
async function findingsFor(tx: OrgTx, hits: readonly Hit[], weaknesses: readonly Weakness[]): Promise<(hit: Hit) => PackageHit['finding']> {
  const keys = [...new Set(hits.map(groupKeyOf))]
  if (keys.length === 0) return () => null
  const rows = await tx.named('security.packages_findings')<FoundFinding>`
    select f.id, f.repository_id as "repositoryId", f.group_key as "groupKey", f.state, to_jsonb(f.advisories) as advisories,
      f.state = 'in_repair' or exists (select 1 from security_batch_pieces p join security_batches b on b.org_id = p.org_id and b.id = p.batch_id where p.org_id = f.org_id and p.repository_id = f.repository_id and b.ended_at is null and p.state <> 'ended' and f.id = any(p.findings)) as "isGiven"
    from security_findings f
    where f.org_id = ${tx.orgId} and f.group_key = any(array(select jsonb_array_elements_text(${json(keys)}::text::jsonb))) order by f.opened_at desc, f.id`
  const ids = new Set(weaknesses.flatMap((one) => one.ids))
  const own = Map.groupBy(rows.filter(({ advisories }) => advisories.length === 0 || advisories.some((id) => ids.has(id))), (row) => `${row.repositoryId}\0${row.groupKey}`)
  const PLACE: Record<CodeFindingState, number> = { in_repair: 0, confirmed: 1, new: 1, accepted: 2, not_a_problem: 3, repaired: 4 }
  return (hit) => {
    if (hit.place.kind !== 'main') return null
    const best = own.get(`${hit.repository.id}\0${groupKeyOf(hit)}`)?.toSorted((a, b) => Number(b.isGiven) - Number(a.isGiven) || PLACE[a.state] - PLACE[b.state])[0]
    return best ? { id: best.id, state: best.state, isGiven: best.isGiven } : null
  }
}

export const weaknessJson = (one: Weakness): PackageWeakness => ({
  id: one.id, ids: one.ids.slice(0, 50), url: advisoryUrl(one.id), severity: one.severity, isMalicious: one.isMalicious, summary: one.summary, publishedAt: one.publishedAt?.toISOString() ?? null,
  packages: [...new Map(one.ranges.map(({ ecosystem, name }) => [`${ecosystem}:${name}`, { system: ecosystem, name }])).values()].slice(0, 20),
})

function hitJson(hit: Hit, finding: PackageHit['finding']): PackageHit {
  const { rows, repository, place, ecosystem, name, isSure, fixedIn } = hit
  const through = rows.flatMap((row) => row.through ?? [])
  const first = rows.reduce((a, b) => (b.sinceAt < a.sinceAt ? b : a))
  return {
    repository, place, system: ecosystem, name, isAffected: isSure ? 'yes' : 'maybe', versions: versionsOf(hit).slice(0, L.versions), asks: [...new Set(rows.flatMap((row) => (row.version === '' ? [row.asks ?? ''] : [])))].slice(0, L.versions),
    through: rows.every((row) => row.through === null && !row.isDirect) ? null : [...new Set(through)].slice(0, 5), isDirect: rows.some((row) => row.isDirect) ? true : rows.every((row) => row.isDirect === null) ? null : false, isDev: rows.every((row) => row.isDev),
    since: first.sinceAt.toISOString(), isSinceLeast: first.isSinceLeast, owners: [...new Set(rows.flatMap((row) => row.owners))].slice(0, 50), files: [...new Set(rows.map((row) => row.path))].sort().slice(0, L.files), fixedIn, finding,
  }
}

/** Repositories whose default branch can be repaired now: affected for sure, and nobody works on it. Whoever asks where a package is has not said that it is bad. */
export const repairableOf = ({ asked }: Pick<Found, 'asked'>, hits: readonly Hit[], finding: (hit: Hit) => PackageHit['finding']): Hit[] =>
  asked.kind === 'package' && asked.everyVersion ? [] : hits.filter((hit) => hit.isSure && hit.place.kind === 'main' && !finding(hit)?.isGiven && !NOT_NOW.has(finding(hit)?.state ?? 'new'))
/** Somebody said that it may stay. */
const NOT_NOW: ReadonlySet<CodeFindingState> = new Set(['accepted', 'not_a_problem'])

export const findingsOfHits = findingsFor

/** The answer for one person. */
export async function answer(tx: OrgTx, { q, cursor, limit }: { q: string; cursor?: string | undefined; limit: number }, open: OpenRepositories, { isManager, mayRepair }: { isManager: boolean; mayRepair: boolean }): Promise<PackageAnswer> {
  const from = performance.now()
  const found = await look(tx, q)
  const ids = open.ids === null ? null : new Set(open.ids)
  const isOpen = (id: string): boolean => ids === null || ids.has(id)
  const hits = found.hits.filter((hit) => isOpen(hit.repository.id))
  const rows = found.rows.filter((row) => isOpen(row.repositoryId))
  const [all] = await tx.named('security.packages_total')<{ repositories: number; entries: number }>`
    select count(distinct p.repository_id) filter (where p.kind = 'main')::int as repositories, coalesce(sum(f.packages), 0)::int as entries from security_package_places p join repositories r on r.org_id = p.org_id and r.id = p.repository_id and r.removed_at is null
      left join security_package_files f on f.org_id = p.org_id and f.place_id = p.id
    where p.org_id = ${tx.orgId} and p.commit_sha is not null and ${open.ids === null ? tx.fragment`true` : tx.fragment`p.repository_id = any(array(select value::uuid from jsonb_array_elements_text(${json(open.ids)}::text::jsonb)))`}`
  const repositories = (of: readonly Hit[]): Set<string> => new Set(of.map((hit) => hit.repository.id))
  const affected = repositories(hits.filter(({ isSure }) => isSure))
  const maybe = [...repositories(hits.filter(({ isSure }) => !isSure))].filter((id) => !affected.has(id)).length
  const finding = await findingsFor(tx, hits, found.weaknesses)
  const after = cursor ? Buffer.from(cursor, 'base64url').toString('utf8') : ''
  const rest = hits.filter((hit) => keyOf(hit) > after)
  const page = rest.slice(0, limit)
  // What is not open to them names no package either
  const names = new Set(hits.map((hit) => `${hit.ecosystem}:${hit.name}`))
  const weaknesses = found.asked.kind === 'weakness' ? found.weaknesses : found.weaknesses.filter((one) => one.ranges.some((range) => names.has(`${range.ecosystem}:${range.name}`)))
  return {
    asked: found.asked, weaknesses: weaknesses.slice(0, 20).map(weaknessJson), affected: affected.size, maybe, of: all!.repositories, using: new Set(rows.map((row) => row.repositoryId)).size,
    items: page.map((hit) => hitJson(hit, finding(hit))), nextCursor: rest.length > page.length ? Buffer.from(keyOf(page.at(-1)!), 'utf8').toString('base64url') : null,
    systems: [...new Set(rows.map((row) => row.ecosystem))].sort(), entries: all!.entries, seconds: Math.round(performance.now() - from) / 1000,
    others: isManager ? new Set(found.hits.filter((hit) => hit.isSure && !isOpen(hit.repository.id)).map((hit) => hit.repository.id)).size : null, mayRepair, repairable: repositories(repairableOf(found, hits, finding)).size,
  }
}
