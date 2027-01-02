/**
 * The wiki as Markdown files in the repository, with a pull request (docs/cloud/repository-wiki.md). Only when a person asks for it, and
 * a person merges it. While that pull request is open and nobody else pushed to its branch, the next one is a commit on it.
 */
import type { OrgTx } from '@nexgile/db'
import type { WikiPullRequest } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import { gitBlobSha, GitHostBranchMovedError, type GitHostClient, type RepoRef } from '../specs/repo-sync/git-host.ts'
import { branchToContinue, isLostCommit } from '../specs/repo-sync/open-branch.ts'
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

const branchNo = (n: number): string => (n === 1 ? WIKI_BRANCH : `${WIKI_BRANCH}-${n}`)

/** Where the next commit goes: a branch that has one of ours already, and its pull request if there is one. */
interface Ours {
  branch: string
  head: { commitSha: string; treeSha: string }
  pr: { number: number; url: string } | null
}

/** What an earlier press made and nobody here knows, because the answer of the host was lost (END-5): the commit on its branch, perhaps with its pull request. */
async function lostOne(host: GitHostClient, ref: RepoRef, of: { base: Ours['head'] & { branch: string }; title: string; known: string | null; files: Array<{ path: string; content: string }>; folder: string }): Promise<Ours | null> {
  for (let n = 1; n <= BRANCHES_MAX; n++) {
    const branch = branchNo(n)
    const head = await host.getBranchHead(ref, branch)
    if (!head) return null
    if (branch === of.known || (await host.textOfCommit?.(ref, head.commitSha))?.message !== of.title) continue
    const pr = await host.findOpenPullRequest(ref, branch, of.base.branch)
    const goesOn = pr
      ? (await branchToContinue(host, ref, { branch, commitSha: head.commitSha, prNumber: pr.number }, of.base, of.files, [of.folder], (call) => call())) !== null
      : await isLostCommit(host, ref, head.commitSha, { parentSha: of.base.commitSha, message: of.title })
    if (goesOn) return { branch, head, pr }
  }
  return null
}

async function freeBranch(host: GitHostClient, ref: RepoRef): Promise<string> {
  for (let n = 1; n <= BRANCHES_MAX; n++) {
    if (!(await host.getBranchHead(ref, branchNo(n)))) return branchNo(n)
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
    const pages = files.length - 1
    const title = `Wiki: ${pages} ${pages === 1 ? 'page' : 'pages'} from ${wiki.commit!.slice(0, 7)}`
    const open = wiki.prNumber && wiki.prState === 'open' ? { branch: wiki.prBranch!, commitSha: wiki.prCommit!, prNumber: wiki.prNumber, message: title } : null
    const openHead = open && (await branchToContinue(host, ref, open, { ...head, branch: base }, files, [folder], (call) => call()))
    const isNew = openHead === null
    const ours: Ours | null = openHead
      ? { branch: open!.branch, head: openHead, pr: { number: wiki.prNumber!, url: wiki.prUrl! } }
      : await lostOne(host, ref, { base: { ...head, branch: base }, title, known: wiki.prBranch, files, folder })
    const parent = ours?.head ?? head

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
    const written = changed.length + deleted.length
    const keep = async ({ branch, ...pullRequest }: WikiPullRequest & { branch: string }): Promise<{ pullRequest: WikiPullRequest; isNew: boolean }> => {
      await env.db.withOrg(orgId, async (tx) => {
        await store.endPullRequest(tx, repositoryId, { ...pullRequest, branch, files: [...names] })
        // one that was found wrote all of them in the press before
        if (isNew || written > 0) await done(tx, { ...pullRequest, isNew, files: written || files.length })
      }, { name: 'wiki.pull_request.keep' })
      return { pullRequest, isNew }
    }
    if (written === 0) {
      if (ours?.pr) return await keep({ ...ours.pr, state: 'open', commit: ours.head.commitSha, branch: ours.branch })
      if (!ours) throw refuse('up_to_date', 'The files in the repository say the same already.')
    }

    const branch = ours?.branch ?? (await freeBranch(host, ref))
    let commitSha = parent.commitSha
    if (written > 0) {
      commitSha = (await host.createCommit(ref, { parentSha: parent.commitSha, baseTreeSha: parent.treeSha, files: changed, deleted, message: title, branch, roots: [folder] })).commitSha
      if (ours) {
        if ((await host.updateBranch(ref, branch, commitSha)) === 'not_fast_forward') throw new GitHostBranchMovedError(branch)
      } else if ((await host.getBranchHead(ref, branch))?.commitSha !== commitSha) await host.createBranch(ref, branch, commitSha)
    }
    const body = [
      `The wiki of this repository as Markdown files in \`${folder}/\`, written from the code at commit \`${wiki.commit!.slice(0, 10)}\`. \`${folder}/README.md\` lists the pages.`,
      'A person asked for this in Nexgile. Change the pages there: the next pull request writes the files anew.',
    ].join('\n\n')
    if (ours?.pr) {
      await host.updatePullRequestBody(ref, ours.pr.number, body)
      return await keep({ ...ours.pr, state: 'open', commit: commitSha, branch })
    }
    const pr = (await host.findOpenPullRequest(ref, branch, base)) ?? (await host.openPullRequest(ref, { head: branch, base, title, body }))
    return await keep({ number: pr.number, url: pr.url, state: 'open', commit: commitSha, branch })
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
