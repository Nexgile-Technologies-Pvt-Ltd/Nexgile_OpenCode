/**
 * The document systems of an area, opened with the account of a connection: the places to choose from, what a chosen place holds, and who may read it. How each
 * system is read stands in `@nexgile/document-systems`, which Specs has too.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { linkedPages, withPageAddresses } from '@nexgile/document-systems/confluence-pages'
import { PlacesOfConfluence } from '@nexgile/document-systems/confluence-places'
import { ConfluenceReader } from '@nexgile/document-systems/confluence-reader'
import { ConfluenceSettings } from '@nexgile/document-systems/confluence-settings'
import { type ConnectionReader, connectionReader } from '@nexgile/document-systems/calls'
import { ConnectorError } from '@nexgile/document-systems/connector'
import { drivePlaces, googleDriveReader, PlacesOfGoogleDrive } from '@nexgile/document-systems/google-drive'
import { noticesOf, sendsNotices } from '@nexgile/document-systems/notices'
import { notionPlaces, notionReader, PlacesOfNotion } from '@nexgile/document-systems/notion'
import type { SystemHost } from '@nexgile/document-systems/places'
import { PlacesOfSharePoint, sharepointPlaces, sharePointReader } from '@nexgile/document-systems/sharepoint'
import type { SystemPlace, SystemSession } from '@nexgile/document-systems/session'
import type { Fetch } from '../../http/index.ts'
import { type OpenSystem, type OpensSystems, SystemProblem } from '../../knowledge-sources/document-system.ts'
import { type OldSecret, SecretUnreadable } from '../../secrets/index.ts'
import { digestOf } from '../http/tokens.ts'
import { KINDS, openSession } from './session.ts'
import { type DocumentSystemSettings, siteOf } from './settings.ts'
import { signInOf, type SignInParts, type SystemSignIn, tokensIn } from './sign-in.ts'

export interface SystemConnection {
  settings: DocumentSystemSettings
  /** Null: the machine has an identity of its own, or nobody has given one yet. */
  secret: string | null
  old?: OldSecret | null
}
export interface DocumentSystemsParts extends Pick<SignInParts, 'machineAddress'> {
  /** Null: there is no such connection, or it is one of another kind. */
  connectionOf(areaId: string, connection: string): Promise<SystemConnection | null>
  fetch: Fetch
  now(): Date
  /** The system does not take the secret, and not the one of before either. */
  onRefused?(areaId: string, connection: string): void
}

export interface SystemCalls {
  session: SystemSession
  signIn: SystemSignIn
  /** Which of the named sites can be read. Only SharePoint has any. */
  look(anew: boolean, holdMs?: number): Promise<SystemPlace[]>
  problem(): SystemProblem | null
}

/** Sites are looked for again after this. */
const SITES_HOLD_MS = 10 * 60_000
/** For the work that goes on by itself every few minutes or hours. */
const SITES_HOLD_LONG_MS = 12 * 3_600_000
const SITES_AT_ONCE = 6
const MOST_KEPT = 200

/** What is kept of a connection between its calls: its tokens, and where its sites are. */
interface Kept {
  signIn: SystemSignIn
  hasOrganisationKey: boolean
  /** Where the calls to a Confluence in the cloud go. */
  gateway: { address: string | null }
  sites: { places: SystemPlace[]; at: number } | null
}

const ownKey = ({ settings, secret }: SystemConnection): string => digestOf(JSON.stringify(settings), secret)
const keyOf = (given: SystemConnection): string => `${ownKey(given)} ${given.old ? digestOf(given.old.value) : ''}`

export class DocumentSystems implements OpensSystems {
  private readonly kept = new Map<string, Kept>()

  constructor(private readonly parts: DocumentSystemsParts) {}

  private async given(areaId: string, connection: string): Promise<SystemConnection> {
    const given = await this.parts.connectionOf(areaId, connection).catch((error: unknown) => {
      throw error instanceof SecretUnreadable ? new SystemProblem(error.code === 'away' ? 'unreachable' : 'no_secret', error.message) : error
    })
    if (!given) throw new SystemProblem('places_closed', `There is no connection "${connection}" to a document system in this area.`)
    return given
  }

  /** Rejects with a `SystemProblem`, or with what says why the settings cannot be read. */
  async open(areaId: string, connection: string, { signal, isByItself = false }: { signal?: AbortSignal; isByItself?: boolean } = {}): Promise<OpenSystem> {
    return this.openWith(await this.given(areaId, connection), signal, () => this.parts.onRefused?.(areaId, connection), isByItself ? SITES_HOLD_LONG_MS : SITES_HOLD_MS)
  }

  /** Also with settings and a secret that nobody has saved yet. */
  async openWith(given: SystemConnection, signal?: AbortSignal, onRefused?: () => void, sitesHoldMs = SITES_HOLD_MS): Promise<OpenSystem> {
    const { system } = given.settings
    const { session, look, problem } = this.sessionOf(given, signal, onRefused)
    if (system === 'sharepoint') await look(false, sitesHoldMs)
    const reader: ConnectionReader = await connectionReader<SystemSession, string>(() => Promise.resolve(session), () => Promise.resolve(), KINDS[system])
    const host: SystemHost = { open: () => Promise.resolve(reader), look: () => look(true), now: () => this.parts.now().getTime() }
    return {
      system,
      problem,
      notices: () => (sendsNotices(system) ? noticesOf(system, reader, host.now) : null),
      kindOf: (place, settings) => (system === 'sharepoint' ? sharepointPlaces.kindOf(place) : system === 'google_drive' ? drivePlaces.kindOf(place) : system === 'notion' ? notionPlaces.kindOf(place) : settings.page === undefined ? 'space' : 'page') ?? 'folder',
      places: system === 'sharepoint' ? new PlacesOfSharePoint(host) : system === 'google_drive' ? new PlacesOfGoogleDrive(host) : system === 'notion' ? new PlacesOfNotion(host) : new PlacesOfConfluence(host),
      reader(settings, nodes) {
        if (system === 'sharepoint') return sharePointReader(host, reader, settings, { sharing: true })
        if (system === 'google_drive') return googleDriveReader(host, reader, settings, (folders) => nodes.folders(folders), { sharing: true })
        if (system === 'notion') return notionReader(host, reader, settings, nodes)
        const chosen = ConfluenceSettings.safeParse(settings)
        if (!chosen.success) throw new ConnectorError('unauthorized')
        return new ConfluenceReader(KINDS[system], reader, chosen.data, {
          nodes, owners: false, counts: () => Promise.resolve(null), now: host.now, links: { of: linkedPages, into: withPageAddresses, known: (titles) => nodes.addresses(titles) },
        })
      },
    }
  }

  /** For the test of a connection: it signs in anew. What an account may do can stand in its token, and somebody who has just given it a right wants to see whether that was enough. */
  newSessionOf(given: SystemConnection, signal?: AbortSignal): SystemCalls {
    // also what is kept of it while the secret of before goes on beside it
    for (const key of this.kept.keys()) if (key.startsWith(ownKey(given))) this.kept.delete(key)
    return this.sessionOf(given, signal)
  }

  /** The calls alone, for files that stay where they are. */
  async session(areaId: string, connection: string, signal?: AbortSignal): Promise<SystemSession> {
    return this.sessionOf(await this.given(areaId, connection), signal, () => this.parts.onRefused?.(areaId, connection)).session
  }

  /** The calls alone. */
  sessionOf({ settings, secret, old = null }: SystemConnection, signal?: AbortSignal, onRefused?: () => void): SystemCalls {
    const { fetch, now } = this.parts
    const kept = this.keptOf({ settings, secret, old })
    const places: SystemPlace[] = kept.sites?.places.slice() ?? (settings.sites ?? []).map((site) => ({ ref: siteOf(site), id: null, name: null, access: 'unknown' as const }))
    const inner = openSession({ settings, signIn: kept.signIn, hasOrganisationKey: kept.hasOrganisationKey, gateway: kept.gateway, fetch, now, places, ...(signal && { signal }) })
    let last: SystemProblem | null = null
    const session: SystemSession = {
      ...inner,
      async request(path, init) {
        try {
          return await inner.request(path, init)
        } catch (error) {
          // a right that some connections do not have is no problem of the connection
          if (error instanceof SystemProblem && init?.signedFor === undefined) {
            last = error
            if (error.code === 'credential_refused') onRefused?.()
          }
          throw error
        }
      },
    }
    const look = async (anew: boolean, holdMs = SITES_HOLD_MS): Promise<SystemPlace[]> => {
      const at = now().getTime()
      if (settings.system !== 'sharepoint' || (!anew && kept.sites !== null && at - kept.sites.at < holdMs)) return places
      const found = await sitesOf(inner, places)
      places.splice(0, places.length, ...found)
      kept.sites = { places: found, at }
      return places
    }
    return { session, signIn: kept.signIn, look, problem: () => last }
  }

  private keptOf(given: SystemConnection): Kept {
    const { settings, secret, old } = given
    const key = keyOf(given)
    const known = this.kept.get(key)
    if (known) return known
    const one = signInOf(settings, secret, this.parts)
    const kept: Kept = {
      signIn: old ? newThenOld(one, () => signInOf(settings, old.value, this.parts), old) : one,
      hasOrganisationKey: secret !== null && settings.system === 'confluence' && tokensIn(settings, secret).organisationKey !== null,
      gateway: { address: null },
      sites: null,
    }
    // those that nobody has any more
    if (this.kept.size >= MOST_KEPT) this.kept.delete(this.kept.keys().next().value!)
    this.kept.set(key, kept)
    return kept
  }
}

/** While an administrator lets the secret of before go on beside the new one, it is used as soon as the system does not take the new one. */
function newThenOld(one: SystemSignIn, makeOther: () => SystemSignIn, old: OldSecret): SystemSignIn {
  let other: SystemSignIn | null = null
  return {
    isRenewed: true,
    async header(service, refused) {
      if (other === null) {
        try {
          const given = await one.header(service, one.isRenewed ? refused : undefined)
          if (given !== refused) return given
        } catch (error) {
          if (!(error instanceof SystemProblem && error.code === 'credential_refused')) throw error
        }
        other = makeOther()
        old.used()
      }
      return other.header(service, other.isRenewed ? refused : undefined)
    },
  }
}

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? startOf(value.replace(/\p{Cc}/gu, ' ').trim(), 255) : null)

/** `GET /sites/{host}:/{path}` is the way to a site by its address: https://learn.microsoft.com/graph/api/site-getbypath */
async function sitesOf(session: SystemSession, places: readonly SystemPlace[]): Promise<SystemPlace[]> {
  const found: SystemPlace[] = places.slice()
  let next = 0
  await Promise.all(Array.from({ length: Math.min(SITES_AT_ONCE, places.length) }, async () => {
    while (next < places.length) {
      const at = next++
      found[at] = await siteAt(session, places[at]!)
    }
  }))
  return found
}

async function siteAt(session: SystemSession, { ref }: SystemPlace): Promise<SystemPlace> {
  const { hostname, pathname } = new URL(ref)
  const closed: SystemPlace = { ref, id: null, name: null, access: 'none' }
  const answer = await session.request(`/sites/${hostname}${pathname === '/' ? '' : `:${pathname}`}?$select=id,displayName,name,webUrl`)
  if (answer.status !== 200) return closed
  let site: Record<string, unknown>
  try {
    site = answer.json() as Record<string, unknown>
  } catch {
    return closed
  }
  const id = textOf(site.id)
  if (id === null) return closed
  // one thing in its first library. A site without a library is read all the same
  const { status } = await session.request(`/sites/${encodeURIComponent(id)}/drive/root/children?$top=1&$select=id`)
  return { ref, id, name: textOf(site.displayName) ?? textOf(site.name), access: status === 200 || status === 404 ? 'read' : 'none' }
}
