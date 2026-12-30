/**
 * A made-up Calendly (CNX-6, #2014): kinds of dates, free times, links for one date, dates and their guests, in one company.
 *
 * Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not documented` and takes the stricter way.
 */
import { BadCommand, idOf, isRecord, jsonOf, mediaType, onlyFields, partsOf, PEOPLE, personOf, textIn, type Answer, type AppCall, type AppService, type Around, type Input, type Person, type ShownMessage } from './core.ts'
import { customerOf, deskToken, DeskSignIn } from './desk.ts'

export const DEV_CALENDLY = { clientId: 'made-up-calendly-client', clientSecret: 'made-up-calendly-secret' } as const
export const CALENDLY_SCOPES = ['users:read', 'event_types:read', 'scheduling_links:write', 'scheduled_events:read', 'scheduled_events:write'] as const
export const calendlyToken = (person: string): string => deskToken('calendly', person)

const DOCS = 'https://developer.calendly.com'
const [API, SITE] = ['https://api.calendly.com', 'https://calendly.com']
const [HOUR, DAY] = [3_600_000, 86_400_000]
const COMPANY = `${API}/organizations/${idOf('O', 'calendly/acme', 15)}`
export const calendlyUser = (person: Person): string => `${API}/users/${idOf('U', `calendly/${person.email}`, 15)}`

interface Kind { id: string; owner: Person; name: string | null; slug: string; minutes: number; active: boolean; secret: boolean }
interface Guest { id: string; name: string; email: string; answers: Array<{ question: string; answer: string; position: number }> }
interface Meeting { id: string; kind: Kind; starts: number; guests: Guest[]; place: Record<string, unknown>; madeAt: number; canceled: { by: string; reason: string | null; at: number } | null }

/** An error in the shape of the API: `{ "title": "Permission Denied", "message": "…" }`. */
class No extends Error {
  constructor(readonly status: number, readonly title: string, message: string, readonly more: Record<string, unknown> = {}, readonly headers: Record<string, string> = {}) {
    super(message)
  }
}
const badArgument = (parameter: string, message: string) => new No(400, 'Invalid Argument', 'The supplied parameters are invalid.', { details: [{ parameter, message }] })
const notFound = () => new No(404, 'Resource Not Found', 'The server could not find the requested resource.')
/** "sample time format: 2020-01-02T03:04:05.678123Z" */
const stamp = (at: number): string => new Date(at).toISOString().replace('Z', '000Z')

export function createCalendly({ now, limits, at }: Around): AppService {
  const signIn = new DeskSignIn(now, { system: 'calendly', title: 'Calendly', clientId: DEV_CALENDLY.clientId, clientSecret: DEV_CALENDLY.clientSecret, scopes: CALENDLY_SCOPES, between: ' ', lasts: 7_200, replacesRefresh: true, itself: null })
  let kinds: Kind[] = []
  let meetings: Meeting[] = []
  let links: Array<{ id: string; kind: Kind; by: string }> = []
  let mails: Array<{ to: string; about: string; reason: string | null }> = []
  let count = 0

  function reset(): void {
    signIn.reset()
    const kind = (owner: string, name: string | null, minutes: number, more: Partial<Kind> = {}): Kind => ({ id: idOf('K', `calendly/${owner}/${name}`, 15), owner: personOf(owner), name, slug: (name ?? 'untitled').toLowerCase().replace(/\W+/g, '-'), minutes, active: true, secret: false, ...more })
    kinds = [kind('mia', 'First talk', 30), kind('mia', 'Repair at your place', 60), kind('mia', 'Old kind', 15, { active: false }), kind('mia', null, 45, { secret: true }), kind('eddie', 'Delivery', 30)]
    ;[meetings, links, mails, count] = [[], [], [], 0]
    const midnight = Math.floor(now().getTime() / DAY) * DAY
    book(kinds[0]!, midnight + DAY + 9 * HOUR, ['kim'], { type: 'google_conference', status: 'pushed', join_url: 'https://meet.example.test/first-talk' })
    book(kinds[1]!, midnight + 2 * DAY + 10 * HOUR, ['otto', 'una'], { type: 'physical', location: 'Hafenstraße 4, Köln' })
    book(kinds[4]!, midnight + 3 * DAY + 9 * HOUR, ['kim2'], { type: 'custom', location: null })
  }
  function book(kind: Kind, starts: number, guests: readonly string[], place: Record<string, unknown>, answer = 'An offer & two questions'): Meeting {
    const id = idOf('M', `calendly/${++count}`, 15)
    const meeting: Meeting = { id, kind, starts, place, madeAt: now().getTime(), canceled: null, guests: guests.map(customerOf).map(({ name, email }, index) => ({ id: idOf('G', `${id}/${email}`, 15), name, email, answers: index > 0 ? [] : [{ question: 'What is it about?', answer, position: 0 }] })) }
    meetings.push(meeting)
    return meeting
  }

  const userShown = (person: Person) => ({ uri: calendlyUser(person), name: person.name, slug: person.key, email: person.email, scheduling_url: `${SITE}/${person.key}`, timezone: 'Europe/Berlin', time_notation: '24h', avatar_url: null, created_at: '2026-01-02T03:04:05.678123Z', updated_at: '2026-01-02T03:04:05.678123Z', current_organization: COMPANY, resource_type: 'User', locale: 'en' })
  const kindUri = ({ id }: Kind) => `${API}/event_types/${id}`
  const kindShown = (kind: Kind) => ({
    uri: kindUri(kind), name: kind.name, active: kind.active, admin_managed: false, booking_method: 'instant', slug: kind.name === null ? null : kind.slug, scheduling_url: `${SITE}/${kind.owner.key}/${kind.slug}`, duration: kind.minutes, duration_options: null, kind: 'solo', pooling_type: null, type: 'StandardEventType',
    color: '#0099ff', created_at: '2026-01-02T03:04:05.678123Z', updated_at: '2026-01-02T03:04:05.678123Z', internal_note: null, description_plain: kind.name === null ? null : `${kind.name} with ${kind.owner.name}`, description_html: null, profile: { type: 'User', name: kind.owner.name, owner: calendlyUser(kind.owner) }, secret: kind.secret, deleted_at: null, custom_questions: [], position: 0, locale: 'en', is_paid: false, locations: null,
  })
  const canceledShown = (one: NonNullable<Meeting['canceled']>) => ({ canceled_by: one.by, reason: one.reason, canceler_type: 'host', created_at: stamp(one.at) })
  const meetingShown = (one: Meeting) => ({
    uri: `${API}/scheduled_events/${one.id}`, name: one.kind.name, meeting_notes_plain: null, meeting_notes_html: null, status: one.canceled ? 'canceled' : 'active', start_time: stamp(one.starts), end_time: stamp(one.starts + one.kind.minutes * 60_000), event_type: kindUri(one.kind), location: one.place,
    invitees_counter: { total: one.guests.length, active: one.canceled ? 0 : one.guests.length, limit: one.guests.length }, created_at: stamp(one.madeAt), updated_at: stamp(one.canceled?.at ?? one.madeAt), event_memberships: [{ user: calendlyUser(one.kind.owner), user_email: one.kind.owner.email, user_name: one.kind.owner.name }], event_guests: [], calendar_event: null, ...(one.canceled ? { cancellation: canceledShown(one.canceled) } : {}),
  })
  const guestShown = (one: Meeting, guest: Guest) => ({
    uri: `${API}/scheduled_events/${one.id}/invitees/${guest.id}`, email: guest.email, first_name: null, last_name: null, name: guest.name, status: one.canceled ? 'canceled' : 'active', questions_and_answers: guest.answers, timezone: 'Europe/Berlin', event: `${API}/scheduled_events/${one.id}`, created_at: stamp(one.madeAt), updated_at: stamp(one.madeAt), tracking: {}, text_reminder_number: null, rescheduled: false,
    old_invitee: null, new_invitee: null, cancel_url: `${SITE}/cancellations/${guest.id}`, reschedule_url: `${SITE}/reschedulings/${guest.id}`, routing_form_submission: null, payment: null, no_show: null, reconfirmation: null, scheduling_method: null, invitee_scheduled_by: null,
  })

  const isAdmin = (person: Person): boolean => ['olivia', 'adam'].includes(person.key)
  /** Whose records are asked for, as `user` or `organization` says it. */
  function ownerIn({ query }: AppCall, person: Person, adminOnly: boolean): (owner: Person) => boolean {
    const [user, company] = [query.get('user'), query.get('organization')]
    if (user === null && company === null) throw badArgument('user', 'must be present when organization is not')
    if (company !== null && company !== COMPANY) throw new No(403, 'Permission Denied', 'You do not have permission to access this resource.')
    if (company === null && user !== calendlyUser(person)) throw new No(403, 'Permission Denied', 'Please also specify organization when requesting events for a user within your organization.')
    if (company !== null && adminOnly && !isAdmin(person)) throw new No(403, 'Permission Denied', 'You do not have permission')
    return owner => user === null || calendlyUser(owner) === user
  }
  function paged(call: AppCall, all: readonly unknown[]): Answer {
    const size = Number(call.query.get('count') ?? 20)
    if (!Number.isInteger(size) || size < 1 || size > 100) throw badArgument('count', 'must be between 1 and 100')
    const token = call.query.get('page_token')
    const from = token === null ? 0 : Number(Buffer.from(token, 'base64url').toString())
    if (!Number.isInteger(from) || from < 0) throw badArgument('page_token', 'is invalid')
    const most = Math.min(size, call.pageSize ?? size)
    const next = from + most < all.length ? Buffer.from(String(from + most)).toString('base64url') : null
    return { status: 200, body: { collection: all.slice(from, from + most), pagination: { count: Math.min(most, all.length - from), next_page: next === null ? null : `${API}${call.path}?page_token=${next}`, previous_page: null, next_page_token: next, previous_page_token: null } } }
  }
  const timeIn = (value: string | null, field: string): number | null => {
    if (value === null) return null
    const found = Date.parse(value)
    if (Number.isNaN(found)) throw badArgument(field, 'is not a valid time')
    return found
  }
  /** On the hour from 9 to 17 in UTC on working days, without the hours that are taken. */
  function freeTimes({ query }: AppCall, person: Person): Answer {
    const kind = kinds.find(one => kindUri(one) === query.get('event_type'))
    if (!kind || (kind.owner !== person && !isAdmin(person))) throw notFound()
    const [from, until, today] = [timeIn(query.get('start_time'), 'start_time'), timeIn(query.get('end_time'), 'end_time'), now().getTime()]
    if (from === null || until === null) throw badArgument(from === null ? 'start_time' : 'end_time', "can't be blank")
    if (from <= today) throw badArgument('start_time', 'must be in the future')
    if (until <= from) throw badArgument('end_time', 'must be after start_time')
    if (until - from > 31 * DAY) throw badArgument('end_time', 'date range can be no greater than 31 days')
    const free = []
    for (let time = Math.ceil(from / HOUR) * HOUR; time < until; time += HOUR) {
      const day = new Date(time)
      const isTaken = meetings.some(one => !one.canceled && one.kind.owner === kind.owner && one.starts < time + kind.minutes * 60_000 && one.starts + one.kind.minutes * 60_000 > time)
      if (day.getUTCHours() < 9 || day.getUTCHours() > 16 || [0, 6].includes(day.getUTCDay()) || isTaken) continue
      const start = day.toISOString().replace('.000Z', 'Z')
      free.push({ status: 'available', invitees_remaining: 1, start_time: start, scheduling_url: `${SITE}/${kind.owner.key}/${kind.slug}/${start}?month=${start.slice(0, 7)}&date=${start.slice(0, 10)}` })
    }
    return { status: 200, body: { collection: kind.active ? free : [] } }
  }

  function answer(call: AppCall): Answer {
    const found = signIn.who(call)
    if (typeof found === 'string') throw new No(401, 'Unauthenticated', found === 'expired' ? 'The access token expired' : 'The access token is invalid')
    const { person, scopes } = found
    // "500 requests per user per minute"
    const wait = limits.take(`calendly/${person.key}`, 500, 500 / 60)
    if (wait !== null) throw limited(wait)
    const needs = (scope: string): void => {
      // "A :write scope implicitly includes the corresponding :read scope"
      if (!scopes.includes(scope) && !scopes.includes(scope.replace(':read', ':write'))) throw new No(403, 'Insufficient scope', "This operation requires the scopes listed in the 'required_scopes' array.", { required_scopes: [scope] })
    }
    const body = (): Record<string, unknown> => {
      if (call.body.byteLength === 0) return {}
      const given = mediaType(call.headers) === 'application/json' ? jsonOf(call.body) : undefined
      if (!isRecord(given)) throw new No(400, 'Invalid Argument', 'The body is not valid JSON.')
      return given
    }
    /** What the account may not see, it is not told of. */
    const meeting = (id: string): Meeting => {
      const one = meetings.find(each => each.id === id)
      if (!one || (one.kind.owner !== person && !isAdmin(person))) throw notFound()
      return one
    }
    const { query } = call
    switch (`${call.method} ${call.path}`) {
      case 'GET /users/me': needs('users:read'); return { status: 200, body: { resource: userShown(person) } }
      case 'GET /event_types': {
        needs('event_types:read')
        const isOwner = ownerIn(call, person, false)
        const active = query.get('active')
        return paged(call, kinds.filter(one => isOwner(one.owner) && (active === null || String(one.active) === active)).map(kindShown))
      }
      case 'GET /event_type_available_times': needs('event_types:read'); return freeTimes(call, person)
      case 'POST /scheduling_links': {
        needs('scheduling_links:write')
        const { max_event_count: most, owner, owner_type: type } = body()
        if (most !== 1) throw badArgument('max_event_count', 'must be equal to 1')
        if (type !== 'EventType') throw badArgument('owner_type', 'must be EventType')
        const kind = kinds.find(one => kindUri(one) === owner)
        if (!kind || (kind.owner !== person && !isAdmin(person))) throw notFound()
        const id = idOf('d-', `calendly/${++count}`, 12).toLowerCase()
        links.push({ id, kind, by: person.key })
        return { status: 201, body: { resource: { booking_url: `${SITE}/s/${id}`, owner, owner_type: 'EventType' } } }
      }
      case 'GET /scheduled_events': {
        needs('scheduled_events:read')
        const isOwner = ownerIn(call, person, true)
        const [min, max, mail, status] = [timeIn(query.get('min_start_time'), 'min_start_time'), timeIn(query.get('max_start_time'), 'max_start_time'), query.get('invitee_email'), query.get('status')]
        const down = query.get('sort') === 'start_time:desc' ? -1 : 1
        return paged(call, meetings.filter(one => isOwner(one.kind.owner) && (min === null || one.starts >= min) && (max === null || one.starts < max) && (mail === null || one.guests.some(({ email }) => email === mail.toLowerCase())) && (status === null || (one.canceled ? 'canceled' : 'active') === status)).sort((a, b) => down * (a.starts - b.starts)).map(meetingShown))
      }
    }
    const one = partsOf(call.path, '/scheduled_events/{id}')
    const guests = partsOf(call.path, '/scheduled_events/{id}/invitees')
    const cancel = partsOf(call.path, '/scheduled_events/{id}/cancellation')
    if (call.method === 'GET' && (one || guests)) {
      needs('scheduled_events:read')
      const shown = meeting((one ?? guests)!.id!)
      return one ? { status: 200, body: { resource: meetingShown(shown) } } : paged(call, shown.guests.map(guest => guestShown(shown, guest)))
    }
    if (call.method === 'POST' && cancel) {
      needs('scheduled_events:write')
      const asked = meeting(cancel.id!)
      const { reason = null } = body()
      if (reason !== null && (typeof reason !== 'string' || reason.length > 10_000)) throw badArgument('reason', 'is too long (maximum is 10000 characters)')
      if (asked.canceled) throw new No(403, 'Permission Denied', 'Event is already canceled')
      if (asked.starts < now().getTime()) throw new No(403, 'Permission Denied', 'Event in the past')
      asked.canceled = { by: person.name, reason: reason as string | null, at: now().getTime() }
      for (const { email } of asked.guests) mails.push({ to: email, about: asked.kind.name ?? '', reason: reason as string | null })
      return { status: 201, body: { resource: canceledShown(asked.canceled) } }
    }
    throw notFound()
  }
  // "X-RateLimit-Reset: Number of seconds until the limit resets", and no Retry-After
  const limited = (wait: number) => new No(429, 'Too Many Requests', 'You have exceeded the rate limit.', {}, { 'x-ratelimit-limit': '500', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(wait) })
  const refused = ({ status, title, message, more, headers }: No): Answer => ({ status, headers, body: { title, message, ...more } })

  reset()
  return {
    name: 'calendly',
    label: 'Calendly: kinds of dates, free times, links and dates',
    hosts: ['api.calendly.com', 'auth.calendly.com'],
    async handle(call) {
      if (call.host === 'auth.calendly.com') {
        if (call.path === '/oauth/authorize' && call.method === 'GET') return call.query.get('code_challenge') === null ? { status: 400, body: 'A code_challenge is required.' } : signIn.authorize(call)
        return call.path === '/oauth/token' && call.method === 'POST' ? signIn.token(call) : { status: 404, body: 'Not Found' }
      }
      try {
        return answer(call)
      } catch (error) {
        if (error instanceof No) return refused(error)
        throw error
      }
    },
    failure(kind, call, retryAfter) {
      if (kind === 'limit_429') return refused(limited(retryAfter))
      if (kind === 'error_500') return refused(new No(500, 'Internal Server Error', 'The server encountered an unexpected condition that prevented it from fulfilling the request.'))
      signIn.end(call)
      return refused(new No(401, 'Unauthenticated', 'The access token expired'))
    },
    state: () => ({
      kinds: kinds.map(one => ({ uri: kindUri(one), name: one.name, owner: one.owner.key, active: one.active })), links: links.map(({ id, kind, by }) => ({ id, kind: kind.name, by })), mails, sign_ins: signIn.state(),
      dates: meetings.map(one => ({ uri: `${API}/scheduled_events/${one.id}`, kind: one.kind.name, owner: one.kind.owner.key, starts: new Date(one.starts).toISOString(), guests: one.guests.map(({ email }) => email), canceled: one.canceled })),
    }),
    signIns: () => ({ ...signIn.signIns(), api: at('api.calendly.com'), authorize: `${at('auth.calendly.com')}/oauth/authorize`, company: COMPANY, people: Object.fromEntries(PEOPLE.filter(({ outside }) => !outside).map(person => [person.key, calendlyUser(person)])) }),
    guide: {
      follows: [`${DOCS}/openapi/calendly-api.yaml`, `${DOCS}/docs/authentication/scopes`, `${DOCS}/docs/authentication/creating-an-oauth-app`, `${DOCS}/api-docs/overview/rate-limits`],
      read: '2026-12-29',
      notPlayed: ['events that Calendly sends (webhooks)', 'groups, teams, contacts, forms and what a page looks like', 'the calendars behind it: free are the full hours from 9 to 17 in UTC on working days'],
      refusals: [
        { what: 'A request without the scope that it needs', answer: '403 "Insufficient scope" with required_scopes', document: `${DOCS}/docs/authentication/scopes` },
        { what: 'The dates of the whole company for somebody who is no administrator', answer: '403 "You do not have permission"', document: `${DOCS}/api-docs/calendly-api/scheduled-events/list-scheduled-events` },
        { what: 'Free times from now or earlier, and for more than 31 days', answer: '400 "Invalid Argument" with the field', document: `${DOCS}/api-docs/calendly-api/event-types/list-event-type-available-times` },
        { what: 'A date that is over, or canceled already', answer: '403 "Event in the past", "Event is already canceled"', document: `${DOCS}/api-docs/calendly-api/scheduled-events/create-scheduled-event-cancellation` },
        { what: 'A page of consent without a code_challenge', answer: '400', document: `${DOCS}/docs/authentication/creating-an-oauth-app` },
        { what: 'More than 500 requests a minute', answer: '429 with X-RateLimit-Reset in seconds from now, and no Retry-After', document: `${DOCS}/api-docs/overview/rate-limits` },
      ],
    },
    commands: {
      book: {
        takes: '{ link, guest, starts?, answer?, as? } a guest books one date with a link that was made, and says what it is about: { "link": "https://calendly.com/s/…", "guest": "kim", "starts": "2027-04-05T09:00:00Z", "answer": "An offer" }. as: the name that they give there',
        run(input: Input) {
          onlyFields(input, 'link', 'guest', 'starts', 'answer', 'as')
          const link = links.find(({ id }) => `${SITE}/s/${id}` === input.link)
          if (!link) throw new BadCommand('this link is not there, or somebody has used it: it is good for one date')
          links = links.filter(one => one !== link)
          const meeting = book(link.kind, Date.parse(textIn(input, 'starts', new Date(now().getTime() + DAY).toISOString())), [textIn(input, 'guest')], { type: 'custom', location: null }, textIn(input, 'answer', 'An offer & two questions'))
          if (input.as !== undefined) meeting.guests[0]!.name = textIn(input, 'as')
          return { uri: `${API}/scheduled_events/${meeting.id}` }
        },
      },
      ...signIn.commands,
    },
    messages: (): ShownMessage[] => mails.map(({ to, about, reason }) => ({ at: now().toISOString(), from: 'Calendly', place: `mail to ${to}`, text: `Canceled: ${about}${reason === null ? '' : `. ${reason}`}` })),
    account: (person: Person) => signIn.account(person),
    reset,
  }
}
