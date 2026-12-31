/**
 * The people of a made-up GitLab and how they sign in to it (PRQ-6, #2320), for `fake-gitlab.ts`:
 *
 * - `/oauth/authorize`, `/oauth/token` and `/oauth/revoke`, with GitLab's scopes and errors. An access lives 2 hours; renewing one
 *   ends it and its renewal. A token is taken as `Bearer` by the API and as the password of `oauth2` by Git.
 * - A person has a role in each project that they are in. A Reporter reads; a Developer pushes and opens merge requests; only a
 *   Maintainer reads the rules for protected branches and tags.
 *
 * From https://docs.gitlab.com/api/oauth2/, https://docs.gitlab.com/api/protected_branches/, https://docs.gitlab.com/api/users/ and
 * https://docs.gitlab.com/user/permissions/, read on 2026-12-31.
 */
import { createFakePeopleOAuth, type FakePeopleOAuth } from './fake-people-oauth.ts'

export type FakeGitLabRole = 'reporter' | 'developer' | 'maintainer'

export interface FakeGitLabPerson {
  id: number
  login: string
  name: string
  email: string
  /** GitLab's private address, or another one that they chose for their commits. */
  commitEmail?: string
  /** By project. */
  roles: Map<number, FakeGitLabRole>
  /** Their group wants them to sign in at its own provider first (SAML SSO), which they have not done now. */
  needsSso: boolean
  blocked: boolean
}

export interface FakeGitLabPeople {
  readonly oauth: FakePeopleOAuth
  readonly all: Map<string, FakeGitLabPerson>
  add(person: { id: number; login: string; name: string; email: string; commitEmail?: string; roles?: Record<number, FakeGitLabRole> }): FakeGitLabPerson
  /** An answer to a path below `/oauth/`. */
  answer(method: string, path: string, query: URLSearchParams, form: URLSearchParams): Response
}

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

export function createFakeGitLabPeople(now: () => number): FakeGitLabPeople {
  const all = new Map<string, FakeGitLabPerson>()
  const oauth = createFakePeopleOAuth({ now, lifetimeSeconds: 7200, renewingEnds: true, hasPkce: true, knows: (login) => all.get(login)?.blocked === false })
  return {
    oauth,
    all,
    add({ roles = {}, ...person }) {
      const made = { ...person, roles: new Map(Object.entries(roles).map(([id, role]) => [Number(id), role])), needsSso: false, blocked: false }
      all.set(person.login, made)
      return made
    },
    answer(method, path, query, form) {
      if (path === '/oauth/authorize' && method === 'GET') {
        const end = oauth.authorize(query)
        return 'location' in end ? new Response(null, { status: 302, headers: { location: end.location } }) : new Response(`An error has occurred: ${end.error}`, { status: 400 })
      }
      if (method !== 'POST') return json(404, { error: '404 Not Found' })
      const app = { id: form.get('client_id') ?? '', secret: form.get('client_secret') ?? '' }
      if (path === '/oauth/revoke') return oauth.revoke(form.get('token') ?? '', app) ? json(200, {}) : json(403, { error: 'unauthorized_client', error_description: 'You are not authorized to revoke this token' })
      if (path !== '/oauth/token') return json(404, { error: '404 Not Found' })
      const given = oauth.token(form, app)
      if ('error' in given) {
        if (given.error === 'app' || given.error === 'secret') return json(401, { error: 'invalid_client', error_description: 'Client authentication failed due to unknown client, no client authentication included, or unsupported authentication method.' })
        if (given.error === 'type') return json(400, { error: 'unsupported_grant_type', error_description: 'The authorization grant type is not supported by the authorization server.' })
        return json(400, { error: 'invalid_grant', error_description: 'The provided authorization grant is invalid, expired, revoked, does not match the redirection URI used in the authorization request, or was issued to another client.' })
      }
      return json(200, { access_token: given.access, token_type: 'Bearer', expires_in: 7200, refresh_token: given.refresh, scope: given.grant.scopes.join(' '), created_at: Math.floor(now() / 1000) })
    },
  }
}

/** Whether a name fits a rule for protected branches or tags, in which `*` stands for any letters. */
export function fitsProtection(rule: string, name: string): boolean {
  const [first = '', ...rest] = rule.split('*')
  if (rest.length === 0) return rule === name
  if (!name.startsWith(first)) return false
  let at = first.length
  for (const [index, text] of rest.entries()) {
    const isLast = index === rest.length - 1
    const found = isLast ? name.length - text.length : name.indexOf(text, at)
    if (found < at || !name.startsWith(text, found)) return false
    at = found + text.length
  }
  return true
}
