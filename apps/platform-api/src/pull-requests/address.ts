/** Which pull request an address names (PRQ-4): the address of its repository at the Git host, and its number. Pure. */

/** GitHub `/pull/7`, GitLab `/-/merge_requests/7`, Azure DevOps `/pullrequest/7`, Bitbucket `/pull-requests/7`; what stands behind (`/files`, `/diffs`) is not looked at. */
const NUMBER = /^(\/.+?)(?:\/pull|\/-\/merge_requests|\/pullrequest|\/pull-requests)\/([1-9]\d{0,9})(?:\/.*)?$/

export interface PullRequestAddress {
  /** How the repository's own page may be written, in small letters. */
  repositories: string[]
  number: number
}

export function pullRequestAt(address: string): PullRequestAddress | null {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const [, path, digits] = NUMBER.exec(url.pathname) ?? []
  const number = Number(digits)
  if (!path || !(number <= 2_147_483_647)) return null
  const repository = `${url.origin}${path}`.toLowerCase()
  // a page of Bitbucket Data Center ends with `/browse`; Azure DevOps leaves the project out where the repository has its name
  const [, before, name] = /^(.*)\/_git\/([^/]+)$/.exec(repository) ?? []
  return { repositories: [repository, `${repository}/browse`, ...(before && name ? [`${before}/${name}/_git/${name}`] : [])], number }
}
