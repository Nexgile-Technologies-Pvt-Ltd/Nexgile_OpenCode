/**
 * PRQ-6: a person at a GitLab, gitlab.com or a server of the customer's own, through an application that an Owner or Admin
 * registered there (https://docs.gitlab.com/api/oauth2/ and https://docs.gitlab.com/integration/oauth_provider/, read on 2026-12-31).
 *
 * - An access lives 2 hours; renewing ends both old ones.
 * - Its scopes are `api`, without which GitLab opens no merge request, and `write_repository`, for Git over HTTPS. GitLab has no
 *   smaller ones for that, which is one more reason why the access stays in this service.
 * - The address of the commits is the person's commit email (`commit_email`), which can be the private one that GitLab makes.
 * - A protected branch (https://docs.gitlab.com/user/project/repository/branches/protected/) takes a push from whom its rule names.
 *   A person can be one of them, an agent is not: nothing is pushed there in a person's name.
 */
import { withoutDecidingActions } from '@nexgile/shared/threads/quick-actions'
import type { FetchRules } from '../gitlab.ts'
import { commitEmail, commitName, HostAway, type PersonWork, type RegisteredHost } from './hosts.ts'
import { askAs, askForAccess, kept, knowsUs, listOf, objectIn, openedOr, readPerson, sendForm, textOf, type SignInParts } from './oauth.ts'

const NAME = 'GitLab'
const SCOPES = 'api write_repository'

export function gitLabPeople(parts: SignInParts): RegisteredHost {
  const { baseUrl, app, rules, callback } = parts
  const ours = { client_id: app.clientId, client_secret: app.secret, redirect_uri: callback }
  const ask = async (form: Record<string, string>) => kept(await askForAccess(parts, { name: NAME, address: `${baseUrl}/oauth/token`, form: { ...ours, ...form } }))
  return {
    provider: 'gitlab',
    baseUrl,
    clientId: app.clientId,
    check: () => knowsUs((code) => ask({ grant_type: 'authorization_code', code, code_verifier: 'x'.repeat(43) })),
    signInUrl: ({ state, challenge }) =>
      `${baseUrl}/oauth/authorize?${new URLSearchParams({ client_id: app.clientId, redirect_uri: callback, response_type: 'code', state, scope: SCOPES, code_challenge: challenge, code_challenge_method: 'S256' })}`,
    access: (code, verifier) => ask({ grant_type: 'authorization_code', code, code_verifier: verifier }),
    renewed: (refresh) => ask({ grant_type: 'refresh_token', refresh_token: refresh }),
    async giveBack({ token }) {
      // its renewal goes with it
      const res = await sendForm(rules, NAME, `${baseUrl}/oauth/revoke`, { client_id: app.clientId, client_secret: app.secret, token })
      if (res.status !== 200) throw new HostAway(`GitLab did not take the access back (${res.status}).`)
    },
    async person(token) {
      const user = await readPerson(rules, `${baseUrl}/api/v4/user`, NAME, token)
      const login = textOf(user.username, 255)
      if (typeof user.id !== 'number' || !Number.isSafeInteger(user.id) || !login) throw new HostAway('GitLab did not say whose access it is.')
      const email = commitEmail(user.commit_email) ?? commitEmail(user.email) ?? commitEmail(user.public_email)
      if (!email) throw new HostAway('GitLab did not say with which address a commit counts for them.')
      return { id: String(user.id), login, name: commitName(user.name, login), email }
    },
  }
}

/** What GitLab says about an error: a sentence, a list of them, or one for each field. */
export function gitLabWords({ message, error }: Record<string, unknown>): string | null {
  const words = [message, error].flat(3).flatMap((v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flat() : [])).filter((v) => typeof v === 'string')
  return words.length > 0 ? words.join(' ').slice(0, 1_000) : null
}

/** Whether `name` fits a rule's name, in which `*` stands for any letters (https://docs.gitlab.com/user/project/repository/branches/protected/#use-wildcard-rules). */
export const fitsRule = (rule: string, name: string): boolean => new RegExp(`^${rule.split('*').map((text) => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(name)

/** A project's own part of the API. */
export const gitLabProjectApi = ({ baseUrl, fullName }: { baseUrl: string; fullName: string }): string => `${baseUrl}/api/v4/projects/${encodeURIComponent(fullName)}`

export function gitLabWork(rules: FetchRules): PersonWork {
  return {
    async guard({ repository, token, signal }, { branches, tags }) {
      const project = gitLabProjectApi(repository)
      const read = (path: string) => askAs(rules, `${project}${path}`, { name: NAME, token, signal })
      // only who manages the project may read the rules; whoever may not is held by GitLab itself where a new branch fits one
      const rulesFor = async (path: string): Promise<string[]> => {
        const res = await read(`${path}?per_page=100`)
        if (res.status === 200) return listOf(res.json()).flatMap((rule) => (typeof rule.name === 'string' ? [rule.name] : []))
        if (res.status === 401 || res.status === 403 || res.status === 404) return []
        throw new HostAway(`GitLab did not say which rules the project has (${res.status}).`)
      }
      const [branchRules, tagRules, ...there] = await Promise.all([
        branches.length > 0 ? rulesFor('/protected_branches') : [],
        tags.length > 0 ? rulesFor('/protected_tags') : [],
        ...branches.map(async (branch) => {
          const res = await read(`/repository/branches/${encodeURIComponent(branch)}`)
          if (res.status !== 200 && res.status !== 404) throw new HostAway(`GitLab did not say whether the branch is protected (${res.status}).`)
          return { branch, isProtected: res.status === 200 && objectIn(res).protected !== false }
        }),
      ])
      const held = there.find(({ branch, isProtected }) => isProtected || branchRules.some((rule) => fitsRule(rule, branch)))
      if (held) return `The branch ${held.branch} is protected at GitLab, so nothing is pushed to it in a person's name. Push to another branch and open a merge request.`
      return tags.some((tag) => tagRules.some((rule) => fitsRule(rule, tag))) ? 'This project has rules for tags at GitLab that this person can pass by. An agent does not, so nothing was pushed.' : null
    },
    async openPull({ repository, token, login, signal }, { title, body, head, base, draft }) {
      const res = await askAs(rules, `${gitLabProjectApi(repository)}/merge_requests`, {
        name: NAME, token, signal, method: 'POST',
        json: { source_branch: head, target_branch: base, title: draft ? `Draft: ${title}`.slice(0, 255) : title.slice(0, 255), description: withoutDecidingActions(body), remove_source_branch: false },
      })
      const made = openedOr(res, NAME, gitLabWords)
      const url = textOf(made.web_url, 2_048)
      if (typeof made.iid !== 'number' || !url) throw new HostAway('GitLab did not say which merge request it opened.')
      return { number: made.iid, url, nodeId: null, draft: made.draft === true, author: textOf((made.author as { username?: unknown } | null)?.username, 255) ?? login }
    },
  }
}

