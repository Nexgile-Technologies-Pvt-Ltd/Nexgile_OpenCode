/**
 * A made-up Google Workspace of one company (BAS-3, #1982): the sign-in of people and of a service account, Gmail with Pub/Sub,
 * calendars, contacts, Drive, and YouTube.
 */
import type { AppService, Around, Refusal } from './core.ts'
import type { Account } from './google/accounts.ts'
import { API_HOST, createBase, GOOGLE_DOCS, GoogleError, tokenOf, unauthenticated } from './google/base.ts'
import { CALENDAR_FOLLOWS, CALENDAR_REFUSALS, createCalendar } from './google/calendar.ts'
import { createDocs, DOC_EDITOR, DOCS_FOLLOWS, DOCS_HOST, DOCS_REFUSALS, PICTURES_HOST, type Docs } from './google/docs.ts'
import { createDrive, DRIVE_FOLLOWS, DRIVE_REFUSALS, type Drive, type Editor } from './google/drive.ts'
import { createGmail, GMAIL_FOLLOWS, GMAIL_HOST, GMAIL_REFUSALS, type Gmail } from './google/gmail.ts'
import { ACCOUNTS_HOST, createIdentity, IDENTITY_FOLLOWS, IDENTITY_REFUSALS, TOKEN_HOST, USER_HOST } from './google/identity.ts'
import { createPeople, PEOPLE_FOLLOWS, PEOPLE_HOST, PEOPLE_REFUSALS } from './google/people.ts'
import { createPubSub, PUBSUB_FOLLOWS, PUBSUB_HOST, PUBSUB_REFUSALS, type PubSub } from './google/pubsub.ts'
import { createSlides, SLIDES_EDITOR, SLIDES_FOLLOWS, SLIDES_HOST, SLIDES_REFUSALS } from './google/slides.ts'
import { createYouTube, YOUTUBE_FOLLOWS, YOUTUBE_HOST, YOUTUBE_NUMBERS_HOST, YOUTUBE_REFUSALS } from './google/youtube.ts'
import { createTasks, TASKS_FOLLOWS, TASKS_HOST, TASKS_REFUSALS } from './google/tasks.ts'
import { createSheets, SHEET_EDITOR, SHEETS_FOLLOWS, SHEETS_HOST, SHEETS_REFUSALS } from './google/sheets.ts'

export { DEV_GOOGLE } from './google/accounts.ts'
export { youtubeChannel } from './google/youtube.ts'

const SIGN_IN = [ACCOUNTS_HOST, TOKEN_HOST, USER_HOST]
const REFUSALS: readonly Refusal[] = [
  ...IDENTITY_REFUSALS,
  { what: 'A call without a token, or with one that ran out or was taken back', answer: '401 with UNAUTHENTICATED or authError', document: `${GOOGLE_DOCS}/gmail/api/guides/handle-errors#401-errors` },
  { what: 'A call without a scope that its page names', answer: '403 insufficientPermissions, ACCESS_TOKEN_SCOPE_INSUFFICIENT', document: 'https://cloud.google.com/apis/design/errors' },
  { what: 'A name in the query or in the body that the method does not know', answer: '400 invalidArgument', document: 'https://cloud.google.com/apis/design/errors' },
  { what: 'More than 100 calls in one', answer: '400 badRequest', document: `${GOOGLE_DOCS}/gmail/api/guides/batch` },
  ...GMAIL_REFUSALS,
  ...PUBSUB_REFUSALS,
  ...CALENDAR_REFUSALS,
  ...PEOPLE_REFUSALS,
  ...DRIVE_REFUSALS,
  ...SHEETS_REFUSALS,
  ...DOCS_REFUSALS,
  ...SLIDES_REFUSALS,
  ...TASKS_REFUSALS,
  ...YOUTUBE_REFUSALS,
]

export function createGoogle(around: Around): AppService {
  const identity = createIdentity(around, (account: Account) => {
    for (const api of google.apis) api.gone?.(account)
  })
  let pubsub: PubSub
  let gmail: Gmail
  let drive: Drive
  let docs: Docs
  const google = createBase(around, identity, [
    base => (pubsub = createPubSub(base)),
    base => (gmail = createGmail(base, pubsub)),
    base => createCalendar(base, gmail),
    createPeople,
    base => (drive = createDrive(base, gmail, [SHEET_EDITOR as Editor, DOC_EDITOR as Editor, SLIDES_EDITOR as Editor])),
    base => createSheets(base, drive),
    base => (docs = createDocs(base, drive)),
    base => createSlides(base, drive),
    createTasks,
    createYouTube,
  ])
  const signsIn = (host: string, path: string) => SIGN_IN.includes(host) || (host === API_HOST && path.startsWith('/oauth2/'))

  return {
    name: 'google',
    label: 'Google Workspace: sign-in, Gmail, Pub/Sub, Calendar, contacts, Drive, Sheets, Docs, Slides, Tasks and YouTube',
    hosts: [...SIGN_IN, API_HOST, GMAIL_HOST, PUBSUB_HOST, PEOPLE_HOST, SHEETS_HOST, DOCS_HOST, PICTURES_HOST, SLIDES_HOST, TASKS_HOST, YOUTUBE_HOST, YOUTUBE_NUMBERS_HOST],
    handle(call) {
      if (call.host === PICTURES_HOST) {
        const bytes = call.method === 'GET' ? docs.picture(call.path, `?${call.search.replace(/^\?/, '')}`) : null
        return bytes ? { status: 200, headers: { 'content-type': bytes[0] === 0xFF ? 'image/jpeg' : bytes[0] === 0x47 ? 'image/gif' : 'image/png' }, body: bytes } : { status: 404, body: 'Not found' }
      }
      return signsIn(call.host, call.path) ? identity.handle(call) : google.handle(call)
    },
    failure(kind, call) {
      if (signsIn(call.host, call.path)) {
        if (kind === 'token_ended') return identity.refuse('invalid_grant', 'Token has been expired or revoked.')
        return kind === 'limit_429' ? identity.refuse('rate_limit_exceeded', 'Rate Limit Exceeded', 429) : identity.refuse('server_error', 'Internal error', 500)
      }
      if (kind === 'token_ended') {
        identity.end(tokenOf(call))
        return google.refuse(call, unauthenticated('Request had invalid authentication credentials. Expected OAuth 2 access token, login cookie or other valid authentication credential. See https://developers.google.com/identity/sign-in/web/devconsole-project.'))
      }
      return google.refuse(call, kind === 'limit_429' ? google.tooMany(call) : new GoogleError(500, 'backendError', 'Backend Error'))
    },
    state: () => ({ sign_in: identity.state(), ...Object.assign({}, ...google.apis.map(api => api.state())) }),
    signIns: () => identity.signIns(),
    account: person => identity.account(person),
    guide: {
      follows: [...IDENTITY_FOLLOWS, 'https://cloud.google.com/apis/design/errors', ...GMAIL_FOLLOWS, ...PUBSUB_FOLLOWS, ...CALENDAR_FOLLOWS, ...PEOPLE_FOLLOWS, ...DRIVE_FOLLOWS, ...SHEETS_FOLLOWS, ...DOCS_FOLLOWS, ...SLIDES_FOLLOWS, ...TASKS_FOLLOWS, ...YOUTUBE_FOLLOWS],
      read: '2026-12-28',
      notPlayed: [
        'a password, a second factor, the choice between several accounts', 'code_challenge_method plain', 'DPoP and refresh tokens that end after a time that the person chose', 'a header Retry-After: Google sends none, so the app waits by itself, longer each time',
        'in the search of Gmail: AROUND, category:reservations and category:purchases, colours of stars', 'gmail/v1 import, insert, filters, forwarding and the other settings', 'BYSETPOS, BYWEEKNO, BYYEARDAY and hours in the rule of a series, more than ten years of it; importing events; colours of calendars', 'changing several contacts in one call, groups of contacts, photos', 'schemas, snapshots, filters and dead letters of Pub/Sub', 'in Drive: comments, revisions, labels, approvals, requests for access, folders with limited access, the space appDataFolder, themes and colours, `useDomainAdminAccess`, `files.download`; a PDF or a picture as a document; the text of Office files in a search', 'in Sheets: charts, filters, colours, merged cells, tables, comments, connected data, a search by a pattern, most of the functions; languages besides en_US, en_GB and de_DE', 'in Docs: suggestions of tables, pictures and looks of paragraphs, persons and dates that the app puts in, a table of contents, equations that somebody writes, several sections, a search by a pattern, tabs that are made while somebody else changes the document, HTML that becomes a document', 'in Slides: pictures of slides, lines, videos, charts, groups, themes, speaker notes that are made anew, export as PowerPoint or PDF, and PowerPoint that becomes slides', 'a name in the query that Calendar and Drive would leave out in silence is refused here',
      ],
      refusals: REFUSALS,
    },
    commands: Object.assign({}, identity.commands, ...google.apis.map(api => api.commands)),
    reset() {
      identity.reset()
      google.reset()
    },
  }
}
