/**
 * RUN-19: in whose name a checkout of GitLab, Azure DevOps, Bitbucket or a plain Git server commits: the account that its connection signs in as.
 *
 * Only the host knows that account's name and address. While it does not answer, the identity is a guess from what the connection itself says, and `isGuess`
 * tells so: without any, Git refuses each commit there ("Author identity unknown"). The next fetch asks the host again.
 */
import type { RunnerRepository } from '@nexgile/platform-client/internal'
import type { AzureDevOpsClient } from '../azure-devops/client.ts'
import { BITBUCKET_GIT_USERNAME, type BitbucketRest } from '../bitbucket/client.ts'
import { serverPerson } from '../bitbucket/server-client.ts'
import type { GitLabClient } from '../gitlab/client.ts'
import type { GitHostTokens } from '../gitlab/host-tokens.ts'

export interface CommitIdentity {
  name: string
  email: string
  /** The host did not say who the connection is: an identity that the checkout has already is the better one. */
  isGuess?: boolean
}

export interface CommitIdentitySources {
  hostTokens: Pick<GitHostTokens, 'forRepository'>
  gitLab: Pick<GitLabClient, 'currentUser'>
  azureDevOps: Pick<AzureDevOpsClient, 'currentUser'>
  bitbucket: BitbucketRest
}

/** Asks for the identity of a repository; null when its connection gives no access at all. */
export function commitIdentityOf({ hostTokens, gitLab, azureDevOps, bitbucket }: CommitIdentitySources): (repo: RunnerRepository) => Promise<CommitIdentity | null> {
  /** Who a connection signs in as, by API base and token, so a replaced token is asked again. */
  const bots = new Map<string, Promise<CommitIdentity | null>>()

  return async (repo) => {
    const found = await hostTokens.forRepository(new URL(repo.cloneUrl).host.toLowerCase(), repo.fullName, repo.cloneUrl)
    if (!found.ok) return null
    const { entry } = found
    const { apiBase, webBase } = entry
    const hostname = new URL(entry.webUrl).hostname.replace(/^\[|\]$/g, '')
    const nobody: CommitIdentity = { name: 'Nexgile Cloud', email: `${entry.username}@noreply.${hostname}` }
    // the account of an access token of Bitbucket has no name that the token may read; only a person's token on their own server has one
    if (entry.provider === 'generic' || !apiBase || (entry.provider === 'bitbucket' && entry.username === BITBUCKET_GIT_USERNAME)) return nobody

    const ask = async (): Promise<CommitIdentity> => {
      if (entry.provider === 'bitbucket') return (await serverPerson(bitbucket, { product: 'data_center', apiBase, webBase, fullName: repo.fullName }, entry.username)) ?? nobody
      if (entry.provider === 'azure_devops') {
        const user = await azureDevOps.currentUser(webBase)
        return { name: user.name, email: user.email ?? `${user.id}@noreply.${hostname}` }
      }
      // GitLab's bots have no public address; this is the one GitLab gives them (`<username>@noreply.<host>`)
      const user = await gitLab.currentUser(apiBase)
      return { name: user.name, email: user.email ?? `${user.username}@noreply.${hostname}` }
    }
    const key = `${apiBase}\n${entry.token}`
    let bot = bots.get(key)
    if (!bot) {
      // An Entra token is a new one every hour
      if (bots.size >= 100) bots.clear()
      bot = ask().catch(() => null)
      bots.set(key, bot)
      void bot.then((said) => { if (!said) bots.delete(key) })
    }
    return (await bot) ?? { ...nobody, isGuess: true }
  }
}
