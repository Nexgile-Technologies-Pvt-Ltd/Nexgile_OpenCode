/** The lock files of Python, of the JVM, of .NET, Go, Rust, PHP and Ruby. */
import { parseToml } from './toml.ts'
import { gitOf, isObject, listOf, objectOf, packageId, PackageList, textOf, type LockedPackage, type NamedPackage } from './types.ts'

function json(text: string): Record<string, unknown> {
  const value: unknown = JSON.parse(text)
  if (!isObject(value)) throw new Error('no table')
  return value
}
const keys = (value: unknown): string[] => Object.keys(objectOf(value))
/** The lines of a file, without those that no program writes: looking for a pattern in one of a million signs may take minutes. */
const linesOf = (text: string): string[] => text.split('\n').flatMap((line) => (line.length > 4_000 ? [] : [line.replace(/\r$/, '')]))
const tryToml = (text: string | undefined): Record<string, unknown> => (text === undefined ? {} : parseToml(text))
const tryOr = <T>(read: () => T, otherwise: T): T => {
  try {
    return read()
  } catch {
    return otherwise
  }
}

// ---- Python ----

/** The one way to write a name (https://packaging.python.org/en/latest/specifications/name-normalization/). */
export const pythonName = (name: string): string => name.toLowerCase().replace(/[-_.]+/g, '-')
/** The name in front of what a line like `requests[socks] >= 2 ; python_version > "3"` asks for. */
const wanted = (line: string): string | null => /^\s*([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)/.exec(line)?.[1] ?? null
/** The same with what it asks for: `requests`, `>=2`. */
function asked(line: string, isDev: boolean): NamedPackage[] {
  const found = /^\s*([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\s*(?:\[[^\]]*\])?\s*\(?([^;#)]*)/.exec(line)
  return found ? [{ name: pythonName(found[1]!), asks: found[2]!.trim().slice(0, 200), isDev }] : []
}
const askedAll = (lines: unknown, isDev: boolean): NamedPackage[] => listOf(lines).flatMap((line) => (typeof line === 'string' ? asked(line, isDev) : []))
const askedTable = (table: unknown, isDev: boolean): NamedPackage[] => Object.entries(objectOf(table)).flatMap(([name, value]) => (name === 'python' ? [] : [{ name: pythonName(name), asks: (textOf(value) ?? textOf(objectOf(value).version) ?? '').slice(0, 200), isDev }]))

const wantedAll = (lines: unknown): string[] => listOf(lines).flatMap((line) => (typeof line === 'string' ? (wanted(line) ?? []) : (textOf(objectOf(line).name) ?? []))).map(pythonName)

/** What a `pyproject.toml` asks for, by every tool that writes one of the lock files here. */
function pythonWishes(pyproject: string | undefined): { run: Set<string>; dev: Set<string> } | null {
  if (pyproject === undefined) return null
  const file = parseToml(pyproject)
  const project = objectOf(file.project)
  const tool = objectOf(file.tool)
  const poetry = objectOf(tool.poetry)
  const run = [...wantedAll(project.dependencies), ...Object.values(objectOf(project['optional-dependencies'])).flatMap(wantedAll), ...keys(poetry.dependencies).filter((name) => name !== 'python').map(pythonName)]
  const dev = [
    ...Object.values(objectOf(file['dependency-groups'])).flatMap(wantedAll),
    ...keys(poetry['dev-dependencies']).map(pythonName),
    ...Object.values(objectOf(poetry.group)).flatMap((group) => keys(objectOf(group).dependencies)).map(pythonName),
    ...Object.values(objectOf(objectOf(tool.pdm)['dev-dependencies'])).flatMap(wantedAll),
    ...wantedAll(objectOf(tool.uv)['dev-dependencies']),
  ]
  return { run: new Set(run), dev: new Set(dev) }
}

/** A `pyproject.toml` without a lock file beside it. */
export function readPyproject(text: string): NamedPackage[] {
  const file = parseToml(text)
  const [project, tool] = [objectOf(file.project), objectOf(file.tool)]
  const poetry = objectOf(tool.poetry)
  return [
    ...askedAll(project.dependencies, false), ...Object.values(objectOf(project['optional-dependencies'])).flatMap((lines) => askedAll(lines, false)), ...askedTable(poetry.dependencies, false),
    ...Object.values(objectOf(file['dependency-groups'])).flatMap((lines) => askedAll(lines, true)), ...askedTable(poetry['dev-dependencies'], true),
    ...Object.values(objectOf(poetry.group)).flatMap((group) => askedTable(objectOf(group).dependencies, true)), ...askedAll(objectOf(tool.uv)['dev-dependencies'], true),
  ]
}
export function readPipfile(text: string): NamedPackage[] {
  const file = parseToml(text)
  return [...askedTable(file.packages, false), ...askedTable(file['dev-packages'], true)]
}

/** Where a package of Poetry, pdm, uv or `pylock.toml` comes from, when it is a repository. */
function pythonGit(p: Record<string, unknown>): Pick<LockedPackage, 'git'> {
  const source = objectOf(p.source)
  const commit = (value: unknown) => /[0-9a-f]{40}$/.exec(textOf(value) ?? '')?.[0] ?? null
  if (source.type === 'git') return { git: { commit: commit(source.resolved_reference) } }
  if (textOf(source.git)) return { git: { commit: commit(source.git) } }
  if (isObject(p.vcs)) return { git: { commit: commit(p.vcs['commit-id']) } }
  return textOf(p.git) ? { git: { commit: commit(p.revision) } } : {}
}

/** `poetry.lock`, `pdm.lock`, `uv.lock` and `pylock.toml`: `[[package]]` with its name and version. */
export function readPythonToml(text: string, pyproject?: string): LockedPackage[] {
  const lock = parseToml(text)
  if (![lock.package, lock.packages, lock.metadata, lock['lock-version'], lock.version].some((one) => one !== undefined)) throw new Error('no lock file of Python')
  const packages = [...listOf(lock.package), ...listOf(lock.packages)].map(objectOf)
  const byName = new Map<string, string[]>()
  const isOurs = (p: Record<string, unknown>) => ['editable', 'virtual', 'directory', 'workspace'].some((key) => key in objectOf(p.source))
  for (const p of packages) {
    const [name, version] = [textOf(p.name), textOf(p.version)]
    if (name && version && !isOurs(p)) byName.set(pythonName(name), [...(byName.get(pythonName(name)) ?? []), version])
  }
  const idsOf = (names: readonly string[]) => names.flatMap((name) => (byName.get(name) ?? []).map((version) => `${name}@${version}`))
  const needed = (p: Record<string, unknown>): string[] => {
    const { dependencies } = p
    // Poetry: a table; pdm: lines; uv and pylock: tables with a name
    return isObject(dependencies) ? keys(dependencies).map(pythonName) : wantedAll(dependencies)
  }
  const wishes = tryOr(() => pythonWishes(pyproject), null)
  // uv names its own project in the file, and what it asks for
  const ours = packages.filter(isOurs)
  const run = new Set([...(wishes?.run ?? []), ...ours.flatMap(needed), ...ours.flatMap((p) => Object.values(objectOf(p['optional-dependencies'])).flatMap(wantedAll))])
  const dev = new Set([...(wishes?.dev ?? []), ...ours.flatMap((p) => Object.values(objectOf(p['dev-dependencies'])).flatMap(wantedAll))])
  const knowsWishes = run.size + dev.size > 0
  const list = new PackageList()
  for (const p of packages) {
    const [name, version] = [textOf(p.name), textOf(p.version)]
    if (!name || !version || isOurs(p)) continue
    const own = pythonName(name)
    const groups = listOf(p.groups).filter((group) => typeof group === 'string')
    list.add(own, version, {
      isDev: p.category === 'dev' || (groups.length > 0 && !groups.includes('main') && !groups.includes('default')) || (dev.has(own) && !run.has(own)),
      needs: idsOf(needed(p)),
      ...(knowsWishes ? { isDirect: run.has(own) || dev.has(own) } : {}),
      ...pythonGit(p),
    })
  }
  return list.all({ rootsAreDirect: !knowsWishes })
}

export function readPipfileLock(text: string, pipfile?: string): LockedPackage[] {
  const lock = json(text)
  if (lock._meta === undefined && lock.default === undefined) throw new Error('no Pipfile.lock')
  const file = tryOr(() => tryToml(pipfile), {})
  const direct = new Set([...keys(file.packages), ...keys(file['dev-packages'])].map(pythonName))
  const list = new PackageList()
  for (const [group, isDev] of [['default', false], ['develop', true]] as const) {
    for (const [name, value] of Object.entries(objectOf(lock[group]))) {
      const one = objectOf(value)
      const version = textOf(one.version)?.replace(/^===?/, '') ?? (textOf(one.git) ? `git+${textOf(one.git)}@${textOf(one.ref) ?? 'HEAD'}` : null)
      if (version) list.add(pythonName(name), version, { isDev, ...(one.git ? { git: { commit: textOf(one.ref) } } : {}), ...(direct.size > 0 ? { isDirect: direct.has(pythonName(name)) } : {}) })
    }
  }
  return list.all()
}

/** Written by a program, and so with everything that is installed: `pip-compile`, `uv pip compile`, `poetry export`. */
export const isCompiledRequirements = (text: string): boolean => /^#.*autogenerated by|^\s*#\s*via\b|\s#\s*via\b|--hash=sha\d+:/m.test(text.slice(0, 200_000))

/** Lines without one exact version, and those that take a package from a repository. */
export function namedInRequirements(text: string): NamedPackage[] {
  return linesOf(text.replace(/\\\r?\n/g, ' ')).flatMap((line) => {
    if (/^\s*(?:[#-]|$)/.test(line) || /===?\s*[^\s;#,*]+\s*(?:[;#\s]|$)/.test(line) || /^\s*[A-Za-z0-9._-]+(?:\[[^\]]*\])?\s*@/.test(line) || /^[^\s]+[:/]/.test(line.trim())) return []
    return asked(line, false)
  })
}

/** Lines with one exact version. `pip-compile` and `uv pip compile` write behind each one for whom it is there. */
export function readRequirements(text: string): LockedPackage[] {
  const list = new PackageList()
  const lines = linesOf(text.replace(/\\\r?\n[ \t]*--hash=\S+/g, '').replace(/\\\r?\n/g, ' '))
  const needs = new Map<string, string[]>()
  const found: Array<{ name: string; version: string; isDirect: boolean }> = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const pinned = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*===?\s*([^\s;#,*]+)\s*(?:[;#\s]|$)/.exec(line)
    if (!pinned) continue
    const name = pythonName(pinned[1]!)
    const via: string[] = []
    const comment = /#\s*via\b(.*)$/.exec(line)?.[1]
    if (comment !== undefined) via.push(...comment.split(','))
    for (let next = i + 1; next < lines.length && /^\s*#/.test(lines[next]!); next++) {
      const more = lines[next]!.replace(/^\s*#\s*/, '').replace(/^via\b/, '')
      via.push(...more.split(','))
    }
    const who = via.map((one) => one.trim()).filter((one) => one !== '')
    const packages = who.filter((one) => /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\[[^\]]*\])?$/.test(one)).map((one) => pythonName(one.replace(/\[.*$/, '')))
    found.push({ name, version: pinned[2]!, isDirect: who.length === 0 || who.length > packages.length })
    for (const one of packages) needs.set(one, [...(needs.get(one) ?? []), `${name}@${pinned[2]!}`])
  }
  for (const { name, version, isDirect } of found) list.add(name, version, { isDirect, needs: needs.get(name) ?? [] })
  for (const line of lines) {
    const from = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*@\s*(git\+\S+)/.exec(line) ?? /^\s*(?:-e\s+)?()(git\+\S+)/.exec(line)
    const name = from?.[1] || /[#&]egg=([A-Za-z0-9._-]+)/.exec(from?.[2] ?? '')?.[1]
    if (from && name) list.add(pythonName(name), from[2]!.replace(/#.*$/, ''), { isDirect: true, git: { commit: /@([0-9a-f]{40})/.exec(from[2]!)?.[1] ?? null } })
  }
  return list.all()
}

// ---- the JVM ----

/** `group:name:version=configurations`. What needs what is not in it. */
/** `beside`: the build file and the list of versions of the project, which say what it asks for itself. */
export function readGradleLock(text: string, beside: readonly string[] = []): LockedPackage[] {
  if (text.trim() !== '' && !/^(?:#|empty=|[^\s:=]+:[^:=\s]+:[^=\s]+)/m.test(text)) throw new Error('no lock file of Gradle')
  const list = new PackageList()
  const direct = new Set(beside.flatMap((file) => {
    const asked = tryOr(() => (/^\s*\[(?:libraries|versions)\]/m.test(file) ? readVersionCatalogue(file) : readGradleBuild(file)), { packages: [], named: [] })
    return [...asked.packages, ...asked.named].map((p) => p.name)
  }))
  for (const line of linesOf(text)) {
    const found = /^([^#\s:=]+):([^:=\s]+):([^=\s]+)=(.*)$/.exec(line)
    if (!found) continue
    const configurations = found[4]!.split(',')
    list.add(`${found[1]}:${found[2]}`, found[3]!, { isDev: configurations.every((one) => /^test|TestCompile|TestRuntime|androidTest/i.test(one)), ...(direct.size > 0 ? { isDirect: direct.has(`${found[1]}:${found[2]}`) } : {}) })
  }
  return list.all()
}

const DEEPEST = 10

/** What stands between `<tag>` and `</tag>`, each time; goes through the text once, because the file is somebody's. */
function* blocksOf(xml: string, tag: string): Generator<{ from: number; to: number; text: string }> {
  const [open, close] = [`<${tag}>`, `</${tag}>`]
  for (let from = xml.indexOf(open); from >= 0; ) {
    const end = xml.indexOf(close, from + open.length)
    if (end < 0) return
    yield { from, to: end + close.length, text: xml.slice(from + open.length, end) }
    from = xml.indexOf(open, end + close.length)
  }
}
function without(xml: string, tag: string): string {
  let out = ''
  let from = 0
  for (const block of blocksOf(xml, tag)) {
    out += xml.slice(from, block.from)
    from = block.to
  }
  return out + xml.slice(from)
}
const inside = (xml: string, tag: string): string | null => {
  const text = blocksOf(xml, tag).next().value?.text.trim()
  return text === undefined || text.includes('<') ? null : text
}
function withoutComments(xml: string): string {
  let out = ''
  let from = 0
  for (let at = xml.indexOf('<!--'); at >= 0; at = xml.indexOf('<!--', from)) {
    const end = xml.indexOf('-->', at + 4)
    out += xml.slice(from, at)
    if (end < 0) return out
    from = end + 3
  }
  return out + xml.slice(from)
}

/** What one `pom.xml` says, before its properties are filled in. */
interface Pom {
  group: string | null
  artifact: string | null
  version: string | null
  parent: { group: string | null; artifact: string | null; version: string | null } | null
  properties: Map<string, string>
  managed: Asked[]
  asked: Asked[]
}
interface Asked {
  group: string | null
  artifact: string | null
  version: string | null
  scope: string | null
}

function pomOf(text: string): Pom {
  const pom = withoutComments(text)
  if (!/<project[\s>]/.test(pom)) throw new Error('no pom.xml')
  const properties = new Map<string, string>()
  for (const block of blocksOf(pom, 'properties')) for (const one of block.text.matchAll(/<([\w.-]+)>([^<]*)<\/\1>/g)) properties.set(one[1]!, one[2]!.trim())
  const head = ['dependencies', 'dependencyManagement', 'build', 'profiles', 'parent'].reduce(without, pom)
  const parent = blocksOf(pom, 'parent').next().value?.text ?? null
  const read = (xml: string): Asked[] => [...blocksOf(xml, 'dependency')].map((one) => {
    const body = without(one.text, 'exclusions')
    return { group: inside(body, 'groupId'), artifact: inside(body, 'artifactId'), version: inside(body, 'version'), scope: inside(body, 'scope') }
  })
  return {
    group: inside(head, 'groupId'), artifact: inside(head, 'artifactId'), version: inside(head, 'version'),
    parent: parent === null ? null : { group: inside(parent, 'groupId'), artifact: inside(parent, 'artifactId'), version: inside(parent, 'version') },
    properties, managed: [...blocksOf(pom, 'dependencyManagement')].flatMap((one) => read(one.text)),
    // what a plugin of the build needs is no part of the program
    asked: read(without(without(pom, 'dependencyManagement'), 'build')),
  }
}

/**
 * Maven has no lock file: the packages that a `pom.xml` itself asks for, with the versions, properties and lists of its parents among `others` (the other
 * `pom.xml` of the repository). One whose version comes from somewhere else is only named, and what those packages bring with them is in none of these files.
 */
export function readPom(text: string, others: readonly string[] = []): { packages: LockedPackage[]; named: NamedPackage[] } {
  const own = pomOf(text)
  const all = [own, ...others.flatMap((one) => tryOr(() => [pomOf(one)], []))]
  const isOf = (pom: Pom, name: { group: string | null; artifact: string | null }) => pom.artifact === name.artifact && (pom.group ?? pom.parent?.group ?? null) === name.group
  const line = [own]
  for (let n = 0; n < DEEPEST; n++) {
    const parent = line.at(-1)!.parent
    const next = parent && all.find((pom) => isOf(pom, parent) && !line.includes(pom))
    if (!next) break
    line.push(next)
  }
  const properties = new Map<string, string>()
  for (const pom of [...line].reverse()) for (const [name, value] of pom.properties) properties.set(name, value)
  for (const [name, value] of [
    ['project.version', own.version ?? own.parent?.version], ['project.groupId', own.group ?? own.parent?.group], ['project.artifactId', own.artifact], ['project.parent.version', own.parent?.version], ['project.parent.groupId', own.parent?.group],
  ] as const) if (value) properties.set(name, value)
  const filled = (value: string | null): string | null => {
    let out = value
    for (let n = 0; out?.includes('${') && out.length < 1_000 && n < DEEPEST; n++) out = out.replace(/\$\{([^{}]+)\}/g, (whole, name: string) => properties.get(name) ?? whole)
    return out && !out.includes('${') ? out : null
  }
  const managed = new Map<string, Asked>()
  for (const one of line.flatMap((pom) => pom.managed)) {
    const name = `${filled(one.group)}:${filled(one.artifact)}`
    if (one.scope !== 'import' && !managed.has(name)) managed.set(name, one)
  }
  const [list, named] = [new PackageList(), new Map<string, NamedPackage>()]
  for (const one of line.flatMap((pom) => pom.asked)) {
    const [group, artifact] = [filled(one.group), filled(one.artifact)]
    // the parts of the project itself are no packages from outside
    if (!group || !artifact || all.some((pom) => isOf({ ...pom, group: filled(pom.group) }, { group, artifact }))) continue
    const name = `${group}:${artifact}`
    const said = managed.get(name)
    const version = filled(one.version ?? said?.version ?? null)
    const isDev = (one.scope ?? said?.scope) === 'test'
    // A range is no version
    if (version && !/^[[(]/.test(version)) list.add(name, version, { isDirect: true, isDev })
    else named.set(name, { name, asks: version ?? '', isDev })
  }
  return { packages: list.all(), named: [...named.values()] }
}

/** `lockfile.json` of the plugin maven-lockfile: a tree of everything that is there. */
export function readMavenLockfile(text: string): LockedPackage[] {
  const lock = json(text)
  if (lock.lockFileVersion === undefined || !Array.isArray(lock.dependencies)) throw new Error('no lockfile.json of Maven')
  const list = new PackageList()
  const walk = (nodes: unknown[], depth: number): string[] => nodes.flatMap((node) => {
    const one = objectOf(node)
    const [group, artifact, version] = [textOf(one.groupId), textOf(one.artifactId), textOf(one.selectedVersion) ?? textOf(one.version)]
    if (!group || !artifact || !version || depth > 200) return []
    const name = `${group}:${artifact}`
    const needs = walk(listOf(one.children), depth + 1)
    // `included: false`: another version of it was taken, which stands somewhere else in the tree
    if (one.included !== false) list.add(name, version, { isDirect: depth === 0, isDev: one.scope === 'test', needs })
    return [`${name}@${version}`]
  })
  walk(lock.dependencies, 0)
  return list.all()
}

/** A list in the CycloneDX format that lies beside a project of Maven or Gradle: its packages, and who needs whom. `poms`: the project's own `pom.xml` files, whose parts are no packages from outside. */
export function readMavenBom(text: string, poms: readonly string[] = []): LockedPackage[] {
  const bom = json(text)
  if (bom.bomFormat !== 'CycloneDX') throw new Error('no list in the CycloneDX format')
  const parts = new Set(poms.flatMap((one) => tryOr(() => [pomOf(one)], [])).map((pom) => `${pom.group ?? pom.parent?.group}:${pom.artifact}`))
  const own = new Set([textOf(objectOf(objectOf(bom.metadata).component)['bom-ref'])])
  const byRef = new Map<string, { name: string; version: string }>()
  const isDev = new Map<string, boolean>()
  for (const value of listOf(bom.components)) {
    const one = objectOf(value)
    const found = /^pkg:maven\/([^/@?#]+)\/([^/@?#]+)@([^?#]+)/.exec(textOf(one.purl) ?? '')
    const ref = textOf(one['bom-ref']) ?? textOf(one.purl)
    if (!found || ref === null) continue
    const name = `${decoded(found[1]!)}:${decoded(found[2]!)}`
    if (parts.has(name)) {
      own.add(ref)
      continue
    }
    byRef.set(ref, { name, version: decoded(found[3]!) })
    isDev.set(ref, one.scope === 'optional' || one.scope === 'excluded')
  }
  const needs = new Map(listOf(bom.dependencies).map((value) => [textOf(objectOf(value).ref) ?? '', listOf(objectOf(value).dependsOn).flatMap((ref) => (typeof ref === 'string' ? [ref] : []))]))
  const direct = new Set([...own].flatMap((ref) => (ref ? (needs.get(ref) ?? []) : [])))
  const list = new PackageList()
  for (const [ref, one] of byRef) list.add(one.name, one.version, { isDirect: direct.size === 0 ? null : direct.has(ref), isDev: isDev.get(ref) ?? false, needs: (needs.get(ref) ?? []).flatMap((id) => (byRef.has(id) ? [packageId(byRef.get(id)!)] : [])) })
  return list.all({ rootsAreDirect: direct.size === 0 })
}
const decoded = (value: string): string => tryOr(() => decodeURIComponent(value), value)

/** Versions that a build file of Gradle names itself: `'group:name:1.0'`, and the lines of `libs.versions.toml`. */
export function readGradleBuild(text: string): { packages: LockedPackage[]; named: NamedPackage[] } {
  const [list, named] = [new PackageList(), new Map<string, NamedPackage>()]
  for (const line of linesOf(text)) {
    if (/^\s*(?:\/\/|\*|\/\*)/.test(line)) continue
    const isDev = /^\s*(?:test|androidTest)\w*[\s(]/.test(line)
    for (const [, group, artifact, version] of line.matchAll(/["']([\w.-]+):([\w.-]+)(?::([^"':@]+))?(?:[:@][^"']*)?["']/g)) {
      const name = `${group}:${artifact}`
      if (!/\./.test(group!) && !/^\s*(?:\w*[iI]mplementation|api|\w*[cC]ompileOnly|\w*[rR]untimeOnly|compile|runtime|testCompile|kapt|ksp|annotationProcessor|classpath)\b/.test(line)) continue
      if (version && /^[\w][\w.+-]*$/.test(version)) list.add(name, version, { isDirect: true, isDev })
      else named.set(name, { name, asks: version ?? '', isDev })
    }
  }
  return { packages: list.all(), named: [...named.values()].filter(({ name }) => !list.all().some((one) => one.name === name)) }
}
export function readVersionCatalogue(text: string): { packages: LockedPackage[]; named: NamedPackage[] } {
  const file = parseToml(text)
  const versions = objectOf(file.versions)
  const [list, named] = [new PackageList(), [] as NamedPackage[]]
  const numberOf = (value: unknown): string | null => (typeof value === 'string' ? value : textOf(objectOf(value).strictly) ?? textOf(objectOf(value).require) ?? textOf(objectOf(value).prefer))
  for (const value of Object.values(objectOf(file.libraries))) {
    const one = objectOf(value)
    const [group, artifact, short] = (typeof value === 'string' ? value : (textOf(one.module) ?? `${textOf(one.group) ?? ''}:${textOf(one.name) ?? ''}`)).split(':')
    if (!group || !artifact) continue
    const ref = textOf(objectOf(one.version).ref) ?? textOf(one['version.ref'])
    const version = short ?? numberOf(ref === null ? one.version : versions[ref])
    if (version && /^[\w][\w.+-]*$/.test(version)) list.add(`${group}:${artifact}`, version, { isDirect: true })
    else named.push({ name: `${group}:${artifact}`, asks: version ?? '', isDev: false })
  }
  return { packages: list.all(), named }
}

// ---- .NET ----

export function readNuget(text: string): LockedPackage[] {
  if (!isObject(json(text).dependencies)) throw new Error('no packages.lock.json')
  const list = new PackageList()
  for (const framework of Object.values(objectOf(json(text).dependencies))) {
    const packages = objectOf(framework)
    // Names count without their case
    const byName = new Map(Object.entries(packages).flatMap(([name, value]) => {
      const version = textOf(objectOf(value).resolved)
      return version ? [[name.toLowerCase(), `${name}@${version}`] as const] : []
    }))
    const ofProjects = new Set(Object.values(packages).filter((value) => objectOf(value).type === 'Project').flatMap((value) => keys(objectOf(value).dependencies)).map((name) => name.toLowerCase()))
    for (const [name, value] of Object.entries(packages)) {
      const one = objectOf(value)
      const version = textOf(one.resolved)
      if (version) list.add(name, version, { isDirect: one.type === 'Direct' || ofProjects.has(name.toLowerCase()), needs: keys(one.dependencies).flatMap((need) => byName.get(need.toLowerCase()) ?? []) })
    }
  }
  return list.all()
}

/** `packages.config`, the older form: everything that is installed, without who needs what. */
export function readPackagesConfig(text: string): LockedPackage[] {
  if (!/<packages[\s/>]/.test(text)) throw new Error('no packages.config')
  const list = new PackageList()
  for (const [, inner] of withoutComments(text).matchAll(/<package\s([^<>]{1,2000})>/g)) {
    const [name, version] = [/\bid="([^"]+)"/.exec(inner!)?.[1], /\bversion="([^"]+)"/.exec(inner!)?.[1]]
    if (name && version) list.add(name, version, { isDev: /\bdevelopmentDependency="true"/i.test(inner!) })
  }
  return list.all()
}
/**
 * A project file without a lock file: NuGet takes the smallest version that is allowed, so `Version="1.2.3"` is that one. `central`: the texts of
 * `Directory.Packages.props` in its folder and above, the farthest first, which hold the versions of all projects.
 */
export function readDotnetProject(text: string, central: readonly string[] = []): { packages: LockedPackage[]; named: NamedPackage[] } {
  if (!/<Project[\s>]/.test(text)) throw new Error('no project of .NET')
  const [list, named] = [new PackageList(), [] as NamedPackage[]]
  const versions = new Map<string, string>()
  for (const file of central) for (const [, inner] of withoutComments(file).matchAll(/<PackageVersion\s([^<>]{1,2000}?)\/?>/g)) {
    const [name, version] = [/\bInclude="([^"]+)"/.exec(inner!)?.[1], /\bVersion="([^"]+)"/.exec(inner!)?.[1]]
    if (name && version) versions.set(name.toLowerCase(), version)
  }
  for (const [, inner, more] of withoutComments(text).matchAll(/<PackageReference\s([^<>]{1,2000}?)(?:\/>|>([^]{0,2000}?)<\/PackageReference>)/g)) {
    const name = /\bInclude="([^"]+)"/.exec(inner!)?.[1]
    const version = /\bVersion="([^"]+)"/.exec(inner!)?.[1] ?? /<Version>([^<]+)<\/Version>/.exec(more ?? '')?.[1]?.trim() ?? /\bVersionOverride="([^"]+)"/.exec(inner!)?.[1] ?? versions.get(name?.toLowerCase() ?? '')
    if (!name) continue
    if (version && /^\d[\w.+-]*$/.test(version)) list.add(name, version, { isDirect: true })
    else named.push({ name, asks: version ?? '', isDev: false })
  }
  return { packages: list.all(), named }
}

// ---- Go ----

/** `go.mod` names every module that is built, since Go 1.17; `go.sum` also names versions that nobody uses. */
export function readGoMod(text: string): LockedPackage[] {
  if (!/^\s*module\s/m.test(text)) throw new Error('no go.mod')
  const list = new PackageList()
  const replaced = new Map<string, { name: string; version: string } | null>()
  const lines = linesOf(text)
  const inBlock = (word: string): string[] => {
    const out: string[] = []
    let isOpen = false
    for (const raw of lines) {
      const line = raw.trim()
      if (isOpen) {
        if (line === ')') isOpen = false
        else out.push(line)
      } else if (line === `${word} (` || line === `${word}(`) isOpen = true
      else if (line.startsWith(`${word} `)) out.push(line.slice(word.length + 1).trim())
    }
    return out
  }
  for (const line of inBlock('replace')) {
    const found = /^(\S+)(?:\s+(v\S+))?\s+=>\s+(\S+)(?:\s+(v\S+))?/.exec(line)
    // A folder of the project stands in for it
    if (found) replaced.set(found[2] ? `${found[1]}@${found[2]}` : found[1]!, found[4] ? { name: found[3]!, version: found[4] } : null)
  }
  for (const line of inBlock('require')) {
    const found = /^(\S+)\s+(v\S+)(.*)$/.exec(line)
    if (!found) continue
    const [, name, version] = found as unknown as [string, string, string]
    const other = replaced.has(`${name}@${version}`) ? replaced.get(`${name}@${version}`) : replaced.get(name)
    if (other === null) continue
    list.add(other?.name ?? name, (other?.version ?? version).replace(/^v/, ''), { isDirect: !/\/\/.*\bindirect\b/.test(found[3]!) })
  }
  return list.all()
}

/** Since Go 1.17 the file names everything that is built, and before that only what the project asks for. */
export function isWholeGoMod(text: string): boolean {
  const [, major, minor] = /^go\s+(\d+)\.(\d+)/m.exec(text) ?? []
  return major !== undefined && (Number(major) > 1 || Number(minor) >= 17)
}

// ---- Rust ----

export function readCargo(text: string): LockedPackage[] {
  const lock = parseToml(text)
  if (lock.package === undefined && lock.version === undefined) throw new Error('no Cargo.lock')
  const packages = listOf(lock.package).map(objectOf)
  const byName = Map.groupBy(packages, (p) => textOf(p.name) ?? '')
  /** `name`, `name version` or `name version (source)`. */
  const idsOf = (p: Record<string, unknown>): string[] => listOf(p.dependencies).flatMap((need) => {
    const [name, version] = (textOf(need) ?? '').split(' ') as [string, string?]
    const found = byName.get(name)?.filter((one) => version === undefined || one.version === version) ?? []
    return found.flatMap((one) => (one.source === undefined || typeof one.version !== 'string' ? [] : [`${name}@${one.version}`]))
  })
  // Without a source it is the project's own
  const direct = new Set(packages.filter((p) => p.source === undefined).flatMap(idsOf))
  const list = new PackageList()
  for (const p of packages) {
    const [name, version] = [textOf(p.name), textOf(p.version)]
    const git = gitOf(textOf(p.source))
    if (name && version && p.source !== undefined) list.add(name, version, { isDirect: direct.has(`${name}@${version}`), needs: idsOf(p), ...(git ? { git } : {}) })
  }
  return list.all()
}

/** A `Cargo.toml` without a lock file beside or above it. */
export function readCargoToml(text: string): NamedPackage[] {
  const file = parseToml(text)
  const of = (table: unknown, isDev: boolean): NamedPackage[] => Object.entries(objectOf(table)).flatMap(([name, value]) => {
    const one = objectOf(value)
    return one.path !== undefined ? [] : [{ name: textOf(one.package) ?? name, asks: textOf(value) ?? textOf(one.version) ?? '', isDev }]
  })
  return [...of(file.dependencies, false), ...of(objectOf(file.workspace).dependencies, false), ...of(file['build-dependencies'], true), ...of(file['dev-dependencies'], true)]
}

// ---- PHP ----

export function readComposer(text: string, manifest?: string): LockedPackage[] {
  const lock = json(text)
  if (!Array.isArray(lock.packages)) throw new Error('no composer.lock')
  // Without it what nobody needs counts as wished for
  const project = tryOr(() => (manifest === undefined ? {} : json(manifest)), {})
  const direct = new Set([...keys(project.require), ...keys(project['require-dev'])].map((name) => name.toLowerCase()))
  const all = [['packages', false], ['packages-dev', true]].flatMap(([key, isDev]) => listOf(lock[key as string]).map((p) => ({ p: objectOf(p), isDev: isDev as boolean })))
  const versionOf = (p: Record<string, unknown>) => textOf(p.version)?.replace(/^v(?=\d)/, '') ?? null
  const byName = new Map(all.flatMap(({ p }) => {
    const [name, version] = [textOf(p.name)?.toLowerCase(), versionOf(p)]
    return name && version ? [[name, `${name}@${version}`] as const] : []
  }))
  const list = new PackageList()
  for (const { p, isDev } of all) {
    const [name, version] = [textOf(p.name)?.toLowerCase(), versionOf(p)]
    // `dev-main`: a branch, at the commit that is said beside it
    const git = version?.startsWith('dev-') || version?.endsWith('-dev') ? { git: { commit: textOf(objectOf(p.source).reference) } } : {}
    if (name && version) list.add(name, version, { isDev, ...git, needs: keys(p.require).flatMap((need) => byName.get(need.toLowerCase()) ?? []), ...(direct.size > 0 ? { isDirect: direct.has(name) } : {}) })
  }
  return list.all({ rootsAreDirect: direct.size === 0 })
}

export function readComposerJson(text: string): NamedPackage[] {
  const file = json(text)
  return [['require', false], ['require-dev', true]].flatMap(([key, isDev]) => Object.entries(objectOf(file[key as string])).flatMap(([name, asks]) => (name.includes('/') ? [{ name: name.toLowerCase(), asks: textOf(asks) ?? '', isDev: isDev as boolean }] : [])))
}

// ---- Ruby ----

/** A `Gemfile` without a lock file. */
export const readGemWishes = (text: string): NamedPackage[] =>
  linesOf(text).flatMap((line) => {
    const found = /^\s*gem[\s(]+["']([\w.-]+)["']((?:\s*,\s*["'][^"']{1,60}["'])*)/.exec(line)
    return found ? [{ name: found[1]!, asks: [...found[2]!.matchAll(/["']([^"']+)["']/g)].map(([, one]) => one).join(', '), isDev: false }] : []
  })

export function readGemfile(text: string): LockedPackage[] {
  if (!/^(?:GEM|GIT|PATH|PLUGIN SOURCE|PLATFORMS|DEPENDENCIES)\r?$/m.test(text)) throw new Error('no Gemfile.lock')
  const found: Array<{ name: string; version: string; needs: string[]; isOurs: boolean; git?: { commit: string | null } }> = []
  let commit: string | null = null
  const direct = new Set<string>()
  let section = ''
  for (const line of linesOf(text)) {
    if (/^\S/.test(line)) {
      section = line.trim()
      commit = null
      continue
    }
    if (section === 'DEPENDENCIES') {
      const name = /^ {2}(\S+?)!?(?: \(.*\))?$/.exec(line)?.[1]
      if (name) direct.add(name)
      continue
    }
    if (section !== 'GEM' && section !== 'GIT' && section !== 'PATH' && section !== 'PLUGIN SOURCE') continue
    if (section === 'GIT') commit = /^ {2}revision: ([0-9a-f]{40})$/.exec(line)?.[1] ?? commit
    const gem = /^ {4}(\S+) \(([^)]+)\)$/.exec(line)
    // For a processor: `1.15.0-x86_64-linux` is version 1.15.0
    if (gem) found.push({ name: gem[1]!, version: gem[2]!.replace(/-(?:x86|x64|arm|aarch|java|universal|mingw|mswin).*$/, ''), needs: [], isOurs: section === 'PATH', ...(section === 'GIT' ? { git: { commit } } : {}) })
    const need = /^ {6}(\S+)/.exec(line)?.[1]
    if (need) found.at(-1)?.needs.push(need)
  }
  const byName = new Map(found.filter((one) => !one.isOurs).map((one) => [one.name, packageId(one)]))
  // What a gem of the project itself asks for is the project's wish
  for (const one of found) if (one.isOurs) for (const need of one.needs) direct.add(need)
  const list = new PackageList()
  for (const { name, version, needs, isOurs, git } of found) if (!isOurs) list.add(name, version, { isDirect: direct.has(name), needs: needs.flatMap((need) => byName.get(need) ?? []), ...(git ? { git } : {}) })
  return list.all()
}
