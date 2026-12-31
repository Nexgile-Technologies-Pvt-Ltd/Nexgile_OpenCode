/**
 * Which files of a repository its wiki reads (docs/cloud/repository-wiki.md): of a small one all, of a large one those that say most
 * about it, some of each part, so that no part is forgotten and the page can say what was left out. Names and sizes only.
 */
import { isTestPath, isWorthDocumenting } from '@nexgile/shared/codebase-index/worth-documenting'

export interface RepoFile {
  path: string
  /** Its Git blob. */
  sha: string
  size: number | null
}

export const READ_LIMITS = {
  /** Files whose outline one run reads. */
  files: 400,
  /** A file of a repository is not read when it is larger: it holds data. */
  fileBytes: 400_000,
  /** Folders that are named as left out. */
  folders: 20,
} as const

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).toLowerCase()
export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const depthOf = (path: string): number => path.split('/').length - 1

/** What tells how a project is built, started and tested. */
const MANIFESTS =
  /^(?:package\.json|deno\.jsonc?|pyproject\.toml|setup\.(?:py|cfg)|requirements[\w.-]*\.txt|pipfile|cargo\.toml|go\.mod|pom\.xml|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?|composer\.json|gemfile|mix\.exs|pubspec\.yaml|package\.swift|[\w.-]+\.(?:csproj|fsproj|sln|gemspec|cabal)|build\.sbt|cmakelists\.txt)$/
const TOOLS = /^(?:makefile|justfile|taskfile\.ya?ml|dockerfile[\w.-]*|(?:docker-)?compose[\w.-]*\.ya?ml|procfile|\.gitlab-ci\.yml|jenkinsfile|azure-pipelines\.yml|bitbucket-pipelines\.yml|tox\.ini|turbo\.json|nx\.json|pnpm-workspace\.yaml|rakefile)$/
const README = /^readme(?:\.[a-z-]{2,8})?\.(?:md|markdown|rst|txt|adoc)$|^readme$/
const GUIDES = /^(?:contributing|architecture|development|hacking|agents|claude|getting[-_]started|overview|install(?:ation)?)\.(?:md|markdown|rst|txt|adoc)$/
const ENTRIES = /^(?:main|index|app|application|program|server|cli|cmd|manage|wsgi|asgi|bootstrap|startup|root|mod|lib|__main__|__init__)\.[a-z]+$/
const INTERFACES = /(?:^|\/)(?:routes?|routers?|controllers?|handlers?|endpoints?|api|apis|graphql|resolvers?|views|pages|commands?|openapi|swagger|proto|rpc|webhooks?)(?:\/|\.|$)|(?:route|router|controller|handler|resolver|endpoint)s?\.[a-z]+$|\.(?:proto|graphql|gql)$/i
const DATA = /(?:^|\/)(?:migrations?|schemas?|models?|entit(?:y|ies)|db|database|repositor(?:y|ies)|dao|prisma|tables?|storage)(?:\/|\.|$)|\.(?:sql|prisma)$|(?:model|entity|schema|repository)\.[a-z]+$/i

export type FileRole = 'manifest' | 'tool' | 'readme' | 'guide' | 'entry' | 'interface' | 'data' | 'test' | 'code' | 'other'

export function rolesOf(path: string): Set<FileRole> {
  const name = nameOf(path)
  const roles = new Set<FileRole>()
  if (MANIFESTS.test(name)) roles.add('manifest')
  if (TOOLS.test(name) || /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) roles.add('tool')
  if (README.test(name)) roles.add('readme')
  if (GUIDES.test(name)) roles.add('guide')
  if (isTestPath(path)) roles.add('test')
  else if (isWorthDocumenting(path)) {
    roles.add('code')
    if (ENTRIES.test(name)) roles.add('entry')
    if (INTERFACES.test(path)) roles.add('interface')
    if (DATA.test(path)) roles.add('data')
  } else if (/\.(?:proto|graphql|gql|sql|prisma)$|^(?:openapi|swagger)[\w.-]*\.(?:json|ya?ml)$/i.test(name)) roles.add(/sql|prisma/i.test(name) ? 'data' : 'interface')
  if (roles.size === 0) roles.add('other')
  return roles
}

/** How much a file says about its repository, more or less: the higher, the sooner it is read. */
export function weightOf({ path, size }: Pick<RepoFile, 'path' | 'size'>): number {
  const roles = rolesOf(path)
  const depth = depthOf(path)
  let weight = 0
  if (roles.has('readme')) weight += depth === 0 ? 120 : 45
  if (roles.has('manifest')) weight += depth === 0 ? 110 : 50
  if (roles.has('guide')) weight += depth <= 1 ? 70 : 25
  if (roles.has('tool')) weight += depth <= 2 ? 55 : 20
  if (roles.has('code')) weight += 30
  if (roles.has('entry')) weight += 25
  if (roles.has('interface')) weight += 14
  if (roles.has('data')) weight += 12
  if (roles.has('test')) weight += 4
  // a very small file seldom explains anything, and a very large one is mostly data
  if (size !== null && size < 120) weight -= 10
  if (size !== null && size > 80_000) weight -= 12
  return weight - Math.min(depth, 8) * 2
}

/** The part of the repository that a file belongs to: `apps/web`, `src/orders`, `''` for what stands at its root. */
export function partOf(path: string, deep: ReadonlySet<string> = new Set()): string {
  const names = folderOf(path).split('/').filter(Boolean)
  let part = names[0] ?? ''
  for (let i = 1; i < names.length && deep.has(part); i++) part = `${part}/${names[i]}`
  return part
}

/** The folders that are too large to be one part: `apps`, `src`, `packages/shared/src`. */
function deepFolders(files: readonly RepoFile[]): Set<string> {
  const counts = new Map<string, { files: number; below: Set<string> }>()
  for (const { path } of files) {
    const names = folderOf(path).split('/').filter(Boolean)
    for (let i = 1; i <= names.length && i <= 6; i++) {
      const folder = names.slice(0, i).join('/')
      const count = counts.get(folder) ?? { files: 0, below: new Set() }
      count.files++
      if (names[i] !== undefined && count.below.size < 3) count.below.add(names[i]!)
      counts.set(folder, count)
    }
  }
  const large = Math.max(12, files.length / 12)
  return new Set([...counts].filter(([, count]) => count.below.size > 1 || count.files > large).filter(([, count]) => count.files > 8 && count.below.size > 0).map(([folder]) => folder))
}

export interface Part {
  folder: string
  /** All files of it. */
  files: number
}

export interface Chosen {
  /** The ones to read, the ones that say most first. */
  files: RepoFile[]
  parts: Part[]
  unread: { files: number; folders: string[] } | null
}

/**
 * At most `max` files: first what explains the whole (at the root), then in turns the best one of each part, so that a part with ten
 * thousand files does not take the place of the others.
 */
export function chooseFiles(all: readonly RepoFile[], max: number = READ_LIMITS.files): Chosen {
  const files = all.filter((file) => file.size === null || file.size <= READ_LIMITS.fileBytes)
  const deep = deepFolders(files)
  const groups = new Map<string, Array<{ file: RepoFile; weight: number }>>()
  for (const file of files) {
    const part = partOf(file.path, deep)
    const group = groups.get(part)
    const one = { file, weight: weightOf(file) }
    if (group) group.push(one)
    else groups.set(part, [one])
  }
  for (const group of groups.values()) group.sort((a, b) => b.weight - a.weight || (a.file.path < b.file.path ? -1 : 1))
  const order = [...groups].sort(([a, x], [b, y]) => Number(b === '') - Number(a === '') || y[0]!.weight - x[0]!.weight || y.length - x.length || (a < b ? -1 : 1))
  const chosen: Array<{ file: RepoFile; weight: number }> = []
  for (let round = 0; chosen.length < max; round++) {
    let came = false
    for (const [, group] of order) {
      const next = group[round]
      if (!next) continue
      came = true
      if (chosen.length < max) chosen.push(next)
    }
    if (!came) break
  }
  const taken = new Set(chosen.map((one) => one.file.path))
  const left = order.map(([folder, group]) => ({ folder, files: group.filter((one) => !taken.has(one.file.path) && !rolesOf(one.file.path).has('test')).length })).filter((part) => part.files > 0 && part.folder !== '')
  const unread = files.length - chosen.length
  return {
    files: chosen.sort((a, b) => b.weight - a.weight || (a.file.path < b.file.path ? -1 : 1)).map((one) => one.file),
    parts: order.map(([folder, group]) => ({ folder, files: group.length })).sort((a, b) => b.files - a.files || (a.folder < b.folder ? -1 : 1)),
    unread: unread > 0 ? { files: unread, folders: left.sort((a, b) => b.files - a.files).slice(0, READ_LIMITS.folders).map((part) => part.folder) } : null,
  }
}
