/**
 * PRQ-6: a person at Azure DevOps Services, through an application that an Owner or Admin registered in the Microsoft Entra tenant of
 * their organisation (https://learn.microsoft.com/en-us/azure/devops/integrate/get-started/authentication/entra-oauth and
 * https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow, read on 2026-12-31).
 *
 * - An access lives about an hour and its renewal 90 days, from the last use on. Microsoft has no way to end a single renewal: when a
 *   person unlinks, it is deleted here, and they can take the application's right away at https://myapps.microsoft.com.
 * - Its scope is `vso.code_write`: code and pull requests, and nothing else of Azure DevOps. The person's own rights hold beside it.
 * - Azure DevOps counts a commit for the person whose address it has, which is the one they sign in with.
 * - A branch policy (https://learn.microsoft.com/en-us/rest/api/azure/devops/git/policy-configurations/get) holds a push back, unless
 *   the person may pass by policies. Azure DevOps does not say who may, so nothing is pushed in a person's name to a branch with a
 *   policy that blocks.
 */
import { MICROSOFT_LOGIN_HOST } from '../../../knowledge/connections/kinds.ts'
import { AZURE_DESCRIPTION_MAX, AZURE_TITLE_MAX, shortened } from '../../../specs/repo-sync/azure-host-client.ts'
import { AZURE_API_VERSION } from '../azure-devops/api.ts'
import type { FetchRules } from '../gitlab.ts'
import { type AtServer, commitEmail, commitName, HostAway, HostSaidNo, type AsPerson, type PersonWork, type RegisteredHost } from './hosts.ts'
import { askAs, askForAccess, kept, listOf, objectIn, openedOr, part, textOf, type SignInParts } from './oauth.ts'

const NAME = 'Azure DevOps'
const SIGN_IN = 'Microsoft Entra ID'
/** Azure DevOps as Entra knows it. */
const RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798'
export const AZURE_PERSON_SCOPE = `${RESOURCE}/vso.code_write offline_access`
const RENEWS_FOR_SECONDS = 90 * 86_400
const version = `api-version=${AZURE_API_VERSION}`

/** Entra's numbers of a sign-in that the person has to do again, and of an application that is not right. */
const AGAIN = new Set([50076, 50078, 50079, 50173, 53003, 53000, 65001, 70000, 70008, 70043, 700081, 700082, 700084, 500133, 50057, 50132, 50133])
const OURS = new Set([90002, 700016, 700025, 7000215, 7000218, 7000222, 7000112, 500011, 500014, 650052, 50011])

export function azurePeople(parts: SignInParts): RegisteredHost {
  const { baseUrl, app, rules, callback } = parts
  const entra = `https://${MICROSOFT_LOGIN_HOST}/${encodeURIComponent(app.tenant ?? '')}/oauth2/v2.0`
  const ask = async (form: Record<string, string>) =>
    kept(
      await askForAccess(parts, {
        name: SIGN_IN, address: `${entra}/token`, renewsForSeconds: RENEWS_FOR_SECONDS,
        form: { client_id: app.clientId, client_secret: app.secret, scope: AZURE_PERSON_SCOPE, ...form },
        meaning({ error_codes: numbers }) {
          const has = (set: ReadonlySet<number>) => Array.isArray(numbers) && numbers.some((n) => set.has(n))
          if (has(OURS)) return new HostSaidNo('app', 'Microsoft Entra ID does not know this application and its secret.')
          return form.grant_type === 'refresh_token' && has(AGAIN) ? new HostSaidNo('ended', 'Microsoft Entra ID wants the person to sign in again.') : null
        },
      }),
    )
  return {
    provider: 'azure_devops',
    baseUrl,
    clientId: app.clientId,
    // as the application itself, which Entra answers for any that it knows, with an access that may do nothing and is dropped
    async check() {
      await ask({ grant_type: 'client_credentials', scope: `${RESOURCE}/.default` })
    },
    signInUrl: ({ state, challenge }) =>
      `${entra}/authorize?${new URLSearchParams({ client_id: app.clientId, redirect_uri: callback, response_type: 'code', response_mode: 'query', state, scope: AZURE_PERSON_SCOPE, code_challenge: challenge, code_challenge_method: 'S256' })}`,
    access: (code, verifier) => ask({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: callback }),
    renewed: (refresh) => ask({ grant_type: 'refresh_token', refresh_token: refresh }),
    // it ends by itself within the hour, and its renewal is deleted here
    giveBack: async () => {},
    async person(token) {
      const res = await askAs(rules, `${baseUrl}/_apis/connectionData?api-version=7.1-preview.1`, { name: NAME, token })
      if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 203) throw new HostSaidNo('stranger', 'This account is no user of the Azure DevOps organisation.')
      if (res.status !== 200) throw new HostAway(`Azure DevOps did not say whose access it is (${res.status}).`)
      const user = part(objectIn(res).authenticatedUser)
      const id = textOf(user.id, 200)
      const account = textOf(part(part(user.properties).Account).$value)
      const email = commitEmail(account)
      if (!id || !account || !email) throw new HostAway('Azure DevOps did not say whose access it is.')
      return { id, login: account, name: commitName(user.customDisplayName ?? user.providerDisplayName, account), email }
    },
  }
}

/** `<organisation>/<project>/<repository>`; the organisation is in the server's address. */
const placeOf = ({ repository }: { repository: AtServer }) => {
  const [, project = '', name = ''] = repository.fullName.split('/')
  return { project: `${repository.baseUrl}/${encodeURIComponent(project)}`, name: encodeURIComponent(name) }
}
/** A repository's own part of the API. */
export function azureRepositoryApi(as: { repository: AtServer }): string {
  const { project, name } = placeOf(as)
  return `${project}/_apis/git/repositories/${name}`
}

export function azureWork(rules: FetchRules): PersonWork {
  const externalIdOf = async (as: AsPerson): Promise<string> => {
    const { project, name } = placeOf(as)
    const res = await askAs(rules, `${project}/_apis/git/repositories/${name}?${version}`, { name: NAME, token: as.token, signal: as.signal })
    const id = res.status === 200 ? textOf(objectIn(res).id, 100) : null
    if (!id) throw new HostAway(`Azure DevOps did not say which repository it is (${res.status}).`)
    return id
  }
  return {
    async guard(as, { branches }) {
      if (branches.length === 0) return null
      const { project } = placeOf(as)
      const id = await externalIdOf(as)
      const held = await Promise.all(
        branches.map(async (branch) => {
          const query = new URLSearchParams({ repositoryId: id, refName: `refs/heads/${branch}`, $top: '100' })
          const res = await askAs(rules, `${project}/_apis/git/policy/configurations?${query}&${version}`, { name: NAME, token: as.token, signal: as.signal })
          const { value } = objectIn(res)
          if (res.status !== 200 || !Array.isArray(value)) throw new HostAway(`Azure DevOps did not say which policies the branch has (${res.status}).`)
          return listOf(value).some((policy) => policy.isEnabled !== false && policy.isBlocking !== false && policy.isDeleted !== true) ? branch : null
        }),
      )
      const branch = held.find((b) => b !== null)
      return branch === undefined || branch === null ? null : `The branch ${branch} has policies at Azure DevOps, which some people can pass by and an agent does not. Nothing was pushed to it. Push to another branch and open a pull request.`
    },
    async openPull(as, { title, body, head, base, draft }) {
      const { project, name } = placeOf(as)
      const res = await askAs(rules, `${project}/_apis/git/repositories/${name}/pullrequests?${version}`, {
        name: NAME, token: as.token, signal: as.signal, method: 'POST',
        json: {
          sourceRefName: `refs/heads/${head}`, targetRefName: `refs/heads/${base}`, title: title.slice(0, AZURE_TITLE_MAX), isDraft: draft,
          description: shortened(body, AZURE_DESCRIPTION_MAX, '_This text is cut: Azure DevOps takes 4,000 characters here._'),
        },
      })
      const made = openedOr(res, NAME, ({ message }) => textOf(message, 2_000)?.slice(0, 1_000) ?? null)
      if (typeof made.pullRequestId !== 'number') throw new HostAway('Azure DevOps did not say which pull request it opened.')
      const page = `${project}/_git/${name}/pullrequest/${made.pullRequestId}`
      return { number: made.pullRequestId, url: page, nodeId: null, draft: made.isDraft === true, author: textOf(part(made.createdBy).uniqueName, 255) ?? as.login }
    },
  }
}
