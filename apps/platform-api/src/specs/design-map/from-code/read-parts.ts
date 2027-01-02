/**
 * Reads what the repositories of a project start from their Git hosts, for "Update from the code" (propose.ts) and for a long run, which draws the
 * map before it writes (DGN-1, recovery/draw-map.ts). The parts of a commit are kept in the instance's memory, so that a second look asks the hosts for
 * their newest commit only.
 *
 * With `deep` (`specs.full_depth`) the repositories are one system: an arrow may lead from one into another, a part is called what people call it,
 * an arrow says what goes over it, and code that parts share is a piece (shared.ts), for which some files of the code are read too. Files that do not read as what they are come with it.
 * Logs: `specs.design_map.repository_failed` with ids and codes; never a path, a name or a text.
 */
import type { CodeCoverageError } from '@nexgile/platform-client'
import { atMost } from '../../at-most.ts'
import type { ProjectRepository } from '../../design-docs/code-rules.ts'
import { coverageErrorOf, TREES_AT_ONCE, unreadable, type CoverageEnv } from '../../design-docs/coverage.ts'
import { defaultBranchTree } from '../../design-docs/link-check.ts'
import type { RepositoryTree } from '../../design-docs/tree-cache.ts'
import { readFilesOnce, textOfSource } from '../../repo-sync/files-once.ts'
import { CARRY_BYTES, CARRY_FILES, filesThatSpeak, withWords } from './carries.ts'
import { brokenFiles } from './containers.ts'
import { asOneSystem, FILE_BYTES, filesToRead, joined, partsOfRepository, type FoundPart } from './find.ts'
import { asPeopleCallThem } from './names.ts'
import { withoutIdleStandIns } from './reached.ts'
import { withSharedFolders } from './shared.ts'
import { compareNames } from '../../../text-search/name-order.ts'

export interface PartsRead {
  parts: FoundPart[]
  /** How many repositories were read. */
  read: number
  /** By the names of the repositories. */
  notRead: Array<{ repository: ProjectRepository; error: CodeCoverageError }>
  /** Build and start files that do not read as what they are; only with `deep`. */
  broken: Array<{ repository: string; path: string }>
}

interface OfCommit {
  parts: FoundPart[]
  broken: string[]
}

/** The newest last. */
class Kept<T> {
  private readonly all = new Map<string, T>()
  constructor(private readonly most: number) {}
  get(key: string): T | undefined {
    const value = this.all.get(key)
    if (value !== undefined) this.put(key, value)
    return value
  }
  put(key: string, value: T): void {
    this.all.delete(key)
    this.all.set(key, value)
    for (const old of this.all.keys()) {
      if (this.all.size <= this.most) break
      this.all.delete(old)
    }
  }
}
const ofCommits = new Kept<OfCommit>(100)
/** Whole systems with what goes over their arrows, by the commits of all of their repositories. */
const systems = new Kept<FoundPart[]>(20)

export type PartsEnv = CoverageEnv

const refOf = (orgId: string, repo: ProjectRepository) => ({ orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name })
const pathsOf = (tree: RepositoryTree): Set<string> => {
  const paths = new Set<string>()
  for (const [path, file] of tree.files) if (file.type === 'blob' && !file.link) paths.add(path)
  return paths
}

async function textsOf(env: PartsEnv, orgId: string, repo: ProjectRepository, tree: RepositoryTree, paths: readonly string[], maxBytes: number): Promise<Map<string, string>> {
  const { files } = await readFilesOnce({ host: env.host(orgId, repo), ref: refOf(orgId, repo), tree, paths, maxBytes, kept: async () => new Map<string, string>(), read: async (_, bytes) => textOfSource(bytes), keep: async () => {} })
  return new Map(files.map((f) => [f.path, f.value]))
}

interface ReadRepository {
  repo: ProjectRepository
  tree: RepositoryTree
  key: string
  found: OfCommit
}

async function readRepository(env: PartsEnv, orgId: string, repo: ProjectRepository, deep: boolean): Promise<ReadRepository> {
  // somebody pressed "Update from the code", often right after a push: never the commit of half a minute ago
  const tree = await defaultBranchTree(env, env.host(orgId, repo), refOf(orgId, repo), repo)
  const key = `${repo.id} ${repo.fullName} ${tree.commitSha} ${deep}`
  let found = ofCommits.get(key)
  if (!found) {
    const paths = pathsOf(tree)
    const texts = await textsOf(env, orgId, repo, tree, filesToRead(paths, deep), FILE_BYTES)
    found = { parts: partsOfRepository(repo.fullName, { paths, texts }, deep), broken: deep ? brokenFiles(texts) : [] }
    ofCommits.put(key, found)
  }
  return { repo, tree, key, found }
}

/** `failed`: asked first about a repository that did not answer, to throw where the caller waits for it instead. */
export async function readParts(env: PartsEnv, orgId: string, repositories: readonly ProjectRepository[], o: { deep?: boolean; failed?: (repo: ProjectRepository, err: unknown) => void } = {}): Promise<PartsRead> {
  const notRead: PartsRead['notRead'] = []
  const slot = atMost(TREES_AT_ONCE)
  const failed = (repo: ProjectRepository, err: unknown) => {
    o.failed?.(repo, err)
    const f = coverageErrorOf(err, env.now())
    env.logger.warn('A repository could not be read for the map of the system', { event: 'specs.design_map.repository_failed', repository_id: repo.id, error: f.error, github_status: f.githubStatus })
    notRead.push({ repository: repo, error: f.error })
  }
  const all = await Promise.all(
    repositories.map((repo) => slot(async (): Promise<ReadRepository | null> => {
      const why = unreadable(env, orgId, repo)
      if (why) {
        notRead.push({ repository: repo, error: why })
        return null
      }
      try {
        return await readRepository(env, orgId, repo, o.deep === true)
      } catch (err) {
        failed(repo, err)
        return null
      }
    })),
  )
  const read = all.filter((r) => r !== null)
  notRead.sort((a, b) => compareNames(a.repository.fullName, b.repository.fullName))
  const found = read.flatMap((r) => r.found.parts)
  if (!o.deep) return { parts: joined(found), read: read.length, notRead, broken: [] }

  const key = read.map((r) => r.key).join('\n')
  let parts = systems.get(key)
  if (!parts) {
    parts = asOneSystem(found)
    let isWhole = true
    let left: number = CARRY_FILES.all
    // one after another: the texts of 200 repositories are not in memory together
    for (const { repo, tree } of read) {
      try {
        const all = pathsOf(tree)
        const paths = filesThatSpeak(repo.fullName, all, parts, left)
        left -= paths.length
        const texts = await textsOf(env, orgId, repo, tree, paths, CARRY_BYTES)
        parts = withSharedFolders(repo.fullName, all, withWords(repo.fullName, parts, texts), texts)
      } catch (err) {
        // the arrows are there without their words
        o.failed?.(repo, err)
        isWhole = false
        env.logger.warn('What goes over the arrows of a repository could not be read', { event: 'specs.design_map.words_failed', repository_id: repo.id, error: coverageErrorOf(err, env.now()).error })
      }
    }
    parts = asPeopleCallThem(withoutIdleStandIns(parts))
    if (isWhole) systems.put(key, parts)
  }
  const broken = read.flatMap((r) => r.found.broken.map((path) => ({ repository: r.repo.fullName, path }))).sort((a, b) => (`${a.repository}//${a.path}` < `${b.repository}//${b.path}` ? -1 : 1))
  return { parts, read: read.length, notRead, broken }
}

/** `commitOf`: where a repository was looked at; null: it could not be read, or nobody asked for a place in it. */
export interface PlacesRead {
  has(place: { repository: string; path: string }): boolean
  textOf(place: { repository: string; path: string }): string | null
  commitOf(repository: string): string | null
}

/**
 * Whether these files and folders are there on the default branches, and the texts of the files, as far as a repository can be read: the
 * evidence that an agent names. A text is in memory only while somebody looks it up.
 */
export async function readPlaces(env: PartsEnv, orgId: string, repositories: readonly ProjectRepository[], files: ReadonlyArray<{ repository: string; path: string }>, folders: ReadonlyArray<{ repository: string; path: string }>): Promise<PlacesRead> {
  const keyOf = (p: { repository: string; path: string }) => `${p.repository.toLowerCase()}//${p.path}`
  const there = new Set<string>()
  const texts = new Map<string, string>()
  const commits = new Map<string, string>()
  for (const repo of repositories) {
    const isHere = (p: { repository: string }) => p.repository.toLowerCase() === repo.fullName.toLowerCase()
    if (!files.some(isHere) && !folders.some(isHere)) continue
    if (unreadable(env, orgId, repo)) continue
    try {
      const tree = await defaultBranchTree(env, env.host(orgId, repo), refOf(orgId, repo), repo)
      const paths = pathsOf(tree)
      for (const p of folders.filter(isHere)) if (paths.has(p.path) || paths.values().some((path) => path.startsWith(`${p.path}/`))) there.add(keyOf(p))
      for (const [path, text] of await textsOf(env, orgId, repo, tree, files.filter(isHere).map((p) => p.path).filter((p) => paths.has(p)), FILE_BYTES)) texts.set(keyOf({ repository: repo.fullName, path }), text)
      // what is not in a list that is not whole may be there
      if (!tree.truncated) commits.set(repo.fullName.toLowerCase(), tree.commitSha)
    } catch (err) {
      env.logger.warn('The evidence for a part of the system could not be looked up', { event: 'specs.design_map.evidence_failed', repository_id: repo.id, error: coverageErrorOf(err, env.now()).error })
    }
  }
  return { has: (p) => there.has(keyOf(p)), textOf: (p) => texts.get(keyOf(p)) ?? null, commitOf: (repository) => commits.get(repository.toLowerCase()) ?? null }
}
