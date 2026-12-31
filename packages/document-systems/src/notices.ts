/**
 * KNW-7 (#2161): SharePoint and Google Drive send a notice to an address of ours when something was changed in a library, a list or a shared drive. A notice says only that. What
 * was changed is asked for with the marker of the last listing.
 *
 * - https://learn.microsoft.com/graph/api/subscription-post-subscriptions and https://learn.microsoft.com/graph/change-notifications-delivery-webhooks
 * - https://developers.google.com/workspace/drive/api/guides/push
 *
 * Both were read on 31 December 2026. Microsoft allows one subscription for each place and app, so whoever has several sources in one library shares it: `placeOfNotices` names it.
 */
import { listOf, momentOf, recordOf, textOf, type ConnectionReader, type Json } from './calls.ts'
import { ConnectorError, type CallOptions } from './connector.ts'
import { part } from './graph-calls.ts'
import { googleReasonOf } from './google-drives.ts'
import type { SystemAnswer } from './session.ts'
import { listSettingsOf } from './sharepoint-lists.ts'
import { listOfPages, pagesSettingsOf } from './sharepoint-pages.ts'

const MINUTE_MS = 60_000
/** "Under 30 days" for the root of a drive and for a list. */
const MICROSOFT_LONGEST_MS = 42_300 * MINUTE_MS
/** A week for the changes of a drive. */
const GOOGLE_LONGEST_MS = 604_800_000
/** The clocks of two machines are not the same, and a time that is too far away is refused. */
const CLOCKS_APART_MS = 5 * MINUTE_MS
/** Microsoft asks our address before it answers, and waits 10 seconds for that. */
const ASK_WITHIN_MS = 45_000

export type SystemWithNotices = 'sharepoint' | 'google_drive'
export const sendsNotices = (kind: string): kind is SystemWithNotices => kind === 'sharepoint' || kind === 'google_drive'

/**
 * What the notices of a source with these settings are about, as its system names it. Null: there are none for such a place. SharePoint has them for the whole library and never for a
 * folder in it.
 */
export function placeOfNotices(kind: string, settings: unknown): string | null {
  const { driveId } = recordOf(settings)
  if (!sendsNotices(kind)) return null
  if (kind === 'google_drive') return textOf(driveId)
  if (textOf(driveId)) return `/drives/${named(driveId as string)}/root`
  const [list, pages] = [listSettingsOf(settings), pagesSettingsOf(settings)]
  return list ? `/sites/${named(list.siteId)}/lists/${named(list.listId)}` : pages && `/sites/${named(pages.siteId)}${PAGES}`
}
/** A place is no address of a request but a text in one, and the number of a site has commas in it. */
const named = (id: string) => part(id).replaceAll('%2C', ',')
/** Of a site: the list behind them is found when somebody asks for notices. */
const PAGES = '/pages'

/** Notices for one place that a system sends to one address until they end. */
export interface NoticeChannel {
  /** Its number over there. */
  there: string
  /** What else it takes to end it. Null: nothing. */
  aboutThere: string | null
  endsAt: Date
}
export interface AskedChannel {
  /** Names it here, and stands in no other one. */
  id: string
  /** Ours. */
  address: string
  /** Each notice brings it. No more than 128 characters. */
  proof: string
}

/**
 * - `not_reached`: the system could not reach the address, or got the wrong answer there
 * - `not_https`: it wants an address with https
 * - `rights_missing`: the account may not ask for notices there
 * - `taken`: another one of the same account is there already, `detail` says its number
 * - `refused`: something else, `detail` says what in a word of the system
 */
export type WhyNoNotices = 'not_reached' | 'not_https' | 'rights_missing' | 'taken' | 'refused'
export class NoticesRefused extends Error {
  constructor(readonly why: WhyNoNotices, readonly detail: string | null = null) {
    super(`no notices: ${why}`)
    this.name = 'NoticesRefused'
  }
}

/** What a system does with notices. What goes wrong with the system itself is a `ConnectorError`, as for whoever reads it. */
export interface NoticesOfSystem {
  /** Rejects with `NoticesRefused`. */
  begin(place: string, asked: AskedChannel, opts: CallOptions): Promise<NoticeChannel>
  /** The number of ours over there that goes to this address, for whoever did not hear the answer to `begin`. Absent: the system does not say. */
  find?(address: string, opts: CallOptions): Promise<NoticeChannel | null>
  /** The address to which one goes that is there already. Null: it is not there, or it belongs to somebody else. Absent: the system does not say. */
  goesTo?(there: string, opts: CallOptions): Promise<string | null>
  /** When it ends. Null: it is not there any more. Absent: the system does not say. */
  look?(there: string, opts: CallOptions): Promise<Date | null>
  /** For as long as the system allows, from now on. Null: it is not there any more. Absent: a new one has to take its place before it ends. */
  renew?(there: string, opts: CallOptions): Promise<Date | null>
  /** Also when it is not there any more. */
  end(channel: Pick<NoticeChannel, 'there' | 'aboutThere'>, opts: CallOptions): Promise<void>
}

/** A word that somebody can look up, and nothing else of what a system wrote. */
const wordOf = (value: unknown): string | null => ((word) => (word !== null && /^[\w.-]{1,80}$/.test(word) ? word : null))(textOf(value))
const jsonOf = (answer: SystemAnswer): Json => {
  try {
    return recordOf(answer.json())
  } catch {
    throw new ConnectorError('unavailable')
  }
}

export function noticesOf(kind: SystemWithNotices, reader: ConnectionReader, now: () => number): NoticesOfSystem {
  return kind === 'sharepoint' ? microsoft(reader, now) : google(reader, now)
}

// ── Microsoft ────────────────────────────────────────────────────────────────

function microsoft(reader: ConnectionReader, now: () => number): NoticesOfSystem {
  const lastMoment = () => new Date(now() + MICROSOFT_LONGEST_MS - CLOCKS_APART_MS).toISOString()
  const ask = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, { signal }: CallOptions, body?: Json, headers: Record<string, string> = {}) =>
    reader.request(path, { method, signal, timeoutMs: ASK_WITHIN_MS, headers: { ...(body && { 'content-type': 'application/json' }), ...headers }, ...(body && { body: JSON.stringify(body) }) })
  const at = (there: string) => `/subscriptions/${part(there)}`

  function channelOf(found: Json): NoticeChannel {
    const [there, endsAt] = [textOf(found.id), momentOf(found.expirationDateTime)]
    if (there === null || endsAt === null) throw new ConnectorError('unavailable')
    return { there, aboutThere: null, endsAt }
  }
  function refused(answer: SystemAnswer): Error {
    const { code, message } = recordOf(jsonOf(answer).error)
    const said = textOf(message) ?? ''
    if (answer.status === 409) return new NoticesRefused('taken', /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i.exec(said)?.[0] ?? null)
    if (answer.status === 403) return new NoticesRefused('rights_missing', wordOf(code))
    if (answer.status === 400 && /validation request/i.test(said)) return new NoticesRefused('not_reached', null)
    if (answer.status === 400 && /https/i.test(said)) return new NoticesRefused('not_https', null)
    return new NoticesRefused('refused', wordOf(code) ?? String(answer.status))
  }
  const endOf = async (answer: SystemAnswer): Promise<Date | null> => {
    if (answer.status === 404) return null
    if (answer.status !== 200) throw refused(answer)
    return channelOf(jsonOf(answer)).endsAt
  }

  async function resourceOf(place: string, opts: CallOptions): Promise<string> {
    if (!place.endsWith(PAGES)) return place
    const site = place.slice(0, -PAGES.length)
    const listId = await listOfPages(async (address) => {
      const answer = await ask('GET', address, opts)
      if (answer.status !== 200) throw refused(answer)
      return jsonOf(answer)
    }, decodeURIComponent(site.slice('/sites/'.length)))
    if (listId === null) throw new NoticesRefused('rights_missing')
    return `${site}/lists/${named(listId)}`
  }

  return {
    async begin(place, { address, proof }, opts) {
      const resource = await resourceOf(place, opts)
      const answer = await ask('POST', '/subscriptions', opts, { changeType: 'updated', notificationUrl: address, lifecycleNotificationUrl: address, resource, expirationDateTime: lastMoment(), clientState: proof },
        // without it nobody hears that somebody may not read a file any more. A list has no such word
        place.startsWith('/drives/') ? { prefer: 'includesecuritywebhooks' } : {})
      if (answer.status !== 201 && answer.status !== 200) throw refused(answer)
      return channelOf(jsonOf(answer))
    },
    async find(address, opts) {
      const seen = new Set<string>()
      for (let next: string | null = '/subscriptions'; next !== null && !seen.has(next); ) {
        seen.add(next)
        const answer = await ask('GET', next, opts)
        if (answer.status !== 200) throw refused(answer)
        const page = jsonOf(answer)
        const found = listOf(page.value).find((one) => one.notificationUrl === address)
        if (found) return channelOf(found)
        next = textOf(page['@odata.nextLink'])
      }
      return null
    },
    async goesTo(there, opts) {
      const answer = await ask('GET', at(there), opts)
      if (answer.status !== 200 && answer.status !== 404) throw refused(answer)
      return answer.status === 404 ? null : textOf(jsonOf(answer).notificationUrl)
    },
    look: async (there, opts) => endOf(await ask('GET', at(there), opts)),
    renew: async (there, opts) => endOf(await ask('PATCH', at(there), opts, { expirationDateTime: lastMoment() })),
    async end({ there }, opts) {
      const answer = await ask('DELETE', at(there), opts)
      if (answer.status !== 204 && answer.status !== 200 && answer.status !== 404) throw refused(answer)
    },
  }
}

// ── Google ───────────────────────────────────────────────────────────────────

const IN_DRIVE = { supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' }
const query = (fields: Readonly<Record<string, string>>): string => Object.entries(fields).map(([name, value]) => `${name}=${part(value)}`).join('&')

function google(reader: ConnectionReader, now: () => number): NoticesOfSystem {
  const refused = (answer: SystemAnswer): NoticesRefused => {
    const reason = googleReasonOf(answer)
    if (reason === 'push.webhookUrlNotHttps') return new NoticesRefused('not_https', null)
    // the owner of the project has to say once that this host is theirs
    if (reason === 'push.webhookUrlUnauthorized') return new NoticesRefused('refused', wordOf(reason))
    if (answer.status === 403 || answer.status === 404) return new NoticesRefused('rights_missing', wordOf(reason))
    return new NoticesRefused('refused', wordOf(reason) ?? String(answer.status))
  }
  const ask = async (path: string, body: Json | null, { signal }: CallOptions): Promise<SystemAnswer> =>
    reader.request(path, { signal, timeoutMs: ASK_WITHIN_MS, ...(body && { method: 'POST' as const, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })

  return {
    async begin(driveId, { id, address, proof }, opts) {
      const first = await ask(`/changes/startPageToken?${query({ driveId, supportsAllDrives: 'true' })}`, null, opts)
      if (first.status !== 200) throw refused(first)
      const pageToken = textOf(jsonOf(first).startPageToken)
      if (pageToken === null) throw new ConnectorError('unavailable')
      const until = now() + GOOGLE_LONGEST_MS - CLOCKS_APART_MS
      const answer = await ask(`/changes/watch?${query({ pageToken, driveId, ...IN_DRIVE, includeRemoved: 'true' })}`, { id, type: 'web_hook', address, token: proof, expiration: String(until) }, opts)
      if (answer.status !== 200) throw refused(answer)
      const found = jsonOf(answer)
      const ends = Number(found.expiration)
      const aboutThere = textOf(found.resourceId)
      if (aboutThere === null) throw new ConnectorError('unavailable')
      return { there: id, aboutThere, endsAt: new Date(Number.isFinite(ends) && ends > 0 ? ends : until) }
    },
    async end({ there, aboutThere }, opts) {
      // it ends by itself within a week
      if (aboutThere === null) return
      const answer = await ask('/channels/stop', { id: there, resourceId: aboutThere }, opts)
      if (answer.status !== 204 && answer.status !== 200 && answer.status !== 404) throw refused(answer)
    },
  }
}
