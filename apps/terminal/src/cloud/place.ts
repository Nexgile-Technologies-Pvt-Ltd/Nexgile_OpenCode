/**
 * The cloud workspaces that this program can reach (CLI-4, docs/cloud/ssh.md), and which one a command means.
 *
 * The program never has the sign-in itself: the engine asks for a workspace's ticket as the person who is signed in (`nexgile login cloud`). Where nobody can sign in,
 * in a build for one, the environment holds a token and the address (`NEXGILE_TOKEN`, `NEXGILE_API`, `NEXGILE_ORG`), and the program asks by itself.
 */
import type { CloudTunnel, CloudTunnelTarget, CloudWorkspaceList } from '@nexgile/shared/cloud/types'
import { createPlatformClient, exactTunnelHost, PlatformApiError, TUNNEL_HOST_END, tunnelHost } from '@nexgile/platform-client'
import { UsageError } from '../args'
import type { EngineApi } from '../engine/connection'
import { FailedError } from '../exit-codes'
import { clean } from '../screen/text'

export interface CloudPlace {
  orgId: string
  organisation: string
  /** The name of the organisation in addresses. */
  slug: string
  id: string
  name: string
  /** What it is called where only the name of a computer can stand, without `.nexgile`. No two have the same. */
  host: string
  repositories: string[]
}

/** How the program asks the platform. */
export interface CloudWay {
  workspaces(): Promise<CloudWorkspaceList>
  ticket(at: { orgId: string; workspaceId: string }, to: CloudTunnelTarget): Promise<CloudTunnel>
}

export const HOST_END = TUNNEL_HOST_END

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const SIGN_IN = 'Nobody is signed in to Nexgile Cloud on this computer. Sign in with: nexgile login cloud'

export function wayOf(here: { engine: { open(): Promise<void>; api: Pick<EngineApi, 'listCloudWorkspaces' | 'openCloudTunnel'> }; env: Record<string, string> }): CloudWay {
  const { NEXGILE_TOKEN: token, NEXGILE_API: api } = here.env
  if (token) {
    if (!api) throw new UsageError('NEXGILE_TOKEN is set, and NEXGILE_API is not. It is the address of the API, such as https://cloud.example.com/api/v1')
    return tokenWay(api, token, here.env.NEXGILE_ORG)
  }
  const { engine } = here
  return {
    workspaces: async () => { await engine.open(); return engine.api.listCloudWorkspaces() },
    ticket: async (at, to) => { await engine.open(); return engine.api.openCloudTunnel(at, to) },
  }
}

/** With a token of the environment, as in a build. */
export function tokenWay(api: string, token: string, wanted?: string, fetchWith: typeof fetch = fetch): CloudWay {
  const address = api.replace(/\/+$/, '').replace(/\/api\/v1$/, '')
  if (!/^https?:\/\//.test(address)) throw new UsageError(`NEXGILE_API is no address of an API: ${clean(api)}`)
  const client = createPlatformClient({ baseUrl: address, auth: { type: 'token', token }, fetch: fetchWith, clientName: 'nexgile-terminal' })
  const away = (error: unknown) => {
    if (error instanceof PlatformApiError && (error.code === 'network' || error.code === 'timeout')) return { state: 'unreachable' as const, address, message: `${address} does not answer.` }
    if (error instanceof PlatformApiError && error.status === 401) return { state: 'needs_sign_in' as const, address, message: 'The token in NEXGILE_TOKEN is not known there. It may have been revoked, or its time is over.' }
    return null
  }
  /** What a person is told: a token without a scope needs its name, which stands beside the message. */
  const sentence = (error: PlatformApiError) => {
    const scopes = (error.details as { requiredScopes?: unknown } | undefined)?.requiredScopes
    return Array.isArray(scopes) && scopes.length > 0 ? `The token in NEXGILE_TOKEN lacks a scope for this: ${scopes.map(String).join(' or ')}.`
      // something before the platform answered, such as a company's proxy
      : /^HTTP \d+$/.test(error.sentence) ? `${address} answered with ${error.sentence}.` : error.sentence
  }
  const organisationsOf = async () => {
    // by its id, a token needs no right to look at the organisation itself
    if (wanted && UUID.test(wanted)) return [{ id: wanted, slug: wanted, name: wanted }]
    const all = (await client.call('orgs.list', {})).items
    const these = wanted ? all.filter(({ slug }) => slug === wanted.toLowerCase()) : all
    if (wanted && these.length === 0) throw new FailedError(`The token in NEXGILE_TOKEN is not for the organisation ${clean(wanted)} of NEXGILE_ORG.${all[0] ? ` It is for ${all[0].slug}.` : ''}`)
    return these
  }
  return {
    async workspaces() {
      try {
        const organisations = []
        for (const org of await organisationsOf()) {
          const workspaces = []
          let cursor: string | null = null
          do {
            const page: Awaited<ReturnType<typeof client.call<'workspaces.list'>>> = await client.call('workspaces.list', { params: { orgId: org.id }, query: { kind: 'interactive', limit: 100, ...(cursor ? { cursor } : {}) } })
            for (const { id, name, state, myAccess, repositories } of page.items) {
              if (myAccess !== 'manage') workspaces.push({ id, name, state, role: myAccess, repositories: repositories.filter((one) => !one.removed).map((one) => one.fullName) })
            }
            cursor = page.nextCursor
          } while (cursor && workspaces.length < 2_000)
          organisations.push({ id: org.id, slug: org.slug, name: org.name, workspaces })
        }
        return { state: 'ok', address, organisations }
      } catch (error) {
        const no = away(error)
        if (no) return no
        if (!(error instanceof PlatformApiError)) throw error
        throw new FailedError(sentence(error))
      }
    },
    async ticket(at, to) {
      try {
        return { state: 'open', address, ...(await client.call('tunnels.open', { params: at, body: { to } })) }
      } catch (error) {
        const no = away(error)
        if (no) return no
        if (!(error instanceof PlatformApiError)) throw error
        const reason = (error.details as { reason?: unknown } | undefined)?.reason
        return { state: 'refused', address, code: error.code, message: sentence(error), ...(typeof reason === 'string' && { reason }) }
      }
    },
  }
}

/** Every workspace in which the person may work, each with a name of its own. */
export async function placesOf(way: Pick<CloudWay, 'workspaces'>): Promise<CloudPlace[]> {
  const list = await way.workspaces()
  if (list.state === 'no_address') throw new FailedError(SIGN_IN)
  if (list.state === 'needs_sign_in') throw new FailedError(clean(list.message ?? '') || SIGN_IN)
  if (list.state !== 'ok') throw new FailedError(clean(list.message ?? '') || 'Nexgile Cloud does not answer.')
  const all = list.organisations.flatMap(({ id: orgId, slug, name: organisation, workspaces }) =>
    workspaces.flatMap(({ id, name, role, repositories = [] }) => (role === 'viewer' ? [] : [{ orgId, organisation: clean(organisation), slug, id, name: clean(name), host: tunnelHost(name), repositories }])))
  // Of two with the same name none has it alone: who types it must not land in the other one when the first is deleted
  const times = Map.groupBy(all, (one) => one.host)
  const places = all.map((one) => (times.get(one.host)!.length === 1 ? one : { ...one, host: exactTunnelHost(one) }))
  return places.toSorted((a, b) => (a.host < b.host ? -1 : 1))
}

/** `owner/name` of the address of a Git host, in small letters; null: it is none. */
export function repositoryOf(url: string): string | null {
  const path = /^[a-z][a-z0-9+.-]*:\/\/[^/]+\/(.+)$/i.exec(url)?.[1] ?? /^[^/\\:]{2,}:(.+)$/.exec(url)?.[1]
  const parts = path?.split(/[?#]/)[0]!.replace(/\/+$/, '').replace(/\.git$/i, '').split('/').filter(Boolean)
  return parts && parts.length >= 2 ? parts.join('/').toLowerCase() : null
}

const nameFor = (place: CloudPlace, all: CloudPlace[]): string => (all.filter((one) => one.name === place.name).length > 1 ? `${place.host} (${place.name}, ${place.organisation})` : place.name)
const MOST_NAMES = 12
const listed = (places: CloudPlace[], all: CloudPlace[]): string => [
  ...places.slice(0, MOST_NAMES).map((place) => `  ${nameFor(place, all)}`), ...(places.length > MOST_NAMES ? [`  and ${places.length - MOST_NAMES} more`] : []),
].join('\n')

/**
 * The workspace that somebody means: by its name, its name as a computer, or its id. Without a word it is the one that has the repository of the folder, or the only one.
 * `remotes`: the addresses of the folder's Git hosts.
 */
/** Those of one organisation, by its id, its short name or its name; all of them when none was named. */
export function placesIn(all: CloudPlace[], org: string | undefined): CloudPlace[] {
  if (org === undefined) return all
  const wanted = org.trim().toLowerCase()
  const these = all.filter(({ orgId, slug, organisation }) => [orgId, slug, organisation].some((one) => one.toLowerCase() === wanted))
  const others = [...new Set(all.map((one) => one.slug))]
  if (these.length === 0 && others.length > 0) throw new UsageError(`There is no workspace of an organisation ${clean(org)} in which you may work. You have some in: ${others.join(', ')}.`)
  return these
}

export function findPlace(all: CloudPlace[], word: string | undefined, remotes: () => string[]): CloudPlace {
  if (all.length === 0) throw new FailedError('There is no cloud workspace in which you may change files and use the terminal.')
  if (word !== undefined) {
    const said = word.trim().toLowerCase().replace(new RegExp(`\\${HOST_END}$`), '')
    const exact = all.filter((one) => one.host === said || exactTunnelHost(one) === said || one.id === said || `${one.slug}/${one.id}` === said)
    const found = exact.length > 0 ? exact : all.filter((one) => one.name.toLowerCase() === said || tunnelHost(one.name) === said)
    if (found.length === 1) return found[0]!
    if (found.length > 1) throw new UsageError(`Several workspaces are called ${clean(word)}. Say which one:\n${listed(found, all)}`)
    throw new UsageError(`There is no workspace ${clean(word)} in which you may work. There are:\n${listed(all, all)}`)
  }
  const here = new Set(remotes().flatMap((url) => repositoryOf(url) ?? []))
  const ofFolder = all.filter((one) => one.repositories.some((name) => here.has(name.toLowerCase())))
  const found = ofFolder.length > 0 ? ofFolder : all
  if (found.length === 1) return found[0]!
  throw new UsageError(`Say which workspace, for example nexgile cloud ssh ${found[0]!.host}. ${ofFolder.length > 0 ? 'These have the repository of this folder' : 'There are'}:\n${listed(found, all)}`)
}

/** Why there is no ticket, for a person. `isOver`: asking again does not help. */
export function whyNoTicket(no: Exclude<CloudTunnel, { state: 'open' }>, name: string): { words: string; isOver: boolean } {
  if (no.state !== 'refused') {
    const isAway = no.state === 'unreachable'
    return { words: clean(no.message ?? '') || (isAway ? 'Nexgile Cloud does not answer.' : SIGN_IN), isOver: !isAway }
  }
  if (no.code === 'feature_disabled') return { words: 'SSH into workspaces is switched off for this organisation.', isOver: true }
  if (no.code === 'not_found') return { words: `The workspace ${name} is not there any more, or this Nexgile Cloud is older than the program and does not know SSH yet.`, isOver: true }
  return { words: clean(no.message), isOver: no.code !== 'rate_limited' }
}
