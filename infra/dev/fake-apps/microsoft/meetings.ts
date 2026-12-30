/**
 * Online meetings of the made-up Teams that stand in no calendar, and the notes that Teams writes while people talk (ACT-2, #2136).
 *
 * - https://learn.microsoft.com/en-us/graph/api/application-post-onlinemeetings, onlinemeeting-createorget, onlinemeeting-get
 * - https://learn.microsoft.com/en-us/graph/api/onlinemeeting-list-transcripts, calltranscript-get
 */
import { createHash, randomUUID } from 'node:crypto'
import { BadCommand, isRecord, onlyFields, personOf, textIn, type Answer, type Input, type Refusal } from '../core.ts'
import { DEV_ENTRA, GRAPH } from './entra.ts'
import { DOCS, GraphError, OWNERS, type Area, type GraphBase, type GraphCall, type Owner } from './graph.ts'
import { failure, timeText as time } from './places.ts'

interface Meeting { id: string; owner: Owner; externalId: string | null; subject: string | null; start: number; end: number; made: number; people: { id: string; upn: string | null; role: string | null }[]; notes: { id: string; at: number; end: number; vtt: string }[] }
const HOUR = 3_600_000
const VTT = 'text/vtt'
const PLAIN = 'application/vnd.microsoft.graph.transcript+text'

export function createMeetings(base: GraphBase): Area {
  let meetings: Meeting[] = []
  /** What an administrator of the tenant allows: https://learn.microsoft.com/en-us/graph/api/calltranscript-get#error-responses */
  let allows = { transcripts: true, speakers: true }
  const now = () => base.around.now().getTime()
  const wrong = (message: string) => failure(400, 'BadRequest', message)

  const shown = (m: Meeting) => {
    const code = createHash('sha256').update(m.id).digest('hex')
    return {
      id: m.id, creationDateTime: time(m.made), startDateTime: time(m.start), endDateTime: time(m.end), joinWebUrl: `https://teams.microsoft.com/l/meetup-join/19%3ameeting_${code.slice(0, 32)}%40thread.v2/0?context=%7b%22Tid%22%3a%22${DEV_ENTRA.tenantId}%22%2c%22Oid%22%3a%22${m.owner.id}%22%7d`,
      joinMeetingIdSettings: { isPasscodeRequired: true, joinMeetingId: String(BigInt(`0x${code.slice(0, 14)}`)).slice(0, 13), passcode: code.slice(20, 28) }, subject: m.subject, isBroadcast: false, autoAdmittedUsers: 'everyoneInCompany', isEntryExitAnnounced: false, allowedPresenters: 'everyone', externalId: m.externalId,
      participants: { organizer: { upn: m.owner.mail, role: 'presenter', identity: { user: { id: m.owner.id, displayName: m.owner.name, tenantId: DEV_ENTRA.tenantId } } }, attendees: m.people.map(p => ({ upn: p.upn, role: p.role, identity: { user: { id: p.id, displayName: null, tenantId: DEV_ENTRA.tenantId } } })) },
      chatInfo: { threadId: `19:meeting_${code.slice(0, 32)}@thread.v2`, messageId: '0', replyChainMessageId: null }, allowTranscription: true, recordAutomatically: false,
    }
  }
  function timeIn(value: unknown, name: string): number {
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value) || Number.isNaN(Date.parse(value))) throw wrong(`${name} is a time with its zone, such as 2027-02-10T14:30:00+01:00.`)
    return Date.parse(value)
  }
  function make(c: GraphCall, externalId: string | null): Answer {
    const { startDateTime, endDateTime, subject = null, participants } = c.body
    const extra = Object.keys(c.body).find(name => !['startDateTime', 'endDateTime', 'subject', 'participants', 'externalId', 'lobbyBypassSettings', 'allowedPresenters', 'recordAutomatically', 'allowTranscription', 'allowRecording', 'joinMeetingIdSettings'].includes(name))
    if (extra !== undefined) throw wrong(`The property '${extra.slice(0, 40)}' does not exist on type 'microsoft.graph.onlineMeeting'.`)
    if (subject !== null && typeof subject !== 'string') throw wrong('subject is a text.')
    if (startDateTime === undefined && endDateTime !== undefined) throw wrong('endDateTime needs a startDateTime.')
    const start = startDateTime === undefined ? now() : timeIn(startDateTime, 'startDateTime')
    const end = endDateTime === undefined ? start + HOUR : timeIn(endDateTime, 'endDateTime')
    if (end < start) throw wrong('endDateTime is earlier than startDateTime.')
    const attendees = isRecord(participants) ? (participants.attendees ?? []) : []
    if (!Array.isArray(attendees)) throw wrong('attendees is a list.')
    const people = (attendees as unknown[]).map((one) => {
      const user = isRecord(one) && isRecord(one.identity) && isRecord(one.identity.user) ? one.identity.user.id : undefined
      const upn = isRecord(one) && typeof one.upn === 'string' ? one.upn : null
      const found = OWNERS.find(o => o.id === user || (upn !== null && o.mail.toLowerCase() === upn.toLowerCase()))
      if (!isRecord(one) || (user === undefined && upn === null)) throw wrong('An attendee has an identity with the id of a user, or a upn.')
      if (user !== undefined && !found) throw failure(404, 'NotFound', 'An attendee is not there.')
      return { id: found?.id ?? '', upn: upn ?? found?.mail ?? null, role: typeof one.role === 'string' ? one.role : null }
    })
    const there = externalId === null ? undefined : meetings.find(m => m.owner === c.owner && m.externalId === externalId)
    const id = `MSo${Buffer.from(`${c.owner.id}*0**19:meeting_${randomUUID()}@thread.v2`).toString('base64url')}`
    const meeting: Meeting = there ?? { id, owner: c.owner, externalId, subject, start, end, made: now(), people, notes: [] }
    if (!there) meetings.push(meeting)
    return { status: there ? 200 : 201, body: { '@odata.context': `${GRAPH}/v1.0/$metadata#users('${c.owner.id}')/onlineMeetings/$entity`, ...shown(meeting) } }
  }
  function meetingOf(c: GraphCall): Meeting {
    const found = meetings.find(m => m.id === c.at.meeting)
    // whoever was invited reads the notes too
    if (!found || (found.owner !== c.owner && !found.people.some(p => p.id === c.owner.id))) throw failure(404, 'NotFound', 'The meeting is not there.')
    return found
  }
  function notesOf(c: GraphCall): Meeting {
    const meeting = meetingOf(c)
    if (!allows.transcripts) throw new GraphError(403, 'Forbidden', 'Graph API access to transcripts is disabled for this tenant.', { code: 'GraphAccessToTranscriptsDisabled' })
    return meeting
  }
  const noteShown = (m: Meeting, n: Meeting['notes'][number]) => ({ id: n.id, meetingId: m.id, callId: createHash('sha256').update(n.id).digest('hex').slice(0, 32), contentCorrelationId: null, createdDateTime: time(n.at), endDateTime: time(n.end), transcriptContentUrl: base.address(`/users/${m.owner.id}/onlineMeetings/${m.id}/transcripts/${n.id}/content`), meetingOrganizer: { application: null, device: null, user: { id: m.owner.id, displayName: null, tenantId: DEV_ENTRA.tenantId } } })

  const WRITE = { person: ['OnlineMeetings.ReadWrite'], app: ['OnlineMeetings.ReadWrite.All'] }
  const READ = { person: ['OnlineMeetings.Read', 'OnlineMeetings.ReadWrite'], app: ['OnlineMeetings.Read.All', 'OnlineMeetings.ReadWrite.All'] }
  const NOTES = { person: ['OnlineMeetingTranscript.Read.All'], app: ['OnlineMeetingTranscript.Read.All'] }
  return {
    speaks: 'teams',
    routes: [
      { on: 'POST ~/onlineMeetings/createOrGet', ...WRITE, run(c) {
        const { externalId } = c.body
        if (typeof externalId !== 'string' || externalId === '' || externalId.length > 128) throw wrong('externalId is missing.')
        return make(c, externalId)
      } },
      { on: 'POST ~/onlineMeetings', ...WRITE, run: c => make(c, null) },
      { on: 'GET ~/onlineMeetings', ...READ, run(c) {
        // "GET /me/onlineMeetings?$filter=JoinWebUrl eq '…'": without a filter nobody gets a list
        const url = /^JoinWebUrl eq '([^']+)'$/i.exec(c.query.get('$filter') ?? '')?.[1]
        if (url === undefined) throw wrong('A filter by joinWebUrl or joinMeetingId is needed.')
        return { status: 200, body: { '@odata.context': `${GRAPH}/v1.0/$metadata#users('${c.owner.id}')/onlineMeetings`, value: meetings.filter(m => (m.owner === c.owner || m.people.some(p => p.id === c.owner.id)) && (shown(m).joinWebUrl === url || decodeURIComponent(shown(m).joinWebUrl) === url)).map(shown) } }
      } },
      { on: 'GET ~/onlineMeetings/{meeting}', ...READ, run: c => base.one(c, shown(meetingOf(c))) },
      { on: 'DELETE ~/onlineMeetings/{meeting}', ...WRITE, run(c) {
        const meeting = meetingOf(c)
        if (meeting.owner !== c.owner) throw failure(403, 'Forbidden', 'Only the organizer can delete a meeting.')
        meetings = meetings.filter(m => m !== meeting)
        return { status: 204 }
      } },
      { on: 'GET ~/onlineMeetings/{meeting}/transcripts', ...NOTES, run(c) {
        const meeting = notesOf(c)
        return base.list(c, meeting.notes.map(n => noteShown(meeting, n)), { context: 'transcripts' })
      } },
      { on: 'GET ~/onlineMeetings/{meeting}/transcripts/{note}/content', ...NOTES, run(c) {
        const note = notesOf(c).notes.find(n => n.id === c.at.note)
        if (!note) throw failure(404, 'NotFound', 'The transcript is not there.')
        const wanted = c.query.get('$format') ?? c.call.headers.accept ?? VTT
        const isPlain = wanted.includes(PLAIN)
        if (!isPlain && !/text\/vtt|\*\/\*/.test(wanted)) throw wrong(`The format ${wanted.slice(0, 60)} is not offered.`)
        if (!isPlain && !allows.speakers) throw new GraphError(403, 'Forbidden', `Speaker-attributed transcript content is disabled for this tenant. Retry with Accept '${PLAIN}'.`, { code: 'SpeakerAttributionNotAllowed' })
        return { status: 200, headers: { 'content-type': isPlain ? PLAIN : VTT }, body: new TextEncoder().encode(isPlain ? note.vtt.replace(/<v [^>]*>|<\/v>/g, '') : note.vtt) }
      } },
    ],
    commands: {
      transcript: {
        takes: '{ meeting, says: [{ who, text }], at } what was said in a meeting, as Teams wrote it down; or { transcripts, speakers } what the administrator of the tenant allows',
        run(input: Input) {
          onlyFields(input, 'meeting', 'says', 'at', 'transcripts', 'speakers')
          if (input.meeting === undefined) {
            allows = { transcripts: input.transcripts !== false, speakers: input.speakers !== false }
            return { ...allows }
          }
          const meeting = meetings.find(m => m.id === textIn(input, 'meeting'))
          if (!meeting || !Array.isArray(input.says)) throw new BadCommand('meeting is the id of a meeting, and says a list of { who, text }')
          const clock = (seconds: number) => `${new Date(seconds * 1000).toISOString().slice(11, 23)}`
          const parts = (input.says as { who?: unknown; text?: unknown }[]).map(({ who, text }, i) => `${clock(i * 6)} --> ${clock(i * 6 + 5)}\n<v ${who === undefined ? 'Speaker 1' : personOf(who).name}>${String(text)}</v>\n`)
          const at = typeof input.at === 'string' ? Date.parse(input.at) : now()
          const note = { id: `MSMj${Buffer.from(randomUUID()).toString('base64url')}`, at, end: at + parts.length * 6000, vtt: `WEBVTT\n\n${parts.join('\n')}` }
          meeting.notes.push(note)
          return { transcript: note.id }
        },
      },
    },
    state: () => ({ meetings: meetings.map(m => ({ meeting: m.id, by: m.owner.mail, subject: m.subject, start: time(m.start), end: time(m.end), externalId: m.externalId, people: m.people, notes: m.notes.length })) }),
    reset() {
      meetings = []
      allows = { transcripts: true, speakers: true }
    },
  }
}
export const MEETINGS_FOLLOWS: readonly string[] = ['application-post-onlinemeetings', 'onlinemeeting-createorget', 'onlinemeeting-get', 'onlinemeeting-delete', 'onlinemeeting-list-transcripts', 'calltranscript-get'].map(page => `${DOCS}/api/${page}`)
export const MEETINGS_REFUSALS: readonly Refusal[] = [
  { what: 'A meeting that ends before it begins, or with an end and no beginning', answer: '400 BadRequest', document: `${DOCS}/api/onlinemeeting-createorget` },
  { what: 'The notes of a meeting where the administrator has turned them off for programs', answer: '403 Forbidden, GraphAccessToTranscriptsDisabled', document: `${DOCS}/api/calltranscript-get` },
  { what: 'The notes with the names of the speakers where the administrator does not allow the names', answer: '403 Forbidden, SpeakerAttributionNotAllowed', document: `${DOCS}/api/calltranscript-get` },
]
