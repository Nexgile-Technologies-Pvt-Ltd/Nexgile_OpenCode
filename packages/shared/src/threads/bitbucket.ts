/**
 * RPO-4 (#973): a repository of Bitbucket by its addresses. The platform names it as Bitbucket does, in two parts:
 *
 * - Bitbucket Cloud: `workspace/repository`, at `https://bitbucket.org/<workspace>/<repository>` and cloned from the same
 *   address with `.git`.
 * - Bitbucket Data Center, on a server of the customer's own and perhaps below a path of it: `PROJECT/repository`, or
 *   `~name/repository` for a person's own, at `<server>/projects/<PROJECT>/repos/<repository>` (`/users/<name>/repos/…`)
 *   and cloned from `<server>/scm/<project>/<repository>.git`.
 *
 * Bitbucket compares these names without regard to upper and lower case. Shared by the runner and the engine; it reads
 * nothing.
 */

export const BITBUCKET_CLOUD_HOST = 'bitbucket.org'

/** What Bitbucket makes of a name: letters, digits, `_`, `-` and `.`; a project's key may start with `~`. */
const REPOSITORY = /^[A-Za-z0-9_.-]{1,128}$/
const OWNER = /^~?[A-Za-z0-9_.@-]{1,128}$/
const isName = (rule: RegExp, name: string | undefined): name is string => name !== undefined && rule.test(name) && name !== '.' && name !== '..'

/** Whether this is `workspace/repository`, `PROJECT/repository` or `~name/repository`. */
export function isBitbucketFullName(fullName: string): boolean {
  const [owner, repository, ...more] = fullName.split('/')
  return more.length === 0 && isName(OWNER, owner) && isName(REPOSITORY, repository)
}

export interface BitbucketAddress {
  /** `workspace/repository`, `PROJECT/repository` or `~name/repository`. */
  fullName: string
  /** Data Center: the path the server is below, without slashes at its ends (`''` at the root and for Cloud). */
  pathPrefix: string
  /** The number of a pull request's page. */
  pullRequest: number | null
}

const NUMBER = /^[1-9]\d{0,9}$/

function addressOf(pathPrefix: readonly string[], owner: string | undefined, repository: string | undefined, rest: readonly string[]): BitbucketAddress | null {
  if (owner === undefined || repository === undefined) return null
  const fullName = `${owner}/${repository}`
  if (!isBitbucketFullName(fullName) || !pathPrefix.every(p => isName(REPOSITORY, p))) return null
  const [what, number] = rest
  if (what !== undefined && (what !== 'pull-requests' || !NUMBER.test(number ?? ''))) return null
  return { fullName, pathPrefix: pathPrefix.join('/'), pullRequest: what === undefined ? null : Number(number) }
}

/**
 * What a decoded path below `host` names: a repository or one of its pull requests, with what follows the number left
 * out; null for every other page. At any other host than `bitbucket.org` only an address in the form of Data Center does.
 */
export function bitbucketAddressOf(host: string, path: string): BitbucketAddress | null {
  const parts = path.replace(/^\/+/, '').replace(/\/+$/, '').split('/')
  const withoutGit = (name: string | undefined) => name?.replace(/\.git$/i, '')
  if (host.toLowerCase() === BITBUCKET_CLOUD_HOST) return addressOf([], parts[0], parts.length === 2 ? withoutGit(parts[1]) : parts[1], parts.slice(2))
  // the last of them: a server's own path may hold the same word
  const repos = parts.lastIndexOf('repos')
  const root = parts[repos - 2]
  if (repos >= 2 && (root === 'projects' || root === 'users')) return addressOf(parts.slice(0, repos - 2), `${root === 'users' ? '~' : ''}${parts[repos - 1]}`, parts[repos + 1], parts.slice(repos + 2))
  const scm = parts.length - 3
  return parts[scm] === 'scm' ? addressOf(parts.slice(0, scm), parts[scm + 1], withoutGit(parts[scm + 2]), []) : null
}

/** The same of a whole web address; null for one that is not `http` or `https`. */
export function bitbucketAddressOfUrl(address: string): BitbucketAddress | null {
  if (!URL.canParse(address)) return null
  const url = new URL(address)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  try {
    return bitbucketAddressOf(url.host, decodeURIComponent(url.pathname))
  } catch {
    return null
  }
}
