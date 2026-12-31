/** The lock files of Python, of the JVM, of .NET, Go, Rust, PHP and Ruby. */
import { parseToml } from './toml.ts'
import { isObject, listOf, objectOf, packageId, PackageList, textOf, type LockedPackage } from './types.ts'

const json = (text: string): Record<string, unknown> => objectOf(JSON.parse(text))
const keys = (value: unknown): string[] => Object.keys(objectOf(value))
/** The lines of a file, without those that no program writes: looking for a pattern in one of a million signs may take minutes. */
const linesOf = (text: string): string[] => text.split('\n').flatMap((line) => (line.length > 4_000 ? [] : [line.replace(/\r$/, '')]))
const tryToml = (text: string | undefined): Record<string, unknown> => (text === undefined ? {} : parseToml(text))

// ---- Python ----

/** The one way to write a name (https://packaging.python.org/en/latest/specifications/name-normalization/). */
export const pythonName = (name: string): string => name.toLowerCase().replace(/[-_.]+/g, '-')
/** The name in front of what a line like `requests[socks] >= 2 ; python_version > "3"` asks for. */
const wanted = (line: string): string | null => /^\s*([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)/.exec(line)?.[1] ?? null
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

/** `poetry.lock`, `pdm.lock`, `uv.lock` and `pylock.toml`: `[[package]]` with its name and version. */
export function readPythonToml(text: string, pyproject?: string): LockedPackage[] {
  const lock = parseToml(text)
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
  const wishes = pythonWishes(pyproject)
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
    })
  }
  return list.all({ rootsAreDirect: !knowsWishes })
}

export function readPipfileLock(text: string, pipfile?: string): LockedPackage[] {
  const lock = json(text)
  const file = tryToml(pipfile)
  const direct = new Set([...keys(file.packages), ...keys(file['dev-packages'])].map(pythonName))
  const list = new PackageList()
  for (const [group, isDev] of [['default', false], ['develop', true]] as const) {
    for (const [name, value] of Object.entries(objectOf(lock[group]))) {
      const version = textOf(objectOf(value).version)?.replace(/^===?/, '')
      if (version) list.add(pythonName(name), version, { isDev, ...(direct.size > 0 ? { isDirect: direct.has(pythonName(name)) } : {}) })
    }
  }
  return list.all()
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
  return list.all()
}

// ---- the JVM ----

/** `group:name:version=configurations`. What needs what is not in it. */
export function readGradleLock(text: string): LockedPackage[] {
  const list = new PackageList()
  for (const line of linesOf(text)) {
    const found = /^([^#\s:=]+):([^:=\s]+):([^=\s]+)=(.*)$/.exec(line)
    if (!found) continue
    const configurations = found[4]!.split(',')
    list.add(`${found[1]}:${found[2]}`, found[3]!, { isDev: configurations.every((one) => /^test|TestCompile|TestRuntime|androidTest/i.test(one)) })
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

/**
 * Maven has no lock file: the versions that a `pom.xml` itself names, with its properties filled in. One whose version comes from a parent or from an
 * imported list is left out, and so is what those packages need themselves.
 */
export function readPom(text: string): LockedPackage[] {
  const pom = withoutComments(text)
  const properties = new Map<string, string>()
  for (const block of blocksOf(pom, 'properties')) for (const one of block.text.matchAll(/<([\w.-]+)>([^<]*)<\/\1>/g)) properties.set(one[1]!, one[2]!.trim())
  const head = ['dependencies', 'dependencyManagement', 'build', 'profiles', 'parent'].reduce(without, pom)
  const parent = blocksOf(pom, 'parent').next().value?.text ?? ''
  for (const [key, tag] of [['project.version', 'version'], ['project.groupId', 'groupId']] as const) {
    const value = inside(head, tag) ?? inside(parent, tag)
    if (value) properties.set(key, value)
  }
  const parentVersion = inside(parent, 'version')
  if (parentVersion) properties.set('project.parent.version', parentVersion)
  const filled = (value: string | null): string | null => {
    let out = value
    for (let n = 0; out?.includes('${') && out.length < 1_000 && n < DEEPEST; n++) out = out.replace(/\$\{([^{}]+)\}/g, (whole, name: string) => properties.get(name) ?? whole)
    return out && !out.includes('${') ? out : null
  }
  const managed = new Map<string, string>()
  const read = (xml: string) => [...blocksOf(xml, 'dependency')].map((one) => {
    const body = without(one.text, 'exclusions')
    return { group: filled(inside(body, 'groupId')), artifact: filled(inside(body, 'artifactId')), version: filled(inside(body, 'version')), scope: inside(body, 'scope') }
  })
  for (const { group, artifact, version, scope } of [...blocksOf(pom, 'dependencyManagement')].flatMap((one) => read(one.text))) {
    if (group && artifact && version && scope !== 'import') managed.set(`${group}:${artifact}`, version)
  }
  const list = new PackageList()
  for (const { group, artifact, version, scope } of read(without(pom, 'dependencyManagement'))) {
    if (!group || !artifact) continue
    const one = version ?? managed.get(`${group}:${artifact}`)
    // A range is no version
    if (one && !/^[[(]/.test(one)) list.add(`${group}:${artifact}`, one, { isDirect: true, isDev: scope === 'test' })
  }
  return list.all()
}

// ---- .NET ----

export function readNuget(text: string): LockedPackage[] {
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

// ---- Go ----

/** `go.mod` names every module that is built, since Go 1.17; `go.sum` also names versions that nobody uses. */
export function readGoMod(text: string): LockedPackage[] {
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

// ---- Rust ----

export function readCargo(text: string): LockedPackage[] {
  const packages = listOf(parseToml(text).package).map(objectOf)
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
    if (name && version && p.source !== undefined) list.add(name, version, { isDirect: direct.has(`${name}@${version}`), needs: idsOf(p) })
  }
  return list.all()
}

// ---- PHP ----

export function readComposer(text: string, manifest?: string): LockedPackage[] {
  const lock = json(text)
  let project: Record<string, unknown> = {}
  try {
    project = manifest === undefined ? {} : json(manifest)
  } catch {
    // Without it what nobody needs counts as wished for
  }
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
    if (name && version) list.add(name, version, { isDev, needs: keys(p.require).flatMap((need) => byName.get(need.toLowerCase()) ?? []), ...(direct.size > 0 ? { isDirect: direct.has(name) } : {}) })
  }
  return list.all({ rootsAreDirect: direct.size === 0 })
}

// ---- Ruby ----

export function readGemfile(text: string): LockedPackage[] {
  const found: Array<{ name: string; version: string; needs: string[]; isOurs: boolean }> = []
  const direct = new Set<string>()
  let section = ''
  for (const line of linesOf(text)) {
    if (/^\S/.test(line)) {
      section = line.trim()
      continue
    }
    if (section === 'DEPENDENCIES') {
      const name = /^ {2}(\S+?)!?(?: \(.*\))?$/.exec(line)?.[1]
      if (name) direct.add(name)
      continue
    }
    if (section !== 'GEM' && section !== 'GIT' && section !== 'PATH' && section !== 'PLUGIN SOURCE') continue
    const gem = /^ {4}(\S+) \(([^)]+)\)$/.exec(line)
    // For a processor: `1.15.0-x86_64-linux` is version 1.15.0
    if (gem) found.push({ name: gem[1]!, version: gem[2]!.replace(/-(?:x86|x64|arm|aarch|java|universal|mingw|mswin).*$/, ''), needs: [], isOurs: section === 'PATH' })
    const need = /^ {6}(\S+)/.exec(line)?.[1]
    if (need) found.at(-1)?.needs.push(need)
  }
  const byName = new Map(found.filter((one) => !one.isOurs).map((one) => [one.name, packageId(one)]))
  // What a gem of the project itself asks for is the project's wish
  for (const one of found) if (one.isOurs) for (const need of one.needs) direct.add(need)
  const list = new PackageList()
  for (const { name, version, needs, isOurs } of found) if (!isOurs) list.add(name, version, { isDirect: direct.has(name), needs: needs.flatMap((need) => byName.get(need) ?? []) })
  return list.all()
}
