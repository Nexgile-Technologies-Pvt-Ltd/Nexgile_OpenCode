/** When two names mean the same package. Most systems know one package by one exact name; some take `Flask`, `flask` and `zope.interface`, `zope_interface` for one. */
import { pythonName } from '../lock-packages/other.ts'
import type { PackageEcosystem } from '../lock-packages/types.ts'

/** A name as it is looked for: without the differences that somebody who types it does not care for. */
export const packageKey = (ecosystem: PackageEcosystem, name: string): string => (ecosystem === 'PyPI' ? pythonName(name) : ecosystem === 'crates.io' ? name.toLowerCase().replaceAll('_', '-') : name.toLowerCase())

/** `JSONStream` and `jsonstream` of npm are two packages, and a weakness of one is none of the other. */
const BY_KEY: ReadonlySet<PackageEcosystem> = new Set(['PyPI', 'crates.io', 'NuGet', 'Packagist'])
export const isSamePackage = (ecosystem: PackageEcosystem, a: string, b: string): boolean => a === b || (BY_KEY.has(ecosystem) && packageKey(ecosystem, a) === packageKey(ecosystem, b))

/** https://github.com/package-url/purl-spec, the word of each system in the address of a package. */
const PURL: Readonly<Record<PackageEcosystem, string>> = { npm: 'npm', PyPI: 'pypi', Maven: 'maven', NuGet: 'nuget', Go: 'golang', 'crates.io': 'cargo', Packagist: 'composer', RubyGems: 'gem', Debian: 'deb/debian' }
export const purlType = (ecosystem: PackageEcosystem): string => PURL[ecosystem]
export const ecosystemOfPurl = (type: string): PackageEcosystem | null => (Object.keys(PURL) as PackageEcosystem[]).find((one) => PURL[one] === type) ?? null

const part = (text: string): string => encodeURIComponent(text).replaceAll('%3A', ':')
/** `pkg:npm/%40acme/ui@1.2.3`. */
export function purlOf(ecosystem: PackageEcosystem, name: string, version: string): string {
  const own = ecosystem === 'Maven' ? name.replace(':', '/') : ecosystem === 'PyPI' ? pythonName(name) : ecosystem === 'Packagist' ? name.toLowerCase() : name
  const path = own.split('/').map(part).join('/')
  return `pkg:${PURL[ecosystem]}/${path}${version === '' ? '' : `@${part(ecosystem === 'Go' ? `v${version.replace(/^v/, '')}` : version)}`}`
}
