/**
 * A made-up Microsoft 365 of one company (BAS-3, #1982): the sign-in (Entra ID), Microsoft Graph, and the hosts of the files.
 * The bot of Teams has a service of its own, `teams.ts`, which takes the tokens of this one.
 *
 * Not to be mixed up with `apps/platform-api/test/fakes/fake-graph.ts`, which plays the reading of sites and groups for Specs.
 */
import type { AppService, Around, Refusal } from './core.ts'
import { createEntra, ENTRA_FOLLOWS, ENTRA_REFUSALS, FILE_HOSTS, LOGIN_HOST, MAIL_HOST, SignInError, tokenOf, type Entra } from './microsoft/entra.ts'
import { FileHost } from './microsoft/file-host.ts'
import { createFiles, FILES_FOLLOWS, FILES_REFUSALS, type FilesArea } from './microsoft/files.ts'
import { createGraph, createPeople, DOCS, GRAPH_HOST, GraphError, tooMany } from './microsoft/graph.ts'
import { CALENDAR_FOLLOWS, CALENDAR_REFUSALS, createCalendar } from './microsoft/calendar.ts'
import { createLists, LISTS_FOLLOWS, LISTS_REFUSALS, type ListsArea } from './microsoft/lists.ts'
import { createMail, MAIL_FOLLOWS, MAIL_REFUSALS, type MailArea } from './microsoft/mail.ts'
import { createMeetings, MEETINGS_FOLLOWS, MEETINGS_REFUSALS } from './microsoft/meetings.ts'
import { createPages, PAGES_FOLLOWS, PAGES_REFUSALS, type PagesArea } from './microsoft/pages.ts'
import { createSearch, SEARCH_FOLLOWS, SEARCH_REFUSALS } from './microsoft/site-search.ts'
import { createSharepoint, SHAREPOINT_FOLLOWS, SHAREPOINT_REFUSALS } from './microsoft/sharepoint.ts'
import { createTalk, TALK_FOLLOWS, TALK_REFUSALS } from './microsoft/talk.ts'
import { createTeamsArea, TEAMS_FOLLOWS, TEAMS_REFUSALS } from './microsoft/teams.ts'
import { createTasks, TASKS_FOLLOWS, TASKS_REFUSALS } from './microsoft/tasks.ts'
import { createWorkbook, WORKBOOK_FOLLOWS, WORKBOOK_REFUSALS } from './microsoft/workbook.ts'
import { createSubscriptions, type Subscriptions } from './microsoft/subscriptions.ts'

export { DEV_ENTRA, entraId } from './microsoft/entra.ts'

export interface MicrosoftService extends AppService {
  readonly entra: Entra
  readonly files: FileHost
  /** The drives and the sites: Teams puts the files of its channels there. */
  drives(): FilesArea
}

const REFUSALS: readonly Refusal[] = [
  ...ENTRA_REFUSALS,
  { what: 'A call of Graph without a token, with one that ran out, or with one for something else', answer: '401 InvalidAuthenticationToken', document: `${DOCS}/errors` },
  { what: 'A call without the right that the page of the address names', answer: '403 in the words of that part of Graph', document: `${DOCS}/permissions-reference` },
  { what: '/me with a token of the app in its own name', answer: '400 BadRequest', document: `${DOCS}/auth/auth-concepts` },
  { what: 'More than 20 calls in one', answer: '400 BadRequest', document: `${DOCS}/json-batching` },
  { what: 'A search among the people without the header ConsistencyLevel: eventual', answer: '400 Request_UnsupportedQuery', document: `${DOCS}/aad-advanced-queries` },
  ...MAIL_REFUSALS,
  ...CALENDAR_REFUSALS,
  ...FILES_REFUSALS,
  ...WORKBOOK_REFUSALS,
  ...LISTS_REFUSALS,
  ...PAGES_REFUSALS,
  ...SEARCH_REFUSALS,
  ...SHAREPOINT_REFUSALS,
  ...TASKS_REFUSALS,
  ...TALK_REFUSALS,
  ...TEAMS_REFUSALS,
  ...MEETINGS_REFUSALS,
]

export function createMicrosoft(around: Around): MicrosoftService {
  const entra = createEntra(around)
  const files = new FileHost(around, token => entra.grants.look(token))
  let subscriptions: Subscriptions
  let mail: MailArea
  let drives: FilesArea
  let lists: ListsArea
  let pages: PagesArea
  const graph = createGraph(around, entra, files, [
    createPeople,
    base => (subscriptions = createSubscriptions(base)),
    base => (mail = createMail(base, subscriptions)),
    base => createCalendar(base, mail, subscriptions),
    base => (drives = createFiles(base, mail, subscriptions)),
    base => createWorkbook(base, drives),
    base => (lists = createLists(base, drives, subscriptions)),
    base => (pages = createPages(base, drives)),
    base => createSearch(base, drives, lists, pages),
    createTasks,
    createTalk,
    base => createTeamsArea(base, () => drives),
    createMeetings,
  ])

  const sharepoint = createSharepoint(around, entra, () => drives, () => lists, () => pages)

  return {
    name: 'microsoft',
    label: 'Microsoft 365: sign-in and Microsoft Graph',
    hosts: [LOGIN_HOST, GRAPH_HOST, MAIL_HOST, ...FILE_HOSTS],
    entra,
    files,
    drives: () => drives,
    handle(call) {
      if (call.host === LOGIN_HOST) return entra.handle(call)
      if (sharepoint.takes(call)) return sharepoint.handle(call)
      return call.host === GRAPH_HOST ? graph.handle(call) : files.handle(call)
    },
    failure(kind, call, retryAfter) {
      if (kind === 'token_ended') {
        entra.grants.end(tokenOf(call))
        if (sharepoint.takes(call)) return sharepoint.refuse('The token is expired.')
        if (call.host === GRAPH_HOST) return graph.refuse(new GraphError(401, 'InvalidAuthenticationToken', 'Lifetime validation failed, the token is expired.'))
        return entra.refuse(new SignInError(400, 'invalid_grant', 700082, 'The refresh token has expired due to inactivity.'))
      }
      if (call.host === LOGIN_HOST) return kind === 'limit_429' ? { ...entra.refuse(new SignInError(429, 'temporarily_unavailable', 90013, 'Too many calls.')), headers: { 'retry-after': String(retryAfter) } } : entra.refuse(new SignInError(500, 'server_error', 90033, 'A transient error has occurred. Please try again.'))
      if (sharepoint.takes(call)) return sharepoint.failure(kind === 'limit_429' ? 429 : 500, retryAfter)
      return graph.refuse(kind === 'limit_429' ? tooMany(retryAfter) : new GraphError(500, 'InternalServerError', 'There was an internal server error while processing the request.'))
    },
    state: () => ({ entra: entra.state(), ...Object.assign({}, ...graph.areas.map(area => area.state())) }),
    signIns: () => entra.signIns(),
    account: person => entra.account(person),
    guide: {
      follows: [...ENTRA_FOLLOWS, `${DOCS}/errors`, `${DOCS}/permissions-reference`, `${DOCS}/query-parameters`, `${DOCS}/json-batching`, ...MAIL_FOLLOWS, ...CALENDAR_FOLLOWS, ...FILES_FOLLOWS, ...WORKBOOK_FOLLOWS, ...LISTS_FOLLOWS, ...PAGES_FOLLOWS, ...SEARCH_FOLLOWS, ...SHAREPOINT_FOLLOWS, ...TASKS_FOLLOWS, ...TALK_FOLLOWS, ...TEAMS_FOLLOWS, ...MEETINGS_FOLLOWS],
      read: '2026-12-28',
      notPlayed: ['a password, a second factor or a rule of conditional access', 'an app of several tenants, an app without a secret, a credential of another sign-in service (federated)', 'code_challenge_method plain, response_mode form_post', 'the addresses below /beta', 'an error for a name in $select that Graph does not know', 'a mail in MIME format from the app, an item or a link as an attachment, delta queries, rules, focused inbox', 'findMeetingTimes, a series such as "the first Monday of a month", files at an event, more than one calendar of a person', 'hashes, versions, copies and check-out of a file, a file as PDF, OneDrive for private persons', 'in Excel: functions beside about 70 usual ones, pivot tables, borders, conditional formats, filters by colour, charts beside columns, bars, lines, areas, pies and points', 'the files of a library as lines of a list, columns with people, links or several choices, a new list over Graph', 'a new plan or a new part of a plan in Planner, files and steps of a task in To Do', 'a message of Teams that is changed or deleted over Graph, reactions, pictures in a message, private and shared channels', 'resource data in a notification, and the slow and drop states of an endpoint'],
      refusals: REFUSALS,
    },
    commands: Object.assign({}, entra.commands, ...graph.areas.map(area => area.commands)),
    reset() {
      entra.reset()
      files.reset()
      for (const area of graph.areas) area.reset()
    },
  }
}
