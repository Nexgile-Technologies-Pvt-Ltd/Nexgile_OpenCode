/**
 * Reads the lock files of a place, the default branch of a repository or a version that somebody marked, at the Git host (SCN-4): no workspace is needed and
 * nothing of the repository is run. A file whose blob is the same is not read again. One copy of the platform reads a place at a time; one that is killed
 * leaves files that were written whole, and the next one goes on with those that are missing.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { CODE_OWNERS_LIMITS, CODE_OWNERS_PLACES, CodeOwners } from '@nexgile/shared/codebase-index/code-owners'
import { ecosystemOfFile, needsBeside, packageFilesOf, packageId, readPackageFile, throughOf, type LockedFile, type PackageFile } from '@nexgile/shared/lock-packages'
import { textOfSource } from '../../specs/repo-sync/files-once.ts'
import { blobUpTo, type GitHostClient, type RepoRef } from '../../specs/repo-sync/git-host.ts'
import { hostFailureOf } from '../../specs/repo-sync/host-errors.ts'
import { withoutSecrets } from '../findings/clean.ts'
import type { PackagesEnv } from './env.ts'
import { type Listed, type Listing, listFiles } from './listing.ts'
import { lookAt } from './look.ts'
import { dropFiles, holdPlace, inOrder, type NewFile, type PackageRow, type PlaceRow, releasePlace, writeFile, writeOwners, writePlace } from './store.ts'

/** A new number reads every file again: after a change of what is read out of one. */
export const READER = 1

export type PlaceRead = 'read' | 'same' | 'trouble' | 'none' | { heldUntil: Date }

export async function readPlace(env: PackagesEnv, orgId: string, placeId: string, signal?: AbortSignal): Promise<PlaceRead> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, work, { name })
  if (!env.findings.isOn(orgId)) return 'none'
  const from = env.now()
  const held = await inOrg('security.packages_hold', (tx) => holdPlace(tx, placeId, new Date(from), new Date(from + env.limits.readMs + 60_000)))
  if (!held) return 'none'
  if ('heldUntil' in held) return held
  const { place, files } = held
  const host = env.hostOf(orgId, place.repository)
  try {
    if (!host) {
      await inOrg('security.packages_trouble', (tx) => writePlace(tx, place.id, { nextReadAt: new Date(from + env.limits.everyMs) }))
      return 'none'
    }
    const slash = place.repository.fullName.indexOf('/')
    const repo: RepoRef = { orgId, repositoryId: place.repository.id, owner: place.repository.fullName.slice(0, slash), name: place.repository.fullName.slice(slash + 1) }
    const until = () => env.now() >= from + env.limits.readMs || signal?.aborted === true
    return await readAt(env, orgId, host, repo, place, files, until)
  } catch (error) {
    const failure = hostFailureOf(error)
    if (!failure) throw error
    const wait = failure.kind === 'rate_limited' || (failure.kind === 'unavailable' && failure.retryAt !== null) ? failure.retryAt! : null
    const problem = failure.kind === 'rate_limited' ? null : failure.kind === 'gone' ? 'not_found' : failure.kind === 'unavailable' ? 'host_away' : 'no_access'
    env.logger.info('The packages of a repository were not read', { event: 'security.packages.trouble', org_id: orgId, repository_id: place.repository.id, kind: failure.kind, status: failure.status })
    const again = new Date(Math.max(env.now() + 1_000, wait ?? env.now() + (problem === 'host_away' ? env.limits.againMs : env.limits.everyMs)))
    await inOrg('security.packages_trouble', (tx) => writePlace(tx, place.id, { nextReadAt: again, ...(problem ? { problem, problemAt: new Date(env.now()) } : {}) }))
    return 'trouble'
  } finally {
    await inOrg('security.packages_release', (tx) => releasePlace(tx, place.id))
  }
}

async function readAt(env: PackagesEnv, orgId: string, host: GitHostClient, repo: RepoRef, place: PlaceRow, known: ReadonlyArray<{ id: string; path: string; signature: string; owners: string[] }>, until: () => boolean): Promise<PlaceRead> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, work, { name })
  const next = new Date(env.now() + env.limits.everyMs)
  const at = place.kind === 'main' ? (place.refName === '' ? null : await host.getBranchHead(repo, place.refName)) : await host.getReleaseCommit(repo, { type: place.refType, name: place.refName })
  if (!at) {
    await host.assertReadable?.(repo)
    // a repository without code has no packages; a version that somebody marked and that is gone is something to say
    await inOrg('security.packages_empty', async (tx) => {
      if (place.kind === 'main') await dropFiles(tx, place.id, [])
      await writePlace(tx, place.id, { nextReadAt: next, problem: place.kind === 'main' ? 'empty' : 'not_found', problemAt: new Date(env.now()) })
    })
    return 'trouble'
  }
  if (at.commitSha === place.commitSha && place.reader === READER) {
    await inOrg('security.packages_same', (tx) => writePlace(tx, place.id, { nextReadAt: next, problem: null, problemAt: null, readAt: new Date(env.now()) }))
    await lookAt(env, orgId, place.id)
    return 'same'
  }
  const before = place.commitSha && place.listing && place.reader === READER ? { commitSha: place.commitSha, listing: { files: place.listing, isCut: place.isCut } } : null
  const listing = await listFiles(host, repo, at, before, { entries: env.limits.entries, until })
  const blobs = new Map(listing.files.map((one) => [one[0], one]))
  const { files: all, unread } = packageFilesOf([...blobs.keys()])
  const files = all.slice(0, env.limits.files)
  const owners = await ownersOf(host, repo, place.repository.provider, blobs)
  // 0: the last reading ended before its time was over
  const isFirst = place.firstReadAt === null || (place.reader !== READER && place.reader !== 0)

  const wanted = files.map((file) => ({ file, signature: signatureOf(file, blobs) }))
  const byPath = new Map(known.map((one) => [one.path, one]))
  const waiting = wanted.filter(({ file, signature }) => byPath.get(file.path)?.signature !== signature)
  const texts = new TextsOf(host, repo, env.limits.fileBytes)
  let isStopped = false
  const work = async (): Promise<void> => {
    for (let one = waiting.shift(); one !== undefined; one = waiting.shift()) {
      if (until()) {
        isStopped = true
        return
      }
      const { file, signature } = one
      const read = await readOne(env, texts, file, blobs)
      const changed = await changedAt(host, repo, at.commitSha, file.path)
      const ready: NewFile = { path: file.path, ecosystem: ecosystemOfFile(file.path), signature, owners: owners(file.path), ...read }
      await inOrg('security.packages_file', (tx) => writeFile(tx, place.id, ready, { now: new Date(env.now()), since: changed ?? new Date(env.now()), isLeast: isFirst }))
    }
  }
  const workers = await Promise.allSettled(Array.from({ length: env.limits.filesAtOnce }, work))
  for (const worker of workers) if (worker.status === 'rejected') throw worker.reason

  await inOrg('security.packages_read', async (tx) => {
    for (const { path, problem } of unread) {
      await writeFile(tx, place.id, { path, ecosystem: 'npm', signature: `${READER}:${blobs.get(path)![1]}`, owners: owners(path), problem, isWhole: false, packages: [], needs: null }, { now: new Date(env.now()), since: new Date(env.now()), isLeast: true })
    }
    // What was not listed may still be there
    if (!listing.isCut) await dropFiles(tx, place.id, [...files.map(({ path }) => path), ...unread.map(({ path }) => path)])
    await writeOwners(tx, place.id, known.flatMap(({ id, path, owners: were }) => (blobs.has(path) && owners(path).join('\n') !== were.join('\n') ? [{ id, owners: owners(path) }] : [])))
    const now = new Date(env.now())
    await writePlace(tx, place.id, {
      commitSha: at.commitSha, readAt: now, nextReadAt: isStopped ? now : next, problem: null, problemAt: null, isCut: listing.isCut || all.length > files.length || isStopped, listing: listing.files, reader: isStopped ? 0 : READER, advisoriesAt: null,
      ...(place.firstReadAt === null && !isStopped ? { firstReadAt: now } : {}),
    })
  })
  env.logger.info('The packages of a repository were read', { event: 'security.packages.read', org_id: orgId, repository_id: place.repository.id, files: files.length, changed: wanted.length - known.filter((one) => wanted.some(({ file, signature }) => file.path === one.path && signature === one.signature)).length, commit: at.commitSha.slice(0, 12) })
  if (!isStopped) await lookAt(env, orgId, place.id)
  return 'read'
}

/** Of a file and of those beside it: when one of them is another, it is read again. */
function signatureOf(file: PackageFile, blobs: ReadonlyMap<string, Listed>): string {
  const own = blobs.get(file.path)![1]
  if (file.beside.length === 0) return `${READER}:${own}`
  return `${READER}:${own}:${createHash('sha256').update(file.beside.map((path) => `${path}\0${blobs.get(path)?.[1] ?? ''}`).join('\n')).digest('hex').slice(0, 32)}`
}

/** The texts of one reading; a `pom.xml` is read beside each of the others. */
class TextsOf {
  private readonly small = new Map<string, Promise<Uint8Array | null>>()
  constructor(private readonly host: GitHostClient, private readonly repo: RepoRef, private readonly most: number) {}

  /** Null: it is too large. */
  bytes([, blob, size]: Listed): Promise<Uint8Array | null> {
    if (size !== null && size > this.most) return Promise.resolve(null)
    const known = this.small.get(blob)
    if (known) return known
    const read = blobUpTo(this.host, this.repo, blob, this.most)
    if (size !== null && size < 200_000 && this.small.size < 500) this.small.set(blob, read)
    return read
  }
}

async function readOne(env: PackagesEnv, texts: TextsOf, file: PackageFile, blobs: ReadonlyMap<string, Listed>): Promise<Pick<NewFile, 'problem' | 'isWhole' | 'packages' | 'needs'>> {
  const nothing = { isWhole: false, packages: [], needs: null }
  const bytes = await texts.bytes(blobs.get(file.path)!)
  if (!bytes) return { ...nothing, problem: 'too_large' }
  const text = textOfSource(bytes)
  const beside: string[] = []
  if (needsBeside(file.path, text)) {
    for (const path of file.beside) {
      const other = await texts.bytes(blobs.get(path)!)
      if (other) beside.push(textOfSource(other))
    }
  }
  const read = readPackageFile(file.path, text, beside)
  // A large file keeps the thread for a moment; others go on in between
  await new Promise<void>((resolve) => setImmediate(resolve))
  if ('problem' in read) return { ...nothing, problem: read.problem }
  if (read.packages.length + read.named.length > env.limits.packages) return { ...nothing, problem: 'too_many' }
  const packages = rowsOf(read)
  return { problem: null, isWhole: read.isWhole, packages, needs: needsOf(read, packages) }
}

/** An address of a repository can hold the key of somebody: `https://me:secret@git.example.test/x`. */
export const cleanVersion = (version: string): string => (version.includes('/') ? withoutSecrets(version.replace(/\/\/[^/@\s]*@/g, '//').replace(/[?&](?:token|key|password|secret|access_token|private_token)=[^&#]*/gi, '')) : version).slice(0, 200)

function rowsOf(read: LockedFile): PackageRow[] {
  const through = throughOf(read.packages)
  const asked = new Map(read.packages.flatMap((p) => (p.isDirect ? [[p.name, cleanVersion(p.version)] as const] : [])))
  /** `csv-tools 5.1.0`: an address of a repository is left out, it is long and says little here. */
  const named = (name: string): string => [name, asked.get(name)].filter((part) => part && !(part !== name && part.includes('/'))).join(' ')
  const rows = new Map<string, PackageRow>()
  for (const p of read.packages) {
    const version = cleanVersion(p.version)
    rows.set(`${p.name}@${version}`, {
      name: p.name, version, asks: null, isDirect: p.isDirect, isDev: p.isDev, isGit: p.git !== undefined, gitCommit: p.git?.commit ?? null,
      through: p.isDirect || through === null ? null : (through.get(packageId(p)) ?? []).map(named),
    })
  }
  for (const p of read.named) rows.set(`${p.name}@`, { name: p.name, version: '', asks: cleanVersion(p.asks), isDirect: true, isDev: p.isDev, isGit: false, gitCommit: null, through: null })
  return [...rows.values()]
}

/**
 * For each package with a version, in the order of `inOrder`, the places of those that it needs. Null where the file does not say it.
 */
function needsOf(read: LockedFile, rows: readonly PackageRow[]): number[][] | null {
  if (read.packages.every((p) => p.needs.length === 0)) return null
  const at = new Map(inOrder(rows).map((row, i) => [packageId(row), i]))
  const placeOf = new Map(read.packages.map((p) => [packageId(p), at.get(packageId({ name: p.name, version: cleanVersion(p.version) }))!]))
  const needs = Array.from({ length: at.size }, (): number[] => [])
  for (const p of read.packages) {
    const mine = needs[placeOf.get(packageId(p))!]!
    for (const id of p.needs) {
      const other = placeOf.get(id)
      if (other !== undefined && !mine.includes(other)) mine.push(other)
    }
  }
  return needs
}

async function changedAt(host: GitHostClient, repo: RepoRef, commitSha: string, path: string): Promise<Date | null> {
  return (await host.lastChangeOf?.(repo, commitSha, path))?.at ?? null
}

async function ownersOf(host: GitHostClient, repo: RepoRef, provider: string, blobs: ReadonlyMap<string, Listed>): Promise<(path: string) => string[]> {
  const syntax = provider === 'gitlab' ? 'gitlab' : 'github'
  const place = CODE_OWNERS_PLACES[syntax].find((path) => blobs.has(path))
  const bytes = place === undefined ? null : await blobUpTo(host, repo, blobs.get(place)![1], CODE_OWNERS_LIMITS.bytes)
  if (!bytes) return () => []
  const owners = CodeOwners.parse(textOfSource(bytes), syntax)
  return (path) => [...owners.of(path)].slice(0, CODE_OWNERS_LIMITS.owners)
}

export type { Listing }
