/**
 * WHL-1: the plan of the reading of a run that makes a tree (docs/specs/recovery-runs.md, "The tree"), a part of the job
 * `specs.recovery.plan` (jobs.ts). Every file of the repositories at the head of now is code to read, or left out with a
 * reason that nobody has to read it for; and the code and the documents are cut into parts (read-parts.ts).
 *
 * From here on the commit is fixed: a push while the readers work changes nothing of what they see. A repository that the
 * person who started the run may not open is not looked at, and the tree says so. One that has only tests, or nothing at all,
 * gives no part.
 *
 * WHL-7: a project without a repository, or whose repositories hold no code yet, is a new product: the run reads what people wrote for
 * it, and nothing else differs. With nothing to read it ends (`no_source`, or `no_code` when there is a repository). A repository that could
 * not be read may hold all of the product, so then nothing is said to be new.
 */
import type { RecoveryError, RecoveryNotReadReason, RecoveryRepository, RecoveryTreeRead } from '@nexgile/platform-client'
import { exclusionsOf, headCode, unreadable, type ProjectLinks } from '../design-docs/coverage.ts'
import type { ProjectRepository } from '../design-docs/code-rules.ts'
import { failureOf } from '../design-docs/link-check.ts'
import { hostFailureOf } from '../repo-sync/host-errors.ts'
import type { JobContext } from '../../jobs/registry.ts'
import { unusedFiles } from '../unused-code/service.ts'
import { errorOrWait, planFiles, type RecoveryPlanEnv } from './jobs.ts'
import { filesLeftOut } from './left-out.ts'
import { LeftOutFiles } from './plan.ts'
import { codeParts, sortFiles, type CodeFileToRead, type DocumentPiece, type DocumentToRead, type UnreadKind } from './read-parts.ts'
import { guidesOf, knowledgeToRead } from './reading-documents.ts'
import type { NewReading, ReadingPart } from './reading-store.ts'
import { writtenForProduct } from './new-product.ts'
import type { RunRow } from './store.ts'
import { unreadRows, type PlacedLeftOut } from './tree-places.ts'
import { copiedTickets, documentsToRead, ticketRows } from './whole-product.ts'
import { changedSince, comparesWithBefore, fileKey, runBefore } from './written-before.ts'

/** What a repository that nobody read is said to be: the run's own list has the exact reason. */
export const whyNotRead = (error: RecoveryError): RecoveryNotReadReason => (error === 'access_refused' ? 'no_access' : 'failed')

export interface ReadingPlan {
  repositories: RecoveryRepository[]
  readings: NewReading[]
  read: RecoveryTreeRead[]
  leftOut: PlacedLeftOut[]
  /** Nothing of the product is built. */
  isNew: boolean
  /** Why there is nothing to read. */
  error: RecoveryError | null
}

/** Tries of the plan before a fault that is no answer of a host counts. */
const TRIES = 10

interface Listed {
  repo: ProjectRepository
  commitSha: string
  code: CodeFileToRead[]
  unread: Map<UnreadKind, string[]>
  guides: DocumentToRead[]
  /** WLK-3: whether a file changed since the last run that wrote; null: there was none, or nobody can say. */
  hasChanged: ((path: string) => boolean) | null
}

export async function planReading(env: RecoveryPlanEnv, orgId: string, run: RunRow, project: ProjectLinks, job: Pick<JobContext, 'attempt' | 'maxAttempts'>): Promise<ReadingPlan> {
  const userId = run.startedBy ?? run.createdBy
  const none = (error: RecoveryError): ReadingPlan => ({ repositories: [], readings: [], read: [], leftOut: [], isNew: run.isNew, error })
  // the account of the person who started it is gone
  if (userId === null) return none('access_refused')
  const chosen = run.repositoryIds ? project.repositories.filter((r) => run.repositoryIds!.includes(r.id)) : project.repositories.filter((r) => !r.forkOf)
  const scope = await env.personScope({ orgId, projectId: run.projectId, userId })
  const leavesUnused = !run.withUnused && env.unusedEnabled(orgId)
  const before = comparesWithBefore(run, orgId) ? await env.db.withOrg(orgId, (tx) => runBefore(tx, run), { name: 'specs.recovery.run_before' }) : null
  const repositories: RecoveryRepository[] = []
  const read: RecoveryTreeRead[] = []
  const listed: Listed[] = []
  for (const repo of chosen) {
    const without = (error: RecoveryError): void => {
      repositories.push({ id: repo.id, fullName: repo.fullName, commitSha: null, files: null, planned: null, leftOut: [], truncated: false, error })
      read.push({ kind: 'repository', id: repo.id, name: repo.fullName, files: 0, read: 0, why: whyNotRead(error) })
    }
    if (scope && !scope.readable.has(repo.gitRepositoryId.toLowerCase())) {
      without('access_refused')
      continue
    }
    const why = unreadable(env, orgId, repo)
    if (why) {
      without(why)
      continue
    }
    try {
      const { tree, code } = await headCode(env, orgId, repo, { stale: false, cachedHead: false })
      const isHidden = await env.hidden(env.host(orgId, repo), { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }, repo)
      const excluded = { ...exclusionsOf(project, repo), code: code.of }
      const unused = new Set(leavesUnused ? await env.db.withOrg(orgId, (tx) => unusedFiles(tx, run.projectId, repo.id), { name: 'specs.recovery.unused' }) : [])
      const sorted = sortFiles(tree.files, excluded, unused, run.withTests)
      const hidden = sorted.code.filter((f) => isHidden(f.path)).map((f) => f.path)
      if (hidden.length > 0) sorted.unread.set('hidden', hidden)
      const files = sorted.code.filter((f) => !isHidden(f.path))
      const out = new LeftOutFiles()
      // the code that is not read because of a tick at the start is counted with the code, and the page says how much it is
      const notAsked = new Map((['tests', 'unused'] as const).flatMap((why) => (sorted.unread.get(why) ?? []).map((path) => [path, why] as const)))
      let unasked = 0
      for (const { path } of planFiles(tree, new Set(), excluded, out)) {
        const why = notAsked.get(path)
        if (!why) continue
        out.add(why, path)
        unasked++
      }
      const guides = guidesOf(repo.id, tree.files, (path) => isHidden(path) || excluded.files.has(path) || excluded.folders.some((f) => path.startsWith(`${f}/`)))
      listed.push({
        repo,
        commitSha: tree.commitSha,
        code: files,
        unread: sorted.unread,
        guides,
        hasChanged: before && (await changedSince(env, orgId, repo, before.commits.get(repo.id), tree, [...files.map((f) => f.path), ...guides.map((g) => g.title)])),
      })
      repositories.push({ id: repo.id, fullName: repo.fullName, commitSha: tree.commitSha, files: files.length + unasked, planned: files.length, leftOut: out.rows(), truncated: tree.truncated, error: null })
    } catch (err) {
      // no answer of its host: a database that is away for a while must not take a repository out of the product
      const { retry, githubStatus } = failureOf(err, env.now())
      if (retry === 'backoff' && githubStatus === null && hostFailureOf(err) === null && job.attempt < TRIES) throw err
      without(errorOrWait(env, repo, err, job))
    }
  }
  const isWithout = project.repositories.length === 0 && run.repositoryIds === null
  // the first error is said when no repository could be read; without the ones that somebody chose they were disconnected meanwhile
  if (listed.length === 0 && !isWithout) return { ...none(repositories[0]?.error ?? 'repository_removed'), repositories, read }

  // in the order of the project
  const order = new Map(chosen.map((r, i) => [r.id, i]))
  const { parts, isWhole } = codeParts(listed.map((l) => ({ id: l.repo.id, code: l.code })))
  for (const { repo, code } of listed) {
    const opened = parts.reduce((n, p) => n + (p.repositoryId === repo.id ? p.files.length : 0), 0)
    read.push({ kind: 'repository', id: repo.id, name: repo.fullName, files: code.length, read: opened, why: opened < code.length ? 'too_many' : null })
  }
  read.sort((a, b) => order.get(a.id!)! - order.get(b.id!)!)
  const leftOut = unreadRows(listed.map((l) => ({ repositoryId: l.repo.id, code: l.code.map((f) => f.path), unread: l.unread })))
  const isNew = parts.length === 0 && repositories.every((r) => r.error === null)
  if (parts.length === 0 && !isNew) return { repositories, readings: [], read, leftOut, isNew, error: 'no_code' }

  const written = isNew ? await env.db.withOrg(orgId, (tx) => writtenForProduct(tx, { userId, projectId: run.projectId }), { name: 'specs.recovery.new_product', userId }) : []
  const guides = listed.flatMap((l) => l.guides)
  const knowledge = env.knowledgeOn({ orgId, userId })
    ? await env.db.withOrg(orgId, async (tx) => knowledgeToRead(tx, userId, run.projectId, new Set(await filesLeftOut(tx, run))), { name: 'specs.recovery.knowledge', userId })
    : { documents: [], files: [], closed: 0 }
  const documents = documentsToRead(written, knowledge, guides)
  if (isNew && documents.parts.length === 0) return { repositories, readings: [], read, leftOut, isNew, error: isWithout ? 'no_source' : 'no_code' }
  const readOf = (list: readonly DocumentToRead[]): number => list.filter(documents.isRead).length
  if (env.ticketsOn({ orgId, userId })) read.push(...ticketRows(await env.db.withOrg(orgId, (tx) => copiedTickets(tx, run.projectId), { name: 'specs.recovery.tickets', userId })))
  read.push(...documents.read)
  for (const { repo, guides: own } of listed) if (own.length > 0) read.push({ kind: 'documents', id: repo.id, name: repo.fullName, files: own.length, read: readOf(own), why: readOf(own) < own.length ? 'too_many' : null })

  const commitOf = new Map(listed.map((l) => [l.repo.id, l.commitSha]))
  const changesOf = new Map(listed.map((l) => [l.repo.id, l.hasChanged]))
  const changed = (p: (typeof parts)[number]): Pick<ReadingPart, 'changed'> => {
    const has = changesOf.get(p.repositoryId)
    return has ? { changed: [...p.files, ...p.rest].filter(has) } : {}
  }
  const changedGuides = (pieces: readonly DocumentPiece[]): Pick<ReadingPart, 'changed'> => {
    const changed = new Set(pieces.flatMap((d) => (d.kind === 'repository' && changesOf.get(d.id)?.(d.title) ? [fileKey(d.id, d.title)] : [])))
    return changed.size > 0 ? { changed: [...changed] } : {}
  }
  const readings: NewReading[] = [
    ...parts.map((p) => ({ kind: 'code' as const, repositoryId: p.repositoryId, commitSha: commitOf.get(p.repositoryId)!, part: { files: p.files, ...(p.rest.length > 0 ? { rest: p.rest } : {}), ...changed(p), isWhole } })),
    ...documents.parts.map((part) => ({ kind: 'documents' as const, repositoryId: null, commitSha: null, part: { pieces: part, ...changedGuides(part) } })),
  ].map((r, i) => ({ ...r, id: Bun.randomUUIDv7(), position: i + 1 }))
  return { repositories, readings, read, leftOut, isNew, error: null }
}
