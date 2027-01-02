/**
 * RDY-5 (#2131): what goes to npm, PyPI, Maven Central and NuGet. Here without the internet and with the programs that a check on GitHub has anyway: the
 * two packages of npm are built, the archives of the others are made up. `scripts/libraries/__tests__/libraries.integration.ts` goes the whole way with
 * all six (`bun run test:libraries`).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as yaml from 'js-yaml'
import { INSTALL_LINES, PROGRAM_LIBRARIES } from '../../packages/agent-spec/src/program-libraries/index.ts'
import { buildLibrary, readmeFor, scriptLine, unixPath } from '../libraries/build.ts'
import { checkLibrary, type Packed, readmeProblems, readPacked } from '../libraries/check.ts'
import { ENVIRONMENT, whyNot, WORKFLOW } from '../libraries/gate.ts'
import { goodRun, MadeUpGitHub, type RunOnGitHub } from '../libraries/made-up/github.ts'
import { folderOf, LIBRARIES, type Library, patternOf, REPOSITORY, versionAt, versionOf } from '../libraries/packages.ts'

const VERSION = versionOf('1.8.0')
const libraryOf = (id: string): Library => LIBRARIES.find((one) => one.id === id)!
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const textOf = (one: Uint8Array | undefined): string => new TextDecoder().decode(one)
const LICENCE = readFileSync(join(REPOSITORY, 'LICENSE'), 'utf8')

test('a path of Windows for the gpg that comes with Git for Windows', () => {
  expect(['C:\\Users\\RUNNER~1\\Temp\\nexgile libraries\\keys', 'd:/a/_temp', '/tmp/keys', 'keys\\one', 'c:'].map(unixPath)).toEqual(['/c/Users/RUNNER~1/Temp/nexgile libraries/keys', '/d/a/_temp', '/tmp/keys', 'keys/one', 'c:'])
})

describe('a version', () => {
  test('is written as each registry wants it', () => {
    expect([versionOf('1.8.0'), versionOf('1.8.0-rc.1'), versionOf('2.0.0-beta.12')]).toEqual([
      { text: '1.8.0', python: '1.8.0', isPreview: false }, { text: '1.8.0-rc.1', python: '1.8.0rc1', isPreview: true }, { text: '2.0.0-beta.12', python: '2.0.0b12', isPreview: true },
    ])
    expect(LIBRARIES.map(({ registry }) => versionAt(registry, versionOf('1.8.0-alpha.3')))).toEqual(['1.8.0-alpha.3', '1.8.0-alpha.3', '1.8.0a3', '1.8.0a3', '1.8.0-alpha.3', '1.8.0-alpha.3'])
  })

  test.each(['0.0.0', '1.8', 'v1.8.0', '1.8.0-rc1', '1.8.0-SNAPSHOT', '01.8.0', '1.8.0+build', '1.8.0-dev.1', ' 1.8.0', ''])('"%s" is none', (text) => {
    expect(() => versionOf(text)).toThrow()
  })
})

test('a pattern names a file, any file of a folder, or any folder', () => {
  const fits = (glob: string, name: string): boolean => patternOf(glob).matches.test(name)
  expect([fits('a/*.js', 'a/b.js'), fits('a/*.js', 'a/b/c.js'), fits('a/**/*.js', 'a/c.js'), fits('a/**/*.js', 'a/b/c.js'), fits('a.js', 'aXjs'), fits('a/**', 'a/b/c'), fits('a/B$*.class?', 'a/B$1.class')]).toEqual([true, false, true, true, false, true, true])
})

describe('the README of a package', () => {
  test('leaves out what only the repository needs, and leads to whole addresses', () => {
    const made = readmeFor('# A 0.0.0\n\n<!-- in the repository -->\nonly here\n<!-- end -->\n\n[the examples](examples) [here](#files) [guide](../../../docs/agents/runtime.md#access-keys) ![picture](README.md) [out](https://nodejs.org)\n', 'sdks/clients/python', '1.8.0')
    const at = 'https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main'
    expect(made).toBe(`# A 1.8.0\n\n[the examples](${at}/sdks/clients/python/examples) [here](#files) [guide](${at}/docs/agents/runtime.md#access-keys) ![picture](https://raw.githubusercontent.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/main/sdks/clients/python/README.md) [out](https://nodejs.org)\n`)
    expect(() => readmeFor('[gone](nowhere.md)', 'sdks/clients/python', '1.8.0')).toThrow('there is no such file')
  })

  test.each(LIBRARIES.map((library) => [library.name, library] as const))('of %s can be shown by its registry', (_, library) => {
    const text = readmeFor(readFileSync(join(folderOf(library), 'README.md'), 'utf8'), library.folder, VERSION.text)
    expect(readmeProblems(text, library.registry)).toEqual([])
    expect(text).not.toContain('not on')
  })

  const good = `# A library\n\n${'It does something for a program. '.repeat(10)}\n`
  test.each([
    ['nothing in it', '# A', 'says nothing'],
    ['a way into the repository', `${good}[more](docs/more.md)`, 'which the registry cannot follow'],
    ['an address without a lock', `${good}[more](http://example.com)`, 'It needs a whole address with https'],
    ['HTML', `${good}<img src="https://example.com/a.png">`, 'holds HTML'],
    ['a comment', `${good}<!-- not for you -->`, 'holds HTML'],
    ['an open block of code', `${good}\`\`\`sh\nnpm install`, 'does not close it'],
    ['the version of the repository', `${good}version 0.0.0`, 'speaks about the repository'],
  ])('is found wrong with %s', (_, text, problem) => {
    expect(readmeProblems(text, 'npm').join()).toContain(problem)
  })

  test('has a picture from a place that NuGet does not show', () => {
    expect(readmeProblems(`${good}![a](https://example.com/a.png)`, 'nuget')).toEqual(['NuGet shows no picture from example.com'])
    expect(readmeProblems(`${good}![a](https://example.com/a.png)`, 'npm')).toEqual([])
  })
})

test('a script of Windows in a folder with a space gets its words as they are, and none that cmd.exe would take apart', () => {
  expect(scriptLine(['C:\\Program Files\\nodejs\\npm.cmd', 'pack', 'C:\\a folder'])).toBe('""C:\\Program Files\\nodejs\\npm.cmd" "pack" "C:\\a folder""')
  for (const word of ['a "b"', '%PATH%', 'a\nb']) expect(() => scriptLine(['npm.cmd', word])).toThrow('take this apart')
})

describe('the packages of npm, built', () => {
  let folder: string
  const built = new Map<string, Packed[]>()
  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), 'libraries test '))
    await Promise.all(['npm-runtime', 'npm-adk'].map(async (id) => void built.set(id, readPacked(await buildLibrary(libraryOf(id), VERSION, join(folder, id))))))
  }, 120_000)
  afterAll(() => rmSync(folder, { recursive: true, force: true }))
  /** The findings after a change of what is in the archive. */
  const after = (id: string, change: (files: Map<string, Uint8Array>) => void): string[] => {
    const [{ name, bytes: whole, files }] = built.get(id) as [Packed]
    const copy = new Map(files)
    change(copy)
    return checkLibrary(libraryOf(id), VERSION, [{ name, bytes: whole, files: copy }]).map((one) => `${one.file}: ${one.problem}`)
  }
  const manifestWith = (change: object) => (files: Map<string, Uint8Array>): void => void files.set('package/package.json', bytes(JSON.stringify({ ...(JSON.parse(textOf(files.get('package/package.json'))) as object), ...change })))

  test.each(['npm-runtime', 'npm-adk'])('%s holds what the list says, and nothing is wrong with it', (id) => {
    expect(after(id, () => {})).toEqual([])
  })

  // the packages of these need Maven and uv, so their list is held beside the sources here: a new file that it does not name would stop the release
  test.each([
    ['maven-runtime', 'src/main/java/com/nexgile/runtime', '-sources.jar', 'com/nexgile/runtime/'],
    ['pypi-runtime', 'src/nexgile_runtime', '.whl', 'nexgile_runtime/'],
  ])('%s: the list names every source file, and no other', (id, from, ending, at) => {
    const library = libraryOf(id)
    const named = library.holds[ending]!.filter((file) => file.startsWith(at) && file !== at).map((file) => file.slice(at.length))
    expect(named.sort()).toEqual(readdirSync(join(folderOf(library), from)).filter((file) => /\.(java|py|typed)$/.test(file)).sort())
  })

  test('the library for programs is small: no other package, no tests, 200 KB at most', () => {
    const [{ files }] = built.get('npm-runtime') as [Packed]
    expect([...files.keys()].sort()).toMatchSnapshot()
    expect([...files.values()].reduce((sum, { length }) => sum + length, 0)).toBeLessThan(200 * 1024)
    expect(JSON.parse(textOf(files.get('package/package.json')))).not.toHaveProperty('dependencies')
  })

  test('the kit takes from npm what it names, and says which licences are in its command line', () => {
    const [{ files }] = built.get('npm-adk') as [Packed]
    const manifest = JSON.parse(textOf(files.get('package/package.json'))) as { dependencies: Record<string, string>; bin: object; version: string }
    const imports = new Bun.Transpiler({ loader: 'js' })
    const taken = new Set([...files].filter(([name]) => /^package\/dist\/.*\.js$/.test(name)).flatMap(([, one]) => imports.scanImports(textOf(one))).map(({ path }) => path).filter((path) => !/^(\.|node:)/.test(path)).map((path) => path.split('/').slice(0, path.startsWith('@') ? 2 : 1).join('/')))
    expect([...taken].sort()).toEqual(Object.keys(manifest.dependencies).sort())
    // each of them is named with its own licence
    expect(textOf(files.get('package/THIRD_PARTY_LICENSES.txt'))).toMatch(/zod[\s\S]*yaml|yaml[\s\S]*zod/)
    expect(manifest).toMatchObject({ version: '1.8.0', bin: { 'nexgile-agents': 'dist/nexgile-agents.mjs' } })
    // the types lead nowhere outside of the package
    for (const [name, one] of files) if (name.endsWith('.d.ts')) expect(textOf(one)).not.toMatch(/["']@nexgile\/|\.ts["']/)
  })

  test.each<[string, string, (files: Map<string, Uint8Array>) => void, string]>([
    ['without the licence', 'npm-runtime', (files) => files.delete('package/LICENSE'), 'the text of the licence is missing'],
    ['with another licence', 'npm-runtime', (files) => files.set('package/LICENSE', bytes('MIT')), 'another one than that of the repository'],
    ['without its README', 'npm-runtime', (files) => files.delete('package/README.md'), 'README.md is missing'],
    ['with a README that npm cannot show', 'npm-runtime', (files) => files.set('package/README.md', bytes(`# A library\n\n${'It does something. '.repeat(20)}[more](docs/more.md)`)), 'the README leads to "docs/more.md"'],
    ['with a test', 'npm-runtime', (files) => files.set('package/dist/__tests__/line.test.js', bytes('test()')), 'dist/__tests__/line.test.js does not belong into the package'],
    ['with settings of a developer', 'npm-adk', (files) => files.set('package/.env', bytes('A=1')), '.env does not belong into the package'],
    ['with a source map', 'npm-runtime', (files) => files.set('package/dist/index.js', bytes('export {}\n//# sourceMappingURL=index.js.map')), 'source map'],
    ['with a folder of a developer', 'npm-runtime', (files) => files.set('package/dist/index.js', bytes('// /home/mia/nexgile/packages/x.ts')), 'holds a folder of a developer: /home/mia/nexgile/packages/x.ts'],
    ['with a folder of a developer on Windows', 'npm-runtime', (files) => files.set('package/dist/index.js', bytes(String.raw`"C:\\Users\\mia\\nexgile\\x.ts"`)), 'holds a folder of a developer'],
    ['with an address of staging', 'npm-runtime', (files) => files.set('package/dist/index.js', bytes('fetch("https://app.staging.nexgileaidynamics.com")')), 'holds an address of staging'],
    ['with an access key', 'npm-runtime', (files) => files.set('package/dist/index.js', bytes(`const key = "nxr_${'a'.repeat(40)}"`)), 'holds a token of Nexgile'],
    ['with a private key', 'npm-runtime', (files) => files.set('package/dist/index.js', bytes(`-----BEGIN ${'PRIVATE'} KEY-----\n${'A'.repeat(64)}`)), 'holds a private key'],
    ['that is locked', 'npm-runtime', manifestWith({ private: true }), 'npm refuses to publish it'],
    ['of another version', 'npm-runtime', manifestWith({ version: '0.0.0' }), 'the version is "0.0.0", not "1.8.0"'],
    ['of another name', 'npm-runtime', manifestWith({ name: '@nexgile/runtme' }), 'the name is "@nexgile/runtme"'],
    ['from another repository', 'npm-runtime', manifestWith({ repository: { url: 'git+https://github.com/somebody/else.git' } }), '"repository" does not name https://github.com/'],
    ['from another folder', 'npm-runtime', manifestWith({ repository: { url: 'git+https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode.git', directory: 'packages/adk' } }), 'does not name the folder sdks/clients/typescript'],
    ['that names no licence', 'npm-runtime', manifestWith({ license: undefined }), 'the licence is null, not "Apache-2.0"'],
    ['that names another licence', 'npm-adk', manifestWith({ license: 'SEE LICENSE IN LICENSE' }), 'the licence is "SEE LICENSE IN LICENSE"'],
    ['without a description', 'npm-runtime', manifestWith({ description: undefined }), 'there is no description'],
    ['without keywords', 'npm-runtime', manifestWith({ keywords: [] }), 'there are no keywords'],
    ['without a page', 'npm-runtime', manifestWith({ homepage: undefined }), '"homepage" or "bugs" is missing'],
    ['without a place for mistakes', 'npm-runtime', manifestWith({ bugs: undefined }), '"homepage" or "bugs" is missing'],
    ['that does not say its Node.js', 'npm-runtime', manifestWith({ engines: undefined }), 'which Node.js it needs'],
    ['that npm takes for private', 'npm-runtime', manifestWith({ publishConfig: undefined }), 'npm takes a name with @ for private'],
    ['that a program cannot import', 'npm-runtime', manifestWith({ exports: undefined }), '"exports" names nothing'],
    ['that names a file that is not there', 'npm-runtime', manifestWith({ exports: { '.': './dist/main.js' } }), 'names ./dist/main.js, which is not in the package'],
    ['that needs a neighbour of the repository', 'npm-adk', manifestWith({ dependencies: { '@nexgile/agent-spec': 'workspace:*' } }), 'which nobody outside has'],
    ['that runs something when it is installed', 'npm-runtime', manifestWith({ scripts: { postinstall: 'node steal.js' } }), 'a script runs when it is installed'],
    ['that is too large', 'npm-runtime', (files) => files.set('package/dist/index.js', new Uint8Array(210 * 1024)), 'and 200 KB are the most'],
  ])('one %s is found', (_, id, change, problem) => {
    expect(after(id, change).join('\n')).toContain(problem)
  })

  test.each([
    ...['ngp', 'ngs', 'ngat', 'ngrt', 'ngac', 'ngdc', 'nrb', 'nrs', 'nfs', 'nfa', 'nfb', 'nxs', 'nxkp', 'nxr', 'nxp', 'nxd', 'whsec'].map((kind) => [`${kind}_`, `${kind}_${'a1B-'.repeat(10)}`, 'a token of Nexgile']),
    ...['sk-ant-api03-', 'sk-proj-', 'sk-', 'AIza', 'fm2_'].map((begin) => [begin, `${begin}${'a1B2c'.repeat(9).slice(0, begin === 'AIza' ? 35 : 45)}`, 'a key of a cloud or of a model']),
  ])('a key that begins with %s is found, and the message does not repeat it', (_, key, what) => {
    const problems = after('npm-runtime', (files) => files.set('package/dist/index.js', bytes(`const key = "${key}"`))).join('\n')
    expect(problems).toContain(`holds ${what}`)
    expect(problems).not.toContain(key!)
  })

  test('a finding names no key: a log is read by many', () => {
    const key = `nxr_${'b'.repeat(40)}`
    expect(after('npm-runtime', (files) => files.set('package/dist/index.js', bytes(`"${key}"`))).join()).not.toContain(key)
  })
})

/** The smallest archives that hold what the lists say. */
function madeUp(id: string): Packed[] {
  const readme = `# A library\n\n${'It does something for a program. '.repeat(10)}\n`
  const page = 'https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode'
  const metadata = `Metadata-Version: 2.4\nName: nexgile-runtime\nVersion: 1.8.0\nSummary: Start runs of a Runtime and wait for them\nKeywords: agents\nLicense-Expression: Apache-2.0\nLicense-File: LICENSE\nLicense-File: NOTICE\nClassifier: Programming Language :: Python :: 3.10\nRequires-Python: >=3.10\nProject-URL: Source, ${page}\nDescription-Content-Type: text/markdown\n\n${readme}`
  const pom = `<project><groupId>com.nexgile</groupId><artifactId>nexgile-runtime</artifactId><version>1.8.0</version><name>n</name><description>d</description><url>${page}</url><licenses><license><name>Apache-2.0</name><url>https://a</url></license></licenses><developers><developer><name>x</name></developer></developers><scm><connection>scm:git:${page}</connection><developerConnection>scm:git:${page}</developerConnection><url>${page}</url></scm></project>`
  const nuspec = `<package><metadata><id>Nexgile.Runtime</id><version>1.8.0</version><authors>N</authors><license type="expression">Apache-2.0</license><readme>README.md</readme><projectUrl>${page}</projectUrl><description>Start runs of a Runtime and wait</description><tags>agents</tags><repository type="git" url="${page}" /></metadata></package>`
  const texts: Record<string, string | Uint8Array> = { LICENSE: LICENCE, 'README.md': readme, METADATA: metadata, 'PKG-INFO': metadata, 'Nexgile.Runtime.nuspec': nuspec, 'MANIFEST.MF': 'Automatic-Module-Name: com.nexgile.runtime\n' }
  const library = libraryOf(id)
  const names: Record<string, string> = { '.whl': 'nexgile_runtime-1.8.0-py3-none-any.whl', '.tar.gz': 'nexgile_runtime-1.8.0.tar.gz', '.nupkg': 'Nexgile.Runtime.1.8.0.nupkg' }
  return Object.entries(library.holds).map(([ending, globs]) => {
    const name = names[ending] ?? `nexgile-runtime-1.8.0${ending}`
    if (ending === '.pom') return { name, bytes: bytes(pom), files: new Map([[name, bytes(pom)]]) }
    const files = new Map(globs.filter((glob) => !glob.endsWith('/') && !glob.endsWith('?')).map((glob): [string, Uint8Array] => {
      const file = glob.replace('**', 'a').replace(/^\*\//, 'nexgile_runtime-1.8.0/').replace('*.dist-info', 'nexgile_runtime-1.8.0.dist-info').replaceAll('*', 'a')
      const one = texts[file.split('/').at(-1)!]
      // a class file for Java 17
      return [file, file.endsWith('.class') ? new Uint8Array([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 61]) : typeof one === 'string' ? bytes(one) : new Uint8Array(4)]
    }))
    return { name, bytes: new Uint8Array(), files }
  })
}

describe('the packages of the other registries', () => {
  const found = (id: string, change: (packed: Packed[]) => void): string => {
    const packed = madeUp(id)
    change(packed)
    return checkLibrary(libraryOf(id), VERSION, packed).map((one) => `${one.file}: ${one.problem}`).join('\n')
  }
  const inside = (ending: string, file: RegExp, from: string | RegExp, to: string) => (packed: Packed[]): void => {
    const one = packed.find(({ name }) => name.endsWith(ending))!
    const [name, old] = [...one.files].find(([path]) => file.test(path))!
    const text = textOf(old).replace(from, to)
    if (text === textOf(old)) throw new Error('Nothing was changed')
    one.files.set(name, bytes(text))
    if (name === one.name) one.bytes = bytes(text)
  }

  test.each(['pypi-runtime', 'maven-runtime', 'nuget-runtime'])('%s: a good one has no finding', (id) => {
    expect(found(id, () => {})).toBe('')
  })

  test.each<[string, string, (packed: Packed[]) => void, string]>([
    ['PyPI: only one of the two files', 'pypi-runtime', (packed) => packed.pop(), 'nexgile_runtime-1.8.0.tar.gz is missing'],
    ['PyPI: the lock is still on', 'pypi-runtime', inside('.whl', /METADATA$/, 'Classifier: ', 'Classifier: Private :: Do Not Upload\nClassifier: '), 'PyPI refuses it'],
    ['PyPI: the licence twice', 'pypi-runtime', inside('.whl', /METADATA$/, 'Classifier: ', 'Classifier: License :: OSI Approved\nClassifier: '), 'a second time as a classifier'],
    ['PyPI: no licence', 'pypi-runtime', inside('.tar.gz', /PKG-INFO$/, 'License-Expression: Apache-2.0\n', ''), 'the licence is ""'],
    ['PyPI: another name', 'pypi-runtime', inside('.whl', /METADATA$/, 'Name: nexgile-runtime', 'Name: nexgile-runtme'), 'the name is "nexgile-runtme"'],
    ['PyPI: another version', 'pypi-runtime', inside('.tar.gz', /PKG-INFO$/, 'Version: 1.8.0', 'Version: 1.8.1'), 'the version is "1.8.1"'],
    ['PyPI: the text of the licence is not named', 'pypi-runtime', inside('.whl', /METADATA$/, 'License-File: NOTICE\n', ''), 'NOTICE is not named as a file of the licence'],
    ['PyPI: no summary', 'pypi-runtime', inside('.whl', /METADATA$/, /Summary: .*\n/, ''), 'there is no summary'],
    ['PyPI: a summary that is too long', 'pypi-runtime', inside('.whl', /METADATA$/, 'Summary: ', `Summary: ${'x'.repeat(520)}`), 'longer than 512 letters'],
    ['PyPI: no version of Python', 'pypi-runtime', inside('.whl', /METADATA$/, 'Requires-Python: >=3.10\n', ''), 'which Python it needs'],
    ['PyPI: no keywords', 'pypi-runtime', inside('.whl', /METADATA$/, 'Keywords: agents\n', ''), 'there are no keywords'],
    ['PyPI: not said which Python was tried', 'pypi-runtime', inside('.whl', /METADATA$/, 'Classifier: Programming Language :: Python :: 3.10\n', ''), 'the versions of Python that it was tried with'],
    ['PyPI: no repository', 'pypi-runtime', inside('.whl', /METADATA$/, /Project-URL: .*\n/, ''), 'it does not name the repository'],
    ['PyPI: a README as plain text', 'pypi-runtime', inside('.whl', /METADATA$/, 'text/markdown', 'text/plain'), 'it does not say that its README is Markdown'],
    ['PyPI: a package of somebody else', 'pypi-runtime', inside('.whl', /METADATA$/, 'Requires-Python', 'Requires-Dist: requests\nRequires-Python'), 'it needs a package of somebody else'],
    ['PyPI: compiled files', 'pypi-runtime', (packed) => packed[0]!.files.set('nexgile_runtime/__pycache__/api.cpython-313.pyc', new Uint8Array(4)), 'does not belong into the package'],
    ['Maven Central: no sources', 'maven-runtime', (packed) => packed.splice(packed.findIndex(({ name }) => name.endsWith('-sources.jar')), 1), 'nexgile-runtime-1.8.0-sources.jar is missing'],
    ['Maven Central: another name', 'maven-runtime', inside('.pom', /./, 'com.nexgile<', 'com.nexgil<'), 'it is "com.nexgil:nexgile-runtime"'],
    ['Maven Central: another version', 'maven-runtime', inside('.pom', /./, '<version>1.8.0<', '<version>1.7.0<'), 'the version is "1.7.0"'],
    ['Maven Central: no description', 'maven-runtime', inside('.pom', /./, '<description>d</description>', ''), '<description> is missing'],
    ['Maven Central: no licence', 'maven-runtime', inside('.pom', /./, /<licenses>.*<\/licenses>/, ''), 'the licence is not "Apache-2.0" with its address'],
    ['Maven Central: no repository', 'maven-runtime', inside('.pom', /./, /<connection>.*?<\/connection>/, ''), '<scm> has no <connection>'],
    ['Maven Central: a repository of its own', 'maven-runtime', inside('.pom', /./, '<name>n</name>', '<name>n</name><repositories><repository><id>x</id></repository></repositories>'), 'that nobody outside has'],
    ['Maven Central: a package of somebody else', 'maven-runtime', inside('.pom', /./, '<name>n</name>', '<name>n</name><dependencies><dependency><groupId>x</groupId></dependency></dependencies>'), 'it needs a package of somebody else'],
    ['Maven Central: no name as a module', 'maven-runtime', inside('-1.8.0.jar', /MANIFEST/, 'Automatic-Module-Name', 'X-Name'), 'has no name as a module'],
    ['Maven Central: no developer', 'maven-runtime', inside('.pom', /./, /<developers>.*<\/developers>/, ''), '<developers> is missing'],
    ['Maven Central: a snapshot', 'maven-runtime', inside('.pom', /./, '<version>1.8.0<', '<version>1.8.0-SNAPSHOT<'), 'a SNAPSHOT is not taken'],
    ['Maven Central: for a newer Java', 'maven-runtime', (packed) => packed.find(({ name }) => name === 'nexgile-runtime-1.8.0.jar')!.files.set('com/nexgile/runtime/Run.class', new Uint8Array([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 65])), 'was made for Java 21'],
    ['Maven Central: no licence in the library', 'maven-runtime', (packed) => packed.find(({ name }) => name === 'nexgile-runtime-1.8.0.jar')!.files.delete('META-INF/LICENSE'), 'the text of the licence is missing'],
    ['NuGet: another name', 'nuget-runtime', inside('.nupkg', /nuspec$/, '<id>Nexgile.Runtime<', '<id>Nexgile.Runtme<'), 'the name is "Nexgile.Runtme"'],
    ['NuGet: another version', 'nuget-runtime', inside('.nupkg', /nuspec$/, '<version>1.8.0<', '<version>1.8.1<'), 'the version is "1.8.1"'],
    ['NuGet: no licence', 'nuget-runtime', inside('.nupkg', /nuspec$/, /<license .*<\/license>/, ''), 'the licence is not the expression "Apache-2.0"'],
    ['NuGet: no author', 'nuget-runtime', inside('.nupkg', /nuspec$/, '<authors>N</authors>', ''), 'the author is missing'],
    ['NuGet: no page', 'nuget-runtime', inside('.nupkg', /nuspec$/, /<projectUrl>.*<\/projectUrl>/, ''), 'it does not name its page'],
    ['NuGet: no repository', 'nuget-runtime', inside('.nupkg', /nuspec$/, /<repository .*? \/>/, ''), 'it does not name the repository'],
    ['NuGet: a package of somebody else', 'nuget-runtime', inside('.nupkg', /nuspec$/, '<tags>', '<dependencies><dependency id="Some.Json" version="1.0.0" /></dependencies><tags>'), 'it needs a package of somebody else'],
    ['NuGet: a README that is too large', 'nuget-runtime', (packed) => packed[0]!.files.set('README.md', bytes('A word. '.repeat(140_000))), 'the README is larger than 1 MB'],
    ['NuGet: no tags', 'nuget-runtime', inside('.nupkg', /nuspec$/, '<tags>agents</tags>', ''), 'there are no tags'],
    ['NuGet: no README', 'nuget-runtime', inside('.nupkg', /nuspec$/, '<readme>README.md</readme>', ''), 'it does not name its README'],
    ['NuGet: a folder of a developer in the library', 'nuget-runtime', (packed) => packed[0]!.files.set('lib/net8.0/Nexgile.Runtime.dll', new Uint8Array(Buffer.from('C:\\Users\\mia\\nexgile\\src', 'utf16le'))), 'holds a folder of a developer'],
  ])('%s', (_, id, change, problem) => {
    expect(found(id, change)).toContain(problem)
  })
})

describe('who may publish', () => {
  const ask = (run: Partial<RunOnGitHub> = {}, env: Record<string, string | undefined> = {}, answers?: typeof fetch) => {
    const github = new MadeUpGitHub(goodRun('1.8.0', run))
    const answer = ((url: string) => Promise.resolve(github.answer(new Request(url), new URL(url).pathname.replace('/github', ''))!)) as unknown as typeof fetch
    return whyNot(VERSION, { ...github.environment('http://github.test'), ...env }, answers ?? answer)
  }

  test('the workflow, for the tag of the version, on a commit of main, after a person has approved it', async () => {
    expect(await ask()).toEqual([])
  })

  test.each<[string, Partial<RunOnGitHub>, Record<string, string | undefined>, string]>([
    ['a machine of a developer', {}, { GITHUB_ACTIONS: undefined }, 'Only the workflow libraries-publish.yml on GitHub publishes'],
    ['a branch', { ref: 'refs/heads/main' }, {}, 'only the push of the tag agents-v1.8.0 publishes 1.8.0'],
    ['the tag of another version', { ref: 'refs/tags/agents-v1.8.1' }, {}, 'only the push of the tag agents-v1.8.0 publishes 1.8.0'],
    ['the tag, but started by hand', {}, { GITHUB_EVENT_NAME: 'workflow_dispatch' }, 'by "workflow_dispatch"'],
    ['a fork', { repository: 'somebody/Nexgile_OpenCode' }, {}, 'a fork cannot'],
    ['another workflow', { workflow: 'test.yml' }, {}, 'Another workflow than libraries-publish.yml asks'],
    ['a tag on a commit that is not on main', { isOnMain: false }, {}, 'is not on main'],
    ['nobody has approved it', { approvals: [] }, {}, 'Nobody has approved this run'],
    ['somebody said no', { approvals: [{ state: 'rejected', environments: [{ name: ENVIRONMENT }], user: { login: 'owner-of-acme' } }] }, {}, 'Nobody has approved this run'],
    ['one person said yes and another one no', { approvals: [{ state: 'approved', environments: [{ name: ENVIRONMENT }], user: { login: 'owner-of-acme' } }, { state: 'rejected', environments: [{ name: ENVIRONMENT }], user: { login: 'admin-of-acme' } }] }, {}, 'Nobody has approved this run'],
    ['somebody approved another environment', { approvals: [{ state: 'approved', environments: [{ name: 'staging' }], user: { login: 'owner-of-acme' } }] }, {}, 'Nobody has approved this run'],
  ])('not: %s', async (_, run, env, problem) => {
    expect((await ask(run, env)).join('\n')).toContain(problem)
  })

  test('not when GitHub cannot say whether somebody has approved it', async () => {
    expect(await ask({}, {}, (() => Promise.resolve(new Response('', { status: 502 }))) as unknown as typeof fetch)).toEqual([expect.stringContaining('It is not known whether somebody has approved this run: GitHub answers 502')])
  })
})

describe('the workflow', () => {
  interface Step { name?: string; run?: string; uses?: string; with?: Record<string, unknown>; env?: Record<string, string> }
  interface Job { if?: string; needs?: string | string[]; environment?: string; permissions?: Record<string, string>; strategy?: { 'fail-fast': boolean; matrix: { os: string[] } }; steps: Step[] }
  const file = join(REPOSITORY, '.github/workflows', WORKFLOW)
  const text = existsSync(file) ? readFileSync(file, 'utf8') : ''
  const workflow = yaml.load(text) as { on: { push: { branches: string[]; tags: string[]; paths: string[] }; pull_request: { paths: string[] }; workflow_dispatch?: unknown }; permissions: object; jobs: Record<string, Job> }
  const { build, try: tries, scenarios, proof, publish } = workflow.jobs as Record<'build' | 'try' | 'scenarios' | 'proof' | 'publish', Job>
  const runs = (job: Job): string => job.steps.map(({ run = '' }) => run).join('\n')

  test('runs dry on every push that touches a library, and for the tag of a release', () => {
    expect(workflow.on.push.branches).toEqual(['main'])
    expect(workflow.on.push.tags).toEqual(['agents-v*'])
    for (const library of LIBRARIES) for (const paths of [workflow.on.push.paths, workflow.on.pull_request.paths]) expect(paths.some((path) => `${library.folder}/`.startsWith(path.replace(/\*\*$/, ''))), library.folder).toBe(true)
    expect(runs(build)).toContain('--build')
    expect(runs(tries)).toContain('--dry-run')
    expect(tries.strategy).toMatchObject({ 'fail-fast': false, matrix: { os: ['ubuntu-24.04', 'macos-15', 'windows-2025'] } })
  })

  test('publishes only from the tag, in our repository, in the protected environment, after the others, and when the owner has switched it on', () => {
    expect(publish.environment).toBe(ENVIRONMENT)
    expect(publish.needs).toEqual(['build', 'try', 'scenarios', 'proof'])
    for (const part of ["github.event_name == 'push'", "startsWith(github.ref, 'refs/tags/agents-v')", "github.repository == 'Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode'", "vars.LIBRARIES_PUBLISH == 'on'"]) expect(publish.if).toContain(part)
    expect(publish.if).not.toContain('||')
    expect(runs(publish)).toContain('libraries:publish --version')
  })

  test('gives each job no more rights than it needs, and secrets only to the last one', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' })
    expect([build, tries, scenarios, proof, publish].map(({ permissions }) => permissions ?? null)).toEqual([null, null, null, { contents: 'read', 'id-token': 'write', attestations: 'write' }, { contents: 'read', actions: 'read', 'id-token': 'write' }])
    const [before, last] = text.split(/^ {2}publish:$/m)
    expect(before).not.toContain('secrets.')
    expect([...last!.matchAll(/secrets\.(\w+)/g)].map(([, name]) => name).sort()).toEqual(['MAVEN_CENTRAL_PASSWORD', 'MAVEN_CENTRAL_USERNAME', 'MAVEN_GPG_KEY', 'MAVEN_GPG_PASSPHRASE'])
  })
})

test('the one line of a page is the name that the registry has', () => {
  const lines = PROGRAM_LIBRARIES.map((language) => INSTALL_LINES[language]('1.8.0'))
  expect(lines).toEqual(['pip install nexgile-runtime==1.8.0', 'npm install @nexgile/runtime@1.8.0', 'com.nexgile:nexgile-runtime:1.8.0', 'dotnet add package Nexgile.Runtime --version 1.8.0'])
  const names = LIBRARIES.filter(({ folder }) => folder.startsWith('sdks/clients/')).map(({ name }) => name)
  for (const name of names) expect(lines.some((line) => line.includes(name)), name).toBe(true)
})
