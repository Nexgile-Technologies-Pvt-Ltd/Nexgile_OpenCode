/** The lock files of npm, pnpm, Yarn and Bun. */
import { stripJsonComments } from '../keybindings/format.ts'
import { parseIndented, tableOf, wordOf, type Indented } from './indented.ts'
import { gitOf, isObject, listOf, objectOf, packageId, PackageList, textOf, type LockedPackage, type NamedPackage } from './types.ts'

const KINDS = ['dependencies', 'optionalDependencies', 'peerDependencies'] as const
const names = (value: unknown): string[] => Object.keys(objectOf(value))
/** `@scope/name@range` as its two parts. */
function atVersion(text: string): { name: string; version: string } | null {
  const at = text.indexOf('@', 1)
  return at < 0 ? null : { name: text.slice(0, at), version: text.slice(at + 1) }
}

/** What a `package.json` asks for: each name with the range, and whether it is only for the work on the project. */
function packageJsonWishes(manifest: string): Array<{ name: string; range: string; isDev: boolean }> {
  const json: unknown = JSON.parse(manifest)
  if (!isObject(json)) throw new Error('no package.json')
  return (['dependencies', 'optionalDependencies', 'devDependencies'] as const).flatMap((kind) =>
    Object.entries(objectOf(json[kind])).map(([name, range]) => ({ name, range: textOf(range) ?? '', isDev: kind === 'devDependencies' })))
}
/** Of the project, and of each of its workspaces; one that cannot be read asks for nothing. */
const wishesOf = (manifests: readonly string[]) => manifests.flatMap((manifest) => {
  try {
    return packageJsonWishes(manifest)
  } catch {
    return []
  }
})

/** A `package.json` without a lock file: names, and no versions. */
export const readPackageJson = (text: string): NamedPackage[] =>
  packageJsonWishes(text).flatMap(({ name, range, isDev }) => {
    if (/^(?:file|link|workspace|portal):/.test(range)) return []
    const alias = /^npm:((?:@[^/]+\/)?[^@]+)(?:@(.*))?$/.exec(range)
    return [{ name: alias?.[1] ?? name, asks: alias ? (alias[2] ?? '') : range, isDev }]
  })

// ---- npm ----

export function readNpm(text: string, manifests: readonly string[] = []): LockedPackage[] {
  const lock = objectOf(JSON.parse(text))
  if (lock.lockfileVersion === undefined && !isObject(lock.packages) && !isObject(lock.dependencies)) throw new Error('no lock file of npm')
  return isObject(lock.packages) ? readNpmPackages(lock.packages) : readNpmTree(objectOf(lock.dependencies), wishesOf(manifests))
}

const MODULES = 'node_modules/'
const gitPart = (address: string | null | undefined): Pick<LockedPackage, 'git'> => {
  const git = gitOf(address)
  return git ? { git } : {}
}

/** Version 2 and 3: every folder of `node_modules` by its path. */
function readNpmPackages(packages: Record<string, unknown>): LockedPackage[] {
  const list = new PackageList()
  const nameAt = (path: string, entry: Record<string, unknown>) => textOf(entry.name) ?? path.slice(path.lastIndexOf(MODULES) + MODULES.length)
  /** The package that a program at `path` gets for `name`: from the nearest folder above. */
  const found = (path: string, name: string): { id: string } | null => {
    for (let at = path; ; ) {
      const key = `${at === '' ? '' : `${at}/`}${MODULES}${name}`
      if (isObject(packages[key])) {
        const entry = packages[key]
        const version = textOf(entry.version)
        return entry.link === true || version === null ? null : { id: `${nameAt(key, entry)}@${version}` }
      }
      if (at === '') return null
      const up = at.lastIndexOf('/node_modules/')
      at = up >= 0 ? at.slice(0, up) : at.startsWith(MODULES) ? '' : at.includes('/') ? at.slice(0, at.lastIndexOf('/')) : ''
    }
  }
  const direct = new Map<string, boolean>()
  for (const [path, value] of Object.entries(packages)) {
    if (path.includes(MODULES) || !isObject(value)) continue
    // The project itself, and each of its workspaces
    for (const kind of [...KINDS, 'devDependencies'] as const) {
      for (const name of names(value[kind])) {
        const id = found(path, name)?.id
        if (id) direct.set(id, (direct.get(id) ?? true) && kind === 'devDependencies')
      }
    }
  }
  for (const [path, value] of Object.entries(packages)) {
    if (!path.includes(MODULES) || !isObject(value) || value.link === true) continue
    const version = textOf(value.version)
    if (version === null) continue
    const name = nameAt(path, value)
    list.add(name, version, {
      isDirect: direct.has(`${name}@${version}`),
      isDev: value.dev === true || value.devOptional === true,
      needs: KINDS.flatMap((kind) => names(value[kind])).flatMap((need) => found(path, need)?.id ?? []),
      ...gitPart(textOf(value.resolved)),
    })
  }
  return list.all()
}

/** Version 1: a tree. */
function readNpmTree(tree: Record<string, unknown>, wishes: ReturnType<typeof wishesOf>): LockedPackage[] {
  const list = new PackageList()
  const walk = (dependencies: Record<string, unknown>, above: Array<Record<string, unknown>>) => {
    const scope = [dependencies, ...above]
    for (const [name, value] of Object.entries(dependencies)) {
      if (!isObject(value) || typeof value.version !== 'string') continue
      const inside = objectOf(value.dependencies)
      const needs = names(value.requires).flatMap((need) => {
        const version = [inside, ...scope].map((level) => textOf(objectOf(level[need]).version)).find((one) => one !== null)
        return version ? [`${need}@${version}`] : []
      })
      const wish = above.length === 0 && wishes.find((one) => one.name === name)
      // Version 1 writes an alias as `npm:real@1.0.0`
      const real = /^npm:((?:@[^/]+\/)?[^@]+)@(.+)$/.exec(value.version)
      list.add(real?.[1] ?? name, real?.[2] ?? value.version, { isDev: value.dev === true, needs, ...gitPart(value.version), ...(wishes.length > 0 ? { isDirect: Boolean(wish) } : {}) })
      if (Object.keys(inside).length > 0) walk(inside, scope)
    }
  }
  walk(tree, [])
  return list.all({ rootsAreDirect: wishes.length === 0 })
}

// ---- pnpm ----

/** `/name/1.0.0_peer@2`, `/name@1.0.0(peer@2)` and `name@1.0.0(peer@2)`, as its name and version. */
function pnpmPackage(key: string): { name: string; version: string } | null {
  const plain = key.replace(/^\//, '').replace(/\(.*$/, '')
  const at = plain.indexOf('@', 1)
  if (at > 0 && (!key.startsWith('/') || !/^(?:@[^/]+\/)?[^/@]+\//.test(plain))) return { name: plain.slice(0, at), version: plain.slice(at + 1) }
  const old = /^((?:@[^/]+\/)?[^/]+)\/([^/_]+)(?:_.*)?$/.exec(plain)
  return old ? { name: old[1]!, version: old[2]! } : null
}

export function readPnpm(text: string): LockedPackage[] {
  const lock = parseIndented(text)
  if (lock.lockfileVersion === undefined) throw new Error('no lock file of pnpm')
  const list = new PackageList()
  /** Of a package from Git or from an address, the number that stands inside: by the name with that address. */
  const numbers = new Map<string, string>()
  for (const [key, value] of Object.entries(tableOf(lock.packages))) {
    const [found, version] = [pnpmPackage(key), wordOf(tableOf(value).version)]
    if (found && version !== null && found.version !== version) numbers.set(packageId(found), `${found.name}@${version}`)
  }
  /** What a table of dependencies names: `1.0.0(peer@2)`, `/other@1.0.0` or `other@1.0.0` for one under another name, `link:../here` for one of ours. */
  const idOf = (name: string, value: string | Indented): string | null => {
    const version = typeof value === 'string' ? value : wordOf(value.version)
    if (version === null || /^(?:link|file|workspace):/.test(version)) return null
    const other = !/^\d+\.\d+\.\d/.test(version) && /^\/|^@?[^@()]+@/.test(version) && !/^[a-z+]+:\/\//.test(version) ? pnpmPackage(version) : null
    const id = packageId(other ?? { name, version: version.includes('://') ? version.replace(/\(.*$/, '') : version.replace(/\(.*$/, '').replace(/_.*$/, '') })
    return numbers.get(id) ?? id
  }
  const direct = new Map<string, boolean>()
  const importers = lock.importers === undefined ? [lock] : Object.values(tableOf(lock.importers)).map(tableOf)
  for (const project of importers) {
    for (const kind of ['dependencies', 'optionalDependencies', 'devDependencies'] as const) {
      for (const [name, value] of Object.entries(tableOf(project[kind]))) {
        const id = idOf(name, value)
        if (id) direct.set(id, (direct.get(id) ?? true) && kind === 'devDependencies')
      }
    }
  }
  // Since version 9 `packages` says what there is, and `snapshots` what each one needs
  for (const entries of [tableOf(lock.packages), tableOf(lock.snapshots)]) {
    for (const [key, value] of Object.entries(entries)) {
      const found = pnpmPackage(key)
      if (!found) continue
      const entry = tableOf(value)
      const id = numbers.get(packageId(found)) ?? packageId(found)
      const git = gitOf(found.version)
      const needs = (['dependencies', 'optionalDependencies'] as const).flatMap((kind) => Object.entries(tableOf(entry[kind])).flatMap(([name, version]) => idOf(name, version) ?? []))
      list.add(found.name, id.slice(found.name.length + 1), { isDirect: direct.has(id), isDev: wordOf(entry.dev) === 'true' || direct.get(id) === true, needs, ...(git ? { git } : {}) })
    }
  }
  const packages = list.all()
  return lock.snapshots === undefined ? packages : withDev(packages, direct)
}

/** Version 9 does not say which package is only for the work on the project: the ones that no other direct package leads to. */
function withDev(packages: LockedPackage[], direct: ReadonlyMap<string, boolean>): LockedPackage[] {
  const byId = new Map(packages.map((p) => [packageId(p), p]))
  const used = new Set<string>()
  const open = [...direct].filter(([, isDev]) => !isDev).map(([id]) => id)
  for (let id = open.pop(); id !== undefined; id = open.pop()) {
    if (used.has(id)) continue
    used.add(id)
    open.push(...(byId.get(id)?.needs ?? []))
  }
  for (const p of packages) p.isDev = !used.has(packageId(p))
  return packages
}

// ---- Yarn ----

export function readYarn(text: string, manifests: readonly string[] = []): LockedPackage[] {
  if (/^__metadata:/m.test(text)) return readYarnBerry(text)
  if (text.trim() !== '' && !/^# yarn lockfile|^(?:"[^"\n]+@[^"\n]+"|[^\s#][^\n]*@[^\n]*):\r?$/m.test(text)) throw new Error('no lock file of Yarn')
  return readYarnClassic(text, wishesOf(manifests))
}

function readYarnClassic(text: string, wishes: ReturnType<typeof wishesOf>): LockedPackage[] {
  interface Entry { keys: string[]; version: string | null; resolved: string | null; needs: Array<[string, string]> }
  const entries: Entry[] = []
  let inNeeds = false
  for (const raw of text.split('\n')) {
    if (raw.length > 20_000) continue
    const line = raw.replace(/\r$/, '')
    if (line === '' || line.startsWith('#')) continue
    if (!line.startsWith(' ')) {
      entries.push({ keys: line.replace(/:$/, '').split(',').map((key) => key.trim().replace(/^"|"$/g, '')), version: null, resolved: null, needs: [] })
      inNeeds = false
      continue
    }
    const entry = entries.at(-1)
    if (!entry) continue
    const words = /^( +)(?:"([^"]+)"|(\S+?)):?(?: +"?([^"]*)"?)?$/.exec(line)
    if (!words) continue
    const key = words[2] ?? words[3]!
    if (words[1]!.length <= 2) {
      inNeeds = key === 'dependencies' || key === 'optionalDependencies'
      if (key === 'version') entry.version = words[4] ?? null
      if (key === 'resolved') entry.resolved = words[4] ?? null
    } else if (inNeeds) entry.needs.push([key, words[4] ?? ''])
  }
  /** Under another name: `other@npm:real@^1.0.0`. */
  const realOf = (key: string) => {
    const one = atVersion(key)
    const alias = one && /^npm:(.+)$/.exec(one.version)
    return alias ? atVersion(alias[1]!) : one
  }
  const byKey = new Map<string, string>()
  const known = entries.flatMap((entry) => {
    const name = realOf(entry.keys[0]!)?.name
    if (!name || entry.version === null) return []
    for (const key of entry.keys) byKey.set(key, `${name}@${entry.version}`)
    return [{ name, version: entry.version, resolved: entry.resolved, needs: entry.needs }]
  })
  const direct = new Map(wishes.flatMap((wish) => {
    const id = byKey.get(`${wish.name}@${wish.range}`)
    return id ? [[id, wish.isDev] as const] : []
  }))
  const list = new PackageList()
  for (const { name, version, resolved, needs } of known) {
    const id = `${name}@${version}`
    list.add(name, version, { needs: needs.flatMap(([need, range]) => byKey.get(`${need}@${range}`) ?? []), ...gitPart(resolved), ...(direct.size > 0 ? { isDirect: direct.has(id), isDev: direct.get(id) ?? false } : {}) })
  }
  return list.all({ rootsAreDirect: direct.size === 0 })
}

function readYarnBerry(text: string): LockedPackage[] {
  const lock = parseIndented(text)
  const byKey = new Map<string, string>()
  const entries: Array<{ name: string; version: string; from: string; entry: Indented; isOurs: boolean }> = []
  for (const [keys, value] of Object.entries(lock)) {
    const entry = tableOf(value)
    const resolution = wordOf(entry.resolution)
    const version = wordOf(entry.version)
    const real = resolution === null ? null : atVersion(resolution)
    if (!real || version === null) continue
    const isOurs = real.version.startsWith('workspace:')
    entries.push({ name: real.name, version, from: real.version, entry, isOurs })
    if (!isOurs) for (const key of keys.split(', ')) byKey.set(key, `${real.name}@${version}`)
  }
  const needsOf = (entry: Indented) => (['dependencies', 'optionalDependencies'] as const).flatMap((kind) => Object.entries(tableOf(entry[kind])).flatMap(([name, range]) => {
    const wanted = wordOf(range) ?? ''
    return byKey.get(`${name}@${wanted}`) ?? byKey.get(`${name}@npm:${wanted}`) ?? []
  }))
  const direct = new Set(entries.filter((e) => e.isOurs).flatMap((e) => needsOf(e.entry)))
  const list = new PackageList()
  for (const { name, version, from, entry, isOurs } of entries) if (!isOurs) list.add(name, version, { isDirect: direct.has(`${name}@${version}`), needs: needsOf(entry), ...gitPart(from) })
  return list.all()
}

// ---- Bun ----

export function readBun(text: string): LockedPackage[] {
  // Commas in front of a closing bracket, as Bun writes them
  const lock = objectOf(JSON.parse(withoutLastCommas(stripJsonComments(text))))
  if (lock.lockfileVersion === undefined) throw new Error('no lock file of Bun')
  const packages = objectOf(lock.packages)
  const idAt = (key: string): string | null => {
    const real = atVersion(textOf(listOf(packages[key])[0]) ?? '')
    return real && !/^(?:workspace|link|file|root):/.test(real.version) ? packageId(real) : null
  }
  /** `a/b`: the `b` that `a` gets. The nearest one counts. */
  const found = (key: string, name: string): string | null => {
    for (let at = key; ; at = aboveOf(at)) {
      const place = at === '' ? name : `${at}/${name}`
      if (packages[place] !== undefined) return idAt(place)
      if (at === '') return null
    }
  }
  const direct = new Map<string, boolean>()
  for (const [folder, value] of Object.entries(objectOf(lock.workspaces))) {
    const project = objectOf(value)
    const own = folder === '' ? '' : (textOf(project.name) ?? '')
    for (const kind of [...KINDS, 'devDependencies'] as const) {
      for (const name of names(project[kind])) {
        const id = found(own, name)
        if (id) direct.set(id, (direct.get(id) ?? true) && kind === 'devDependencies')
      }
    }
  }
  const list = new PackageList()
  for (const [key, value] of Object.entries(packages)) {
    const id = idAt(key)
    const real = id === null ? null : atVersion(id)
    if (!real) continue
    const more = listOf(value).find(isObject) ?? {}
    list.add(real.name, real.version, { isDirect: direct.has(id!), needs: KINDS.flatMap((kind) => names(more[kind])).flatMap((name) => found(key, name) ?? []), ...gitPart(real.version) })
  }
  return withDev(list.all(), direct)
}

/** The key above `a/@scope/b`: `a`. */
function aboveOf(key: string): string {
  const cut = key.lastIndexOf('/')
  if (cut < 0) return ''
  const above = key.slice(0, cut)
  const before = above.lastIndexOf('/')
  return above.slice(before + 1).startsWith('@') ? above.slice(0, Math.max(0, before)) : above
}

function withoutLastCommas(json: string): string {
  let out = ''
  let from = 0
  for (let i = 0; i < json.length; i++) {
    const c = json[i]
    if (c === '"') {
      for (i++; i < json.length && json[i] !== '"'; i++) if (json[i] === '\\') i++
    } else if (c === ',') {
      let next = i + 1
      while (next < json.length && /\s/.test(json[next]!)) next++
      if (json[next] === '}' || json[next] === ']') {
        out += json.slice(from, i)
        from = i + 1
      }
    }
  }
  return out + json.slice(from)
}
