/** RPO-3.1 (#970): how Azure DevOps and an organisation in it are called, for whoever connects to one. */
import type { UrlProblem } from '../url-normalise.ts'

export const AZURE_DEVOPS_HOST = 'dev.azure.com'
/** Azure DevOps as Entra knows it (https://learn.microsoft.com/en-us/azure/devops/integrate/get-started/authentication/service-principal-managed-identity). */
export const AZURE_DEVOPS_SCOPE = 'https://app.vssps.visualstudio.com/.default'

/** Letters, digits and hyphens, fewer than 50 (https://learn.microsoft.com/en-us/azure/devops/organizations/settings/naming-restrictions). */
const ORGANISATION = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/i

/**
 * The organisation from what a person gives: its name, its address (also the older `<name>.visualstudio.com`), or an
 * address of something in it, such as a clone URL.
 */
export function organisationOf(text: string): { organisation: string; baseUrl: string } | UrlProblem {
  const problem = { problem: 'is not an Azure DevOps organisation: give its address, such as https://dev.azure.com/contoso' }
  const given = text.trim()
  let organisation: string | undefined
  if (ORGANISATION.test(given)) organisation = given
  else {
    let url: URL
    try {
      url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(given) ? given : `https://${given}`)
    } catch {
      return problem
    }
    if (url.protocol !== 'https:') return { problem: 'must start with https://' }
    // a clone URL names the organisation or a person before the @; a password there would be a credential
    if (url.password) return { problem: 'must not contain a password' }
    if (url.port) return problem
    const host = url.hostname.toLowerCase()
    if (host === AZURE_DEVOPS_HOST) organisation = url.pathname.split('/')[1]
    else if (host.endsWith('.visualstudio.com')) organisation = host.slice(0, -'.visualstudio.com'.length)
  }
  if (!organisation || !ORGANISATION.test(organisation)) return problem
  return { organisation, baseUrl: `https://${AZURE_DEVOPS_HOST}/${organisation}` }
}
