/** The list of packages for other programs (SCN-4). That the file follows the published schema is checked here for what the schema asks of these fields. */
import { expect, test } from 'bun:test'
import { cycloneDx, type ListedPlace } from '../cyclonedx.ts'
import type { PackageRow } from '../store.ts'

const row = (name: string, version: string, more: Partial<PackageRow> = {}): PackageRow => ({ name, version, asks: null, isDirect: false, isDev: false, isGit: false, gitCommit: null, through: null, ...more })
const place = (files: ListedPlace['files'], more: Partial<ListedPlace> = {}): ListedPlace => ({ repository: 'acme/shop', ref: 'main', commit: 'c'.repeat(40), isCut: false, files, ...more })
const made = (list: ListedPlace) => JSON.parse(cycloneDx(list, { now: new Date('2026-12-31T10:00:00Z'), serial: '01234567-89ab-4def-8123-456789abcdef', by: { name: 'Nexgile', version: '1' } })) as Record<string, any>
const file = (path: string, packages: PackageRow[], more: Partial<ListedPlace['files'][number]> = {}): ListedPlace['files'][number] => ({ path, ecosystem: 'npm', isWhole: true, isRead: true, needs: null, packages, ...more })

test('each package once, with its address, its files and what it needs', () => {
  const list = made(place([
    // in the order of the names: a, b@1, b@2
    file('package-lock.json', [row('b', '2.0.0'), row('a', '1.0.0', { isDirect: true }), row('b', '1.0.0', { isDev: true })], { needs: [[2], [], []] }),
    file('web/package-lock.json', [row('b', '1.0.0', { isDirect: true }), row('@acme/ui', '3.0.0', { isDev: true })], { needs: [[], [0]] }),
  ]))
  expect(list).toMatchObject({ bomFormat: 'CycloneDX', specVersion: '1.6', serialNumber: 'urn:uuid:01234567-89ab-4def-8123-456789abcdef', version: 1, metadata: { timestamp: '2026-12-31T10:00:00.000Z', component: { type: 'application', name: 'acme/shop', version: 'main' } } })
  expect(list.components.map((one: any) => [one.purl, one.group, one.name, one.version, one.scope, one.evidence.occurrences.map((at: any) => at.location)])).toEqual([
    ['pkg:npm/%40acme/ui@3.0.0', '@acme', 'ui', '3.0.0', 'excluded', ['web/package-lock.json']],
    ['pkg:npm/a@1.0.0', undefined, 'a', '1.0.0', 'required', ['package-lock.json']],
    // for the work in one file, and needed in the other
    ['pkg:npm/b@1.0.0', undefined, 'b', '1.0.0', 'required', ['package-lock.json', 'web/package-lock.json']],
    ['pkg:npm/b@2.0.0', undefined, 'b', '2.0.0', 'required', ['package-lock.json']],
  ])
  const root = list.metadata.component['bom-ref']
  expect(list.dependencies).toEqual([
    { ref: root, dependsOn: ['pkg:npm/a@1.0.0', 'pkg:npm/b@1.0.0'] }, { ref: 'pkg:npm/%40acme/ui@3.0.0' }, { ref: 'pkg:npm/a@1.0.0', dependsOn: ['pkg:npm/b@2.0.0'] }, { ref: 'pkg:npm/b@1.0.0', dependsOn: ['pkg:npm/%40acme/ui@3.0.0'] }, { ref: 'pkg:npm/b@2.0.0' },
  ])
  const refs = [root, ...list.components.map((one: any) => one['bom-ref'])]
  expect(new Set(refs).size).toBe(refs.length)
  expect(list.compositions).toEqual([{ aggregate: 'complete', assemblies: [root] }])
})
test('from a repository, only asked for, and in other systems', () => {
  const list = made(place([
    file('package-lock.json', [row('fork', '1.5.0', { isGit: true, gitCommit: '0123456789012345678901234567890123456789' }), row('by-address', 'https://git.example.test/a/b#main', { isGit: true })]),
    file('requirements.txt', [row('Flask', '', { asks: '>=2.0', isDirect: true })], { ecosystem: 'PyPI', isWhole: false }),
    file('gradle.lockfile', [row('org.made.up:log-core', '2.14.1', { isDirect: null })], { ecosystem: 'Maven' }),
  ]))
  const by = Object.fromEntries(list.components.map((one: any) => [one.name, one]))
  expect(by.fork.pedigree.commits).toEqual([{ uid: '0123456789012345678901234567890123456789' }])
  expect([by['by-address'].purl, by['by-address'].version]).toEqual(['pkg:npm/by-address', 'https://git.example.test/a/b#main'])
  expect(by.Flask ?? by.flask).toMatchObject({ purl: 'pkg:pypi/flask', properties: [{ name: 'nexgile:asked_for', value: '>=2.0' }] })
  expect('version' in (by.Flask ?? by.flask)).toBe(false)
  expect(by['log-core']).toMatchObject({ group: 'org.made.up', purl: 'pkg:maven/org.made.up/log-core@2.14.1' })
  // where the file does not say who asks for it, it hangs on the project itself
  expect(list.dependencies[0].dependsOn).toContain('pkg:maven/org.made.up/log-core@2.14.1')
  expect(list.compositions[0].aggregate).toBe('incomplete')
})
test('what could not be read is said, and an empty list is a list', () => {
  const list = made(place([file('web/yarn.lock', [], { isRead: false, isWhole: false })]))
  expect([list.components, list.dependencies.length, list.metadata.component.properties.slice(1), list.compositions[0].aggregate]).toEqual([[], 1, [{ name: 'nexgile:file_not_read', value: 'web/yarn.lock' }], 'incomplete'])
  expect(made(place([])).compositions[0].aggregate).toBe('complete')
  expect(made(place([], { isCut: true })).compositions[0].aggregate).toBe('incomplete')
})
