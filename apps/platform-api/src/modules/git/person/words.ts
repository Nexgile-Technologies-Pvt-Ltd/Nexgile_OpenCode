/**
 * PRQ-6: a no to what is done in the name of a person, in words that Git and an agent show as they are. Each says what to do.
 */
import type { PullRequestHost } from '@nexgile/platform-client'
import type { NoAccess } from './service.ts'

export const HOST_NAMES: Record<PullRequestHost, string> = { github: 'GitHub', gitlab: 'GitLab', azure_devops: 'Azure DevOps', bitbucket: 'Bitbucket' }
export const hostName = (of: { provider: PullRequestHost }): string => HOST_NAMES[of.provider]

export class PersonRefusal extends Error {
  override readonly name = 'PersonRefusal'
  constructor(
    readonly status: 400 | 403 | 413 | 415 | 501,
    message: string,
    /** What the person does about it, when it is theirs to do. */
    readonly needs: NoAccess | null = null,
  ) {
    super(message)
  }
}

/** The page's name is the one that the web app shows. */
export function accountNeeded(needs: NoAccess, of: { provider: PullRequestHost }): PersonRefusal {
  const host = hostName(of)
  const text = {
    not_linked: `Link your ${host} account (Account, Git accounts): this organisation puts commits and pull requests in the name of the person who works.`,
    ended: `Link your ${host} account again (Account, Git accounts): ${host} does not take the access that you allowed any more.`,
    sso: `Link your ${host} account again (Account, Git accounts): your organisation at ${host} wants you to sign in through its own provider first.`,
  }[needs]
  return new PersonRefusal(403, `${text} Nothing was pushed, in nobody's name.`, needs)
}
