/** One entry of the open database of weaknesses, in the format of https://ossf.github.io/osv-schema/, cut down to what the platform asks for (SCN-4). */
import type { CodeFindingSeverity } from '@nexgile/platform-client'
import { isObject, listOf, objectOf, textOf, type PackageEcosystem } from '@nexgile/shared/lock-packages'
import { isWeak, packageKey, type WeakVersions } from '@nexgile/shared/package-versions'

export interface Advisory {
  id: string
  isWithdrawn: boolean
  aliases: string[]
  severity: CodeFindingSeverity | null
  isMalicious: boolean
  summary: string
  publishedAt: string | null
  modifiedAt: string | null
  /** What it says of each package of one system. */
  packages: Array<{ key: string; name: string; weak: WeakVersions }>
}

const ID = /^[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9_.:]+)+$/
const MOST = { aliases: 50, summary: 300, versions: 5_000, ranges: 200, events: 500, packages: 5_000, version: 200 }
const WORDS: Readonly<Record<string, CodeFindingSeverity>> = { CRITICAL: 'critical', HIGH: 'high', MODERATE: 'medium', MEDIUM: 'medium', LOW: 'low' }

const dateOf = (value: unknown): string | null => {
  const at = Date.parse(textOf(value) ?? '')
  return Number.isNaN(at) ? null : new Date(at).toISOString()
}
const lineOf = (value: unknown): string => (textOf(value) ?? '').replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim()

/** Null for a text that is no entry. */
export function readAdvisory(ecosystem: PackageEcosystem, text: string): Advisory | null {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return null
  }
  if (!isObject(json)) return null
  const id = textOf(json.id)
  if (!id || id.length > 100 || !ID.test(id)) return null
  const affected = listOf(json.affected).map(objectOf).filter((one) => textOf(objectOf(one.package).ecosystem)?.split(':', 1)[0] === ecosystem)
  const packages = new Map<string, Advisory['packages'][number]>()
  for (const one of affected) {
    const name = textOf(objectOf(one.package).name)
    if (!name || name.length > 300 || packages.size >= MOST.packages) continue
    const there = packages.get(name) ?? { key: packageKey(ecosystem, name), name, weak: { versions: [], ranges: [] } }
    there.weak.versions.push(...listOf(one.versions).flatMap((version) => (typeof version === 'string' && version.length <= MOST.version ? [version] : [])))
    there.weak.ranges.push(...listOf(one.ranges).map(objectOf).filter((range) => range.type === 'SEMVER' || range.type === 'ECOSYSTEM').slice(0, MOST.ranges).map((range) => listOf(range.events).slice(0, MOST.events).flatMap(eventOf)).filter((events) => events.length > 0))
    packages.set(name, there)
  }
  for (const { weak } of packages.values()) weak.versions = notInRanges(ecosystem, weak)
  const isMalicious = id.startsWith('MAL-') || listOf(json.aliases).some((alias) => typeof alias === 'string' && alias.startsWith('MAL-')) || listOf(objectOf(json.database_specific).cwe_ids).includes('CWE-506')
  return {
    id, isWithdrawn: dateOf(json.withdrawn) !== null, aliases: [...new Set(listOf(json.aliases).flatMap((alias) => (typeof alias === 'string' && ID.test(alias) && alias.length <= 100 && alias !== id ? [alias] : [])))].slice(0, MOST.aliases),
    severity: isMalicious ? 'critical' : severityOf(json, affected), isMalicious, summary: (lineOf(json.summary) || lineOf(textOf(json.details)?.replace(/^#+\s.*$/gm, '').trim().split('\n', 1)[0])).slice(0, MOST.summary),
    publishedAt: dateOf(json.published), modifiedAt: dateOf(json.modified), packages: [...packages.values()].filter(({ weak }) => weak.versions.length > 0 || weak.ranges.length > 0),
  }
}

function eventOf(value: unknown): WeakVersions['ranges'][number] {
  return Object.entries(objectOf(value)).flatMap(([kind, version]) => (typeof version === 'string' && version.length <= MOST.version && ['introduced', 'fixed', 'last_affected', 'limit'].includes(kind) ? [{ [kind]: version }] : []))
}
/** The lists of versions name hundreds that the ranges have already. Those that only the list names count. */
function notInRanges(ecosystem: PackageEcosystem, weak: WeakVersions): string[] {
  const ranges = { versions: [], ranges: weak.ranges }
  return [...new Set(weak.versions)].filter((version) => weak.ranges.length === 0 || isWeak(ecosystem, version, ranges) !== true).slice(0, MOST.versions)
}

/** The word of the database, or the number of CVSS 3. A note that nobody looks after a package any more is no hole. */
function severityOf(json: Record<string, unknown>, affected: ReadonlyArray<Record<string, unknown>>): CodeFindingSeverity | null {
  const said = WORDS[textOf(objectOf(json.database_specific).severity)?.toUpperCase() ?? '']
  if (said) return said
  const vectors = [json, ...affected].flatMap((one) => listOf(one.severity).map(objectOf)).filter((one) => one.type === 'CVSS_V3').flatMap((one) => cvss3(textOf(one.score) ?? '') ?? [])
  if (vectors.length > 0) {
    const score = Math.max(...vectors)
    return score >= 9 ? 'critical' : score >= 7 ? 'high' : score >= 4 ? 'medium' : 'low'
  }
  return affected.length > 0 && affected.every((one) => textOf(objectOf(one.database_specific).informational)) ? 'low' : null
}

const WEIGHTS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  AV: { N: 0.85, A: 0.62, L: 0.55, P: 0.2 }, AC: { L: 0.77, H: 0.44 }, UI: { N: 0.85, R: 0.62 }, C: { H: 0.56, L: 0.22, N: 0 }, I: { H: 0.56, L: 0.22, N: 0 }, A: { H: 0.56, L: 0.22, N: 0 },
}
/** The base score, https://www.first.org/cvss/v3.1/specification-document#7-1-Base-Metrics-Equations. Null for a text that is no vector. */
export function cvss3(vector: string): number | null {
  if (!/^CVSS:3\.[01]\//.test(vector)) return null
  const said = new Map(vector.split('/').slice(1).map((one) => one.split(':', 2) as [string, string]))
  const [av, ac, ui, c, i, a] = ['AV', 'AC', 'UI', 'C', 'I', 'A'].map((name) => WEIGHTS[name]![said.get(name) ?? ''])
  const isChanged = said.get('S') === 'C'
  const pr = { N: 0.85, L: isChanged ? 0.68 : 0.62, H: isChanged ? 0.5 : 0.27 }[said.get('PR') ?? '']
  if ([av, ac, ui, c, i, a, pr].some((one) => one === undefined) || !said.has('S')) return null
  const base = 1 - (1 - c!) * (1 - i!) * (1 - a!)
  const impact = isChanged ? 7.52 * (base - 0.029) - 3.25 * (base - 0.02) ** 15 : 6.42 * base
  if (impact <= 0) return 0
  const both = Math.min(10, (isChanged ? 1.08 : 1) * (impact + 8.22 * av! * ac! * pr! * ui!))
  // The next tenth, without what a computer adds to a number
  const whole = Math.round(both * 100_000)
  return whole % 10_000 === 0 ? whole / 100_000 : (Math.floor(whole / 10_000) + 1) / 10
}
