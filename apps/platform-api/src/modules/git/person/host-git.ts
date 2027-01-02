/**
 * PRQ-6: a repository at its Git server, for the requests that the platform passes on for a person: where it is, how the server
 * takes an access, and what its answers mean.
 */
import { BITBUCKET_CLOUD_HOST } from '../bitbucket/place.ts'
import type { PersonRepository } from './workspace.ts'

export const basic = (user: string, token: string) => `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}`

/** How the server takes a person's access for Git over HTTPS (docs/security/person-git-tokens.md names the pages). */
export function personAuthorization({ provider, baseUrl }: Pick<PersonRepository, 'provider' | 'baseUrl'>, token: string): string {
  switch (provider) {
    case 'github': return basic('x-access-token', token)
    case 'gitlab': return basic('oauth2', token)
    case 'azure_devops': return `Bearer ${token}`
    case 'bitbucket': return new URL(baseUrl).host === BITBUCKET_CLOUD_HOST ? basic('x-token-auth', token) : `Bearer ${token}`
  }
}

/** `<server>/<owner>/<name>.git`. The path is made from our own row, never from what a runner wrote. */
export const gitUrlOf = (repository: Pick<PersonRepository, 'cloneUrl'>): string => repository.cloneUrl.replace(/\/+$/, '')

/** What a server's no means for the person: `sso`, their organisation there wants its own sign-in; `rights`, they may not. */
export type HostRefusal = 'ended' | 'sso' | 'rights' | 'missing'

/**
 * GitHub names a missing sign-in at an identity provider in a header of its REST API
 * (https://docs.github.com/en/apps/using-github-apps/saml-and-github-apps) and in the text for Git; GitLab in its text
 * (https://docs.gitlab.com/user/group/saml_sso/).
 */
export function refusalOf(status: number, headers: Headers, text: string): HostRefusal | null {
  // Azure DevOps shows a page to sign in with 203
  if (status === 401 || status === 203) return 'ended'
  if (status === 403) return headers.has('x-github-sso') || /\bSAML (?:SSO|enforcement)\b|valid SSO session/i.test(text) ? 'sso' : 'rights'
  return status === 404 ? 'missing' : null
}

// ── what a push would change ─────────────────────────────────────────────────

const ZERO = /^0+$/
const LINE = /^([0-9a-f]{40}|[0-9a-f]{64}) ([0-9a-f]{40}|[0-9a-f]{64}) ([^\0\n]+)/
/** The commands stand before the pack; nobody pushes more than this many refs at once from a thread. */
export const MAX_COMMAND_BYTES = 256 * 1024

export interface PushCommand {
  ref: string
  isNew: boolean
  isGone: boolean
}

/**
 * What stands before the pack of a `git-receive-pack` request (gitprotocol-pack, "Reference Update Request and Packfile Transfer"): the
 * commands, and after them the options of the push, when the line of a command says that there are some. `more`: they are not all there
 * yet. Null: this is no push that we read, such as a signed one.
 */
export function readCommands(bytes: Uint8Array): { commands: PushCommand[]; options: string[] } | 'more' | null {
  const all = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const commands: PushCommand[] = []
  const options: string[] = []
  let hasOptions = false
  let isAfterCommands = false
  for (let at = 0; ; ) {
    if (at + 4 > all.length) return 'more'
    const head = all.toString('latin1', at, at + 4)
    const length = /^[0-9a-f]{4}$/i.test(head) ? Number.parseInt(head, 16) : -1
    if (length === 0) {
      if (isAfterCommands || !hasOptions) return { commands, options }
      isAfterCommands = true
      at += 4
      continue
    }
    if (length < 5) return null
    if (at + length > all.length) return 'more'
    const line = all.toString('utf8', at + 4, at + length)
    at += length
    if (isAfterCommands) {
      options.push(line.replace(/\n$/, ''))
      continue
    }
    // which commits a shallow clone ends at
    if (/^shallow [0-9a-f]{40,64}\n?$/.test(line)) continue
    const found = LINE.exec(line)
    if (!found) return null
    // after its name the line says what the program of the other side can do and wants
    if (line.slice(found[0].length).includes('push-options')) hasOptions = true
    commands.push({ ref: found[3]!, isNew: ZERO.test(found[1]!), isGone: ZERO.test(found[2]!) })
  }
}

/** Options that leave the checks of a server out of a push, and do nothing else there (https://docs.gitlab.com/topics/git/commit/#push-options). */
const KNOWN_OPTIONS: ReadonlySet<string> = new Set(['ci.skip', 'ci.no_pipeline', 'integrations.skip_ci'])

/**
 * The first option of a push that is not passed on, as it can be shown. With one a server does more than a push: GitLab opens a merge request, merges it by
 * itself once its checks pass, or lets a secret through that it would have stopped, all in the name of whoever pushes.
 */
export function optionNotPassedOn(options: readonly string[]): string | null {
  const option = options.find((one) => !KNOWN_OPTIONS.has(one))
  return option === undefined ? null : option.split('=', 1)[0]!.replace(/[^\x20-\x7e]/g, ' ').trim().slice(0, 80)
}
