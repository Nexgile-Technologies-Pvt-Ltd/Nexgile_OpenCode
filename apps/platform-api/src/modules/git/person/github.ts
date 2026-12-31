/**
 * PRQ-6: a person at GitHub, through the GitHub App's own user authorization
 * (https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app,
 * .../refreshing-user-access-tokens and https://docs.github.com/en/rest/apps/oauth-applications, read on 2026-12-30).
 *
 * - An access lives 8 hours and its renewal 6 months; renewing ends both old ones. `scope=offline_access` asks for one that ends
 *   also where the App was set up without.
 * - It reaches what the App AND the person reach, so the smaller of both rights counts at GitHub already.
 * - The address of the commits is the public one of the profile, or the one that GitHub makes for people who keep theirs private:
 *   `<number>+<login>@users.noreply.<server>`. GitHub counts both for them.
 */
import type { GitServices } from '../index.ts'
import { GitHubAuthError, GitHubNotFoundError, isGitHubUnavailable } from '../github/client.ts'
import { commitEmail, commitName, HostAway, HostSaidNo, inSeconds, type HostAccess, type PersonHost } from './hosts.ts'

interface TokenAnswer {
  access_token?: unknown
  expires_in?: unknown
  refresh_token?: unknown
  refresh_token_expires_in?: unknown
  error?: unknown
}

/** `users.noreply.github.com`, and below a server of one's own `users.noreply.<its host>`. */
export const noReplyAddress = (webUrl: string, id: string | number, login: string): string => `${id}+${login}@users.noreply.${new URL(webUrl).hostname}`

export function gitHubPeople(git: GitServices): PersonHost {
  const { app } = git.requireApp()
  const asApp = { kind: 'app' as const, clientId: app.clientId, clientSecret: app.clientSecret }

  const tokenOf = async (params: Record<string, string>): Promise<HostAccess> => {
    let answer: TokenAnswer
    try {
      answer = (
        await git.client.request<TokenAnswer>({
          endpoint: 'oauth.access_token',
          method: 'POST',
          base: 'web',
          path: '/login/oauth/access_token',
          auth: { kind: 'none' },
          json: { client_id: app.clientId, client_secret: app.clientSecret, ...params },
        })
      ).data
    } catch (err) {
      if (isGitHubUnavailable(err)) throw new HostAway('GitHub did not answer the request for an access.')
      throw err
    }
    const now = git.now()
    if (typeof answer?.access_token === 'string' && answer.access_token) {
      return {
        token: answer.access_token,
        expiresAt: inSeconds(answer.expires_in, now),
        refresh: typeof answer.refresh_token === 'string' && answer.refresh_token ? answer.refresh_token : null,
        refreshExpiresAt: inSeconds(answer.refresh_token_expires_in, now),
      }
    }
    // GitHub says no with status 200
    const error = typeof answer?.error === 'string' ? answer.error.slice(0, 64) : 'no_token'
    if (error === 'bad_verification_code') throw new HostSaidNo('code', 'GitHub refused the code (expired or used).')
    if (error === 'bad_refresh_token') throw new HostSaidNo('ended', 'GitHub does not renew the access any more.')
    if (error === 'incorrect_client_credentials' || error === 'unauthorized_client') throw new HostSaidNo('app', 'GitHub does not know this App and its secret.')
    throw new HostAway(`GitHub gave no access (${error}).`)
  }

  return {
    provider: 'github',
    baseUrl: git.github.webUrl.replace(/\/+$/, ''),
    clientId: app.clientId,
    signInUrl({ state, challenge }) {
      const url = new URL('/login/oauth/authorize', git.github.webUrl)
      url.search = new URLSearchParams({ client_id: app.clientId, state, allow_signup: 'false', scope: 'offline_access', code_challenge: challenge, code_challenge_method: 'S256' }).toString()
      return url.toString()
    },
    access: (code, verifier) => tokenOf({ code, code_verifier: verifier }),
    renewed: (refresh) => tokenOf({ grant_type: 'refresh_token', refresh_token: refresh }),
    async giveBack(access) {
      try {
        await git.client.request({ endpoint: 'applications.token.delete', method: 'DELETE', path: `/applications/${encodeURIComponent(app.clientId)}/token`, auth: asApp, json: { access_token: access.token } })
      } catch (err) {
        // it ended already
        if (err instanceof GitHubNotFoundError) return
        if (isGitHubUnavailable(err) || err instanceof GitHubAuthError) throw new HostAway('GitHub did not take the access back.')
        throw err
      }
    },
    async person(token) {
      let user: { id?: unknown; login?: unknown; name?: unknown; email?: unknown }
      try {
        user = (await git.client.request<typeof user>({ endpoint: 'user.get', path: '/user', auth: { kind: 'token', token } })).data
      } catch (err) {
        if (err instanceof GitHubAuthError || isGitHubUnavailable(err)) throw new HostAway('GitHub did not say whose access it is.')
        throw err
      }
      const { id, login } = user ?? {}
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || typeof login !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(login)) throw new HostAway('GitHub did not say whose access it is.')
      return { id: String(id), login, name: commitName(user.name, login), email: commitEmail(user.email) ?? noReplyAddress(git.github.webUrl, id, login) }
    },
  }
}
