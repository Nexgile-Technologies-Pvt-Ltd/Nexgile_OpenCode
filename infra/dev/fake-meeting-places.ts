/**
 * Where the made-up people of the local stack have their meetings (KNW-6, `fake-documents.ts`): a Microsoft Teams, a Zoom and a Google Meet,
 * with a weekly meeting, a kick-off and one with somebody from outside. A person signs in at `GET /_dev/sign-in?place=…` in a window of their
 * browser, and `POST /_dev/meeting` holds another meeting there, which has just ended.
 */
import type { MeetingConnectionKind } from '../../packages/platform-client/src/index.ts'
import { MEETINGS_TENANT, type FakeLine, type FakeMeeting, type FakeMeetingPerson, type FakeMeetingPlace, type FakeMeetings, type MeetingPlaceName } from '../../apps/platform-api/test/fakes/fake-meetings.ts'
import { onThisMachine } from './webhooks.ts'

/** The apps that an administrator made there. Made up: they open nothing but this server. */
export const DEV_MEETINGS = {
  teams_meetings: { tenant: MEETINGS_TENANT, clientId: '7c1d5f0e-0000-4000-a000-000000000006', secret: 'made-up-teams-meetings-secret' },
  zoom_meetings: { clientId: 'madeUpZoomClientId0001', secret: 'made-up-zoom-secret-of-32-letters' },
  google_meet: { clientId: '100000000001-madeupmeet.apps.googleusercontent.com', secret: 'made-up-google-meet-secret' },
} as const satisfies Record<MeetingConnectionKind, { clientId: string; secret: string; tenant?: string }>

const PLACES: Readonly<Record<MeetingConnectionKind, { place: MeetingPlaceName; title: string }>> = {
  teams_meetings: { place: 'teams', title: 'Microsoft Teams' },
  zoom_meetings: { place: 'zoom', title: 'Zoom' },
  google_meet: { place: 'meet', title: 'Google Meet' },
}
const isPlace = (name: unknown): name is MeetingConnectionKind => typeof name === 'string' && Object.hasOwn(PLACES, name)

const PEOPLE = {
  olivia: { name: 'Olivia Owner', address: 'owner@acme.test' },
  adam: { name: 'Adam Admin', address: 'admin@acme.test' },
  eddie: { name: 'Eddie Editor', address: 'editor@acme.test' },
  mia: { name: 'Mia Member', address: 'member@acme.test' },
  victor: { name: 'Victor Viewer', address: 'viewer@acme.test' },
} as const satisfies Record<string, FakeMeetingPerson>
const CARLA: FakeMeetingPerson = { name: 'Carla Customer', address: 'carla@customer.test' }

const WEEKLY: readonly FakeLine[] = [
  { speaker: 'Olivia Owner', at: 4, text: 'Good morning. First the refunds: who approves one over 500 euros?' },
  { speaker: 'Eddie Editor', at: 15, text: 'Today the shop lead does, and that takes two days on average.' },
  { speaker: 'Mia Member', at: 27, text: 'Last year none of the refunds between 500 and 1,000 euros was wrong.' },
  { speaker: 'Olivia Owner', at: 40, text: 'Then we decide: up to 1,000 euros the team approves it, above that the shop lead within one working day.' },
  { speaker: 'Eddie Editor', at: 58, text: 'I will change the requirement and the text on the page.' },
]
const KICK_OFF: readonly FakeLine[] = [
  { speaker: 'Olivia Owner', at: 5, text: 'We start with customer service. A customer must see the state of a complaint without calling us.' },
  { speaker: 'Mia Member', at: 21, text: 'They ask for it by phone about forty times a day.' },
  { speaker: 'Olivia Owner', at: 33, text: 'So the first version shows the state and the day of the next answer.' },
]

const HOUR = 3_600_000

export function fillMeetings(meetings: FakeMeetings, now = Date.now()): void {
  const { olivia, eddie, mia } = PEOPLE
  for (const [kind, { place }] of Object.entries(PLACES) as Array<[MeetingConnectionKind, (typeof PLACES)[MeetingConnectionKind]]>) {
    const at = meetings[place]
    const { clientId, secret } = DEV_MEETINGS[kind]
    at.app({ id: clientId, secret, redirect: '' })
    for (const daysAgo of [15, 8, 1]) at.write(at.meet({ name: 'Weekly', by: olivia, with: [eddie, mia], series: 'weekly', at: new Date(now - daysAgo * 24 * HOUR) }), WEEKLY)
    at.meet({ name: 'Weekly', by: olivia, with: [eddie, mia], series: 'weekly', at: new Date(now + 6 * 24 * HOUR) })
    at.write(at.meet({ name: 'Kick-off, customer service', by: olivia, with: [mia], at: new Date(now - 30 * HOUR) }), KICK_OFF)
    at.write(at.meet({ name: 'Shop: questions of a customer', by: olivia, with: [CARLA], at: new Date(now - 5 * HOUR) }), [
      { speaker: 'Carla Customer', at: 3, text: 'Can we pay with an invoice from the first order on?' },
      { speaker: 'Olivia Owner', at: 11, text: 'After three orders that were paid. Before that by card.' },
    ])
  }
}

const inHtml = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

/** Null: the address names no place of meetings. The people are those of the meetings there. */
export function meetingSignInPage(meetings: FakeMeetings, url: URL): { status: number; headers: Record<string, string>; body?: string } | null {
  const kind = url.searchParams.get('place')
  if (!isPlace(kind)) return null
  const { place, title } = PLACES[kind]
  const at = meetings[place]
  const as = url.searchParams.get('as')
  if (as !== null) {
    const redirect = url.searchParams.get('redirect_uri') ?? ''
    // the app web of a test has another port each time
    const client = at.signIn.clients.get(url.searchParams.get('client_id') ?? '')
    if (client && onThisMachine(redirect) && !client.redirects.includes(redirect)) client.redirects.push(redirect)
    return { status: 303, headers: { location: at.answer(url.href, as || null) } }
  }
  const people = new Map<string, string>(Object.values(PEOPLE).map((p) => [p.address, p.name]))
  for (const m of at.meetings) for (const p of [m.host, ...m.invited]) if (!people.has(p.address)) people.set(p.address, p.name)
  const link = (address: string, text: string) => {
    const to = new URLSearchParams(url.search)
    to.set('as', address)
    return `<li><a href="?${inHtml(to.toString())}">${inHtml(text)}</a></li>`
  }
  const body = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Sign in to ${title} (made up)</title>
<style>body{font:16px/1.5 system-ui;max-width:26rem;margin:3rem auto;padding:0 1rem}ul{list-style:none;padding:0}a{display:block;padding:.6rem 1rem;margin:.5rem 0;border:1px solid #767676;border-radius:.5rem;color:inherit;text-decoration:none}a:hover,a:focus{background:#e8f3f1}</style>
<main><h1>Sign in to ${title}</h1><p>A made-up ${title} of the local stack. Nexgile wants to read your meetings and their transcripts. Who are you?</p><ul>${[...people].map(([address, name]) => link(address, name)).join('')}${link('', 'Do not allow it')}</ul></main></html>`
  return { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }, body }
}

/** What to enter in Nexgile, and what is there. */
export const meetingsToEnter = (meetings: FakeMeetings) =>
  Object.fromEntries(Object.entries(PLACES).map(([kind, { place }]) => [kind, { ...DEV_MEETINGS[kind as MeetingConnectionKind], people: Object.values(PEOPLE).map((p) => p.name), meetings: [...new Set(meetings[place].meetings.map((m) => m.name))] }]))

// as the commands of fake-documents.ts
type Input = Record<string, any>

export function meetingCommands(meetings: FakeMeetings, need: <T>(value: T | null | undefined, what: string) => T): Record<string, { takes: string; run(input: Input): unknown }> {
  const placeOf = (i: Input): FakeMeetingPlace => {
    if (!isPlace(i.place)) throw new Error(`place is one of ${Object.keys(PLACES).join(', ')}`)
    return meetings[PLACES[i.place].place]
  }
  const person = (p: string | FakeMeetingPerson): FakeMeetingPerson => (typeof p === 'string' ? (Object.values(PEOPLE).find((known) => known.address === p) ?? { name: p.split('@')[0]!, address: p }) : p)
  const linesOf = (lines: ReadonlyArray<readonly [string, string, number?]>): FakeLine[] => lines.map(([speaker, text, at], i) => ({ speaker, at: at ?? 3 + i * 12, text }))
  const known = (at: FakeMeetingPlace, id: unknown): FakeMeeting => {
    const found = at.meetings.find((m) => m.id === id)
    if (!found) throw new Error('there is no such meeting')
    return found
  }
  return {
    meeting: {
      takes: '{ place: "teams_meetings" | "zoom_meetings" | "google_meet", name, by: email | { name, address }, with?: [email | { name, address }], series?, endedMinutesAgo?, minutes?, lines?: [[speaker, text, second?]], ready?, readyInMinutes?, isPrivate?, closedTo?: [email] } holds a meeting that ended, answered with its id; { place, id, rename?, lines?, from?, ready?, readyInMinutes?, startedMinutesAgo?, forget?, isGone?, isCancelled? } changes one: `lines` are another part of its transcript (`from` seconds after its start), `ready` says that all parts are written, `readyInMinutes` that this one is by then (a place needs 2 to 40), `startedMinutesAgo` moves the meeting, `closedTo` are those who may not read what was said, `forget` deletes the transcript, `isGone` the meeting',
      run(i) {
        const at = placeOf(i)
        const made = (): FakeMeeting => {
          const minutes = i.minutes ?? 30
          const others = ((i.with ?? []) as Array<string | FakeMeetingPerson>).map(person)
          return at.meet({ name: need(i.name, 'name'), by: person(need(i.by, 'by')), with: others, series: i.series, minutes, isPrivate: i.isPrivate === true, closedTo: i.closedTo, at: new Date(Date.now() - ((i.endedMinutesAgo ?? 1) + minutes) * 60_000) })
        }
        const meeting = i.id === undefined ? made() : known(at, i.id)
        if (i.rename) meeting.name = i.rename
        if (i.startedMinutesAgo !== undefined) {
          const lasted = meeting.endedAt.getTime() - meeting.startedAt.getTime()
          meeting.startedAt = new Date(Date.now() - i.startedMinutesAgo * 60_000)
          meeting.endedAt = new Date(meeting.startedAt.getTime() + lasted)
        }
        const readyAt = i.readyInMinutes === undefined ? undefined : new Date(Date.now() + i.readyInMinutes * 60_000)
        if (i.lines) at.write(meeting, linesOf(i.lines), { from: i.from ?? 0, isReady: i.ready !== false, readyAt })
        else if (i.ready === true) for (const stretch of meeting.stretches) stretch.isReady = true
        if (i.forget) at.forget(meeting)
        if (i.isGone !== undefined) meeting.isGone = i.isGone === true
        if (i.isCancelled !== undefined) meeting.isCancelled = i.isCancelled === true
        return { id: meeting.id, name: meeting.name, startedAt: meeting.startedAt, endedAt: meeting.endedAt }
      },
    },
    meetingaccounts: {
      takes: '{ place, end?: email, signOut?: email, rule?: "GraphAccessToTranscriptsDisabled" | "SpeakerAttributionNotAllowed" | null, hidesPeople?, countsAfterMinutes?, without?: [email], keepsOut?, off?: ["calendar" | "meet"], mostAMinute? }: the access of a person ends before its time (it can be renewed), a person is signed out there, a rule of the company at Microsoft, a plan at Zoom that tells nobody who was in a meeting and how long it needs to count them, whose accounts have no calendar (at Zoom: no recordings in the cloud), whether a rule there keeps programs out, what is turned off in the app at Google, and how often a person may ask. Answered with who is signed in',
      run(i) {
        const at = placeOf(i)
        if (i.end) at.signIn.endAccess(i.end)
        if (i.signOut) at.signIn.signOut(i.signOut)
        if (i.rule !== undefined) at.rule = i.rule
        if (i.hidesPeople !== undefined) at.hidesPeople = i.hidesPeople === true
        if (i.countsAfterMinutes !== undefined) at.countsAfterMs = i.countsAfterMinutes * 60_000
        if (i.keepsOut !== undefined) at.keepsOut = i.keepsOut === true
        if (i.mostAMinute !== undefined) at.mostAMinute = i.mostAMinute
        for (const [set, given] of [[at.without, i.without], [at.off, i.off]] as Array<[Set<string>, string[] | undefined]>) {
          if (!given) continue
          set.clear()
          for (const one of given) set.add(one.toLowerCase())
        }
        // no token is in an answer of this server
        return { people: at.signIn.signedIn() }
      },
    },
  }
}
