/**
 * RPO-3.2: where a commit, a folder, the lines of a file and a pull request are opened on a repository's Git host, whichever it is.
 * Null when the repository's own address is not http(s), and for a host whose pages are not known (a generic server).
 *
 * - GitHub: `…/commit/<sha>`, `…/blob/<sha>/<path>#L3-L9`, `…/pull/12`; who wrote the lines: `…/blame/<sha>/<path>#L3-L9`.
 * - GitLab: the same under `/-/`, `#L3-9`, `…/-/merge_requests/12`.
 * - Azure DevOps: `…/commit/<sha>`, `…/pullrequest/12`, and a file in the query: `?path=/src/a.ts&version=GC<sha>` (`GB` with a
 *   branch). A selection there ends at the first column of the line after it.
 * - Bitbucket Cloud: `…/commits/<sha>`, `…/src/<sha>/<path>#lines-3:9`, `…/pull-requests/12`. Data Center: `…/commits/<sha>`,
 *   `…/browse/<path>?at=<sha>#3-9`, `…/pull-requests/12`.
 * - An import (DBR-1.2, RPO-17): its files in the web app.
 */
import { BITBUCKET_CLOUD_HOST } from '../../modules/git/bitbucket/place.ts'
import { importedFileUrl } from '../code-imports/address.ts'

export interface HostedRepository {
  provider: string | null
  /** The repository's page (`repositories.html_url`, or as `repositoryUrlSql` gives it). */
  htmlUrl: string | null
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/')

function pageOf(repo: HostedRepository): string | null {
  if (!repo.htmlUrl || !URL.canParse(repo.htmlUrl) || !/^https?:$/.test(new URL(repo.htmlUrl).protocol)) return null
  return repo.htmlUrl.replace(/\/+$/, '')
}

export function commitPage(repo: HostedRepository, commit: string): string | null {
  const page = pageOf(repo)
  if (!page) return null
  if (repo.provider === 'gitlab') return `${page}/-/commit/${commit}`
  if (repo.provider === 'bitbucket') return `${page}/commits/${commit}`
  return repo.provider === 'github' || repo.provider === 'azure_devops' ? `${page}/commit/${commit}` : null
}

/** What changed from one commit to another (MCH-4). Bitbucket names the newer one first; Data Center calls them source and target. */
export function comparePage(repo: HostedRepository, from: string, to: string): string | null {
  const page = pageOf(repo)
  if (!page) return null
  switch (repo.provider) {
    case 'github':
      return `${page}/compare/${from}...${to}`
    case 'gitlab':
      return `${page}/-/compare/${from}...${to}`
    case 'azure_devops':
      return `${page}/branchCompare?baseVersion=GC${from}&targetVersion=GC${to}&_a=files`
    case 'bitbucket':
      return new URL(page).hostname === BITBUCKET_CLOUD_HOST ? `${page}/branches/compare/${to}..${from}` : `${page}/compare/commits?sourceBranch=${to}&targetBranch=${from}`
    default:
      return null
  }
}

export interface FileOnHost {
  path: string
  commit: string | null
  /** Without a commit: the branch it is opened on; the default branch when null. */
  branch?: string | null
  from?: number | null
  to?: number | null
}

/** A Markdown file with lines opens as text, or its lines cannot be shown. */
const asText = (file: FileOnHost) => Boolean(file.from) && /\.(?:md|markdown|mdx)$/i.test(file.path)

/** `max`: the longest address that is given. */
export function filePage(repo: HostedRepository, file: FileOnHost, max = 4096): string | null {
  const page = pageOf(repo)
  if (!page) return null
  const from = file.from ?? null
  const to = from !== null && file.to && file.to > from ? file.to : null
  let url: string
  if (repo.provider === 'azure_devops') {
    const version = file.commit ? `&version=GC${file.commit}` : file.branch ? `&version=GB${encodeURIComponent(file.branch)}` : ''
    const lines = from === null ? '' : `&line=${from}&lineEnd=${(to ?? from) + 1}&lineStartColumn=1&lineEndColumn=1&_a=contents`
    url = `${page}?path=/${encodePath(file.path)}${version}${lines}`
  } else if (repo.provider === 'bitbucket') {
    url = bitbucketFile(page, file, from, to)
  } else {
    const gitlab = repo.provider === 'gitlab'
    const lines = from === null ? '' : to === null ? `#L${from}` : `#L${from}-${gitlab ? '' : 'L'}${to}`
    if (repo.provider === 'import') url = importedFileUrl(page, { path: file.path, commit: file.commit, lines })
    else if (gitlab || repo.provider === 'github') url = `${page}/${gitlab ? '-/' : ''}blob/${encodePath(file.commit ?? file.branch ?? 'HEAD')}/${encodePath(file.path)}${asText(file) ? '?plain=1' : ''}${lines}`
    else return null
  }
  return url.length <= max ? url : null
}

/** Lines of a file at a commit with who wrote each of them last, and in which commit; null for a host whose page for it is not known here. */
export function authorsPage(repo: HostedRepository, file: { path: string; commit: string; from: number; to: number }, max = 4096): string | null {
  const page = pageOf(repo)
  if (!page || (repo.provider !== 'github' && repo.provider !== 'gitlab')) return null
  const gitlab = repo.provider === 'gitlab'
  const url = `${page}/${gitlab ? '-/' : ''}blame/${encodeURIComponent(file.commit)}/${encodePath(file.path)}#L${file.from}${file.to > file.from ? `-${gitlab ? '' : 'L'}${file.to}` : ''}`
  return url.length <= max ? url : null
}

/** A folder at a commit, `''` for the whole repository; null for a host whose pages are not known and for an imported database, which has none. */
export function folderPage(repo: HostedRepository, folder: { path: string; commit: string }, max = 4096): string | null {
  const page = pageOf(repo)
  if (!page || repo.provider === 'import') return null
  const at = `${encodeURIComponent(folder.commit)}${folder.path === '' ? '' : `/${encodePath(folder.path)}`}`
  const url = repo.provider === 'github' ? `${page}/tree/${at}` : repo.provider === 'gitlab' ? `${page}/-/tree/${at}` : filePage(repo, folder, max)
  return url !== null && url.length <= max ? url : null
}

/** Of either product, which the address of the repository tells apart. */
function bitbucketFile(page: string, file: FileOnHost, from: number | null, to: number | null): string {
  const path = encodePath(file.path)
  if (new URL(page).hostname.toLowerCase() === BITBUCKET_CLOUD_HOST) {
    const lines = from === null ? '' : `#lines-${from}${to === null ? '' : `:${to}`}`
    // a branch may have a `/` in its name: the page then needs the commit, and the branch beside it
    const at = !file.commit && file.branch?.includes('/') ? `?at=${encodeURIComponent(file.branch)}` : ''
    return `${page}/src/${at ? 'HEAD' : encodeURIComponent(file.commit ?? file.branch ?? 'HEAD')}/${path}${at}${lines}`
  }
  const at = file.commit ?? (file.branch ? `refs/heads/${file.branch}` : null)
  return `${page}/browse/${path}${at ? `?at=${encodeURIComponent(at)}` : ''}${from === null ? '' : `#${from}${to === null ? '' : `-${to}`}`}`
}

export function pullRequestPage(repo: HostedRepository, number: number): string | null {
  const page = pageOf(repo)
  const under = repo.provider === 'github' ? 'pull' : repo.provider === 'gitlab' ? '-/merge_requests' : repo.provider === 'azure_devops' ? 'pullrequest' : repo.provider === 'bitbucket' ? 'pull-requests' : null
  return page && under ? `${page}/${under}/${number}` : null
}

/** `acme/shop#12`, as GitHub and Bitbucket write it; GitLab and Azure DevOps write `!12`. */
export const pullRequestName = (repo: { provider: string | null; fullName: string }, number: number): string => `${repo.fullName}${repo.provider === 'github' || repo.provider === 'bitbucket' ? '#' : '!'}${number}`

const PULL_REQUEST_ADDRESS = /^(https?:\/\/[^\s?#]+?)\/(?:pull|(?:-\/)?merge_requests|pullrequest|pull-requests)\/([1-9]\d{0,8})(?:[/?#].*)?$/i

/** Azure DevOps answers for an organisation under two names, and leaves a project out that is called like its repository. */
function azureRepositoryPage(url: URL): string | null {
  const parts = url.pathname.split('/').filter(Boolean)
  const host = url.hostname.toLowerCase()
  if (host.endsWith('.visualstudio.com')) {
    parts.unshift(host.slice(0, -'.visualstudio.com'.length))
    // an old address may name the collection
    if (parts[1]?.toLowerCase() === 'defaultcollection') parts.splice(1, 1)
  } else if (host !== 'dev.azure.com') return null
  const [organisation, ...rest] = parts
  const at = rest.findIndex((p) => p.toLowerCase() === '_git')
  const name = rest[at + 1]
  if (!organisation || at < 0 || at > 1 || !name || rest.length !== at + 2) return null
  let names: string[]
  try {
    names = [organisation, at === 0 ? name : rest[0]!, name].map(decodeURIComponent)
  } catch {
    return null
  }
  return `https://dev.azure.com/${encodeURIComponent(names[0]!)}/${encodeURIComponent(names[1]!)}/_git/${encodeURIComponent(names[2]!)}`
}

/** The page of the repository and the number that the address of a pull request or merge request names, with anything after the number; null when it is none. */
export function pullRequestAddressOf(url: string): { base: string; number: number } | null {
  const m = PULL_REQUEST_ADDRESS.exec(url.trim())
  if (!m || !URL.canParse(m[1]!)) return null
  return { base: azureRepositoryPage(new URL(m[1]!)) ?? m[1]!.replace(/\/+$/, ''), number: Number(m[2]) }
}
