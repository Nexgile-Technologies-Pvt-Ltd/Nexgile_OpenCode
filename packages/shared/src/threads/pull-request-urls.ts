/** Whose request an address is. Apart from the rest of a thread's pull requests, for a page that shows only a link (#2286). */

/** RUN-19: a GitLab merge request's address: `https://<host>[/<sub-path>]/<group>[/<subgroup>…]/<project>/-/merge_requests/<iid>`. */
export const MERGE_REQUEST_URL = /^https?:\/\/[^/\s]+((?:\/[^/\s]+)+?)\/-\/merge_requests\/(\d+)(?:[/?#]\S*)?$/

/** RUN-19: whether a request's address is a GitLab merge request's (its card says `!<iid>`). */
export function isMergeRequestUrl(url: string): boolean {
  return MERGE_REQUEST_URL.test(url)
}

/** RPO-3.2: a pull request's address on Azure DevOps, whose repository page has `_git` before its name; the project is left out when both have one name. */
const AZURE_PULL_REQUEST_URL = /^https?:\/\/(?:dev\.azure\.com\/[^/\s]+|[^/\s]+\.visualstudio\.com(?:\/DefaultCollection)?)(?:\/[^/\s]+)?\/_git\/[^/\s]+\/pullrequest\/\d+(?:[/?#]\S*)?$/i

/** RPO-3.2: whether a request's address is an Azure DevOps pull request's (written `!<number>` there: `#12` is a work item). */
export function isAzurePullRequestUrl(url: string): boolean {
  return AZURE_PULL_REQUEST_URL.test(url)
}
