/**
 * RPO-4 (#973): what a Bitbucket connection leads to, read from the address a person gives: the one they have in the
 * browser, or the one a repository is cloned from. The two products have different addresses:
 *
 * - Bitbucket Cloud, `https://bitbucket.org/<workspace>`: a workspace, one of its projects (`/workspace/projects/<KEY>`) or
 *   one repository (`/<repository>`).
 * - Bitbucket Data Center, on a server of the customer's own and perhaps below a path of it: the whole server, a project
 *   (`/projects/<KEY>`, a person's own as `/users/<name>`) or one repository (`/projects/<KEY>/repos/<name>`,
 *   `/scm/<key>/<name>.git`).
 *
 * The address says how much is connected; the token says how much of that can be read. So a token for a workspace can be
 * used for a single repository, and one for a single repository needs that repository's address, because it cannot list
 * the workspace.
 *
 * A connection keeps the place in `base_url` (Cloud: with the workspace), `account_login` and `account_type`.
 */
import { normaliseBaseUrl, type UrlProblem } from '../url-normalise.ts'

export const BITBUCKET_CLOUD_HOST = 'bitbucket.org'
export type BitbucketProduct = 'cloud' | 'data_center'

export interface BitbucketPlace {
  product: BitbucketProduct
  /** `https://bitbucket.org/<workspace>`, or the server's address. */
  baseUrl: string
  host: string
  kind: 'workspace' | 'server' | 'project' | 'repository'
  /** Cloud: the workspace. */
  workspace: string | null
  /** The project's key: of a project, and at Data Center of a repository too. */
  project: string | null
  repository: string | null
}

/** Letters, digits, `_`, `-` and `.`, as Bitbucket makes them of a name; `~name` is a person's own project at Data Center. */
const SLUG = /^[a-z0-9_.-]{1,128}$/i
const PROJECT_KEY = /^(?:~[a-z0-9_.@-]{1,127}|[a-z][a-z0-9_]{0,127})$/i
const isSlug = (name: string | undefined): name is string => name !== undefined && SLUG.test(name) && name !== '.' && name !== '..'

/** The first folders of Bitbucket Cloud's own pages, which are no workspaces. */
const NO_WORKSPACES = new Set(['account', 'dashboard', 'product', 'repo', 'site', 'support', 'workspaces', 'socialauth', 'signin'])

const CLOUD_PROBLEM = 'is not a workspace or a repository of Bitbucket Cloud: give its address, such as https://bitbucket.org/contoso or https://bitbucket.org/contoso/shop'

function cloudPlace(path: string): BitbucketPlace | UrlProblem {
  const [workspace, second, third, key] = path.split('/').filter(Boolean)
  if (!isSlug(workspace) || NO_WORKSPACES.has(workspace.toLowerCase())) return { problem: CLOUD_PROBLEM }
  const at = { product: 'cloud', baseUrl: `https://${BITBUCKET_CLOUD_HOST}/${workspace}`, host: BITBUCKET_CLOUD_HOST, workspace } as const
  if (second === undefined) return { ...at, kind: 'workspace', project: null, repository: null }
  // the pages of the workspace itself: `/<workspace>/workspace/projects/<KEY>`, `/<workspace>/workspace/repositories`
  if (second === 'workspace') {
    if (third !== 'projects' || key === undefined) return { ...at, kind: 'workspace', project: null, repository: null }
    return PROJECT_KEY.test(key) ? { ...at, kind: 'project', project: key.toUpperCase(), repository: null } : { problem: CLOUD_PROBLEM }
  }
  const repository = second.replace(/\.git$/i, '')
  return isSlug(repository) ? { ...at, kind: 'repository', project: null, repository } : { problem: CLOUD_PROBLEM }
}

/** The pages of a server that are below its address. */
const SERVER_PAGE = /\/(?:projects|users|scm|dashboard|login|admin|plugins|account|profile|rest)(?:\/.*)?$/i

function serverPlace(url: URL): BitbucketPlace | UrlProblem {
  const page = SERVER_PAGE.exec(url.pathname)?.[0] ?? ''
  const base = normaliseBaseUrl(`${url.origin}${url.pathname.slice(0, url.pathname.length - page.length)}`)
  if ('problem' in base) return base
  const at = { product: 'data_center', baseUrl: base.baseUrl, host: base.host, workspace: null } as const
  const [root, first, second, third] = page.split('/').filter(Boolean)
  const kind = root?.toLowerCase()
  if ((kind !== 'projects' && kind !== 'users' && kind !== 'scm') || first === undefined) return { ...at, kind: 'server', project: null, repository: null }
  let key: string
  try {
    key = decodeURIComponent(first)
  } catch {
    return { problem: 'does not name a project of Bitbucket' }
  }
  if (kind === 'users') key = `~${key}`
  if (!PROJECT_KEY.test(key)) return { problem: 'does not name a project of Bitbucket' }
  // the key of a clone address is in small letters; a person's own project keeps them
  const project = key.startsWith('~') ? key : key.toUpperCase()
  const name = kind === 'scm' ? second?.replace(/\.git$/i, '') : second?.toLowerCase() === 'repos' ? third : undefined
  if (name === undefined) return { ...at, kind: 'project', project, repository: null }
  return isSlug(name) ? { ...at, kind: 'repository', project, repository: name } : { problem: 'does not name a repository of Bitbucket' }
}

/** The place at the address `text`, or what is wrong with it. */
export function bitbucketPlaceOf(text: string): BitbucketPlace | UrlProblem {
  const given = text.trim()
  if (given.length === 0 || given.length > 2048 || /[\s\u0000-\u001f\u007f]/.test(given)) return { problem: 'is not the address of a workspace, a project or a repository' }
  // `git@bitbucket.org:contoso/shop.git`, which the page of a repository offers to copy
  const ssh = /^(?:ssh:\/\/)?git@(?:ssh\.)?bitbucket\.org[:/](.+)$/i.exec(given)
  if (ssh) return cloudPlace(ssh[1]!)
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(given) ? given : `https://${given}`)
  } catch {
    return { problem: 'is not the address of a workspace, a project or a repository' }
  }
  if (url.protocol !== 'https:') return { problem: 'must start with https://' }
  // a clone address can name a person before the @; a password there would be a credential
  if (url.password) return { problem: 'must not contain a password' }
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  if (host === BITBUCKET_CLOUD_HOST) return url.port ? { problem: CLOUD_PROBLEM } : cloudPlace(url.pathname)
  if (host.endsWith(`.${BITBUCKET_CLOUD_HOST}`)) return { problem: CLOUD_PROBLEM }
  if (!host.includes('.') && !/^https?:\/\//i.test(given)) return { problem: 'must be the whole address, such as https://bitbucket.org/contoso' }
  url.username = ''
  return serverPlace(url)
}

/** What a connection keeps of the place beside `base_url`. */
export function storedPlace(place: BitbucketPlace): { accountLogin: string; accountType: BitbucketPlace['kind'] } {
  const { kind, workspace, project, repository, host } = place
  const parts = kind === 'repository' ? [workspace ?? project, repository] : kind === 'project' ? [workspace, project] : [workspace ?? host]
  return { accountLogin: parts.filter((p) => p !== null).join('/'), accountType: kind }
}

/** The place of a connection as it is kept; throws for one that no version of this file wrote. */
export function placeOfConnection(c: { baseUrl: string; host: string; accountLogin: string; accountType: string }): BitbucketPlace {
  const cloud = c.host === BITBUCKET_CLOUD_HOST
  const at = { product: cloud ? 'cloud' : 'data_center', baseUrl: c.baseUrl, host: c.host } as const
  const [first, second] = c.accountLogin.split('/')
  const workspace = cloud ? first! : null
  if (c.accountType === 'repository' && second) return { ...at, kind: 'repository', workspace, project: cloud ? null : first!, repository: second }
  if (c.accountType === 'project' && (!cloud || second)) return { ...at, kind: 'project', workspace, project: cloud ? second! : first!, repository: null }
  if (c.accountType === (cloud ? 'workspace' : 'server')) return { ...at, kind: cloud ? 'workspace' : 'server', workspace, project: null, repository: null }
  throw new Error('git connections: not a place of Bitbucket')
}

export const productOf = (host: string): BitbucketProduct => (host === BITBUCKET_CLOUD_HOST ? 'cloud' : 'data_center')

/** The page where the access tokens of the place are made and revoked, by its administrators; of a server, the server itself. */
export function tokensPageOf({ baseUrl, kind, project, repository }: BitbucketPlace): string {
  if (new URL(baseUrl).host !== BITBUCKET_CLOUD_HOST) return baseUrl
  if (kind === 'repository') return `${baseUrl}/${repository}/admin/access-tokens`
  return kind === 'project' ? `${baseUrl}/workspace/projects/${project}/settings/access-tokens` : `${baseUrl}/workspace/settings/access-tokens`
}
