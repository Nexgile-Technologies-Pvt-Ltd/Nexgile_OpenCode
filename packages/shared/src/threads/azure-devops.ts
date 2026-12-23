/**
 * RPO-3.3 (#972): a repository of Azure DevOps by its addresses. The platform names it `organisation/project/repository`,
 * with the names as people see them (spaces, umlauts, an ampersand); its clone URL is
 * `https://dev.azure.com/<organisation>/<project>/_git/<repository>`, percent-encoded, and
 * `https://dev.azure.com/<organisation>/_git/<repository>` where the project has the repository's name. Azure DevOps
 * compares names without regard to upper and lower case. Shared by the runner and the engine; it reads nothing.
 */

/** One name of a path: what no name can hold is a slash, a backslash or a control character. */
export const AZURE_NAME = /^[^/\\\u0000-\u001f\u007f]{1,100}$/

export const isAzureName = (name: string): boolean => AZURE_NAME.test(name) && name !== '.' && name !== '..'

/** Whether this is `organisation/project/repository`. */
export function isAzureFullName(fullName: string): boolean {
  const parts = fullName.split('/')
  return parts.length === 3 && parts.every(isAzureName)
}

export interface AzureAddress {
  organisation: string
  project: string
  repository: string
  /** `organisation/project/repository`. */
  fullName: string
  /** The number of a pull request's page. */
  pullRequest: number | null
}

/**
 * What a decoded path below the host names (`contoso/Order shop/_git/web`, `contoso/_git/web/pullrequest/12`); null for
 * every other page of Azure DevOps.
 */
export function azureAddressOf(path: string): AzureAddress | null {
  const parts = path.replace(/^\/+/, '').replace(/\/+$/, '').split('/')
  const git = parts.findIndex(p => p.toLowerCase() === '_git')
  if ((git !== 1 && git !== 2) || !parts.every(isAzureName)) return null
  const repository = parts[git + 1]
  if (repository === undefined) return null
  const project = git === 1 ? repository : parts[1]!
  const [what, number, ...more] = parts.slice(git + 2)
  if (what !== undefined && (what.toLowerCase() !== 'pullrequest' || !/^[1-9]\d{0,9}$/.test(number ?? '') || more.length > 0)) return null
  return { organisation: parts[0]!, project, repository, fullName: `${parts[0]}/${project}/${repository}`, pullRequest: number === undefined ? null : Number(number) }
}

/** `https://dev.azure.com/<organisation>/<project>/_git/<repository>`, as Azure DevOps writes it. */
export function azureWebUrl(webBase: string, at: { project: string; repository: string }): string {
  return `${webBase}/${encodeURIComponent(at.project)}/_git/${encodeURIComponent(at.repository)}`
}
