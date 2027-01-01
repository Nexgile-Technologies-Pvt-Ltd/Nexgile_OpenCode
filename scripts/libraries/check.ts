/**
 * Looks at the files of a library as its registry does, and as we do before: what is in them, what they say about themselves, and whether the
 * page of the registry can show their README. Nothing goes out, so that a mistake is found before anybody has it: what is published once stays.
 *
 * The rules of the registries, read on 30 December 2026:
 *   npm            https://docs.npmjs.com/cli/v11/configuring-npm/package-json and https://docs.npmjs.com/trusted-publishers
 *   PyPI           https://packaging.python.org/en/latest/specifications/core-metadata/
 *   Maven Central  https://central.sonatype.org/publish/requirements/
 *   NuGet          https://learn.microsoft.com/nuget/create-packages/package-authoring-best-practices and https://learn.microsoft.com/nuget/nuget-org/package-readme-on-nuget-org
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { filesIn, type Files } from './archive.ts'
import { type Library, patternOf, REPOSITORY, REPOSITORY_URL, type Version } from './packages.ts'

export interface Packed {
  name: string
  bytes: Uint8Array
  /** Of a file that is no archive, such as a `.pom`: itself. */
  files: Files
}
export interface Finding {
  library: string
  /** The archive, and the file in it when there is one. */
  file: string
  problem: string
}

const LICENCE = 'Apache-2.0'
const MB = 1024 * 1024
const textOf = (bytes: Uint8Array | undefined): string => (bytes === undefined ? '' : new TextDecoder().decode(bytes).replace(/^\ufeff/, ''))
const isArchive = (name: string): boolean => /\.(tgz|tar\.gz|whl|jar|nupkg)$/.test(name)

export function readPacked(paths: readonly string[]): Packed[] {
  return paths.map((path) => {
    const [name, bytes] = [basename(path), new Uint8Array(readFileSync(path))]
    return { name, bytes, files: isArchive(name) ? filesIn(name, bytes) : new Map([[name, bytes]]) }
  })
}
export const unpackedSize = ({ files }: Packed): number => [...files.values()].reduce((all, { length }) => all + length, 0)

/** How the files of a library are called at its registry. */
export function namesOf(library: Library, version: Version): string[] {
  switch (library.id) {
    case 'npm-runtime': case 'npm-adk': return [`${library.name.slice(1).replace('/', '-')}-${version.text}.tgz`]
    case 'pypi-runtime': case 'pypi-adk': return [`${library.name.replace('-', '_')}-${version.python}-py3-none-any.whl`, `${library.name.replace('-', '_')}-${version.python}.tar.gz`]
    case 'maven-runtime': return ['-javadoc.jar', '-sources.jar', '.jar', '.pom'].map((end) => `nexgile-runtime-${version.text}${end}`)
    default: return [`${library.name}.${version.text}.nupkg`]
  }
}

/** What must stand in no package: where a developer has worked, addresses of our own machines, and keys. */
const SECRETS: Array<[what: string, sign: RegExp]> = [
  ['a folder of a developer', /(?:\/home\/|\/Users\/|\/root\/|[A-Za-z]:(?:\\{1,2}|\/)Users(?:\\{1,2}|\/))[\w.-]+(?:\/|\\)[\w./\\-]{3,}/],
  ['a folder of a build', /nexgile-(?:library|adk-(?:types|entries))-\w+/],
  ['an address of staging', /\bstaging\.nexgile|nexgile-(?:staging|dev)[\w-]*\.fly\.dev|\.internal:5432/i],
  // every kind begins with the same letters: `ngp_`, `ngs_`, `ngat_`, `nrb_`, `nfs_`, `nxr_`, `nxkp_` …
  ['a token of Nexgile', /\b(?:n[gfrx][a-z]{1,3}|whsec)_[A-Za-z0-9_-]{20,}/],
  ['a token of a registry or of GitHub', /\bnpm_[A-Za-z0-9]{36}\b|\bpypi-AgE[A-Za-z0-9_-]{20,}|\bgh[pousr]_[A-Za-z0-9]{36}|\bgithub_pat_\w{30,}|\boy2[a-z0-9]{43}\b/],
  ['a key of a cloud or of a model', /\bAKIA[0-9A-Z]{16}\b|\bsk-[A-Za-z0-9_-]{20,}|\bAIza[A-Za-z0-9_-]{35}|\bfm2_[A-Za-z0-9+\/=_]{40,}/],
  ['a private key', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY(?: BLOCK)?-----(?:\\n|\s)+[A-Za-z0-9+/=]{40}/],
]
/** Of this machine: also when it is a folder that nobody would take for one. */
const OWN_PLACES = [REPOSITORY, homedir()].filter((path) => path.length > 5)

function lookInside(name: string, bytes: Uint8Array): string[] {
  // also in a file that is no text: a program holds its texts as they are. In .NET they have two bytes for each letter
  const one = Buffer.from(bytes).toString('latin1')
  const texts = /\.(dll|exe)$/.test(name) ? [one, one.replaceAll('\0', '')] : [one]
  const found = SECRETS.flatMap(([what, sign]) => {
    const hit = texts.map((text) => sign.exec(text)).find(Boolean)
    // the place of a key is enough to find it, and a log is read by many
    return hit ? [`holds ${what}${/token|key/.test(what) ? '' : `: ${hit[0].slice(0, 120)}`}`] : []
  })
  if (found.length === 0) for (const place of OWN_PLACES) if (texts.some((text) => text.includes(place) || text.includes(JSON.stringify(place).slice(1, -1)))) found.push(`holds a folder of this machine: ${place}`)
  if (/\.map$/.test(name) || /\/[/*]# sourceMappingURL=(?!data:,)/.test(texts[0]!.slice(-2_000))) found.push('holds or names a source map, which has our paths in it')
  return found
}

function contentsOf(library: Library, { name, files }: Packed): string[] {
  const ending = Object.keys(library.holds).find((one) => name.endsWith(one))
  if (ending === undefined) return ['is a file that nobody expects']
  if (!isArchive(name)) return []
  const wanted = library.holds[ending]!.map((glob) => ({ glob, ...patternOf(glob) }))
  // a ZIP file can name its folders too, and a folder holds nothing by itself
  const there = [...files.keys()].filter((file) => !file.endsWith('/'))
  return [
    ...there.filter((file) => !wanted.some(({ matches }) => matches.test(file))).map((file) => `${file} does not belong into the package`),
    ...wanted.filter(({ glob, mayMiss, matches }) => !mayMiss && !glob.endsWith('/') && !there.some((file) => matches.test(file))).map(({ glob }) => `${glob} is missing`),
  ]
}

/** What the page of a registry can show. All four read Markdown; none knows where a file of the repository is. */
export function readmeProblems(text: string, registry: Library['registry']): string[] {
  if (text.trim().length < 200) return ['the README says nothing: the page of the registry would be empty']
  const problems: string[] = []
  if ((text.match(/^ {0,3}(```|~~~)/gm) ?? []).length % 2 !== 0) problems.push('the README opens a block of code and does not close it')
  const plain = text.replaceAll(/^ {0,3}(```|~~~)[\s\S]*?^ {0,3}\1[ \t]*$/gm, '').replaceAll(/`[^`\n]*`/g, '')
  for (const [, image, to] of plain.matchAll(/(!?)\[(?:[^\]]*)\]\(\s*<?([^)\s>]*)/g)) {
    if (!/^(https:\/\/|mailto:|#)/.test(to!)) problems.push(`the README leads to "${to}", which the registry cannot follow. It needs a whole address with https`)
    // https://learn.microsoft.com/nuget/nuget-org/package-readme-on-nuget-org#allowed-domains-for-images-and-badges
    else if (image === '!' && registry === 'nuget' && !/^https:\/\/(raw\.githubusercontent\.com|user-images\.githubusercontent\.com|img\.shields\.io|github\.com\/[^?]*\/(workflows|actions)\/)/.test(to!)) problems.push(`NuGet shows no picture from ${new URL(to!).host}`)
  }
  const tag = /<!--|<\/?[a-z][a-z0-9-]*(?:\s[^>]*)?>/i.exec(plain)
  if (tag && !/^<https?:/.test(tag[0])) problems.push(`the README holds HTML (${tag[0].slice(0, 40)}), which NuGet shows as text and the others cut out`)
  if (/\b0\.0\.0\b|where your checkout is/.test(text)) problems.push('the README speaks about the repository, and not about the package')
  return problems
}

type Look = (library: Library, version: Version, packed: Packed[]) => Array<[file: string, problem: string]>
const REPOSITORY_ADDRESS = new RegExp(`^(git\\+)?${REPOSITORY_URL.replaceAll('.', '\\.')}(\\.git)?/?$`, 'i')

const lookAtNpm: Look = (library, version, [archive]) => {
  const { name, files } = archive!
  const problems: string[] = []
  let manifest: Record<string, any>
  try {
    manifest = JSON.parse(textOf(files.get('package/package.json'))) as Record<string, any>
  } catch {
    return [[`${name}: package.json`, 'is missing or no JSON']]
  }
  if (manifest.name !== library.name) problems.push(`the name is "${manifest.name}", not "${library.name}"`)
  if (manifest.version !== version.text) problems.push(`the version is "${manifest.version}", not "${version.text}"`)
  if (manifest.private !== undefined) problems.push('"private" is there, and npm refuses to publish it')
  if (manifest.license !== LICENCE) problems.push(`the licence is ${JSON.stringify(manifest.license ?? null)}, not "${LICENCE}"`)
  if (!(typeof manifest.description === 'string' && manifest.description.length > 20)) problems.push('there is no description')
  if (!(Array.isArray(manifest.keywords) && manifest.keywords.length > 0)) problems.push('there are no keywords')
  // with a proof of its origin npm compares this address with the place of the build, and refuses another one
  if (!REPOSITORY_ADDRESS.test(manifest.repository?.url ?? '')) problems.push(`"repository" does not name ${REPOSITORY_URL}, and npm compares it with the place of the build`)
  if (manifest.repository?.directory !== library.folder) problems.push(`"repository" does not name the folder ${library.folder}`)
  if (!manifest.homepage || !manifest.bugs?.url) problems.push('"homepage" or "bugs" is missing')
  if (!manifest.engines?.node) problems.push('"engines" does not say which Node.js it needs')
  if (manifest.publishConfig?.access !== 'public') problems.push('"publishConfig" does not say that it is public, and npm takes a name with @ for private')
  if (manifest.scripts?.preinstall || manifest.scripts?.install || manifest.scripts?.postinstall) problems.push('a script runs when it is installed')
  const targets = [...Object.values((manifest.exports ?? {}) as Record<string, Record<string, string> | string>).flatMap((one) => (typeof one === 'string' ? [one] : Object.values(one))), ...Object.values((manifest.bin ?? {}) as Record<string, string>)]
  if (targets.length === 0) problems.push('"exports" names nothing')
  for (const target of targets) if (!files.has(`package/${target.replace(/^\.\//, '')}`)) problems.push(`"exports" or "bin" names ${target}, which is not in the package`)
  for (const [need, range] of Object.entries({ ...(manifest.dependencies as object), ...(manifest.peerDependencies as object) } as Record<string, string>)) if (/^(workspace|file|link|git|https?):/.test(range)) problems.push(`it needs ${need} from "${range}", which nobody outside has`)
  return problems.map((problem) => [`${name}: package.json`, problem])
}

/** The heads of the core metadata, each name with all its values, and the text below. */
export function metadataOf(text: string): { heads: Map<string, string[]>; body: string } {
  const [head = '', ...rest] = text.replaceAll('\r\n', '\n').split('\n\n')
  const heads = new Map<string, string[]>()
  for (const [, name, value] of head.matchAll(/^([A-Za-z-]+): (.*(?:\n[ \t]+.*)*)$/gm)) heads.set(name!, [...(heads.get(name!) ?? []), value!])
  return { heads, body: rest.join('\n\n') }
}

const lookAtPypi: Look = (library, version, packed) => packed.flatMap(({ name, files }): Array<[string, string]> => {
  const file = [...files.keys()].find((one) => /(\.dist-info\/METADATA|^[^/]+\/PKG-INFO)$/.test(one))
  if (file === undefined) return [[name, 'has no metadata']]
  const { heads, body } = metadataOf(textOf(files.get(file)))
  const [problems, first] = [[] as string[], (head: string): string => heads.get(head)?.[0] ?? '']
  if (first('Name') !== library.name) problems.push(`the name is "${first('Name')}", not "${library.name}"`)
  if (first('Version') !== version.python) problems.push(`the version is "${first('Version')}", not "${version.python}"`)
  if (first('License-Expression') !== LICENCE) problems.push(`the licence is "${first('License-Expression')}", not "${LICENCE}"`)
  for (const paper of ['LICENSE', 'NOTICE']) if (!heads.get('License-File')?.includes(paper)) problems.push(`${paper} is not named as a file of the licence`)
  if (first('Summary').length < 20 || first('Summary').length > 512) problems.push('there is no summary, or it is longer than 512 letters')
  if (first('Description-Content-Type') !== 'text/markdown') problems.push('it does not say that its README is Markdown, so PyPI would show it as it is')
  if (!/^>=3\.\d+$/.test(first('Requires-Python'))) problems.push('it does not say which Python it needs')
  if (first('Keywords') === '') problems.push('there are no keywords')
  if (heads.has('Requires-Dist')) problems.push('it needs a package of somebody else')
  const classifiers = heads.get('Classifier') ?? []
  if (classifiers.some((one) => one.startsWith('Private ::'))) problems.push('it says "Private ::", and PyPI refuses it')
  // https://packaging.python.org/en/latest/specifications/core-metadata/#license-expression
  if (classifiers.some((one) => one.startsWith('License ::'))) problems.push('it names its licence a second time as a classifier, which PyPI refuses beside an expression')
  if (!classifiers.some((one) => one.startsWith('Programming Language :: Python :: 3.'))) problems.push('it does not name the versions of Python that it was tried with')
  const links = (heads.get('Project-URL') ?? []).map((one) => one.split(', ')[1] ?? '')
  if (!links.some((one) => one.startsWith(REPOSITORY_URL))) problems.push('it does not name the repository')
  problems.push(...readmeProblems(body, 'pypi'))
  return problems.map((problem) => [`${name}: ${basename(file)}`, problem])
})

const inTag = (xml: string, name: string): string => new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml)?.[1]?.trim() ?? ''
const JAVA_17 = 61

const lookAtMaven: Look = (library, version, packed) => {
  const [group, artifact] = library.name.split(':') as [string, string]
  const pom = packed.find(({ name }) => name.endsWith('.pom'))
  if (!pom) return [[library.name, 'has no POM']]
  const xml = textOf(pom.bytes).replaceAll(/<!--[\s\S]*?-->/g, '')
  const about = xml.replace(/<(build|profiles|properties)>[\s\S]*<\/\1>/g, '')
  const problems: Array<[string, string]> = []
  const say = (problem: string): void => void problems.push([pom.name, problem])
  if (inTag(about, 'groupId') !== group || inTag(about, 'artifactId') !== artifact) say(`it is "${inTag(about, 'groupId')}:${inTag(about, 'artifactId')}", not "${library.name}"`)
  if (inTag(about, 'version') !== version.text) say(`the version is "${inTag(about, 'version')}", not "${version.text}"`)
  if (/SNAPSHOT/.test(inTag(about, 'version'))) say('a SNAPSHOT is not taken')
  for (const part of ['name', 'description', 'url']) if (inTag(about.replace(/<(licenses|developers|scm|issueManagement)>[\s\S]*?<\/\1>/g, ''), part) === '') say(`<${part}> is missing`)
  if (inTag(inTag(about, 'licenses'), 'name') !== LICENCE || inTag(inTag(about, 'licenses'), 'url') === '') say(`the licence is not "${LICENCE}" with its address`)
  if (inTag(about, 'developers') === '') say('<developers> is missing')
  for (const part of ['connection', 'developerConnection', 'url']) if (!inTag(inTag(about, 'scm'), part).includes(REPOSITORY_URL.replace('https://', ''))) say(`<scm> has no <${part}> of the repository`)
  if (/<(repositories|pluginRepositories|distributionManagement|parent)>/.test(xml)) say('it names a repository or a parent that nobody outside has')
  if (/<dependency>/.test(about)) say('it needs a package of somebody else')
  const jar = packed.find(({ name }) => name === `${artifact}-${version.text}.jar`)
  for (const [file, bytes] of jar?.files ?? []) {
    const made = file.endsWith('.class') ? bytes[6]! * 256 + bytes[7]! : 0
    if (made > JAVA_17) problems.push([`${jar!.name}: ${file}`, `was made for Java ${made - 44}, and Java 17 cannot read it`])
  }
  if (jar && !/^Automatic-Module-Name: com\.nexgile\.runtime\r?$/m.test(textOf(jar.files.get('META-INF/MANIFEST.MF')))) problems.push([jar.name, 'has no name as a module'])
  return problems
}

const lookAtNuget: Look = (library, version, [archive]) => {
  const { name, files } = archive!
  const xml = textOf(files.get(`${library.name}.nuspec`))
  const problems: string[] = []
  if (inTag(xml, 'id') !== library.name) problems.push(`the name is "${inTag(xml, 'id')}", not "${library.name}"`)
  if (inTag(xml, 'version') !== version.text) problems.push(`the version is "${inTag(xml, 'version')}", not "${version.text}"`)
  if (!/<license type="expression">Apache-2\.0<\/license>/.test(xml)) problems.push(`the licence is not the expression "${LICENCE}"`)
  if (inTag(xml, 'authors') === '' || inTag(xml, 'description').length < 20 || inTag(xml, 'description').length > 4_000) problems.push('the author is missing, or a description of at most 4,000 letters')
  if (inTag(xml, 'tags') === '') problems.push('there are no tags')
  if (inTag(xml, 'readme') !== 'README.md') problems.push('it does not name its README')
  if ((files.get('README.md')?.length ?? 0) > MB) problems.push('the README is larger than 1 MB')
  if (!inTag(xml, 'projectUrl').startsWith(REPOSITORY_URL)) problems.push('it does not name its page')
  if (!REPOSITORY_ADDRESS.test(/<repository [^>]*url="([^"]*)"/.exec(xml)?.[1] ?? '')) problems.push('it does not name the repository')
  if (/<dependency /.test(xml)) problems.push('it needs a package of somebody else')
  return problems.map((problem) => [`${name}: ${library.name}.nuspec`, problem])
}

const LOOKS: Record<Library['registry'], Look> = { npm: lookAtNpm, pypi: lookAtPypi, maven: lookAtMaven, nuget: lookAtNuget }

/** Everything that is wrong with the files of a library. Empty: its registry takes them, and so do we. */
export function checkLibrary(library: Library, version: Version, packed: Packed[]): Finding[] {
  const say = (file: string, problem: string): Finding => ({ library: library.name, file, problem })
  const [wanted, there] = [namesOf(library, version), packed.map(({ name }) => name)]
  const missing = wanted.filter((name) => !there.includes(name))
  if (missing.length > 0) return [say(there.join(', ') || '(nothing)', `${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} missing`)]
  const licence = readFileSync(join(REPOSITORY, 'LICENSE'), 'utf8').replaceAll(/\s+/g, ' ')
  const findings: Finding[] = []
  for (const one of packed) {
    findings.push(...contentsOf(library, one).map((problem) => say(one.name, problem)))
    if (isArchive(one.name) && !one.name.endsWith('-javadoc.jar')) {
      const text = [...one.files].find(([file]) => /(^|\/)LICENSE$/.test(file))?.[1]
      if (!text) findings.push(say(one.name, 'the text of the licence is missing'))
      else if (textOf(text).replaceAll(/\s+/g, ' ') !== licence) findings.push(say(one.name, 'the text of the licence is another one than that of the repository'))
    }
    const readme = [...one.files].find(([file]) => /^([^/]+\/)?README\.md$/.test(file))
    if (readme) findings.push(...readmeProblems(textOf(readme[1]), library.registry).map((problem) => say(`${one.name}: README.md`, problem)))
    for (const [file, bytes] of one.files) findings.push(...lookInside(file, bytes).map((problem) => say(file === one.name ? file : `${one.name}: ${file}`, problem)))
  }
  const size = Math.max(...packed.filter(({ name }) => !name.endsWith('-javadoc.jar')).map(unpackedSize))
  if (size > library.most) findings.push(say(there[0]!, `is ${Math.ceil(size / 1024)} KB unpacked, and ${Math.floor(library.most / 1024)} KB are the most`))
  findings.push(...LOOKS[library.registry](library, version, packed.filter(({ name }) => wanted.includes(name))).map(([file, problem]) => say(file, problem)))
  return findings
}
