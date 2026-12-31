/**
 * PRQ-6: what the platform asks a Git server for as a person: how they sign in, who they are there, and how their access is
 * renewed and given back. One `PersonHost` for each server; `github.ts` is GitHub's, and the others have a file each beside it.
 *
 * An access is only ever in the memory of this service and, encrypted, in its database. Nothing here writes one to a log line,
 * an error or an answer.
 */
import type { PullRequestHost } from '@nexgile/platform-client'
import type { RunnerPersonPull } from '@nexgile/platform-client/internal'
import type { HostRefusal } from './host-git.ts'
import type { PersonRepository } from './workspace.ts'

/** A person's access at a Git server. Times are ISO texts, so that it is stored as it is; null: the server names none. */
export interface HostAccess {
  token: string
  expiresAt: string | null
  refresh: string | null
  refreshExpiresAt: string | null
}

export interface HostPerson {
  /** The number or id that stays when the person takes another login. */
  id: string
  login: string
  name: string
  /** The address that the server counts a commit for them with. */
  email: string
}

export interface SignInRequest {
  state: string
  /** Of the PKCE verifier, S256. */
  challenge: string
}

export interface PersonHost {
  provider: PullRequestHost
  /** The server's address, without a slash at its end. */
  baseUrl: string
  /** Our application there. An access works with this one only. */
  clientId: string
  /** Where the person signs in and allows it. */
  signInUrl(request: SignInRequest): string
  /** The access for the code that the person came back with. */
  access(code: string, verifier: string): Promise<HostAccess>
  /** A new access; the one before works no more. */
  renewed(refresh: string): Promise<HostAccess>
  /** Ends it at the server. */
  giveBack(access: HostAccess): Promise<void>
  person(token: string): Promise<HostPerson>
}

/** A server where an Owner or Admin registered the application. */
export interface RegisteredHost extends PersonHost {
  /** Asks the server whether it knows the application and its secret; throws `HostSaidNo` with `app`, or `HostAway`. */
  check(): Promise<void>
}

/** A server's name as people know it: `gitlab.com`, `dev.azure.com/contoso`. */
export function serverName(baseUrl: string): string {
  const { host, pathname } = new URL(baseUrl)
  return `${host}${pathname.replace(/\/+$/, '')}`
}

export interface NewPull {
  title: string
  body: string
  head: string
  base: string
  draft: boolean
}

/** What an address in the server's API needs of a repository. */
export type AtServer = Pick<PersonRepository, 'baseUrl' | 'fullName'>

/** One request to the server as a person: about which repository, with their access. */
export interface AsPerson {
  repository: PersonRepository
  token: string
  /** Of the person at this server. */
  login: string
  signal: AbortSignal
}

/** What is done at a server with a person's access, besides Git itself. None of it needs our application there. */
export interface PersonWork {
  /**
   * Why nothing is pushed to these in a person's name, or null: what the person could pass by there and an agent may not. Throws
   * `HostAway` when the server does not say.
   */
  guard(as: AsPerson, changed: { branches: readonly string[]; tags: readonly string[] }): Promise<string | null>
  /** Throws `HostRefused` or `HostAway`. */
  openPull(as: AsPerson, pull: NewPull): Promise<RunnerPersonPull>
}

/** The server did not answer usefully: trying again later may help. */
export class HostAway extends Error {
  override readonly name = 'HostAway'
}

/**
 * The server said no. `code`: the person's code is used, too old or not for us. `ended`: their access is over, and they sign in
 * again. `app`: it does not know our application, which is a matter of the settings. `stranger`: their account may do nothing there.
 */
export class HostSaidNo extends Error {
  override readonly name = 'HostSaidNo'
  constructor(
    readonly reason: 'code' | 'ended' | 'app' | 'stranger',
    message: string,
  ) {
    super(message)
  }
}

/** The server refused what was asked as a person: what that means for them, or (`words`) what it said about the request itself. */
export class HostRefused extends Error {
  override readonly name = 'HostRefused'
  constructor(
    readonly refusal: HostRefusal | 'words',
    message = '',
  ) {
    super(message)
  }
}

export const inSeconds = (seconds: unknown, now: number): string | null => (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? new Date(now + seconds * 1000).toISOString() : null)

/** A name as Git takes one in a commit: without what separates it from the address, and never empty. */
export function commitName(name: unknown, otherwise: string): string {
  const text = typeof name === 'string' ? name.replace(/[<>\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) : ''
  // Git takes these off both ends, and refuses a name of nothing else
  return /[^.,:;"'\s]/.test(text) ? text : otherwise
}

/** An address as Git takes one, or null. */
export const commitEmail = (email: unknown): string | null => (typeof email === 'string' && email.length <= 320 && /^[^\s<>@,;"'\\]+@[^\s<>@,;"'\\]+$/.test(email) ? email : null)
