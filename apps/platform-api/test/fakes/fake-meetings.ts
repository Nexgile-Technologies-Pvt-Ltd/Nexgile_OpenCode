/**
 * Where people have their meetings, for tests and the local stack (KNW-6, #1945): Microsoft Teams, Zoom and Google Meet, as far as Nexgile
 * asks them with the account of one person, as each documents it (read on 28 and again on 31 December 2026, the pages stand in `documented.ts`).
 *
 * | Place | Signing in | What is asked |
 * |---|---|---|
 * | `teams` | `login.microsoftonline.com/{tenant}/oauth2/v2.0/token` | `graph.microsoft.com/v1.0/me/calendarView`, `/me/onlineMeetings`, their `/transcripts` and `/content` |
 * | `zoom` | `zoom.us/oauth/token`, `/oauth/revoke` | `api.zoom.us/v2/users/me/recordings`, `/past_meetings/{uuid}/participants`, a download from `us02web.zoom.us` |
 * | `meet` | `oauth2.googleapis.com/token`, `/revoke` | `www.googleapis.com/calendar/v3/calendars/primary/events`, `meet.googleapis.com/v2/conferenceRecords` and below |
 *
 * - **Whose meetings.** Each person sees those that they invited to or were invited to; in Zoom the ones that they hosted themselves.
 * - **A series** is one meeting with one list of transcripts in Teams, one number in Zoom, one code in Google Meet, as it is there.
 * - **Transcripts** come in stretches (`write`), which are ready at once or later; a meeting can be deleted, and so can its transcript.
 * - **Rights.** Who signs in gives those that the address asked for, or fewer (`withholds`); a call without the right it needs is refused.
 *
 * **They are strict** (SWI-3, #2273). An access ends after an hour, a renewal token is good once, a code once and only with its secret. An id of
 * Zoom with a slash that is not written twice over is not found, and its list has a person's own notes and uploads beside the recordings unless
 * it is asked for these alone. Google says when a transcript has ended and when it is written (`hasEnded`), and has only a part of its lines in
 * between. `readyAt` is when a place has written something down: 2 to 40 minutes after the end, as a rule. Nobody may ask more often than a
 * place allows (`mostAMinute`). `without`: accounts without a calendar, or without recordings in the cloud. Every refusal has the words, the
 * numbers and the headers that the place documents for it.
 *
 * Give it to `serveSources` **before** another fake that answers for the same hosts. `beside` answers a sign-in that is not one of a person,
 * such as a service account's of Google Drive.
 */
import { createHash } from 'node:crypto'
import { graphError, guidOf } from './fake-graph.ts'
import { createFakeSignIn, type FakeSignIn } from './fake-sign-in.ts'
import { countOf, pageOf, type SourceAnswer, type SourceFake, type SourceRequest } from './source-server.ts'

export interface FakeMeetingPerson {
  name: string
  address: string
}
/** Somebody who came; without an address they had no account there. */
export interface FakeGuest {
  name: string
  address?: string
  telephone?: boolean
}
export interface FakeLine {
  speaker: string | null
  /** Seconds since the stretch began. */
  at: number
  text: string
}
export interface FakeStretch {
  readonly id: string
  startedAt: Date
  lines: readonly FakeLine[]
  /** Until then the place says that it is being written. */
  isReady: boolean
  /** Of one that is not ready: nobody speaks any more, and the place has not written it down yet (Google). */
  hasEnded: boolean
}
export interface FakeMeeting {
  readonly id: string
  name: string
  readonly series: string | null
  readonly host: FakeMeetingPerson
  readonly invited: readonly FakeMeetingPerson[]
  came: readonly FakeGuest[]
  startedAt: Date
  /** As it was planned. */
  endedAt: Date
  isCancelled: boolean
  /** It is on in Google Meet: its record there has no end. */
  isOn: boolean
  /** Deleted there, with all that was in it. */
  isGone: boolean
  /** Marked as private in the calendar. */
  isPrivate: boolean
  /** Who may not read its transcript, by address. */
  closedTo: ReadonlySet<string>
  stretches: FakeStretch[]
}

export interface MeetOptions {
  name: string
  by: FakeMeetingPerson
  with?: readonly FakeMeetingPerson[]
  /** Absent: everybody who was invited. */
  came?: readonly FakeGuest[]
  at: Date
  minutes?: number
  series?: string
  id?: string
  isPrivate?: boolean
  closedTo?: readonly string[]
}

export type MeetingPlaceName = 'teams' | 'zoom' | 'meet'

export interface FakeMeetingPlace {
  readonly place: MeetingPlaceName
  readonly signIn: FakeSignIn
  readonly meetings: FakeMeeting[]
  meet(options: MeetOptions): FakeMeeting
  /** What was said in one stretch, `from` seconds after the meeting began. */
  write(meeting: FakeMeeting, lines: readonly FakeLine[], options?: { from?: number; isReady?: boolean; readyAt?: Date }): FakeStretch
  /** The transcript is deleted, the meeting stays. */
  forget(meeting: FakeMeeting): void
  /** An app that an administrator made there. `mayAlone`: rights that it has without a person (Microsoft). */
  app(options: { id: string; secret: string; redirect: string; mayAlone?: readonly string[] }): void
  /** The person agrees at the page that the product opened, or does not (null); `withholds`: rights that they leave out. */
  answer(address: string, person: string | null, options?: { withholds?: readonly string[] }): string
  /** Teams: a rule of the company there that keeps transcripts from programs. */
  rule: 'GraphAccessToTranscriptsDisabled' | 'SpeakerAttributionNotAllowed' | null
  /** Zoom: the plan tells nobody who was in a meeting. */
  hidesPeople: boolean
  /** Zoom: so long after its end a meeting has everybody in it with 0 seconds, as nobody has counted yet. */
  countsAfterMs: number
  /** The accounts of these people, by address, have no calendar (Microsoft, Google), or no recordings in the cloud (Zoom). */
  readonly without: Set<string>
  /** A rule of the company there keeps programs out: of the calendar at Google, of all of Graph at Microsoft. */
  keepsOut: boolean
  /** Google: these two are turned on in the app's project one by one. */
  readonly off: Set<'calendar' | 'meet'>
  /** So often a person's account may be asked in a minute. */
  mostAMinute: number
  /** Items in a page of a list, at most; for tests of long lists. */
  page: number
}
export interface FakeMeetings extends SourceFake {
  readonly teams: FakeMeetingPlace
  readonly zoom: FakeMeetingPlace
  readonly meet: FakeMeetingPlace
}

export const MEETING_HOSTS = ['login.microsoftonline.com', 'graph.microsoft.com', 'zoom.us', 'api.zoom.us', 'us02web.zoom.us', 'oauth2.googleapis.com', 'www.googleapis.com', 'meet.googleapis.com'] as const
/** The company at Microsoft where these people have their accounts. */
export const MEETINGS_TENANT = 'acme-meetings.onmicrosoft.com'

const GRAPH = 'https://graph.microsoft.com/v1.0'
/** Microsoft's word for a transcript in which nobody has a name. */
const WITHOUT_NAMES = 'application/vnd.microsoft.graph.transcript+text'
/** Google allows 600 reads a minute, Graph 10,000 requests in ten and a paid plan of Zoom 20 a second. */
const MOST_A_MINUTE: Readonly<Record<MeetingPlaceName, number>> = { teams: 1000, zoom: 1200, meet: 600 }
const ZOOM_RIGHTS = ['cloud_recording:read:list_user_recordings', 'meeting:read:list_past_participants']
const TOKEN_PATHS: Readonly<Record<string, { place: MeetingPlaceName; path: '/token' | '/revoke' }>> = {
  [`login.microsoftonline.com/${MEETINGS_TENANT}/oauth2/v2.0/token`]: { place: 'teams', path: '/token' },
  'zoom.us/oauth/token': { place: 'zoom', path: '/token' },
  'zoom.us/oauth/revoke': { place: 'zoom', path: '/revoke' },
  'oauth2.googleapis.com/token': { place: 'meet', path: '/token' },
  'oauth2.googleapis.com/revoke': { place: 'meet', path: '/revoke' },
}

const DAY_MS = 86_400_000
const short = (text: string, length = 22) => createHash('sha256').update(text).digest('base64url').replace(/[_-]/g, 'x').slice(0, length)
const lower = (text: string) => text.toLowerCase()
const iso = (at: Date) => at.toISOString().replace(/\.\d{3}Z$/, 'Z')
/** Zoom's own ids of a meeting: some have a slash in them. */
const uuidOf = (text: string) => createHash('md5').update(text).digest('base64')
/** Microsoft, in the time of a transcript. */
const exact = (at: Date) => at.toISOString().replace('Z', '0000Z')
const clock = (seconds: number) => new Date(Math.max(0, seconds) * 1000).toISOString().slice(11, 23)
const lastsUntil = (lines: readonly FakeLine[], i: number) => (lines[i + 1]?.at ?? lines[i]!.at + 6) - 0.5

export function createFakeMeetings({ now = Date.now, beside }: { now?: () => number; beside?: SourceFake } = {}): FakeMeetings {
  const places = { teams: placeNamed('teams', 'login.microsoftonline.com'), zoom: placeNamed('zoom', 'zoom.us'), meet: placeNamed('meet', 'accounts.google.com') }
  /** Programs at Microsoft with the rights they have by themselves. */
  const alone = new Map<string, readonly string[]>()
  const rights = new Map<string, ReadonlySet<string>>()

  function placeNamed(place: MeetingPlaceName, host: string): FakeMeetingPlace {
    const signIn = createFakeSignIn({ host, now })
    let count = 0
    return {
      place,
      signIn,
      meetings: [],
      rule: null,
      hidesPeople: false,
      countsAfterMs: 0,
      without: new Set(),
      keepsOut: false,
      off: new Set(),
      mostAMinute: MOST_A_MINUTE[place],
      page: 100,
      meet({ name, by, with: others = [], came, at, minutes = 45, series, id, isPrivate = false, closedTo = [] }) {
        const text = `${place} ${++count} ${name}`
        const meeting: FakeMeeting = {
          id: id ?? (place === 'zoom' ? uuidOf(text) : short(text)),
          name,
          series: series ?? null,
          host: by,
          invited: others,
          came: came ?? [by, ...others],
          startedAt: at,
          endedAt: new Date(at.getTime() + minutes * 60_000),
          isCancelled: false,
          isOn: false,
          isGone: false,
          isPrivate,
          closedTo: new Set(closedTo.map(lower)),
          stretches: [],
        }
        this.meetings.push(meeting)
        return meeting
      },
      write(meeting, lines, { from = 0, isReady = true, readyAt } = {}) {
        let isSaid = isReady
        const stretch: FakeStretch = {
          id: short(`${meeting.id} ${meeting.stretches.length} ${from}`),
          startedAt: new Date(meeting.startedAt.getTime() + from * 1000),
          lines,
          get isReady() {
            return readyAt === undefined ? isSaid : now() >= readyAt.getTime()
          },
          set isReady(is) {
            isSaid = is
          },
          // one that is written at a time is over with its meeting
          hasEnded: readyAt !== undefined,
        }
        meeting.stretches.push(stretch)
        return stretch
      },
      forget: (meeting) => void (meeting.stretches = []),
      app({ id, secret, redirect, mayAlone = [] }) {
        signIn.addClient(id, secret, redirect)
        alone.set(id, mayAlone)
      },
      answer(address, person, { withholds = [] } = {}) {
        const url = new URL(address)
        // Zoom's app says what it asks for, and nobody can leave one out
        const asked = place === 'zoom' ? ZOOM_RIGHTS : (url.searchParams.get('scope') ?? '').split(' ').filter((right) => right && right !== 'offline_access')
        const given = asked.filter((right) => !withholds.some((w) => right.endsWith(w)))
        url.searchParams.set('scope', given.join(' '))
        if (person !== null) rights.set(`${place} ${lower(person)}`, new Set(given.map((right) => right.replace(`${new URL(GRAPH).origin}/`, ''))))
        const back = new URL(signIn.answer(url.href, person && lower(person)))
        // only Google says whose answer it is
        if (place !== 'meet') back.searchParams.delete('iss')
        return back.href
      },
    }
  }

  const hostsOf = new Set<string>(MEETING_HOSTS)
  const isOurs = (host: string, path: string): boolean => {
    if (`${host}${path}` in TOKEN_PATHS) return true
    if (host === 'login.microsoftonline.com') return path.startsWith(`/${MEETINGS_TENANT}/`)
    if (host === 'graph.microsoft.com') return path.startsWith('/v1.0/me/calendarView') || path.startsWith('/v1.0/me/onlineMeetings')
    if (host === 'www.googleapis.com') return path.startsWith('/calendar/')
    return hostsOf.has(host)
  }

  const placeAt = (host: string): MeetingPlaceName => (host.endsWith('zoom.us') ? 'zoom' : host.endsWith('googleapis.com') ? 'meet' : 'teams')
  /** Zoom's numbers: one status has many of them. */
  const zoomSays = (status: number, code: number, message: string): SourceAnswer => ({ status, body: { code, message } })
  const failureOf = (place: MeetingPlaceName, status: number, code?: string): SourceAnswer => {
    if (place === 'zoom') {
      if (status === 401) return zoomSays(401, 124, 'Invalid access token.')
      if (status === 404) return zoomSays(404, 3301, 'This recording does not exist.')
      if (status === 429) return { ...zoomSays(429, 429, 'You have reached the maximum per-second rate limit for this API. Try again later.'), headers: { 'x-ratelimit-category': 'Medium', 'x-ratelimit-type': 'QPS', 'x-ratelimit-limit': '20', 'x-ratelimit-remaining': '0' } }
      return zoomSays(status, status, 'The request was refused.')
    }
    if (place === 'meet') {
      const message = 'The request was refused.'
      // the calendar says why in a list, the newer interface of Meet in its details
      if (code && /^[a-z]/.test(code)) return { status, body: { error: { errors: [{ domain: 'usageLimits', reason: code, message }], code: status, message } } }
      const canonical = { 400: 'INVALID_ARGUMENT', 401: 'UNAUTHENTICATED', 403: 'PERMISSION_DENIED', 404: 'NOT_FOUND', 429: 'RESOURCE_EXHAUSTED' }[status] ?? 'UNAVAILABLE'
      return { status, body: { error: { code: status, message, status: canonical, ...(code ? { details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: code, domain: 'googleapis.com' }] } : {}) } } }
    }
    const graphs = { 400: 'BadRequest', 401: 'InvalidAuthenticationToken', 403: 'Forbidden', 404: 'NotFound', 429: 'TooManyRequests' }[status] ?? 'ServiceUnavailable'
    const answer = graphError(status, graphs, 'The request was refused.', now())
    if (code) (answer.body as { error: { innerError: Record<string, unknown> } }).error.innerError.code = code
    return status === 429 ? { ...answer, headers: { ...answer.headers, 'retry-after': '10' } } : answer
  }

  /** When each account was asked in the last minute. */
  const askedAt = new Map<string, number[]>()
  function isTooOften(place: MeetingPlaceName, person: string): boolean {
    const key = `${place} ${person}`
    const times = (askedAt.get(key) ?? []).filter((at) => at > now() - 60_000)
    askedAt.set(key, times)
    if (times.length >= places[place].mostAMinute) return true
    times.push(now())
    return false
  }

  /** The person whose access the request has, with the right that the call needs. */
  function personOf(request: SourceRequest, place: MeetingPlaceName, right: string): string | SourceAnswer {
    const access = /^Bearer (.+)$/i.exec(request.headers.authorization ?? '')?.[1] ?? null
    const person = places[place].signIn.personOf(access, null as never)
    if (!person) return failureOf(place, 401)
    // Google says it for the calendar with a 403, and with the word of the calendar
    if (isTooOften(place, person)) return place === 'meet' && right.includes('calendar') ? failureOf('meet', 403, 'rateLimitExceeded') : failureOf(place, 429)
    if (![...(rights.get(`${place} ${person}`) ?? [])].some((given) => given === right)) return place === 'zoom' ? zoomSays(400, 4711, `Invalid access token, does not contain scopes:[${right}].`) : failureOf(place, 403, place !== 'meet' ? undefined : right.includes('calendar') ? 'insufficientPermissions' : 'ACCESS_TOKEN_SCOPE_INSUFFICIENT')
    if (place === 'teams' && places.teams.keepsOut) return failureOf('teams', 403, 'insufficient_claims')
    return person
  }

  const isIn = (meeting: FakeMeeting, person: string) => !meeting.isGone && [meeting.host, ...meeting.invited].some((p) => lower(p.address) === person)
  const between = (place: MeetingPlaceName, person: string, from: number, to: number) =>
    places[place].meetings.filter((m) => isIn(m, person) && m.startedAt.getTime() < to && m.endedAt.getTime() > from).sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())

  // ── Microsoft ──────────────────────────────────────────────────────────────

  const joinOf = (m: FakeMeeting) => `https://teams.microsoft.com/l/meetup-join/19%3ameeting_${short(m.series ?? m.id, 32)}%40thread.v2/0?context=%7b%22Tid%22%3a%22${guidOf(MEETINGS_TENANT)}%22%7d`
  const mailbox = (p: FakeMeetingPerson) => ({ emailAddress: { name: p.name, address: p.address } })

  function microsoftToken(request: SourceRequest): SourceAnswer | null {
    const form = new URLSearchParams(Buffer.from(request.body).toString())
    if (form.get('grant_type') !== 'client_credentials') return null
    const id = form.get('client_id') ?? ''
    const refuse = (error: string, number: number, text: string): SourceAnswer => ({
      status: number === 7000215 ? 401 : 400,
      body: { error, error_description: `AADSTS${number}: ${text}`, error_codes: [number], timestamp: new Date(now()).toISOString().slice(0, 19).replace('T', ' '), trace_id: guidOf(`trace:${now()}`), correlation_id: guidOf(`trace:${now()}`) },
    })
    const client = places.teams.signIn.clients.get(id)
    if (!client) return refuse('unauthorized_client', 700016, 'Application was not found in the directory.')
    if (client.secret !== form.get('client_secret')) return refuse('invalid_client', 7000215, 'Invalid client secret provided.')
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const roles = alone.get(id) ?? []
    return { status: 200, body: { token_type: 'Bearer', expires_in: 3599, access_token: `${part({ alg: 'none' })}.${part({ appid: id, ...(roles.length > 0 ? { roles } : {}) })}.made-up` } }
  }

  function graph(request: SourceRequest): SourceAnswer {
    const { teams } = places
    const { searchParams: query } = request.url
    const path = decodeURIComponent(request.url.pathname.slice('/v1.0/me'.length))
    if (path === '/calendarView') {
      const person = personOf(request, 'teams', 'Calendars.ReadBasic')
      if (typeof person !== 'string') return person
      if (teams.without.has(person)) return graphError(404, 'MailboxNotEnabledForRESTAPI', 'The mailbox is either inactive, soft-deleted, or is hosted on-premise.', now())
      const [from, to] = [query.get('startDateTime'), query.get('endDateTime')].map((at) => Date.parse(at ?? ''))
      if (Number.isNaN(from) || Number.isNaN(to)) return failureOf('teams', 400)
      const start = countOf(query.get('$skip'), 0, 1e6, 0)
      const { page, next } = pageOf(between('teams', person, from!, to!), start, Math.min(teams.page, countOf(query.get('$top'), 10, 1000)))
      const zone = /timezone="([^"]+)"/.exec(request.headers.prefer ?? '')?.[1] ?? 'UTC'
      const fields = new Set((query.get('$select') ?? '').split(',').filter(Boolean))
      const after = new URL(request.url)
      after.searchParams.set('$skip', String(next))
      return {
        status: 200,
        body: {
          '@odata.context': `${GRAPH}/$metadata#users('me')/calendarView`,
          value: page.map((m) => {
            const event: Record<string, unknown> = {
              id: `AAMk${short(m.id, 40)}`,
              subject: m.name,
              start: { dateTime: `${m.startedAt.toISOString().slice(0, 23)}0000`, timeZone: zone },
              end: { dateTime: `${m.endedAt.toISOString().slice(0, 23)}0000`, timeZone: zone },
              type: m.series ? 'occurrence' : 'singleInstance',
              sensitivity: m.isPrivate ? 'private' : 'normal',
              seriesMasterId: m.series ? `AAMk${short(m.series, 40)}` : null,
              isOnlineMeeting: true,
              isCancelled: m.isCancelled,
              onlineMeetingUrl: null,
              onlineMeeting: { joinUrl: joinOf(m) },
              organizer: mailbox(m.host),
              isOrganizer: m.host.address === person,
              attendees: m.invited.map((p) => ({ type: 'required', status: { response: 'none', time: '0001-01-01T00:00:00Z' }, ...mailbox(p) })),
            }
            return { '@odata.etag': `W/"${short(m.id, 12)}"`, ...Object.fromEntries(Object.entries(event).filter(([name]) => name === 'id' || fields.size === 0 || fields.has(name))) }
          }),
          ...(next === null ? {} : { '@odata.nextLink': after.href }),
        },
      }
    }
    const ofJoin = /^JoinWebUrl eq '(.+)'$/.exec(query.get('$filter') ?? '')?.[1]
    if (path === '/onlineMeetings' && ofJoin) {
      const person = personOf(request, 'teams', 'OnlineMeetings.Read')
      if (typeof person !== 'string') return person
      const found = teams.meetings.find((m) => joinOf(m) === ofJoin.replaceAll("''", "'") && isIn(m, person))
      return { status: 200, body: { '@odata.context': `${GRAPH}/$metadata#users('me')/onlineMeetings`, value: found ? [{ id: `MSo${short(found.series ?? found.id, 40)}`, creationDateTime: iso(found.startedAt), startDateTime: iso(found.startedAt), endDateTime: iso(found.endedAt), joinWebUrl: joinOf(found), subject: found.name }] : [] } }
    }
    const asked = /^\/onlineMeetings\/([^/]+)\/transcripts(?:\/([^/]+)\/content)?$/.exec(path)
    if (!asked) return failureOf('teams', 404)
    const person = personOf(request, 'teams', 'OnlineMeetingTranscript.Read.All')
    if (typeof person !== 'string') return person
    // a series is one meeting there
    const those = teams.meetings.filter((m) => `MSo${short(m.series ?? m.id, 40)}` === asked[1] && isIn(m, person))
    if (those.length === 0) return failureOf('teams', 404)
    if (teams.rule === 'GraphAccessToTranscriptsDisabled') return failureOf('teams', 403, teams.rule)
    // whoever made it chose who may open what is written down
    if (those.every((m) => m.closedTo.has(person))) return failureOf('teams', 403)
    const written = those.flatMap((m) => m.stretches.filter((s) => s.isReady)).sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())
    if (asked[2] === undefined) {
      const { page, next } = pageOf(written, countOf(query.get('$skiptoken'), 0, 1e6, 0), teams.page)
      const after = new URL(request.url)
      after.searchParams.set('$skiptoken', String(next))
      const at = `${GRAPH}/me/onlineMeetings/${asked[1]}/transcripts`
      return {
        status: 200,
        body: {
          '@odata.context': `${GRAPH}/$metadata#users('me')/onlineMeetings('${asked[1]}')/transcripts`,
          '@odata.count': page.length,
          value: page.map((s) => ({ id: s.id, meetingId: asked[1], callId: guidOf(`call:${s.id}`), contentCorrelationId: guidOf(`content:${s.id}`), transcriptContentUrl: `${at}/${s.id}/content`, createdDateTime: exact(s.startedAt), endDateTime: exact(new Date(s.startedAt.getTime() + (s.lines.at(-1)?.at ?? 0) * 1000)), meetingOrganizer: null })),
          ...(next === null ? {} : { '@odata.nextLink': after.href }),
        },
      }
    }
    const stretch = written.find((s) => s.id === asked[2])
    if (!stretch) return failureOf('teams', 404)
    const wants = query.get('$format') ?? request.headers.accept ?? 'text/vtt'
    if (wants.includes(WITHOUT_NAMES)) return { status: 200, headers: { 'content-type': WITHOUT_NAMES }, body: namelessOf(stretch) }
    if (teams.rule) {
      const refused = failureOf('teams', 403, teams.rule)
      // Microsoft's own page about errors writes it like this, and its answers in the other way
      const { innerError, ...error } = (refused.body as { error: { innerError: unknown } }).error
      return { ...refused, body: { error: { ...error, innererror: innerError } } }
    }
    return { status: 200, headers: { 'content-type': 'text/vtt' }, body: vttOf(stretch) }
  }

  /** As the page about the content of a transcript shows it: no first line, and an empty one between the time and the words. */
  const namelessOf = ({ lines }: FakeStretch) => lines.map((l, i) => `${clock(l.at)} --> ${clock(lastsUntil(lines, i))} \n\n${l.text} \n\n`).join('')

  const vttOf = ({ lines }: FakeStretch) => `WEBVTT\n\n${lines.map((l, i) => `${clock(l.at)} --> ${clock(lastsUntil(lines, i))}\n${l.speaker ? `<v ${l.speaker}>${l.text}</v>` : l.text}`).join('\n\n')}\n`

  // ── Zoom ───────────────────────────────────────────────────────────────────

  function zoom(request: SourceRequest): SourceAnswer {
    const { zoom: at } = places
    const { pathname, searchParams: query } = request.url
    const file = /^\/rec\/download\/([^/]+)$/.exec(pathname)?.[1]
    const person = personOf(request, 'zoom', pathname.startsWith('/v2/past_meetings/') ? ZOOM_RIGHTS[1]! : ZOOM_RIGHTS[0]!)
    if (typeof person !== 'string') return person
    const mine = at.meetings.filter((m) => !m.isGone && lower(m.host.address) === person)
    if (at.without.has(person)) return zoomSays(400, 200, 'Only available for paid account.')
    if (file) {
      const stretch = mine.flatMap((m) => m.stretches).find((s) => s.id === file)
      // Zoom's own transcripts have who speaks before the words
      return stretch
        ? { status: 200, headers: { 'content-type': 'text/vtt' }, body: `WEBVTT\n\n${stretch.lines.map((l, i) => `${i + 1}\n${clock(l.at)} --> ${clock(lastsUntil(stretch.lines, i))}\n${l.speaker ? `${l.speaker}: ` : ''}${l.text}`).join('\n\n')}\n` }
        : failureOf('zoom', 404)
    }
    if (pathname === '/v2/users/me/recordings') {
      const [from, to] = [query.get('from'), query.get('to')].map((day) => Date.parse(`${day}T00:00:00Z`))
      if (Number.isNaN(from) || Number.isNaN(to) || to! - from! > 31 * DAY_MS) return { status: 400, body: { code: 300, message: 'The date range must be within a month.' } }
      const source = query.get('recording_source_type')
      if (source !== null && source !== 'cloud_recording_only' && source !== 'my_notes_recording_only') return zoomSays(400, 300, 'Validation Failed.')
      const found = mine.filter((m) => m.stretches.length > 0 && m.startedAt.getTime() >= from! && m.startedAt.getTime() < to! + DAY_MS).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
      const size = Math.min(at.page, countOf(query.get('page_size'), 30, 300))
      const { page, next } = pageOf(found, countOf(query.get('next_page_token'), 0, 1e6, 0), size)
      return {
        status: 200,
        body: {
          from: query.get('from'),
          to: query.get('to'),
          page_count: Math.ceil(found.length / size),
          page_size: size,
          total_records: found.length,
          next_page_token: next === null ? '' : String(next),
          meetings: [...(source === null ? page.slice(0, 1).flatMap(notMeetings) : []), ...page.map((m) => {
            return {
              uuid: m.id,
              id: numberOf(m.series ?? m.id),
              account_id: short(MEETINGS_TENANT),
              host_id: short(m.host.address),
              topic: m.name,
              type: m.series ? '8' : '2',
              start_time: iso(m.startedAt),
              timezone: 'UTC',
              duration: Math.round((m.endedAt.getTime() - m.startedAt.getTime()) / 60_000),
              total_size: 1000 * m.stretches.length,
              recording_count: m.stretches.length * 2,
              share_url: `https://us02web.zoom.us/rec/share/${short(m.id, 40)}`,
              recording_files: m.stretches.flatMap((s) => {
                const end = iso(new Date(Math.min(m.endedAt.getTime(), s.startedAt.getTime() + ((s.lines.at(-1)?.at ?? 0) + 10) * 1000)))
                const about = { meeting_id: m.id, recording_start: iso(s.startedAt), recording_end: end }
                return [
                  { id: `${s.id}-v`, ...about, file_type: 'MP4', file_extension: 'MP4', file_size: 100_000, play_url: `https://us02web.zoom.us/rec/play/${s.id}`, download_url: `https://us02web.zoom.us/rec/download/${s.id}-v`, status: 'completed', recording_type: 'shared_screen_with_speaker_view' },
                  { id: s.id, ...about, file_type: 'TRANSCRIPT', file_extension: 'VTT', file_size: 1000, play_url: `https://us02web.zoom.us/rec/play/${s.id}`, download_url: `https://us02web.zoom.us/rec/download/${s.id}`, status: s.isReady ? 'completed' : 'processing', recording_type: 'audio_transcript' },
                ]
              }),
            }
          })],
        },
      }
    }
    const past = /^\/v2\/past_meetings\/([^/]+)\/participants$/.exec(pathname)?.[1]
    if (!past) return failureOf('zoom', 404)
    if (at.hidesPeople) return { status: 400, body: { code: 200, message: 'Only available for Paid or ZMP account.' } }
    // an id with a slash in it has to be written twice over
    const once = decodeURIComponent(past)
    const id = /%2F/i.test(once) ? decodeURIComponent(once) : once.includes('/') ? null : once
    const meeting = mine.find((m) => m.id === id)
    if (!meeting) return zoomSays(404, 3001, 'Meeting does not exist.')
    if (meeting.endedAt.getTime() > now()) return zoomSays(400, 300, 'Cannot access meeting information.')
    const isCounted = now() >= meeting.endedAt.getTime() + at.countsAfterMs
    const { page, next } = pageOf(meeting.came, countOf(query.get('next_page_token'), 0, 1e6, 0), Math.min(at.page, countOf(query.get('page_size'), 30, 300)))
    const isInside = (guest: FakeGuest) => guest.address !== undefined && guest.address.split('@')[1] === meeting.host.address.split('@')[1]
    return {
      status: 200,
      body: {
        page_count: 1,
        page_size: page.length,
        total_records: meeting.came.length,
        next_page_token: next === null ? '' : String(next),
        participants: page.map((g) => ({ id: g.address ? short(g.address) : '', name: g.name, user_id: String(numberOf(g.name) % 1e8), registrant_id: '', user_email: g.address ?? '', join_time: iso(meeting.startedAt), leave_time: iso(meeting.endedAt), duration: isCounted ? (meeting.endedAt.getTime() - meeting.startedAt.getTime()) / 1000 : 0, failover: false, status: 'in_meeting', internal_user: isInside(g) })),
      },
    }
  }
  /** Notes that somebody took by themselves, and a file that they uploaded: Zoom lists both beside the meetings of the same time. */
  const notMeetings = (m: FakeMeeting) =>
    (['96', '99'] as const).map((type) => ({
      uuid: uuidOf(`${type} ${m.id}`), id: numberOf(`${type} ${m.id}`), account_id: short(MEETINGS_TENANT), host_id: short(m.host.address), topic: `${m.name}, ${type === '96' ? 'my own notes' : 'an uploaded file'}`, type,
      start_time: iso(m.startedAt), timezone: 'UTC', duration: 5, total_size: 1000, recording_count: 1, share_url: `https://us02web.zoom.us/rec/share/${short(`${type} ${m.id}`, 40)}`, recording_files: [],
    }))
  const numberOf = (text: string) => 80_000_000_000 + (Number.parseInt(createHash('sha256').update(text).digest('hex').slice(0, 8), 16) % 9_999_999_999)

  // ── Google ─────────────────────────────────────────────────────────────────

  const codeOf = (m: FakeMeeting) => {
    const letters = [...createHash('sha256').update(m.series ?? m.id).digest('hex')].map((c) => String.fromCharCode(97 + Number.parseInt(c, 16)))
    return `${letters.slice(0, 3).join('')}-${letters.slice(3, 7).join('')}-${letters.slice(7, 10).join('')}`
  }
  const recordOf = (m: FakeMeeting) => `conferenceRecords/${short(m.id, 36)}`
  /** A person of Google's directory by its id alone: the address is told nobody. */
  const guestOf = (m: FakeMeeting, g: FakeGuest) => `${recordOf(m)}/participants/${numberOf(g.address ?? g.name)}`

  function google(request: SourceRequest): SourceAnswer {
    const { meet } = places
    const { pathname, searchParams: query } = request.url
    const start = countOf(query.get('pageToken'), 0, 1e6, 0)
    const list = (name: string, all: readonly object[], size: number): SourceAnswer => {
      const { page, next } = pageOf(all, start, Math.min(meet.page, size))
      return { status: 200, body: { ...(page.length > 0 ? { [name]: page } : {}), ...(next === null ? {} : { nextPageToken: String(next) }) } }
    }
    if (request.host === 'www.googleapis.com') {
      const person = personOf(request, 'meet', 'https://www.googleapis.com/auth/calendar.events.owned.readonly')
      if (typeof person !== 'string') return person
      if (meet.off.has('calendar')) return failureOf('meet', 403, 'accessNotConfigured')
      if (meet.keepsOut) return failureOf('meet', 403, 'domainPolicy')
      // no page of Google's names it, and people who met it do (https://groups.google.com/g/google-calendar-api/c/ODJ_z2bYqjM)
      if (meet.without.has(person)) return failureOf('meet', 403, 'notACalendarUser')
      if (pathname !== '/calendar/v3/calendars/primary/events') return failureOf('meet', 404)
      const [from, to] = [query.get('timeMin'), query.get('timeMax')].map((at) => Date.parse(at ?? ''))
      if (Number.isNaN(from) || Number.isNaN(to) || query.get('singleEvents') !== 'true') return failureOf('meet', 400)
      const events = between('meet', person, from!, to!).map((m) => ({
        id: short(m.id, 26),
        status: m.isCancelled ? 'cancelled' : 'confirmed',
        // Google leaves it out where nobody chose one
        ...(m.isPrivate ? { visibility: 'private' } : {}),
        summary: m.name,
        start: { dateTime: iso(m.startedAt), timeZone: 'UTC' },
        end: { dateTime: iso(m.endedAt), timeZone: 'UTC' },
        ...(m.series ? { recurringEventId: short(m.series, 26) } : {}),
        // only where it is so
        organizer: { email: m.host.address, displayName: m.host.name, ...(m.host.address === person ? { self: true } : {}) },
        attendees: [m.host, ...m.invited].map((p) => ({ email: p.address, displayName: p.name, ...(p.address === person ? { self: true } : {}) })),
        conferenceData: { conferenceId: codeOf(m), conferenceSolution: { key: { type: 'hangoutsMeet' } } },
      }))
      const { page, next } = pageOf(events, start, Math.min(meet.page, countOf(query.get('maxResults'), 250, 2500)))
      return { status: 200, body: { items: page, ...(next === null ? {} : { nextPageToken: String(next) }) } }
    }
    const person = personOf(request, 'meet', 'https://www.googleapis.com/auth/meetings.space.readonly')
    if (typeof person !== 'string') return person
    if (meet.off.has('meet')) return failureOf('meet', 403, 'SERVICE_DISABLED')
    const size = countOf(query.get('pageSize'), 25, 250)
    if (pathname === '/v2/conferenceRecords') {
      const asked = /^space\.meeting_code = "([^"]+)" AND start_time>="([^"]+)" AND start_time<="([^"]+)"$/.exec(query.get('filter') ?? '')
      if (!asked) return failureOf('meet', 400)
      const took = meet.meetings.filter((m) => isIn(m, person) && codeOf(m) === asked[1] && m.startedAt.getTime() >= Date.parse(asked[2]!) && m.startedAt.getTime() <= Date.parse(asked[3]!) && m.startedAt.getTime() <= now())
      return list('conferenceRecords', took.map((m) => ({ name: recordOf(m), startTime: m.startedAt.toISOString(), ...(m.isOn || m.endedAt.getTime() > now() ? {} : { endTime: m.endedAt.toISOString() }), expireTime: new Date(m.endedAt.getTime() + 30 * DAY_MS).toISOString(), space: `spaces/${short(codeOf(m), 16)}` })), size)
    }
    const below = /^\/v2\/(conferenceRecords\/[^/]+)\/(participants|transcripts)(?:\/([^/]+)\/entries)?$/.exec(pathname)
    const meeting = below && meet.meetings.find((m) => recordOf(m) === below[1] && isIn(m, person))
    if (!meeting) return failureOf('meet', 404)
    if (meeting.closedTo.has(person)) return failureOf('meet', 403)
    if (below[2] === 'participants') {
      return list('participants', meeting.came.map((g) => ({
        name: guestOf(meeting, g),
        earliestStartTime: meeting.startedAt.toISOString(),
        latestEndTime: meeting.endedAt.toISOString(),
        ...(g.telephone ? { phoneUser: { displayName: g.name } } : g.address ? { signedinUser: { user: `users/${numberOf(g.address)}`, displayName: g.name } } : { anonymousUser: { displayName: g.name } }),
      })), size)
    }
    if (below[3] === undefined) {
      return list('transcripts', meeting.stretches.map((s) => ({
        name: `${recordOf(meeting)}/transcripts/${s.id}`,
        state: s.isReady ? 'FILE_GENERATED' : s.hasEnded ? 'ENDED' : 'STARTED',
        startTime: s.startedAt.toISOString(),
        ...(s.isReady || s.hasEnded ? { endTime: new Date(s.startedAt.getTime() + (s.lines.at(-1)?.at ?? 0) * 1000).toISOString() } : {}),
        ...(s.isReady ? { docsDestination: { document: short(s.id, 44), exportUri: `https://docs.google.com/document/d/${short(s.id, 44)}/view` } } : {}),
      })), size)
    }
    const stretch = meeting.stretches.find((s) => s.id === below[3])
    if (!stretch) return failureOf('meet', 404)
    const at = (seconds: number) => new Date(stretch.startedAt.getTime() + seconds * 1000).toISOString()
    // the lines come one after the other until the transcript is written
    const lines = stretch.isReady ? stretch.lines : stretch.lines.slice(0, Math.floor(stretch.lines.length / 2))
    return list('transcriptEntries', lines.map((l, i) => ({
      name: `${recordOf(meeting)}/transcripts/${stretch.id}/entries/${i + 1}`,
      participant: guestOf(meeting, meeting.came.find((g) => g.name === l.speaker) ?? { name: l.speaker ?? '' }),
      text: l.text,
      languageCode: 'en-US',
      startTime: at(l.at),
      endTime: at(lastsUntil(stretch.lines, i)),
    })), size)
  }

  return {
    ...places,
    answersFor: (host, path = '/') => isOurs(host, path),
    failure: (status, request) => failureOf(placeAt(request.host), status),
    handle(request) {
      const token = TOKEN_PATHS[`${request.host}${request.url.pathname}`]
      if (token) {
        const { signIn } = places[token.place]
        const form = new URLSearchParams(Buffer.from(request.body).toString())
        if (token.place === 'meet' && beside && (form.get('grant_type') ?? '').endsWith('jwt-bearer')) return beside.handle(request)
        return (token.place === 'teams' && microsoftToken(request)) || signIn.handle({ ...request, url: new URL(token.path, signIn.issuer) })
      }
      if (request.host === 'graph.microsoft.com') return graph(request)
      if (request.host.endsWith('zoom.us')) return zoom(request)
      return request.host.endsWith('googleapis.com') ? google(request) : { status: 404 }
    },
  }
}
