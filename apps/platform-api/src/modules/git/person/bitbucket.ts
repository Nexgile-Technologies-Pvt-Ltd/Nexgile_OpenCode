/**
 * PRQ-6: a person at Bitbucket, through an application that an Owner or Admin registered there: an OAuth consumer of a workspace of
 * Bitbucket Cloud (https://support.atlassian.com/bitbucket-cloud/docs/use-oauth-on-bitbucket-cloud/), or an incoming application link
 * of a Bitbucket Data Center server (https://confluence.atlassian.com/bitbucketserver0811/bitbucket-oauth-2-0-provider-api-1252006018.html,
 * both read on 2026-12-31).
 *
 * - An access lives 2 hours; renewing ends both old ones, and a renewal that nobody uses for three months ends. Neither product has an
 *   address that takes an access back: when a person unlinks, it is deleted here and ends there by itself.
 * - What it may do is set at the application: at Cloud `pullrequest:write` (with it `repository:write`), `account` and `email`, at Data
 *   Center "Repositories: Write". An application with less is refused when somebody signs in.
 * - Cloud has no PKCE. The code that comes back is of use only with the application's secret, which never leaves this service.
 * - Which branches take a push from whom is told to administrators only, by both products. So nothing is pushed in a person's name to
 *   the main branch, to the branches of the branching model for development and production, or to a release branch: these are the ones
 *   that a repository restricts, and a person can be one of those whom the restriction leaves out.
 */
import { BITBUCKET_DESCRIPTION_MAX, BITBUCKET_TITLE_MAX, shortened } from '../../../specs/repo-sync/bitbucket-host-client.ts'
import { BITBUCKET_API_HOST } from '../bitbucket/api.ts'
import { CLOUD_SCOPES } from '../bitbucket/cloud.ts'
import { BITBUCKET_CLOUD_HOST } from '../bitbucket/place.ts'
import type { FetchRules } from '../gitlab.ts'
import { type AtServer, commitEmail, commitName, HostAway, HostSaidNo, type AsPerson, type HostPerson, type PersonWork, type RegisteredHost } from './hosts.ts'
import { askAs, askForAccess, kept, knowsUs, listOf, objectIn, openedOr, part, readPerson, textOf, type SignInParts } from './oauth.ts'

const NAME = 'Bitbucket'
const RENEWS_FOR_SECONDS = 90 * 86_400
const CLOUD_API = `https://${BITBUCKET_API_HOST}/2.0`

export const isCloud = (baseUrl: string): boolean => new URL(baseUrl).host === BITBUCKET_CLOUD_HOST

// ── signing in ───────────────────────────────────────────────────────────────

export const bitbucketPeople = (parts: SignInParts): RegisteredHost => (isCloud(parts.baseUrl) ? cloudPeople(parts) : serverPeople(parts))

function cloudPeople(parts: SignInParts): RegisteredHost {
  const { baseUrl, app, rules, callback } = parts
  const site = `https://${BITBUCKET_CLOUD_HOST}/site/oauth2`
  const ask = async (form: Record<string, string>) => {
    const given = await askForAccess(parts, { name: NAME, address: `${site}/access_token`, form, basic: app, renewsForSeconds: RENEWS_FOR_SECONDS })
    const scopes = (textOf(given.answer.scopes, 4_000) ?? textOf(given.answer.scope, 4_000))?.split(/[\s,]+/)
    if (scopes && !scopes.includes(CLOUD_SCOPES.writeRequests)) throw new HostSaidNo('app', `The OAuth consumer at Bitbucket lacks the permission ${CLOUD_SCOPES.writeRequests}.`)
    return kept(given)
  }
  return {
    provider: 'bitbucket',
    baseUrl,
    clientId: app.clientId,
    check: () => knowsUs((code) => ask({ grant_type: 'authorization_code', code, redirect_uri: callback })),
    signInUrl: ({ state }) => `${site}/authorize?${new URLSearchParams({ client_id: app.clientId, response_type: 'code', state, redirect_uri: callback })}`,
    access: (code) => ask({ grant_type: 'authorization_code', code, redirect_uri: callback }),
    renewed: (refresh) => ask({ grant_type: 'refresh_token', refresh_token: refresh }),
    giveBack: async () => {},
    async person(token) {
      const [user, emails] = await Promise.all([
        readPerson(rules, `${CLOUD_API}/user`, NAME, token),
        askAs(rules, `${CLOUD_API}/user/emails?pagelen=100`, { name: NAME, token }),
      ])
      const id = textOf(user.uuid, 200)
      const login = textOf(user.nickname, 255) ?? textOf(user.display_name, 255)
      if (!id || !login) throw new HostAway('Bitbucket did not say whose access it is.')
      // Bitbucket counts a commit for whoever confirmed its address
      const confirmed = emails.status === 200 ? listOf(objectIn(emails).values).filter((e) => e.is_confirmed === true) : []
      const email = commitEmail((confirmed.find((e) => e.is_primary === true) ?? confirmed[0])?.email)
      if (!email) throw new HostSaidNo(emails.status === 403 ? 'app' : 'stranger', 'Bitbucket names no confirmed address of this account.')
      return { id, login, name: commitName(user.display_name, login), email }
    },
  }
}

function serverPeople(parts: SignInParts): RegisteredHost {
  const { baseUrl, app, rules, callback } = parts
  const oauth = `${baseUrl}/rest/oauth2/latest`
  const ours = { client_id: app.clientId, client_secret: app.secret, redirect_uri: callback }
  const ask = async (form: Record<string, string>) => kept(await askForAccess(parts, { name: NAME, address: `${oauth}/token`, form: { ...ours, ...form }, renewsForSeconds: RENEWS_FOR_SECONDS }))
  return {
    provider: 'bitbucket',
    baseUrl,
    clientId: app.clientId,
    check: () => knowsUs((code) => ask({ grant_type: 'authorization_code', code, code_verifier: 'x'.repeat(43) })),
    signInUrl: ({ state, challenge }) =>
      `${oauth}/authorize?${new URLSearchParams({ client_id: app.clientId, redirect_uri: callback, response_type: 'code', state, scope: 'REPO_WRITE', code_challenge: challenge, code_challenge_method: 'S256' })}`,
    access: (code, verifier) => ask({ grant_type: 'authorization_code', code, code_verifier: verifier }),
    renewed: (refresh) => ask({ grant_type: 'refresh_token', refresh_token: refresh }),
    giveBack: async () => {},
    person: (token) => serverPerson(rules, baseUrl, token),
  }
}

/** Every answer of a server names the account that asked; the list of users has the rest. */
async function serverPerson(rules: FetchRules, baseUrl: string, token: string): Promise<HostPerson> {
  const first = await askAs(rules, `${baseUrl}/rest/api/latest/repos?limit=1`, { name: NAME, token })
  const named = first.headers.get('x-ausername')
  if (first.status !== 200 || !named) throw new HostAway(`Bitbucket did not say whose access it is (${first.status}).`)
  let login = named
  try {
    login = decodeURIComponent(named)
  } catch {
    // as it came
  }
  const found = await readPerson(rules, `${baseUrl}/rest/api/latest/users?${new URLSearchParams({ filter: login, limit: '100' })}`, NAME, token)
  const user = listOf(found.values).find((u) => u.name === login)
  const email = commitEmail(user?.emailAddress)
  if (!user || typeof user.id !== 'number' || !email) throw new HostSaidNo('stranger', 'Bitbucket names no address of this account.')
  return { id: String(user.id), login, name: commitName(user.displayName, login), email }
}

/** The name of a person in the addresses of a server's API, which is not always their login (`slug`). */
export async function bitbucketServerSlug(rules: FetchRules, baseUrl: string, token: string, login: string): Promise<string> {
  const found = await readPerson(rules, `${baseUrl}/rest/api/latest/users?${new URLSearchParams({ filter: login, limit: '100' })}`, NAME, token)
  return textOf(listOf(found.values).find((u) => u.name === login)?.slug) ?? login.toLowerCase()
}

// ── what is done as the person ───────────────────────────────────────────────

/** A repository's own part of the API. */
export function bitbucketRepositoryApi({ repository }: { repository: AtServer }): string {
  const [owner = '', name = ''] = repository.fullName.split('/').map(encodeURIComponent)
  return isCloud(repository.baseUrl) ? `${CLOUD_API}/repositories/${owner}/${name}` : `${repository.baseUrl}/rest/api/latest/projects/${owner}/repos/${name}`
}

export function bitbucketWork(rules: FetchRules): PersonWork {
  const read = async (as: AsPerson, address: string): Promise<Record<string, unknown> | null> => {
    const res = await askAs(rules, address, { name: NAME, token: as.token, signal: as.signal })
    if (res.status === 200) return objectIn(res)
    // an empty repository has no main branch, and not every one has a model
    if (res.status === 404 || res.status === 204) return null
    throw new HostAway(`Bitbucket did not say which branches the repository has (${res.status}).`)
  }
  /** The branches that a repository usually restricts, and how the names of its release branches begin. */
  async function restricted(as: AsPerson): Promise<{ names: Set<string>; release: string[] }> {
    const api = bitbucketRepositoryApi(as)
    const cloud = isCloud(as.repository.baseUrl)
    const [main, model] = await Promise.all(
      cloud ? [read(as, `${api}?fields=mainbranch.name`), read(as, `${api}/effective-branching-model`)] : [read(as, `${api}/default-branch`), read(as, `${api.replace('/rest/api/', '/rest/branch-utils/')}/branchmodel`)],
    )
    const nameOf = (branch: unknown) => {
      const { name, displayId, branch: inner } = part(branch)
      return textOf(name, 1_000) ?? textOf(displayId, 1_000) ?? textOf(part(inner).name, 1_000)
    }
    const names = [cloud ? nameOf(main?.mainbranch) : nameOf(main), nameOf(model?.development), nameOf(model?.production), as.repository.defaultBranch]
    const types = listOf(cloud ? model?.branch_types : model?.types)
    return {
      names: new Set(names.filter((n): n is string => n !== null)),
      release: types.filter((t) => String(cloud ? t.kind : t.id).toLowerCase() === 'release').flatMap((t) => (typeof t.prefix === 'string' && t.prefix ? [t.prefix] : [])),
    }
  }
  return {
    async guard(as, { branches }) {
      if (branches.length === 0) return null
      const { names, release } = await restricted(as)
      const held = branches.find((branch) => names.has(branch) || release.some((prefix) => branch.startsWith(prefix)))
      return held === undefined ? null : `${held} is a main or release branch at Bitbucket, so nothing is pushed to it in a person's name. Push to another branch and open a pull request.`
    },
    async openPull(as, { title, body, head, base, draft }) {
      const cloud = isCloud(as.repository.baseUrl)
      const text = { title: title.slice(0, BITBUCKET_TITLE_MAX), description: shortened(body, BITBUCKET_DESCRIPTION_MAX), ...(draft ? { draft: true } : {}) }
      const res = await askAs(rules, `${bitbucketRepositoryApi(as)}/${cloud ? 'pullrequests' : 'pull-requests'}`, {
        name: NAME, token: as.token, signal: as.signal, method: 'POST',
        json: cloud ? { ...text, source: { branch: { name: head } }, destination: { branch: { name: base } } } : { ...text, fromRef: { id: `refs/heads/${head}` }, toRef: { id: `refs/heads/${base}` } },
      })
      const made = openedOr(res, NAME, ({ error, errors }) => textOf(part(error).message, 2_000) ?? textOf(listOf(errors)[0]?.message, 2_000))
      const links = part(made.links)
      const url = textOf(cloud ? part(links.html).href : listOf(links.self)[0]?.href, 2_048)
      if (typeof made.id !== 'number' || !url) throw new HostAway('Bitbucket did not say which pull request it opened.')
      return { number: made.id, url, nodeId: null, draft: made.draft === true, author: textOf(cloud ? part(made.author).nickname : part(part(made.author).user).name, 255) ?? as.login }
    },
  }
}
