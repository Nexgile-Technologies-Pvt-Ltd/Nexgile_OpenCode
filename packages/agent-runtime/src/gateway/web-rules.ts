/** What a connection for the web lets a browser do (docs/agents/web.md), for the parts that open pages without a tool of the package. */
import { type NetworkOfWorkbench, PACKAGES_FROM, type PackagesFrom, sitesOfBoth } from '@nexgile/agent-spec/schema'
import type { ContentShape, JsonObject, PackageSource } from '../contracts/index.ts'
// not from the index: the Console reads types that come by here, and must not meet the connectors
import { filesOfMirror, USUALLY_HIDDEN, type WebSettings } from '../connectors/web/settings.ts'
import { allowedSites } from '../connectors/web/sites.ts'

export interface WebRules {
  /** What the area allows and the package too. */
  sites: string[]
  never: string[]
  /** Where forms are filled in. */
  forms: string[]
  /** What never goes out. */
  hides: readonly ContentShape[]
  language: string | null
}

/** `ofPackage`: the sites that the package names. Null: the connection opens nothing in a browser. */
export function webRulesOf(settings: JsonObject, ofPackage: readonly string[]): WebRules | null {
  const { sites, browser, never = [], forms = [], hide, language } = settings as unknown as WebSettings
  if (browser !== true) return null
  return { sites: [...(allowedSites({ sites, never }, ofPackage).sites ?? [])], never: [...never], forms: sitesOfBoth(forms, ofPackage), hides: hide ?? USUALLY_HIDDEN, language: language ?? null }
}

export interface BenchRules {
  /** What the commands may reach: what the area allows and the package too. */
  sites: string[]
  never: string[]
  /** From where packages come, with their names. `login`: with which account, and its password is in the vault. */
  packages: Array<Omit<PackageSource, 'login'> & { login: string | null }>
}
/** What the area holds out of commands that can reach a site. */
export const hiddenFromSites = (settings: JsonObject): readonly ContentShape[] => (settings as unknown as WebSettings).hide ?? USUALLY_HIDDEN
/** The packages of this place that the area lets anybody have. Null: every one. Undefined: it names no such place. */
export const packagesOfArea = (settings: JsonObject, from: PackagesFrom): readonly string[] | null | undefined => {
  const mirror = (settings as unknown as WebSettings).packages?.[from]
  return mirror && (mirror.only ?? null)
}

export interface AskedPackage { from: PackagesFrom; name: string }

/**
 * What a connection for the web lets a workbench reach (docs/agents/workbench.md). `more`: packages that a person has allowed for this run, beside those of
 * the package. The area allows them too, or nobody can. `knowsAll`: its programs know every place of the area, because a person can allow a package later.
 */
export function benchRulesOf(settings: JsonObject, name: string, { sites = [], packages = {} }: NetworkOfWorkbench, more: readonly AskedPackage[] = [], { knowsAll = false }: { knowsAll?: boolean } = {}): BenchRules | { problem: string } {
  const { sites: allowed, never = [], programs, packages: mirrors = {} } = settings as unknown as WebSettings
  if (sites.length > 0 && programs !== true) return { problem: `Commands of a workbench reach no site by the connection "${name}": its settings do not say "programs: true".` }
  const reached = sites.length === 0 ? [] : [...(allowedSites({ sites: allowed, never }, sites).sites ?? [])]
  if (sites.length > 0 && reached.length === 0) return { problem: `The connection "${name}" does not let anybody reach ${sites.join(', ')}.` }
  const sources: BenchRules['packages'] = []
  for (const from of PACKAGES_FROM) {
    const wanted = [...(packages[from] ?? []), ...more.filter((one) => one.from === from).map((one) => one.name)]
    const mirror = mirrors[from]
    if (wanted.length === 0) {
      if (knowsAll && mirror) sources.push({ kind: from, address: mirror.address, only: [], hosts: filesOfMirror(mirror), login: mirror.login?.name ?? null })
      continue
    }
    if (!mirror) return { problem: `The connection "${name}" has no place for packages of ${from}: its settings do not name one in "packages".` }
    const only = packagesOfBoth(from, wanted, mirror.only ?? null)
    if (only?.length === 0) return { problem: `The connection "${name}" allows none of these packages of ${from}: ${wanted.join(', ')}.` }
    sources.push({ kind: from, address: mirror.address, only, hosts: filesOfMirror(mirror), login: mirror.login?.name ?? null })
  }
  return { sites: reached, never: [...never], packages: sources }
}

/** As the place of the packages compares them: PyPI knows one package by many ways to write its name. */
export const samePackage = (from: PackagesFrom, name: string): string => (from === 'pypi' ? name.replace(/\[.*$/, '').toLowerCase().replace(/[-_.]+/g, '-') : name)
const covers = (from: PackagesFrom, wide: string, name: string): boolean =>
  wide === '*' || samePackage(from, wide) === samePackage(from, name) || (wide.endsWith('*') && samePackage(from, name).startsWith(samePackage(from, wide).slice(0, -1)))
/** Whether the area lets anybody have this package. */
export const isPackageOf = (from: PackagesFrom, name: string, only: readonly string[] | null): boolean => only === null || only.some((wide) => covers(from, wide, name))

/** The names of both lists. Of two that say the same, the narrower one stays. Null: every package. */
export function packagesOfBoth(from: PackagesFrom, ofPackage: readonly string[], ofArea: readonly string[] | null): string[] | null {
  if (ofArea === null) return ofPackage.includes('*') ? null : [...new Set(ofPackage)]
  return [...new Set([...ofPackage.filter((name) => ofArea.some((wide) => covers(from, wide, name))), ...ofArea.filter((name) => ofPackage.some((wide) => covers(from, wide, name)))])]
}
