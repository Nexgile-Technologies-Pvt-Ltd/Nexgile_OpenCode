/**
 * LST (#2305): a repository has another name or place than when a thread opened its pull request in it. A request is read, merged and
 * matched with its host's news by the repository's name, so what a thread keeps of its requests gets the new one. GitHub still answers
 * at the old address, the other hosts do not.
 *
 * Pure and browser-safe.
 */
import { bitbucketAddressOfUrl } from './bitbucket.ts'
import { isAzurePullRequestUrl, prRepoOf } from './pull-requests.ts'
import type { ThreadPr, ThreadRecord } from './types.ts'

export interface RenamedRepository {
  /** What it was called, and the host of its addresses, which stays. */
  was: { fullName: string; host: string }
  now: { fullName: string; cloneUrl: string }
}

/** What follows a repository's page in the address of a request. */
const REQUEST = /\/(?:pull|-\/merge_requests|pullrequest|pull-requests)\/\d+(?:[/?#]\S*)?$/i

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** The web page of the repository that is cloned from `cloneUrl`. */
function pageOf({ fullName, cloneUrl }: RenamedRepository['now']): string {
  const page = cloneUrl.replace(/\/+$/, '').replace(/\.git$/i, '')
  // RPO-4: a Bitbucket server is cloned from another path than its pages have
  const scm = /^(.*)\/scm\/[^/]+\/[^/]+$/i.exec(page)
  if (!scm || !bitbucketAddressOfUrl(cloneUrl)) return page
  const [owner, repository] = fullName.split('/') as [string, string]
  return `${scm[1]}/${owner.startsWith('~') ? `users/${owner.slice(1)}` : `projects/${owner}`}/repos/${repository}`
}

/** The address of a request now, or null when it is not one of the renamed repository. */
export function renamedRequestUrl(url: string, { was, now }: RenamedRepository): string | null {
  const request = REQUEST.exec(url)?.[0]
  const repository = prRepoOf(url)
  if (!request || !repository || !URL.canParse(url)) return null
  // A GitLab below a path of its server has that path in front of the project's
  const isIt = same(repository, was.fullName) || (request.startsWith('/-/') && repository.toLowerCase().endsWith(`/${was.fullName.toLowerCase()}`))
  // An organisation of Azure DevOps has two hosts
  if (!isIt || !(same(new URL(url).host, was.host) || isAzurePullRequestUrl(url))) return null
  return pageOf(now) + request
}

/** `text` with every address below the page that the repository had at the address below the page that it has now. */
export function withRenamedPage(text: string, { was, now }: RenamedRepository): string {
  const page = pageOf(now)
  // Azure DevOps and a Bitbucket server have pages of another form, and their jobs are not below them
  if (!page.toLowerCase().endsWith(`/${now.fullName.toLowerCase()}`)) return text
  const before = `${page.slice(0, -now.fullName.length)}${was.fullName}/`
  const at = text.toLowerCase().indexOf(before.toLowerCase())
  return at < 0 ? text : `${text.slice(0, at)}${page}/${text.slice(at + before.length)}`
}

/** The thread with the addresses of its requests as they are now; null when none of them is in the renamed repository. */
export function threadAfterRename(thread: ThreadRecord, renamed: RenamedRepository): ThreadRecord | null {
  let isChanged = false
  const addressOf = (url: string): string => {
    const now = renamedRequestUrl(url, renamed)
    if (now === null) return url
    isChanged = true
    return now
  }
  const pullRequest = (pr: ThreadPr): ThreadPr => {
    const url = addressOf(pr.url)
    return url === pr.url ? pr : { ...pr, url, repo: renamed.now.fullName }
  }
  const next: ThreadRecord = {
    ...thread,
    ...(thread.pr ? { pr: pullRequest(thread.pr) } : {}),
    ...(thread.repos ? { repos: thread.repos.map(r => (r.pr ? { ...r, pr: pullRequest(r.pr) } : r)) } : {}),
    ...(thread.endedPrs ? { endedPrs: thread.endedPrs.map(one => ({ ...one, url: addressOf(one.url) })) } : {}),
    ...(thread.described ? { described: thread.described.map(one => ({ ...one, url: addressOf(one.url) })) } : {}),
  }
  return isChanged ? next : null
}
