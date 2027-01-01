/**
 * One project of each tool (SCN-4), with the lock file that the tool itself wrote (the fixtures of `packages/shared/src/lock-packages`): each has one package with
 * a weakness, and one that is just not affected any more, because its version is the first that is repaired.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { type Files, packagesWorld, type PackagesWorld, weak } from './packages-world.ts'

const FIXTURES = join(import.meta.dir, '../../../../../../packages/shared/src/lock-packages/__tests__/fixtures')
/** What the tool wrote: each file has `.txt` behind its name, so that nobody takes it for a file of ours. */
function project(tool: string): Files {
  const folder = join(FIXTURES, tool)
  const paths = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile() && one.name !== 'listed.txt').map((one) => relative(folder, join(one.parentPath, one.name)))
  return Object.fromEntries(paths.map((path) => [path.replace(/\.txt$/, ''), readFileSync(join(folder, path), 'utf8')]))
}

/** The system, its tools, `[package, its version, repaired in]`, and a package whose version is the first repaired one. */
const SYSTEMS: ReadonlyArray<[system: string, tools: string[], affected: [string, string, string], nearly: [string, string]]> = [
  ['npm', ['npm', 'pnpm', 'yarn1', 'yarn4', 'bun'], ['bytes', '3.1.0', '3.1.1'], ['accepts', '1.3.9']],
  ['PyPI', ['pip', 'poetry', 'uv'], ['Jinja2', '2.11.2', '2.11.3'], ['idna', '2.10']],
  ['Maven', ['maven', 'gradle'], ['com.fasterxml.jackson.core:jackson-databind', '2.12.6.1', '2.12.7'], ['junit:junit', '4.13.2']],
  ['NuGet', ['nuget'], ['Newtonsoft.Json', '12.0.2', '13.0.1'], ['Newtonsoft.Json.Bson', '1.0.2']],
  ['Go', ['go'], ['github.com/gin-gonic/gin', '1.7.7', '1.7.10'], ['github.com/gin-contrib/sse', '0.1.0']],
  ['crates.io', ['cargo'], ['aho-corasick', '0.7.20', '0.7.21-rc.1'], ['hex', '0.4.3']],
  ['Packagist', ['composer'], ['guzzlehttp/guzzle', '7.4.0', '7.4.3'], ['guzzlehttp/promises', '1.5.3']],
  ['RubyGems', ['bundler'], ['rack', '2.2.3', '2.2.3.1'], ['addressable', '2.8.0']],
]

/** As the open database writes them: no real one has four equal signs in a row. */
const weaknessNumber = (n: number, kind: 'a' | 'n'): string => `GHSA-${kind === 'a' ? 'hhhh' : 'jjjj'}-${String(n + 2).repeat(4)}-cccc`

let p: PackagesWorld
beforeAll(async () => {
  p = await packagesWorld('packages-kinds')
  for (const [n, [system, tools, [name, , fixed], [near, first]]] of SYSTEMS.entries()) {
    p.advisories.put(weak(weaknessNumber(n, 'a'), name, fixed, { ecosystem: system }), weak(weaknessNumber(n, 'n'), near, first, { ecosystem: system }))
    for (const tool of tools) await p.repository(`acme/${tool}`, project(tool))
  }
  expect(await p.work()).toEqual([])
}, 120_000)
afterAll(() => p?.close())

test('every lock file is read, whole', async () => {
  const { unread, waiting, read } = await p.overview()
  expect([unread.files, unread.repositories, waiting, read]).toEqual([0, 0, 0, 15])
})
for (const [n, [system, tools, [name, version, fixed], [near, first]]] of SYSTEMS.entries()) {
  test(`${system}: ${tools.join(', ')}`, async () => {
    const names = tools.map((tool) => `acme/${tool}`).sort()
    // by the number of the weakness, by the name that the package has there, and by its name in small letters
    for (const q of [weaknessNumber(n, 'a'), `${name} before ${fixed}`, `${name.toLowerCase()} before ${fixed}`]) {
      const said = await p.question(q)
      expect([q, said.items.map((hit) => [hit.repository.fullName, hit.system, hit.versions, hit.isAffected, hit.fixedIn])]).toEqual([q, names.map((one) => [one, system, [version], 'yes', fixed])])
    }
    for (const q of [weaknessNumber(n, 'n'), `${near} before ${first}`]) {
      const said = await p.question(q)
      expect([q, said.affected, said.maybe, said.using]).toEqual([q, 0, 0, tools.length])
    }
    // and the one before it would be
    expect((await p.question(`${near} up to ${first}`)).affected).toBe(tools.length)
  })
}
