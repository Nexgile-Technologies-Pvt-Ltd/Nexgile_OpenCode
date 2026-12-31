/**
 * The wiki as Markdown files in the repository, with a pull request (docs/cloud/repository-wiki.md). Only when a person asks for it, and
 * a person merges it. While that pull request is open and nobody else pushed to its branch, the next one is a commit on it.
 */
import type { OrgTx } from '@nexgile/db'
import type { WikiPullRequest } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import { gitBlobSha, GitHostBranchMovedError, type GitHostClient, type RepoRef } from '../specs/repo-sync/git-host.ts'
import { branchToContinue } from '../specs/repo-sync/open-branch.ts'
import { notThere } from './edit.ts'
import type { WikiEnv } from './env.ts'
import { wikiFiles, withoutCommit } from './markdown.ts'
import { treeOf } from './plan.ts'
import { WIKI_FOLDER } from './settings-file.ts'
import { connected, headOf, SourceError, sourceErrorOf, textAt } from './source.ts'
import * as store from './store.ts'
import { languageOf, pageView } from './views.ts'

export const WIKI_BRANCH = 'nexgile/wiki'
const BRANCHES_MAX = 50
const READS_AT_ONCE = 6
/** A page of the wiki as a file is never larger. */
const OLD_FILE_BYTES = 4_000_000

const refuse = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })

async function freeBranch(host: GitHostClient, ref: RepoRef): Promise<string> {
  for (let n = 1; n <= BRANCHES_MAX; n++) {
    const branch = n === 1 ? WIKI_BRANCH : `${WIKI_BRANCH}-${n}`
    if (!(await host.getBranchHead(ref, branch))) return branch
  }
  throw refuse('branch_taken', `There are ${BRANCHES_MAX} branches of the wiki in the repository. Delete the old ones first.`)
}

export async function bringIntoRepository(env: WikiEnv, orgId: string, repositoryId: string, done: (tx: OrgTx, pr: WikiPullRequest & { isNew: boolean; files: number }) => Promise<void>): Promise<{ pullRequest: WikiPullRequest; isNew: boolean }> {
  const at = new Date(env.now())
  const { repository, wiki, files, before } = await env.db.withOrg(orgId, async (tx) => {
    const repository = await store.repositoryById(tx, repositoryId)
    const before = repository && (await store.beginPullRequest(tx, repositoryId, at))
    // read behind it: whoever made the last one has just saved it
    const wiki = repository && (await store.wikiById(tx, repositoryId))
    if (!wiki) throw notThere()
    if (!before) throw refuse('being_brought', 'Somebody brings the wiki into the repository at this moment.')
    const pages = treeOf(await store.pagesOf(tx, repositoryId))
    if (pages.length === 0 || !wiki.commit) throw refuse('no_pages', 'The wiki has no page yet.')
    const sections = Map.groupBy(await store.sectionsOf(tx, pages.map((page) => page.id)), (section) => section.pageId)
    const views = pages.map((page) => ({ page: pageView(page, sections.get(page.id) ?? [], repository, languageOf(wiki)), parent: page.parent }))
    return { repository, wiki, before, files: wikiFiles(views, { repository: repository.fullName, folder: wiki.folder ?? WIKI_FOLDER, commit: wiki.commit }) }
  }, { name: 'wiki.pull_request.begin' })

  try {
    const { host, ref } = connected({ ...env, host: env.writeHost }, orgId, repository)
    const base = repository.defaultBranch!
    await host.assertCanWrite?.(ref)
    const head = await headOf({ orgId, repository, host, ref })
    const folder = wiki.folder ?? WIKI_FOLDER
    const open = wiki.prNumber && wiki.prState === 'open' ? { branch: wiki.prBranch!, commitSha: wiki.prCommit!, prNumber: wiki.prNumber } : null
    const openHead = open && (await branchToContinue(host, ref, open, { ...head, branch: base }, files, [folder], (call) => call()))
    const parent = openHead ?? head

    const there = new Map((await host.readTree(ref, parent.treeSha, [folder], before)).filter((entry) => entry.type === 'blob').map((entry) => [entry.path, entry.sha]))
    const other = files.filter((file) => there.get(file.path) !== gitBlobSha(file.content))
    const changed: typeof files = []
    for (let i = 0; i < other.length; i += READS_AT_ONCE) {
      const part = other.slice(i, i + READS_AT_ONCE)
      const old = await Promise.all(part.map((file) => (there.has(file.path) ? textAt({ orgId, repository, host, ref }, parent.commitSha, file.path, OLD_FILE_BYTES) : null)))
      changed.push(...part.filter((file, k) => old[k] == null || withoutCommit(old[k].text) !== withoutCommit(file.content)))
    }
    const names = new Set(files.map((file) => file.path))
    // only what an earlier pull request wrote: a file of somebody else in the folder stays
    const deleted = before.filter((path) => !names.has(path) && there.has(path))
    const keep = async (pr: WikiPullRequest & { branch: string; isNew: boolean }): Promise<{ pullRequest: WikiPullRequest; isNew: boolean }> => {
      const { branch, isNew, ...pullRequest } = pr
      await env.db.withOrg(orgId, async (tx) => {
        await store.endPullRequest(tx, repositoryId, { ...pullRequest, branch, files: [...names] })
        if (isNew || changed.length + deleted.length > 0) await done(tx, { ...pullRequest, isNew, files: changed.length + deleted.length })
      }, { name: 'wiki.pull_request.keep' })
      return { pullRequest, isNew }
    }
    if (changed.length === 0 && deleted.length === 0) {
      if (openHead) return await keep({ number: wiki.prNumber!, url: wiki.prUrl!, state: 'open', commit: openHead.commitSha, branch: open!.branch, isNew: false })
      throw refuse('up_to_date', 'The files in the repository say the same already.')
    }

    const branch = openHead ? open!.branch : await freeBranch(host, ref)
    const pages = files.length - 1
    const title = `Wiki: ${pages} ${pages === 1 ? 'page' : 'pages'} from ${wiki.commit!.slice(0, 7)}`
    const { commitSha } = await host.createCommit(ref, { parentSha: parent.commitSha, baseTreeSha: parent.treeSha, files: changed, deleted, message: title, branch, roots: [folder] })
    if (openHead) {
      if ((await host.updateBranch(ref, branch, commitSha)) === 'not_fast_forward') throw new GitHostBranchMovedError(branch)
    } else if ((await host.getBranchHead(ref, branch))?.commitSha !== commitSha) await host.createBranch(ref, branch, commitSha)
    const body = [
      `The wiki of this repository as Markdown files in \`${folder}/\`, written from the code at commit \`${wiki.commit!.slice(0, 10)}\`. \`${folder}/README.md\` lists the pages.`,
      'A person asked for this in Nexgile. Change the pages there: the next pull request writes the files anew.',
    ].join('\n\n')
    if (openHead) {
      await host.updatePullRequestBody(ref, open!.prNumber, body)
      return await keep({ number: open!.prNumber, url: wiki.prUrl!, state: 'open', commit: commitSha, branch, isNew: false })
    }
    const pr = (await host.findOpenPullRequest(ref, branch, base)) ?? (await host.openPullRequest(ref, { head: branch, base, title, body }))
    return await keep({ number: pr.number, url: pr.url, state: 'open', commit: commitSha, branch, isNew: true })
  } catch (err) {
    await env.db.withOrg(orgId, (tx) => store.endPullRequest(tx, repositoryId, null), { name: 'wiki.pull_request.let_go' }).catch(() => undefined)
    if (err instanceof GitHostBranchMovedError) throw refuse('branch_moved', 'Somebody pushed to the branch of the wiki at this moment. Try again.')
    throw err instanceof ApiError ? err : sourceErrorOf(err)
  }
}

/** What became of the open pull request, for a host that did not tell. */
export async function lookAtPullRequest(env: WikiEnv, orgId: string, repositoryId: string): Promise<void> {
  const found = await env.db.withOrg(orgId, async (tx) => ({ repository: await store.repositoryById(tx, repositoryId), wiki: await store.wikiById(tx, repositoryId) }), { name: 'wiki.pull_request.look' })
  if (!found.repository || !found.wiki?.prNumber || found.wiki.prState !== 'open') return
  const { prNumber } = found.wiki
  try {
    const { host, ref } = connected(env, orgId, found.repository)
    const pr = await host.readPullRequest?.(ref, prNumber)
    if (pr && pr.state !== 'open') await env.db.withOrg(orgId, (tx) => store.pullRequestEnded(tx, repositoryId, prNumber, pr.state), { name: 'wiki.pull_request.ended' })
  } catch (err) {
    // it is looked at again after the next push
    if (!(sourceErrorOf(err) instanceof SourceError)) throw err
  }
}
