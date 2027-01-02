/** The packages of a repository as a file for other programs: CycloneDX 1.6 (ECMA-424, https://cyclonedx.org/docs/1.6/json/), pure (SCN-4). */
import type { PackageEcosystem } from '@nexgile/shared/lock-packages'
import { purlOf } from '@nexgile/shared/package-versions'
import { inOrder, type PackageRow } from './store.ts'

export const CYCLONEDX_TYPE = 'application/vnd.cyclonedx+json'

export interface ListedPlace {
  repository: string
  /** The branch, the tag or the commit. */
  ref: string
  commit: string
  files: Array<{ path: string; ecosystem: PackageEcosystem; isWhole: boolean; isRead: boolean; needs: number[][] | null; packages: PackageRow[] }>
  /** More files were there than are read. */
  isCut: boolean
}

interface Component {
  ref: string
  ecosystem: PackageEcosystem
  name: string
  version: string
  asks: Set<string>
  isDev: boolean
  commits: Set<string>
  paths: Set<string>
  needs: Set<string>
}

/** Its group and its own name, where the system has both. */
function namesOf(ecosystem: PackageEcosystem, name: string): { group?: string; name: string } {
  const at = ecosystem === 'Maven' ? name.indexOf(':') : ecosystem === 'npm' || ecosystem === 'Packagist' || ecosystem === 'Go' ? name.lastIndexOf('/') : -1
  return at > 0 ? { group: name.slice(0, at), name: name.slice(at + 1) } : { name }
}
/** An address of a repository is no version that another program could look up. */
const isAddress = (version: string): boolean => /[/\s]/.test(version)

export function cycloneDx(place: ListedPlace, { now, serial, by }: { now: Date; serial: string; by: { name: string; version: string } }): string {
  const components = new Map<string, Component>()
  const root = `repository:${place.repository}@${place.commit}`
  const asked = new Set<string>()
  for (const file of place.files) {
    const add = (row: PackageRow): Component => {
      const purl = purlOf(file.ecosystem, row.name, isAddress(row.version) ? '' : row.version)
      const ref = isAddress(row.version) ? `${purl}#${row.version}` : purl
      const one = components.get(ref) ?? { ref, ecosystem: file.ecosystem, name: row.name, version: row.version, asks: new Set(), isDev: true, commits: new Set(), paths: new Set(), needs: new Set() }
      components.set(ref, one)
      one.isDev &&= row.isDev
      one.paths.add(file.path)
      if (row.gitCommit) one.commits.add(row.gitCommit)
      if (row.version === '' && row.asks) one.asks.add(row.asks)
      if (row.isDirect !== false) asked.add(ref)
      return one
    }
    const rows = inOrder(file.packages).map(add)
    for (const row of file.packages) if (row.version === '') add(row)
    file.needs?.forEach((needed, i) => {
      for (const n of needed) if (rows[n] && rows[i] && rows[n] !== rows[i]) rows[i].needs.add(rows[n].ref)
    })
  }
  const all = [...components.values()].sort((a, b) => (a.ref < b.ref ? -1 : 1))
  const isComplete = !place.isCut && place.files.every(({ isWhole, isRead }) => isWhole && isRead)
  const unread = place.files.filter(({ isRead }) => !isRead).map(({ path }) => ({ name: 'nexgile:file_not_read', value: path }))
  return JSON.stringify({
    $schema: 'http://cyclonedx.org/schema/bom-1.6.schema.json', bomFormat: 'CycloneDX', specVersion: '1.6', serialNumber: `urn:uuid:${serial}`, version: 1,
    metadata: {
      timestamp: now.toISOString(), lifecycles: [{ phase: 'pre-build' }], tools: { components: [{ type: 'application', name: by.name, version: by.version }] },
      component: { type: 'application', 'bom-ref': root, name: place.repository, version: place.ref, properties: [{ name: 'nexgile:commit', value: place.commit }, ...unread] },
    },
    components: all.map((one) => ({
      type: 'library', 'bom-ref': one.ref, ...namesOf(one.ecosystem, one.name), ...(one.version === '' ? {} : { version: one.version }), scope: one.isDev ? 'excluded' : 'required', purl: one.ref.replace(/#.*$/s, ''),
      ...(one.commits.size > 0 ? { pedigree: { commits: [...one.commits].map((uid) => ({ uid })) } } : {}), evidence: { occurrences: [...one.paths].map((location) => ({ location })) },
      ...(one.asks.size > 0 ? { properties: [...one.asks].map((value) => ({ name: 'nexgile:asked_for', value })) } : {}),
    })),
    dependencies: [{ ref: root, dependsOn: [...asked].sort() }, ...all.map((one) => ({ ref: one.ref, ...(one.needs.size > 0 ? { dependsOn: [...one.needs].sort() } : {}) }))],
    compositions: [{ aggregate: isComplete ? 'complete' : 'incomplete', assemblies: [root] }],
  })
}
