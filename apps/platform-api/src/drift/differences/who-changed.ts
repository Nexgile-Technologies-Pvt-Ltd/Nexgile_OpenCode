/**
 * QAL-2: who changed the code that a difference is about, when, and what they said about it. A pull request names its author; a commit that
 * was pushed without one is looked up at the Git host (docs/specs/drift-checks.md#who-changed-the-code).
 *
 * No host has "who wrote this line" in the API that Nexgile uses, so the commits that changed the file are gone through from the newest one
 * back: the first before which the same lines said something else, or were not there, is the one. The lines are looked for as a push is
 * followed (code-now.ts), so lines that only moved, or a file that got another name, are nobody's change.
 *
 * It runs after a push was followed and after a check wrote a difference (both queue `drift.differences.push`), outside every transaction.
 * `change_for` keeps for which words it was looked up: lines with other words are looked up again, and what is not known stays unknown until
 * then. Log: `drift.differences.who_changed` with counts, never a name or a path.
 */
import type { OrgTx } from '@nexgile/db'
import { locateCode } from '@nexgile/spec-model/differences'
import { findLiveProject } from '../../specs/authz.ts'
import type { GitHostClient, RepoRef } from '../../specs/repo-sync/git-host.ts'
import { codeRepositories } from '../../specs/rule-evidence/check.ts'
import { Files, keptIn, placeNow } from './code-now.ts'
import type { DifferencesEnv } from './env.ts'
import { askToFollow } from './queue.ts'
import { placesOf, type PlaceRow } from './store.ts'
import { sentence } from './words.ts'

/** Commits of a file that are gone through; what is older is not said. */
export const COMMITS_LOOKED_THROUGH = 10
/** Places of one run; those that are left have a run of their own. */
const PLACES = 30
const WORDS_MAX = 300
const NAME_MAX = 200

interface Change {
  commit: string
  author: string | null
  words: string | null
  at: Date | null
}

/** The files of the commits that were looked at, each read once in a run. */
type FilesAt = (commit: string) => Files

const plain = (says: string | null) => (says ?? '').replace(/\s+/g, ' ').trim()

/** The path under which `commit` has the file with these words of `p`; null when it has them nowhere, `unread` when the host does not show the file. */
async function saidAt(host: GitHostClient, ref: RepoRef, at: FilesAt, row: PlaceRow, path: string, of: { commit: string; parent: string }): Promise<string | null | 'unread'> {
  let was = path
  let lines = await at(of.parent).lines(was)
  if (lines === null) {
    const renamed = (await host.compareCommits?.(ref, of.parent, of.commit))?.files.find((f) => f.status === 'renamed' && f.path === path)?.previousPath
    if (!renamed) return null
    was = renamed
    lines = await at(of.parent).lines(was)
  }
  if (lines === 'unread') return 'unread'
  const p = lines ? keptIn(lines, row) : row
  const line = lines && locateCode(lines, p, p.lineFrom!)
  return lines && line && plain(placeNow(p, { path: was, lines, line }, of.parent, new Date(0)).says) === plain(p.says) ? was : null
}

/** The commit that gave the lines of `p` the words they have; null when the host does not say, or when it is older than what is gone through. */
async function changeOf(host: GitHostClient, ref: RepoRef, at: FilesAt, p: PlaceRow): Promise<Change | null> {
  if (!host.lastChangeOf || !host.parentsOf || !host.textOfCommit) return null
  let from = p.commit!
  let path = p.path!
  for (let n = 0; n < COMMITS_LOOKED_THROUGH; n++) {
    const last = await host.lastChangeOf(ref, from, path)
    const parents = last && (await host.parentsOf(ref, last.commitSha))
    if (!last || !parents) return null
    let before: { commit: string; path: string } | null = null
    // of a merge: the branch that had them already
    for (const parent of parents) {
      const was = await saidAt(host, ref, at, p, path, { commit: last.commitSha, parent })
      if (was === 'unread') return null
      if (was !== null) {
        before = { commit: parent, path: was }
        break
      }
    }
    if (!before) {
      const text = await host.textOfCommit(ref, last.commitSha)
      return { commit: last.commitSha, author: sentence(text?.author, NAME_MAX), words: sentence(text?.message.split('\n').find((line) => line.trim() !== ''), WORDS_MAX), at: last.at }
    }
    from = before.commit
    path = before.path
  }
  return null
}

/** The places of the project in this repository whose change nobody has looked up yet, the newest differences first. */
async function toLookUp(tx: OrgTx, projectId: string, repositoryId: string): Promise<{ places: PlaceRow[]; isMore: boolean }> {
  const rows = await tx.named('drift.differences.who_changed_due')<{ id: string; position: number }>`
    select x.difference_id as id, x.position from drift_difference_places x join drift_differences d on d.org_id = x.org_id and d.id = x.difference_id
    where x.org_id = ${tx.orgId} and x.project_id = ${projectId} and x.repository_id = ${repositoryId} and x.kind = 'code' and x.says is not null and x.gone_at is null and x.commit_sha is not null
      and x.change_for is distinct from md5(x.says) and d.state in ('open', 'asked', 'code_wrong', 'text_wrong') and not d.before_merge and not (d.pr_number is not null and x.by_name is not null)
    order by d.number desc, x.position limit ${PLACES + 1}`
  const all = await placesOf(tx, [...new Set(rows.map((r) => r.id))])
  return { places: rows.slice(0, PLACES).flatMap((r) => all.get(r.id)?.find((p) => p.position === r.position) ?? []), isMore: rows.length > PLACES }
}

/** Looks up who changed the code of a project's differences in a repository, where nobody did yet; answers how many are known now. */
export async function readWhoChanged(env: DifferencesEnv, orgId: string, input: { projectId: string; repositoryId: string }): Promise<number> {
  const { projectId, repositoryId } = input
  const { repo, places, isMore } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const repo = (await findLiveProject(tx, projectId)) && (await codeRepositories(tx, projectId)).find((r) => r.gitRepositoryId === repositoryId)
      return { repo, ...(repo && !repo.silent ? await toLookUp(tx, projectId, repositoryId) : { places: [], isMore: false }) }
    },
    { name: 'drift.differences.who_changed_due' },
  )
  if (!repo || places.length === 0) return 0
  const host = env.host(orgId, repo)
  const ref: RepoRef = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
  const commits = new Map<string, Files>()
  const at: FilesAt = (commit) => {
    let files = commits.get(commit)
    if (!files) commits.set(commit, (files = new Files(host, ref, commit, repo.codePage)))
    return files
  }
  let known = 0
  for (const p of places) {
    const change = await changeOf(host, ref, at, p)
    if (change) known++
    // a push that was followed meanwhile gave them other words: they are looked up again
    await env.db.withOrg(
      orgId,
      (tx) => tx.named('drift.differences.who_changed')`
        update drift_difference_places set change_for = md5(says), change_commit = ${change?.commit ?? null}, change_author = ${change?.author ?? null}, change_words = ${change?.words ?? null}, change_at = ${change?.at ?? null}
        where org_id = ${tx.orgId} and difference_id = ${p.differenceId} and position = ${p.position} and says = ${p.says}`,
      { name: 'drift.differences.who_changed' },
    )
  }
  if (isMore) await env.db.withOrg(orgId, (tx) => askToFollow(tx, input, `who:${places.at(-1)!.differenceId}:${places.at(-1)!.commit}`), { name: 'drift.differences.who_changed_more' })
  env.logger.info('Who changed the code of differences was looked up', { event: 'drift.differences.who_changed', org_id: orgId, project_id: projectId, repository_id: repositoryId, looked: places.length, known })
  return known
}
