/**
 * PRQ-6: the Git servers of a workspace and their repositories by the addresses that remotes have
 * (docs/security/person-git-tokens.md). The platform names a server with its address (`baseUrl`) and each repository with its clone
 * address, since the host alone names neither: two organisations of Azure DevOps share one, and a GitLab can be below a path.
 *
 * An address that a remote has in another spelling is not rewritten. It finds no access at the server then, and the refusal names
 * the address that does.
 */
import type { RunnerPersonGitServer } from '@nexgile/platform-client/internal'
import { BITBUCKET_CLOUD_HOST } from '@nexgile/shared/threads/bitbucket'
import type { GitHubHost } from '../github/host.ts'
import { hostAndPath } from '../gitlab/router.ts'

/** The SSH port of a Bitbucket Data Center server that nobody changed. */
export const BITBUCKET_SSH_PORT = 7999

/** `provider`: how the server spells its addresses; one of another kind (`generic`) has the usual ones. */
type Server = Pick<RunnerPersonGitServer, 'host' | 'baseUrl'> & { provider: string }
type Repository = RunnerPersonGitServer['repositories'][number]
type GitHub = Pick<GitHubHost, 'webBase' | 'hostname'>

/** The server's address, without a slash at its end. A platform from before `baseUrl` names the host only. */
export const webOf = ({ provider, host, baseUrl }: Server, gitHub: Pick<GitHubHost, 'webBase'>): string => (provider === 'github' ? gitHub.webBase : (baseUrl ?? `https://${host}`)).replace(/\/+$/, '')

/** Its name as people know it, and no other server of the workspace has it: `github.com`, `dev.azure.com/contoso`. */
export const nameOf = ({ host, baseUrl }: Server): string => (baseUrl ? baseUrl.replace(/^https?:\/\//i, '').replace(/\/+$/, '') : host)

/** Every way in which a remote names the repository; the longest one that fits counts for Git, so `shop` does not take `shop-api`'s. */
export function addressesOf(server: Server, { fullName, cloneUrl }: Repository, gitHub: GitHub): string[] {
  const web = webOf(server, gitHub)
  const { host, hostname } = new URL(web)
  const clone = (server.provider === 'github' ? undefined : cloneUrl?.replace(/\/+$/, '')) ?? `${web}/${fullName}.git`
  const both = (name: string) => [`${name.replace(/\.git$/, '')}.git`, name.replace(/\.git$/, '')]
  if (server.provider === 'azure_devops') {
    // its Clone button puts the organisation before the host, and a repository with the name of its project needs no project
    const [organisation = '', project = '', name = ''] = fullName.split('/')
    const short = project.toLowerCase() === name.toLowerCase() ? [`${web}/_git/${clone.slice(clone.lastIndexOf('/') + 1)}`] : []
    return [clone, ...short].flatMap((address) => [address, address.replace(`://${host}/`, `://${encodeURIComponent(organisation)}@${host}/`)])
  }
  if (server.provider === 'bitbucket' && host !== BITBUCKET_CLOUD_HOST) {
    const name = clone.slice(clone.lastIndexOf('/scm/') + '/scm/'.length)
    return [...both(clone), ...both(name).flatMap((n) => [`ssh://git@${hostname}:${BITBUCKET_SSH_PORT}/${n}`, `ssh://git@${hostname}/${n}`, `git@${hostname}:${n}`])]
  }
  return [...both(clone), ...both(fullName).flatMap((n) => [`git@${hostname}:${n}`, `ssh://git@${hostname}/${n}`])]
}

/** What the remotes of a checkout from this server look like, as patterns of Git's `hasconfig:remote.*.url`. */
export function remotesOf(server: Server, gitHub: GitHub): string[] {
  const web = webOf(server, gitHub)
  const { hostname } = new URL(web)
  const [scheme = '', rest = ''] = web.split('://')
  if (server.provider === 'azure_devops') return [`${web}/**`, `${scheme}://*@${rest}/**`]
  const ssh = server.provider === 'bitbucket' && hostname !== BITBUCKET_CLOUD_HOST ? [`ssh://git@${hostname}:${BITBUCKET_SSH_PORT}/**`] : []
  return [`${web}/**`, `git@${hostname}:*/**`, `ssh://git@${hostname}/**`, ...ssh]
}

const keyOf = (address: string): { key: string; isSsh: boolean } | null => {
  const at = hostAndPath(address)
  return at && { key: `${at.host}/${at.path.replace(/\/+$/, '').replace(/\.git$/i, '')}`.toLowerCase(), isSsh: at.ssh }
}

/** The repository that a remote's address names, with its server. */
export function repositoryAt<S extends Server & { repositories: readonly Repository[] }>(servers: readonly S[], address: string, gitHub: GitHub): { server: S; repository: Repository } | null {
  const asked = keyOf(address)
  if (asked === null) return null
  // a server below a path of its host leaves the path out for SSH, where another server may have a repository of that name
  const isIt = (known: string) => {
    const at = keyOf(known)
    return at?.key === asked.key && at.isSsh === asked.isSsh
  }
  for (const server of servers) {
    const repository = server.repositories.find((one) => addressesOf(server, one, gitHub).some(isIt))
    if (repository) return { server, repository }
  }
  return null
}

/** An address as Git's credential protocol names it, with the path in the open. */
export const addressAsked = (protocol: string, host: string, path: string): string => `${protocol}://${host}/${path.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/')}`

/** The server that Git asks an access for. */
export function serverAt<S extends Server>(servers: readonly S[], address: string, gitHub: GitHub): S | null {
  const asked = `${keyOf(address)?.key}/`
  let found: { server: S; length: number } | null = null
  for (const server of servers) {
    const at = keyOf(webOf(server, gitHub))?.key.replace(/\/$/, '')
    if (at !== undefined && asked.startsWith(`${at}/`) && at.length > (found?.length ?? 0)) found = { server, length: at.length }
  }
  return found?.server ?? null
}

/** The repository of an address of the platform, and what it is for; undefined: another address; an empty id: none is named there. */
export function repositoryOfOurs(pushBase: string, address: string): { id: string; for: 'push' | 'read' } | undefined {
  if (!pushBase || !address.startsWith(`${pushBase}/`)) return undefined
  const [, reads, id] = /^(read\/)?([0-9a-f-]{36})\.git(?:\/|$)/.exec(address.slice(pushBase.length + 1)) ?? []
  return { id: id ?? '', for: reads ? 'read' : 'push' }
}
