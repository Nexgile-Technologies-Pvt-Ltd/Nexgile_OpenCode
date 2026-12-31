/**
 * The rules of the Connections page (SRC-2, #896), without React: the form's fields and what is wrong with them, the
 * request a form makes, and the words for each right, state and refusal.
 *
 * `RIGHT_KEYS` has one sentence for each right the code asks a customer's administrator for
 * (`KNOWLEDGE_CONNECTION_RIGHTS`); the guides under `docs/specs/` name the same ones
 * (`../../guides/__tests__/guides.test.ts` compares the three).
 */
import {
  type ChatConnectionKind,
  isChatKind,
  isMeetingKind,
  isTrackerKind,
  KNOWLEDGE_CONNECTION_KINDS,
  KNOWLEDGE_CONNECTION_LIMITS,
  type KnowledgeCompanyRight,
  type KnowledgeConnection,
  type KnowledgeConnectionCreateBody,
  type KnowledgeConnectionCredentialBody,
  type KnowledgeConnectionKind,
  type KnowledgeConnectionPlaceRight,
  type KnowledgeConnectionRight,
  type KnowledgeReaderPlaceRight,
  type KnowledgeReaderRight,
  type KnowledgeRelay,
  type MeetingConnectionKind,
  type RelaySourceKind,
  type TrackerConnectionKind,
  type TrackerSendingBody,
  writesNeedlessly,
} from '@nexgile/platform-client'
import { codeOf, reasonOf } from '../../shell/errors'
import type { FieldProblems } from '../components/use-checked-form'
import { settingsProblem, type SettingsProblem } from '../settings-errors'
import { throughOf } from './relayed-systems'
import { expiresAtOf, startOfLocalDay, type FieldProblem } from './secret-rules'

export type { FieldProblem }

// ── words ────────────────────────────────────────────────────────────────────

export const KIND_KEYS: Readonly<Record<KnowledgeConnectionKind, string>> = {
  sharepoint: 'web.settings.connections.kind.sharepoint',
  google_drive: 'web.settings.connections.kind.googleDrive',
  confluence_cloud: 'web.settings.connections.kind.confluenceCloud',
  confluence_datacenter: 'web.settings.connections.kind.confluenceDataCenter',
  notion: 'web.settings.connections.kind.notion',
  relay: 'web.settings.connections.kind.relay',
  jira_cloud: 'web.settings.connections.kind.jiraCloud',
  jira_datacenter: 'web.settings.connections.kind.jiraDataCenter',
  azure_devops: 'web.settings.connections.kind.azureDevOps',
  github_issues: 'web.settings.connections.kind.githubIssues',
  gitlab_issues: 'web.settings.connections.kind.gitlabIssues',
  linear: 'web.settings.connections.kind.linear',
  figma: 'web.settings.connections.kind.figma',
  slack: 'web.settings.connections.kind.slack',
  teams: 'web.settings.connections.kind.teams',
  mcp: 'web.settings.connections.kind.mcp',
  teams_meetings: 'web.settings.connections.kind.teamsMeetings',
  zoom_meetings: 'web.settings.connections.kind.zoomMeetings',
  google_meet: 'web.settings.connections.kind.googleMeet',
}

/** What a connection leads to; its words are the same in the cloud and on a server of the customer's own. */
export type ConnectionFamily = 'sharepoint' | 'google_drive' | 'confluence' | 'notion' | 'relay' | 'jira' | 'azure_devops' | 'github' | 'gitlab' | 'linear' | 'figma' | 'slack' | 'teams' | 'mcp' | 'meetings'
const FAMILIES: Readonly<Record<KnowledgeConnectionKind, ConnectionFamily>> = {
  sharepoint: 'sharepoint',
  google_drive: 'google_drive',
  confluence_cloud: 'confluence',
  confluence_datacenter: 'confluence',
  notion: 'notion',
  relay: 'relay',
  jira_cloud: 'jira',
  jira_datacenter: 'jira',
  azure_devops: 'azure_devops',
  github_issues: 'github',
  gitlab_issues: 'gitlab',
  linear: 'linear',
  figma: 'figma',
  slack: 'slack',
  teams: 'teams',
  mcp: 'mcp',
  teams_meetings: 'meetings',
  zoom_meetings: 'meetings',
  google_meet: 'meetings',
}
export const familyOf = (kind: KnowledgeConnectionKind): ConnectionFamily => FAMILIES[kind]
/** The kinds with an address of the customer's own; Google, Notion, Linear and Figma have one for everybody, Microsoft (also in Teams) a tenant, a relay knows its own, and Slack's token names its workspace. */
type AddressedKind = Exclude<KnowledgeConnectionKind, 'sharepoint' | 'google_drive' | 'notion' | 'relay' | 'linear' | 'figma' | ChatConnectionKind | MeetingConnectionKind>
export const hasAddress = (kind: KnowledgeConnectionKind): kind is AddressedKind => kind === 'mcp' || (kind !== 'sharepoint' && kind !== 'linear' && hasPlaces(kind))
/** What is said where a person signs in themselves: an agent looks there for them, or their meetings come from there. */
export const signInWords = (kind: KnowledgeConnectionKind) =>
  isMeetingKind(kind)
    ? { title: 'web.settings.connections.meetings.signInTitle', help: 'web.settings.connections.meetings.signInHelp', kept: 'web.settings.connections.meetings.signInKept', first: 'web.settings.connections.meetings.signInNeeded', needed: 'web.settings.connections.meetings.signInNeeded', ended: 'web.settings.connections.meetings.signInEnded' } as const
    : { title: 'web.settings.connections.mcp.signInTitle', help: 'web.settings.connections.mcp.signInHelp', kept: 'web.settings.connections.mcp.signInKept', first: 'web.settings.connections.mcp.signInFirst', needed: 'web.settings.connections.mcp.signInNeeded', ended: 'web.settings.connections.mcp.signInEnded' } as const

/** Whether its places are typed in. What Google's account and Notion's connection see is found, a relay's own file names its sources, each project chooses its files of Figma, people send in the threads of a chat, each person chooses their meetings, and an MCP server has tools instead. */
export const hasPlaces = (kind: KnowledgeConnectionKind): boolean => kind !== 'google_drive' && kind !== 'notion' && kind !== 'relay' && kind !== 'figma' && kind !== 'mcp' && !isChatKind(kind) && !isMeetingKind(kind)

interface FamilyWords {
  /** Its places: sites, spaces or projects. */
  places: string
  placesHint: string
  noPlaces: string
  noAccess: string
  placeInvalid: string
  /** What the credential can change, before the places by name. */
  writes: string
  /** What is copied, with its number (`count`), and the words about it when the connection is removed. */
  copied: string
  editHelp: string
  removeNone: string
  removeQuestion: string
  removeDelete: string
  removedKept: string
  removedDeleted: string
}
const COPIED_FILES = {
  copied: 'web.settings.connections.files',
  editHelp: 'web.settings.connections.editHelp',
  removeNone: 'web.settings.connections.removeNoFiles',
  removeQuestion: 'web.settings.connections.removeQuestion',
  removeDelete: 'web.settings.connections.removeDelete',
  removedKept: 'web.settings.connections.removedKept',
  removedDeleted: 'web.settings.connections.removedDeleted',
} as const
const TRACKED_PROJECTS = {
  places: 'web.settings.connections.jira.projects',
  noPlaces: 'web.settings.connections.jira.everyProject',
  noAccess: 'web.settings.connections.jira.noAccess',
  writes: 'web.settings.connections.jira.writes',
  copied: 'web.settings.connections.jira.tickets',
  editHelp: 'web.settings.connections.jira.editHelp',
  removeNone: 'web.settings.connections.jira.removeNone',
  removeQuestion: 'web.settings.connections.jira.removeQuestion',
  removeDelete: 'web.settings.connections.jira.removeDelete',
  removedKept: 'web.settings.connections.jira.removedKept',
  removedDeleted: 'web.settings.connections.jira.removedDeleted',
} as const
export const FAMILY_KEYS: Readonly<Record<ConnectionFamily, FamilyWords>> = {
  sharepoint: {
    places: 'web.settings.connections.sites',
    placesHint: 'web.settings.connections.form.sitesHint',
    noPlaces: 'web.settings.connections.noPlaces',
    noAccess: 'web.settings.connections.noAccessSite',
    placeInvalid: 'web.settings.connections.form.siteInvalid',
    writes: 'web.settings.connections.excess.appWrites',
    ...COPIED_FILES,
  },
  google_drive: {
    places: 'web.settings.connections.google.drives',
    noPlaces: 'web.settings.connections.google.noDrives',
    // nobody types a drive in, so nothing is said about how
    placesHint: 'web.settings.connections.google.editHelp',
    placeInvalid: 'web.settings.connections.google.editHelp',
    noAccess: 'web.settings.connections.google.noAccess',
    writes: 'web.settings.connections.google.writes',
    ...COPIED_FILES,
    editHelp: 'web.settings.connections.google.editHelp',
  },
  confluence: {
    places: 'web.settings.connections.spaces',
    placesHint: 'web.settings.connections.form.spacesHint',
    noPlaces: 'web.settings.connections.noPlaces',
    noAccess: 'web.settings.connections.noAccessSpace',
    placeInvalid: 'web.settings.connections.form.spaceInvalid',
    writes: 'web.settings.connections.excess.accountWrites',
    ...COPIED_FILES,
  },
  notion: {
    places: 'web.settings.connections.notion.pages',
    noPlaces: 'web.settings.connections.notion.noPages',
    // nobody types a page in, and what the token may change is said by the names of its rights
    placesHint: 'web.settings.connections.notion.editHelp',
    placeInvalid: 'web.settings.connections.notion.editHelp',
    writes: 'web.settings.connections.notion.editHelp',
    noAccess: 'web.settings.connections.notion.noAccess',
    ...COPIED_FILES,
    editHelp: 'web.settings.connections.notion.editHelp',
  },
  relay: {
    places: 'web.settings.connections.relay.sources',
    noPlaces: 'web.settings.connections.relay.noSources',
    // nobody types a source in, and what the account may change in the network is not known here
    placesHint: 'web.settings.connections.relay.editHelp',
    placeInvalid: 'web.settings.connections.relay.editHelp',
    writes: 'web.settings.connections.relay.editHelp',
    noAccess: 'web.settings.connections.relay.noAccess',
    ...COPIED_FILES,
    editHelp: 'web.settings.connections.relay.editHelp',
  },
  jira: { ...TRACKED_PROJECTS, placesHint: 'web.settings.connections.jira.projectsHint', placeInvalid: 'web.settings.connections.jira.projectInvalid' },
  azure_devops: { ...TRACKED_PROJECTS, placesHint: 'web.settings.connections.azureDevOps.projectsHint', placeInvalid: 'web.settings.connections.azureDevOps.projectInvalid' },
  github: {
    ...TRACKED_PROJECTS,
    places: 'web.settings.connections.githubIssues.repositories',
    placesHint: 'web.settings.connections.githubIssues.repositoriesHint',
    noPlaces: 'web.settings.connections.githubIssues.everyRepository',
    noAccess: 'web.settings.connections.githubIssues.noAccess',
    placeInvalid: 'web.settings.connections.githubIssues.repositoryInvalid',
    editHelp: 'web.settings.connections.githubIssues.editHelp',
  },
  gitlab: { ...TRACKED_PROJECTS, placesHint: 'web.settings.connections.gitlabIssues.projectsHint', placeInvalid: 'web.settings.connections.gitlabIssues.projectInvalid' },
  linear: {
    ...TRACKED_PROJECTS,
    places: 'web.settings.connections.linear.teams',
    placesHint: 'web.settings.connections.linear.teamsHint',
    noPlaces: 'web.settings.connections.linear.everyTeam',
    noAccess: 'web.settings.connections.linear.noAccess',
    placeInvalid: 'web.settings.connections.linear.teamInvalid',
    editHelp: 'web.settings.connections.linear.editHelp',
  },
  figma: {
    places: 'web.settings.connections.figma.files',
    noPlaces: 'web.settings.connections.figma.perProject',
    // a connection to Figma has no places, so nothing is said about one
    placesHint: 'web.settings.connections.figma.perProject',
    noAccess: 'web.settings.connections.figma.perProject',
    placeInvalid: 'web.settings.connections.figma.perProject',
    writes: 'web.settings.connections.figma.perProject',
    copied: 'web.settings.connections.figma.frames',
    editHelp: 'web.settings.connections.figma.editHelp',
    removeNone: 'web.settings.connections.figma.removeNone',
    removeQuestion: 'web.settings.connections.figma.removeQuestion',
    removeDelete: 'web.settings.connections.figma.removeDelete',
    removedKept: 'web.settings.connections.figma.removedKept',
    removedDeleted: 'web.settings.connections.figma.removedDeleted',
  },
  slack: {
    places: 'web.settings.connections.slack.threads',
    noPlaces: 'web.settings.connections.slack.sentIn',
    // nobody types a thread in, and what the token may change is said by the names of its rights
    placesHint: 'web.settings.connections.slack.sentIn',
    noAccess: 'web.settings.connections.slack.sentIn',
    placeInvalid: 'web.settings.connections.slack.sentIn',
    writes: 'web.settings.connections.slack.sentIn',
    ...COPIED_FILES,
    editHelp: 'web.settings.connections.slack.sentIn',
  },
  teams: {
    places: 'web.settings.connections.slack.threads',
    noPlaces: 'web.settings.connections.teams.sentIn',
    // as in Slack, nobody types a thread in, and each right that is too much is said by its name
    placesHint: 'web.settings.connections.teams.sentIn',
    noAccess: 'web.settings.connections.teams.sentIn',
    placeInvalid: 'web.settings.connections.teams.sentIn',
    writes: 'web.settings.connections.teams.sentIn',
    ...COPIED_FILES,
    editHelp: 'web.settings.connections.teams.sentIn',
  },
  mcp: {
    places: 'web.settings.connections.mcp.tools',
    noPlaces: 'web.settings.connections.mcp.noTools',
    // an MCP server has tools and no places, and nothing is copied from it
    placesHint: 'web.settings.connections.mcp.noTools',
    noAccess: 'web.settings.connections.mcp.noTools',
    placeInvalid: 'web.settings.connections.mcp.noTools',
    writes: 'web.settings.connections.mcp.noTools',
    ...COPIED_FILES,
    copied: 'web.settings.connections.mcp.nothingCopied',
    editHelp: 'web.settings.connections.mcp.editHelp',
    removeNone: 'web.settings.connections.mcp.removeNone',
  },
  meetings: {
    places: 'web.settings.connections.meetings.meetings',
    noPlaces: 'web.settings.connections.meetings.chosen',
    // each person chooses their meetings in a project, and nothing here names one
    placesHint: 'web.settings.connections.meetings.chosen',
    noAccess: 'web.settings.connections.meetings.chosen',
    placeInvalid: 'web.settings.connections.meetings.chosen',
    writes: 'web.settings.connections.meetings.chosen',
    ...COPIED_FILES,
    editHelp: 'web.settings.connections.meetings.chosen',
  },
}

/** The hint under the address and an example of it. */
export const ADDRESS_WORDS: Readonly<Record<AddressedKind, { hint: string; example: string }>> = {
  confluence_cloud: { hint: 'web.settings.connections.form.addressCloudHint', example: 'https://contoso.atlassian.net' },
  confluence_datacenter: { hint: 'web.settings.connections.form.addressDataCenterHint', example: 'https://wiki.contoso.com' },
  jira_cloud: { hint: 'web.settings.connections.jira.addressCloudHint', example: 'https://contoso.atlassian.net' },
  jira_datacenter: { hint: 'web.settings.connections.jira.addressDataCenterHint', example: 'https://jira.contoso.com' },
  azure_devops: { hint: 'web.settings.connections.azureDevOps.addressHint', example: 'https://dev.azure.com/contoso' },
  github_issues: { hint: 'web.settings.connections.githubIssues.addressHint', example: 'https://github.com/contoso' },
  gitlab_issues: { hint: 'web.settings.connections.gitlabIssues.addressHint', example: 'https://gitlab.com' },
  mcp: { hint: 'web.settings.connections.mcp.addressHint', example: 'https://mcp.contoso.com/docs' },
}
/** The token of a cloud is a service account's, Notion's a connection's, Slack's an app's, and the other one a person's own at the server; in Azure DevOps, GitHub, GitLab and Linear the person chooses what it may do. */
export const tokenHint = (kind: KnowledgeConnectionKind): string => {
  if (kind === 'azure_devops') return 'web.settings.connections.azureDevOps.tokenHint'
  if (kind === 'github_issues') return 'web.settings.connections.githubIssues.tokenHint'
  if (kind === 'gitlab_issues') return 'web.settings.connections.gitlabIssues.tokenHint'
  if (kind === 'linear') return 'web.settings.connections.linear.keyHint'
  if (kind === 'notion') return 'web.settings.connections.notion.tokenHint'
  if (kind === 'slack') return 'web.settings.connections.slack.tokenHint'
  if (kind === 'mcp') return 'web.settings.connections.mcp.tokenHint'
  return kind === 'confluence_cloud' || kind === 'jira_cloud' ? 'web.settings.connections.form.tokenCloudHint' : 'web.settings.connections.form.tokenDataCenterHint'
}
/** A token of Figma always ends, at the latest after 90 days. */
export const endsHint = (kind: KnowledgeConnectionKind): string => (kind === 'figma' ? 'web.settings.connections.figma.endsHint' : 'web.settings.connections.form.endsHint')

export const STATE_KEYS: Readonly<Record<KnowledgeConnection['state'], string>> = {
  ok: 'web.settings.connections.state.ok',
  failing: 'web.settings.connections.state.failing',
  expired: 'web.settings.connections.state.expired',
  paused: 'web.settings.connections.state.paused',
}

export const CREDENTIAL_KEYS: Readonly<Record<KnowledgeConnection['credential'], string>> = {
  secret: 'web.settings.connections.credential.secret',
  certificate: 'web.settings.connections.credential.certificate',
  token: 'web.settings.connections.credential.token',
  key: 'web.settings.connections.credential.key',
  relay: 'web.settings.connections.credential.relay',
  open: 'web.settings.connections.credential.open',
  people: 'web.settings.connections.credential.people',
}

/** Why each right is needed, in one sentence. */
export const RIGHT_KEYS: Readonly<Record<KnowledgeConnectionRight, string>> = {
  'Sites.Selected': 'web.settings.connections.right.sitesSelected',
  'https://www.googleapis.com/auth/drive.readonly': 'web.settings.connections.right.googleDrive',
  'read:space:confluence': 'web.settings.connections.right.spaces',
  'read:page:confluence': 'web.settings.connections.right.pages',
  'read:folder:confluence': 'web.settings.connections.right.folders',
  'read:label:confluence': 'web.settings.connections.right.labels',
  'read:attachment:confluence': 'web.settings.connections.right.attachments',
  'Read content': 'web.settings.connections.right.notionRead',
  'read:jira-work': 'web.settings.connections.right.jiraWork',
  'read:jira-user': 'web.settings.connections.right.jiraUser',
  'vso.project': 'web.settings.connections.right.azureProject',
  'vso.work': 'web.settings.connections.right.azureWork',
  'Metadata: Read-only': 'web.settings.connections.right.githubMetadata',
  'Issues: Read-only': 'web.settings.connections.right.githubIssues',
  read_api: 'web.settings.connections.right.gitlabApi',
  // a scope of Linear; the role `read` of a site in SharePoint is one of `PLACE_RIGHT_KEYS`
  read: 'web.settings.connections.right.linearRead',
  'file_content:read': 'web.settings.connections.right.figmaContent',
  'file_metadata:read': 'web.settings.connections.right.figmaMetadata',
  commands: 'web.settings.connections.right.slackCommands',
  'channels:history': 'web.settings.connections.right.slackPublic',
  'groups:history': 'web.settings.connections.right.slackPrivate',
  'users:read': 'web.settings.connections.right.slackPeople',
  'users:read.email': 'web.settings.connections.right.slackEmail',
  'ChannelMessage.Read.Group': 'web.settings.connections.right.teamsMessages',
  'ChannelMember.Read.Group': 'web.settings.connections.right.teamsMembers',
  'ChannelSettings.Read.Group': 'web.settings.connections.right.teamsSettings',
  'Calendars.ReadBasic': 'web.settings.connections.right.teamsCalendar',
  'OnlineMeetings.Read': 'web.settings.connections.right.teamsMeetings',
  'OnlineMeetingTranscript.Read.All': 'web.settings.connections.right.teamsTranscripts',
  offline_access: 'web.settings.connections.right.staySignedIn',
  'cloud_recording:read:list_user_recordings': 'web.settings.connections.right.zoomRecordings',
  'meeting:read:list_past_participants': 'web.settings.connections.right.zoomParticipants',
  'https://www.googleapis.com/auth/meetings.space.readonly': 'web.settings.connections.right.googleMeetings',
  'https://www.googleapis.com/auth/calendar.events.owned.readonly': 'web.settings.connections.right.googleCalendar',
}
/** The same for the right on each chosen site, space, project or file. */
export const PLACE_RIGHT_KEYS: Readonly<Record<KnowledgeConnectionPlaceRight, string>> = {
  read: 'web.settings.connections.right.siteRead',
  Viewer: 'web.settings.connections.right.googleViewer',
  View: 'web.settings.connections.right.spaceView',
  Connections: 'web.settings.connections.right.notionConnections',
  // Jira Cloud and Jira Data Center write the same permission differently
  'Browse projects': 'web.settings.connections.right.jiraBrowse',
  'Browse Projects': 'web.settings.connections.right.jiraBrowse',
  Readers: 'web.settings.connections.right.azureReaders',
  'Repository access': 'web.settings.connections.right.githubRepositories',
  Reporter: 'web.settings.connections.right.gitlabReporter',
  'Team access': 'web.settings.connections.right.linearTeams',
  'can view': 'web.settings.connections.right.figmaView',
  'Agents & apps': 'web.settings.connections.right.slackChannel',
  Apps: 'web.settings.connections.right.teamsApps',
}

/** SRC-6.3: the same for the rights that tell who may open each file. */
export const READER_RIGHT_KEYS: Readonly<Record<KnowledgeReaderRight, string>> = {
  'GroupMember.ReadBasic.All': 'web.settings.connections.readers.right.groups',
  'Admin SDK API': 'web.settings.connections.readers.right.googleApi',
  'Groups Reader': 'web.settings.connections.readers.right.googleGroups',
  'User.ReadBasic.All': 'web.settings.connections.readers.right.people',
  'read:space.permission:confluence': 'web.settings.connections.readers.right.spaces',
  'read:group:confluence': 'web.settings.connections.readers.right.groups',
  'read:user:confluence': 'web.settings.connections.readers.right.people',
  'channels:read': 'web.settings.connections.readers.right.slackPublic',
  'groups:read': 'web.settings.connections.readers.right.slackPrivate',
}
/** SRC-7: the same for the rights that tell who the whole company is. */
export const COMPANY_RIGHT_KEYS: Readonly<Record<KnowledgeCompanyRight, string>> = {
  'User.Read.All': 'web.settings.connections.readers.right.company',
  'Users > Read': 'web.settings.connections.readers.right.googleUsers',
  'read:content-details:confluence': 'web.settings.connections.readers.right.siteUsers',
}
export const READER_PLACE_RIGHT_KEYS: Readonly<Record<KnowledgeReaderPlaceRight, string>> = {
  fullcontrol: 'web.settings.connections.readers.right.fullControl',
  Contributor: 'web.settings.connections.readers.right.googleContributor',
  'Confluence Administrator': 'web.settings.connections.readers.right.administrator',
}

export const readersClosedKey = (kind: KnowledgeConnectionKind): string =>
  kind === 'relay'
    ? 'web.settings.connections.relay.readersClosed'
    : kind === 'sharepoint'
      ? 'web.settings.connections.readers.closedSites'
      : kind === 'google_drive'
        ? 'web.settings.connections.readers.closedDrives'
        : kind === 'confluence_datacenter'
          ? 'web.settings.connections.readers.closedOwnSpaces'
          : 'web.settings.connections.readers.closedSpaces'
export const readersGroupsKey = (kind: KnowledgeConnectionKind): string =>
  kind === 'relay' ? 'web.settings.connections.relay.readersGroups' : kind === 'google_drive' ? 'web.settings.connections.readers.groupsOfDrives' : 'web.settings.connections.readers.groups'

/** What there is to say about reading who may open files: the rights that are missing by name, and the places. */
export interface ReadersNotes {
  rights: string[]
  /** Nobody is told, though it can be read: of a place that cannot be read, its problem is what there is to say. */
  closed: string[]
  /** People who come in by a group of the site, of the drive, or of the server that a relay reads, are not told. */
  groups: string[]
  /** We are told, by a role that could write too, and by no stronger one. */
  writable: string[]
}
export function readersNotesOf(c: Pick<KnowledgeConnection, 'missingReaderRights' | 'places'>): ReadersNotes | null {
  const named = (is: (place: KnowledgeConnection['places'][number]) => boolean) => c.places.filter(is).map(placeName)
  const notes = { rights: c.missingReaderRights ?? [], closed: named((p) => p.readers === 'none' && p.access !== 'none'), groups: named((p) => p.readers === 'people'), writable: named((p) => p.writable && !writesNeedlessly(p)) }
  return Object.values(notes).some((names) => names.length > 0) ? notes : null
}

/** The words for a reason of the server (`KNOWLEDGE_CONNECTION_PROBLEMS`); an unknown one reads in general words. */
const PROBLEM_KEYS: Readonly<Record<string, string>> = {
  tenant_unknown: 'web.settings.connections.problem.tenantUnknown',
  app_unknown: 'web.settings.connections.problem.appUnknown',
  credential_refused: 'web.settings.connections.problem.credentialRefused',
  credential_expired: 'web.settings.connections.problem.credentialExpired',
  certificate_unknown: 'web.settings.connections.problem.certificateUnknown',
  certificate_invalid: 'web.settings.connections.problem.certificateInvalid',
  key_invalid: 'web.settings.connections.problem.keyInvalid',
  key_mismatch: 'web.settings.connections.problem.keyMismatch',
  rights_missing: 'web.settings.connections.problem.rightsMissing',
  places_closed: 'web.settings.connections.problem.placesClosed',
  address_invalid: 'web.settings.connections.problem.addressInvalid',
  address_private: 'web.settings.connections.problem.addressPrivate',
  address_unknown: 'web.settings.connections.problem.addressUnknown',
  not_confluence: 'web.settings.connections.problem.notConfluence',
  version_too_old: 'web.settings.connections.problem.versionTooOld',
  not_jira: 'web.settings.connections.problem.notJira',
  not_mcp: 'web.settings.connections.mcp.notMcp',
  sign_in_unknown: 'web.settings.connections.mcp.signInUnknown',
  client_needed: 'web.settings.connections.mcp.clientNeeded',
  api_disabled: 'web.settings.connections.problem.apiDisabled',
  client_credentials_off: 'web.settings.connections.linear.signInOff',
  policy_blocked: 'web.settings.connections.problem.policyBlocked',
  // SWI-3: of one person's account, which no check of the connection asks about
  account_lacks: 'web.settings.connections.problem.accountLacks',
  personal_token: 'web.settings.connections.problem.personalToken',
  other_workspace: 'web.settings.connections.slack.otherWorkspace',
  unreachable: 'web.settings.connections.problem.unreachable',
  too_many_requests: 'web.settings.connections.problem.tooManyRequests',
  // SRC-10
  relay_unpaired: 'web.settings.connections.relay.problem.unpaired',
  relay_away: 'web.settings.connections.relay.problem.away',
  relay_outdated: 'web.settings.connections.relay.problem.outdated',
  host_not_listed: 'web.settings.connections.relay.problem.hostNotListed',
  // of a Jira that a relay reaches
  relay_credential_refused: 'web.settings.connections.relay.problem.refused',
  not_on_relay: 'web.settings.connections.jira.relay.notNamed',
  relay_writes_off: 'web.settings.connections.jira.relay.writesOff',
}
/** The same reason in other words where a kind has another credential and finds its places itself. */
const PROBLEM_KEYS_OF: Readonly<Partial<Record<KnowledgeConnectionKind, Readonly<Record<string, string>>>>> = {
  google_drive: {
    key_invalid: 'web.settings.connections.google.keyInvalid',
    credential_refused: 'web.settings.connections.google.keyRefused',
    places_closed: 'web.settings.connections.google.drivesClosed',
    policy_blocked: 'web.settings.connections.google.policyBlocked',
  },
  notion: {
    credential_refused: 'web.settings.connections.notion.tokenRefused',
    places_closed: 'web.settings.connections.notion.nothingShared',
  },
  // said of a source: the relay signs in, with what stands in its own file
  relay: {
    credential_refused: 'web.settings.connections.relay.problem.refused',
    address_unknown: 'web.settings.connections.relay.problem.addressUnknown',
    unreachable: 'web.settings.connections.relay.problem.unreachable',
    places_closed: 'web.settings.connections.relay.problem.sourceClosed',
  },
  jira_datacenter: { address_private: 'web.settings.connections.jira.addressPrivate' },
  slack: {
    credential_refused: 'web.settings.connections.slack.tokenRefused',
    personal_token: 'web.settings.connections.slack.personalToken',
    policy_blocked: 'web.settings.connections.slack.blocked',
  },
  teams: { app_unknown: 'web.settings.connections.teams.appUnknown' },
  teams_meetings: { app_unknown: 'web.settings.connections.teams.appUnknown', credential_refused: 'web.settings.connections.meetings.secretRefused', policy_blocked: 'web.settings.connections.meetings.blocked' },
  zoom_meetings: { credential_refused: 'web.settings.connections.meetings.clientRefused' },
  google_meet: { credential_refused: 'web.settings.connections.meetings.clientRefused', api_disabled: 'web.settings.connections.meetings.apisOff', policy_blocked: 'web.settings.connections.google.policyBlocked' },
  azure_devops: {
    app_unknown: 'web.settings.git.azure.problem.appUnknown',
    credential_refused: 'web.settings.connections.azureDevOps.refused',
    places_closed: 'web.settings.connections.azureDevOps.placesClosed',
    address_invalid: 'web.settings.git.azure.problem.organisationInvalid',
    address_unknown: 'web.settings.git.azure.problem.organisationUnknown',
  },
  github_issues: {
    credential_refused: 'web.settings.connections.githubIssues.refused',
    places_closed: 'web.settings.connections.githubIssues.placesClosed',
    policy_blocked: 'web.settings.connections.githubIssues.policyBlocked',
    address_invalid: 'web.settings.connections.githubIssues.addressInvalid',
    address_unknown: 'web.settings.connections.githubIssues.addressUnknown',
  },
  gitlab_issues: {
    credential_refused: 'web.settings.connections.gitlabIssues.refused',
    places_closed: 'web.settings.connections.gitlabIssues.placesClosed',
  },
  linear: {
    credential_refused: 'web.settings.connections.linear.refused',
    places_closed: 'web.settings.connections.linear.placesClosed',
    other_workspace: 'web.settings.connections.linear.otherWorkspace',
  },
}
/** The same of a Jira that a relay reaches: its address and its projects are in the relay's file. */
const RELAYED_JIRA_KEYS: Readonly<Record<string, string>> = {
  relay_unpaired: 'web.settings.connections.jira.relay.removed',
  address_unknown: 'web.settings.connections.relay.problem.addressUnknown',
  address_invalid: 'web.settings.connections.jira.relay.sentOn',
  unreachable: 'web.settings.connections.relay.problem.unreachable',
  places_closed: 'web.settings.connections.jira.relay.closed',
}
/** What comes after connecting a tracker: which tickets are copied is chosen elsewhere, and what each calls a ticket. */
export const TRACKER_NEXT_KEYS: Readonly<Record<TrackerConnectionKind, string>> = {
  jira_cloud: 'web.settings.connections.jira.next',
  jira_datacenter: 'web.settings.connections.jira.next',
  azure_devops: 'web.settings.connections.azureDevOps.next',
  github_issues: 'web.settings.connections.githubIssues.next',
  gitlab_issues: 'web.settings.connections.gitlabIssues.next',
  linear: 'web.settings.connections.linear.next',
}
export function problemKey(reason: string | null | undefined, kind?: KnowledgeConnectionKind, throughRelay = false): string {
  const own = throughRelay ? RELAYED_JIRA_KEYS : kind && PROBLEM_KEYS_OF[kind]
  if (reason && own && Object.hasOwn(own, reason)) return own[reason]!
  return reason && Object.hasOwn(PROBLEM_KEYS, reason) ? PROBLEM_KEYS[reason]! : 'web.settings.connections.problem.other'
}

/** The name a person knows a site, space or project by, else its address or key. */
export const placeName = (place: { name: string | null; ref: string }): string => place.name ?? place.ref

/** The same in a sentence: a site whose name nobody could read is called by the end of its address. */
export function shortPlaceName(place: { name: string | null; ref: string }): string {
  if (place.name || !URL.canParse(place.ref)) return placeName(place)
  const last = new URL(place.ref).pathname.split('/').filter(Boolean).at(-1)
  try {
    return last ? decodeURIComponent(last) : place.ref
  } catch {
    return place.ref
  }
}

// ── a relay (SRC-10) ──────────────────────────────────────────────────────────

/** What is behind a source of a relay, by the name people know it by. */
export const RELAY_SYSTEM_KEYS: Readonly<Record<RelaySourceKind, string>> = {
  confluence: 'web.settings.connections.relay.system.confluence',
  sharepoint: 'web.settings.connections.relay.system.sharepoint',
  files: 'web.settings.connections.relay.system.files',
}

/** Nobody set it up yet, which is not a fault: its card says what comes next. */
export const isUnpaired = (c: Pick<KnowledgeConnection, 'lastErrorCode' | 'state' | 'through'>): boolean => c.state === 'failing' && c.lastErrorCode === 'relay_unpaired' && !c.through

/** Paired, and the program was not heard of since: somebody starts it on the server now. That is no fault either. */
export const isNotStarted = (c: Pick<KnowledgeConnection, 'lastErrorCode' | 'state' | 'relay'>): boolean => c.state === 'failing' && c.lastErrorCode === 'relay_away' && c.relay !== undefined && c.relay.pairedAt !== null && c.relay.lastSeenAt === null

/** How often the page reads its connections again: soon while somebody sets a relay up, for whom the card then shows what it reads; null without a relay. */
export const relayRefreshMs = (connections: ReadonlyArray<Pick<KnowledgeConnection, 'lastErrorCode' | 'state' | 'relay' | 'through'>>): number | null => (connections.some(c => isUnpaired(c) || isNotStarted(c)) ? 5_000 : connections.some(c => c.relay) ? 30_000 : null)

/** RPO-9: the names of the Git servers that go through a relay; a pause does not stop them, and a removal does. */
export const gitServersOf = (c: Pick<KnowledgeConnection, 'relay'>): string[] => (c.relay?.gitServers ?? []).map(server => server.name)

export const pausedKey = (c: Pick<KnowledgeConnection, 'relay'>): string => (gitServersOf(c).length + (c.relay?.trackers ?? []).length > 0 ? 'web.settings.connections.relay.pausedNotice' : 'web.settings.connections.pausedNotice')

/** The newest version is another one than the relay's. An older relay goes on, until `endsAt` if that is said. */
export const isOldRelay = (relay: Pick<KnowledgeRelay, 'version' | 'newest'>): boolean => relay.version !== null && relay.version !== relay.newest

/** The sentence of an order that the relay turned down by its own file (`RELAY_REFUSALS`). */
const REFUSED_KEYS: Readonly<Record<string, string>> = {
  source_not_listed: 'web.settings.connections.relay.refusedSource',
  host_not_listed: 'web.settings.connections.relay.refusedHost',
  // of a Git server (RPO-9)
  repository_not_listed: 'web.settings.connections.relay.refusedRepository',
  push_not_allowed: 'web.settings.connections.relay.refusedPush',
  request_not_allowed: 'web.settings.connections.relay.refusedRequest',
  // of a Jira
  project_not_listed: 'web.settings.connections.jira.relay.refusedProject',
  write_not_allowed: 'web.settings.connections.jira.relay.refusedWrite',
  // of a space that is published to
  space_not_listed: 'web.settings.publishing.relay.refusedSpace',
}
export const refusedKey = (reason: string): string => (Object.hasOwn(REFUSED_KEYS, reason) ? REFUSED_KEYS[reason]! : 'web.settings.connections.relay.refusedRequest')

/** How it is written to the program's administrator, with the code where it goes. */
export const pairCommand = (code: string): string => `nexgile-relay pair ${code}`

/** A code that was made for this connection and was used since: its relay is another one, or it has one now. */
export const wasPaired = (before: string | null, relay: Pick<KnowledgeRelay, 'pairedAt'> | undefined): boolean => relay !== undefined && relay.pairedAt !== null && relay.pairedAt !== before

/** The credential ends within this time: the card says so before it does. */
const ENDS_SOON_MS = 30 * 24 * 3_600_000
export const endsSoon = (connection: Pick<KnowledgeConnection, 'credentialExpiresAt'>, now: number): boolean => {
  if (!connection.credentialExpiresAt) return false
  const left = Date.parse(connection.credentialExpiresAt) - now
  return left > 0 && left <= ENDS_SOON_MS
}

// ── the form ─────────────────────────────────────────────────────────────────

/** `open`: with nothing, for the system lets anybody read. */
export type Proof = 'secret' | 'certificate' | 'token' | 'open' | 'people'
/** What can be chosen from, the first beforehand; the other kinds sign in with one thing only. */
export const PROOFS_OF: Readonly<Partial<Record<KnowledgeConnectionKind, readonly Proof[]>>> = {
  sharepoint: ['secret', 'certificate'],
  teams: ['secret', 'certificate'],
  azure_devops: ['certificate', 'secret', 'token'],
  linear: ['secret', 'token'],
  mcp: ['people', 'token', 'open'],
  teams_meetings: ['people'],
  zoom_meetings: ['people'],
  google_meet: ['people'],
}

/** How a system of the customer's own is reached. */
export type Reach = 'internet' | 'relay'

export interface ConnectionForm {
  kind: KnowledgeConnectionKind
  name: string
  tenant: string
  /** The app's in Microsoft Entra ID or in Linear, or the client's in Zoom or Google that people sign in with; of an MCP server where each person signs in, optional: the client that their IT registered there for Nexgile, with its secret. */
  clientId: string
  address: string
  /** What it signs in with where that is chosen (`PROOFS_OF`): an app with its secret or its certificate, a token, or each person themselves. */
  proof: Proof
  /** Jira Data Center: whether a relay in the customer's network reaches it, and `server` is which Jira of which relay (`relayed-systems.ts`). */
  reach: Reach
  server: string
  secret: string
  certificate: string
  privateKey: string
  token: string
  /** Google Drive: the whole JSON file of the service account's key. */
  keyFile: string
  /** Confluence Cloud, optional: a key of the Atlassian organisation. */
  organisationKey: string
  /** Slack: what it signs with everything it sends us. */
  signingSecret: string
  /** MCP, optional: the header that carries the token, where it is not `Authorization: Bearer`. */
  header: string
  /** `yyyy-mm-dd`, or empty. */
  ends: string
  /** One site, space or project a line. */
  places: string
}
export type ConnectionField = Exclude<keyof ConnectionForm, 'kind' | 'proof' | 'reach'>
export type FormProblems = FieldProblems<ConnectionField>

/** The kind that an address of this page asks for (`?connect=jira_cloud`): the form opens with it. */
export function kindAsked(search: string): KnowledgeConnectionKind | null {
  const asked = new URLSearchParams(search).get('connect')
  return KNOWLEDGE_CONNECTION_KINDS.find((kind) => kind === asked) ?? null
}

export const emptyForm = (kind: KnowledgeConnectionKind = 'sharepoint'): ConnectionForm => ({
  kind,
  name: '',
  tenant: '',
  clientId: '',
  address: '',
  proof: PROOFS_OF[kind]?.[0] ?? 'token',
  reach: 'internet',
  server: '',
  secret: '',
  certificate: '',
  privateKey: '',
  token: '',
  keyFile: '',
  organisationKey: '',
  signingSecret: '',
  header: '',
  ends: '',
  places: '',
})

/** The relay's own file has its address and what signs in there, so neither is asked for. */
export const isThroughRelay = (form: Pick<ConnectionForm, 'kind' | 'reach'>): boolean => form.kind === 'jira_datacenter' && form.reach === 'relay'

/** Without what must not stay in memory once the dialog closed. */
export const withoutCredential = (form: ConnectionForm): ConnectionForm => ({ ...form, secret: '', certificate: '', privateKey: '', token: '', keyFile: '', organisationKey: '', signingSecret: '' })

export const linesOf = (text: string): string[] => [...new Set(text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))]

const TENANT = /^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)$/i
const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const PRINTABLE = /^[\x21-\x7e]+$/
const SIGNING_SECRET = /^[0-9a-f]{32,64}$/i
const HEADER = /^[A-Za-z][A-Za-z0-9-]{0,63}$/
const CLIENT_ID = /^[\x21-\x7e]{1,500}$/
/** As the service takes one (`LinearClientId`). */
const LINEAR_CLIENT_ID = /^[A-Za-z0-9_-]{8,100}$/

export const isTenant = (text: string): boolean => TENANT.test(text.trim())
/** An application's id in Microsoft Entra ID. */
export const isAppId = (text: string): boolean => GUID.test(text.trim())

export function secretProblem(value: string, empty: string, max: number = KNOWLEDGE_CONNECTION_LIMITS.secretChars): FieldProblem | null {
  const text = value.trim()
  if (!text) return { key: empty }
  return text.length < 8 || text.length > max || !PRINTABLE.test(text) ? { key: 'web.settings.connections.form.secretInvalid' } : null
}

/** A certificate and its key as text; whether they fit each other is the server's to say. */
export function certificateProblems(form: { certificate: string; privateKey: string }): FieldProblems<'certificate' | 'privateKey'> {
  const out: FieldProblems<'certificate' | 'privateKey'> = {}
  if (!/^\s*-----BEGIN CERTIFICATE-----/.test(form.certificate) || form.certificate.length > KNOWLEDGE_CONNECTION_LIMITS.pemChars) out.certificate = { key: 'web.settings.connections.problem.certificateInvalid' }
  if (!/^\s*-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(form.privateKey) || form.privateKey.length > KNOWLEDGE_CONNECTION_LIMITS.pemChars) out.privateKey = { key: 'web.settings.connections.problem.keyInvalid' }
  return out
}

/** The file that Google's console gives for a key of a service account; whether Google takes the key is the server's to find out. */
export function keyFileProblem(text: string): FieldProblem | null {
  if (!text.trim()) return { key: 'web.settings.connections.google.keyMissing' }
  const invalid = { key: 'web.settings.connections.google.keyInvalid' }
  if (text.length > KNOWLEDGE_CONNECTION_LIMITS.keyFileChars) return invalid
  try {
    const file = JSON.parse(text) as { type?: unknown; client_email?: unknown; private_key?: unknown } | null
    return file?.type === 'service_account' && typeof file.client_email === 'string' && typeof file.private_key === 'string' ? null : invalid
  } catch {
    return invalid
  }
}

/** The day a credential ends, when one is given. */
export function endsProblem(ends: string, now: Date): FieldProblem | null {
  if (!ends) return null
  const day = startOfLocalDay(ends)
  return !day || day.getTime() <= now.getTime() ? { key: 'web.settings.connections.form.endsPast' } : null
}

/** Figma gives a token at most 90 days: a later day is a slip, and the warning before the end would come after it. */
function figmaEndsProblem(ends: string, now: Date): FieldProblem | null {
  const day = ends ? startOfLocalDay(ends) : null
  return day && day.getTime() > now.getTime() + KNOWLEDGE_CONNECTION_LIMITS.figmaTokenDays * 86_400_000 ? { key: 'web.settings.connections.figma.endsTooLate', values: { days: KNOWLEDGE_CONNECTION_LIMITS.figmaTokenDays } } : null
}

/** What the form signs in with: Google's is a key file, and where nothing is chosen it is a token. */
export function signsInWith({ kind, proof }: Pick<ConnectionForm, 'kind' | 'proof'>): Proof | 'key' {
  if (kind === 'google_drive') return 'key'
  const proofs = PROOFS_OF[kind]
  // one that this kind has not is left over from another kind
  return proofs ? (proofs.includes(proof) ? proof : proofs[0]!) : 'token'
}
/** An app of Microsoft Entra ID, which has a tenant and an id. */
export const isApp = (form: Pick<ConnectionForm, 'kind' | 'proof'>): boolean => form.kind !== 'linear' && (signsInWith(form) === 'secret' || signsInWith(form) === 'certificate')
/** An app that the company made in its own Linear, which has an id and no tenant. */
export const isLinearApp = (form: Pick<ConnectionForm, 'kind' | 'proof'>): boolean => form.kind === 'linear' && signsInWith(form) === 'secret'

/** Nexgile makes itself known where people sign in; what is entered instead has to be whole. */
function clientProblems(form: ConnectionForm): FormProblems {
  const id = form.clientId.trim()
  const secret = form.secret.trim() ? secretProblem(form.secret, '') : null
  return {
    ...(id ? (CLIENT_ID.test(id) ? {} : { clientId: { key: 'web.settings.connections.mcp.clientIdInvalid' } }) : form.secret.trim() ? { clientId: { key: 'web.settings.connections.mcp.clientIdMissing' } } : {}),
    ...(secret ? { secret } : {}),
  }
}

/** The credential's fields, for the kind and the way of the form. */
function credentialProblems(form: ConnectionForm, now: Date): FormProblems {
  const out: FormProblems = {}
  // what a relay signs in with is on it, and is never typed here
  if (form.kind === 'relay' || isThroughRelay(form)) return out
  const way = signsInWith(form)
  if (way === 'open') return out
  if (way === 'people' && !isMeetingKind(form.kind)) return clientProblems(form)
  if (way === 'key') {
    const keyFile = keyFileProblem(form.keyFile)
    if (keyFile) out.keyFile = keyFile
  } else if (way === 'token') {
    const token = secretProblem(form.token, 'web.settings.connections.form.tokenMissing')
    if (token) out.token = token
    const key = form.kind === 'confluence_cloud' && form.organisationKey.trim() ? secretProblem(form.organisationKey, '') : null
    if (key) out.organisationKey = key
    const signed = form.signingSecret.trim()
    if (form.kind === 'slack' && !SIGNING_SECRET.test(signed)) out.signingSecret = { key: signed ? 'web.settings.connections.slack.signingSecretInvalid' : 'web.settings.connections.slack.signingSecretMissing' }
    const header = form.header.trim()
    if (form.kind === 'mcp' && header && !HEADER.test(header)) out.header = { key: 'web.settings.connections.mcp.headerInvalid' }
  } else if (way === 'secret' || way === 'people') {
    const secret = secretProblem(form.secret, 'web.settings.connections.form.secretMissing')
    if (secret) out.secret = secret
  } else Object.assign(out, certificateProblems(form))
  // a certificate says its end itself
  const ends = way === 'certificate' ? null : (endsProblem(form.ends, now) ?? (form.kind === 'figma' ? figmaEndsProblem(form.ends, now) : null))
  if (ends) out.ends = ends
  return out
}

/** The tenant and the app's id, both needed. */
const appProblems = (form: ConnectionForm): FormProblems => ({
  ...(isTenant(form.tenant) ? {} : { tenant: { key: 'web.settings.connections.form.tenantInvalid' } }),
  ...(isAppId(form.clientId) ? {} : { clientId: { key: 'web.settings.connections.form.clientIdInvalid' } }),
})

/** The id of a client or of an app that some other system gave: only that one knows how it looks. */
function clientIdProblems({ clientId, kind }: ConnectionForm): FormProblems {
  const id = clientId.trim()
  if (!id) return { clientId: { key: 'web.settings.connections.meetings.clientIdMissing' } }
  return (kind === 'linear' ? LINEAR_CLIENT_ID : CLIENT_ID).test(id) ? {} : { clientId: { key: 'web.settings.connections.mcp.clientIdInvalid' } }
}

/** The client that people sign in with where their meetings are; in Teams it is an app of the tenant. */
const meetingsAppProblems = (form: ConnectionForm): FormProblems => (form.kind === 'teams_meetings' ? appProblems(form) : clientIdProblems(form))

/** A tracker may have none: then every project the account sees can be chosen from. */
export function placesProblem(text: string, kind: KnowledgeConnectionKind): FieldProblem | null {
  if (!hasPlaces(kind)) return null
  const places = linesOf(text)
  if (places.length === 0 && !isTrackerKind(kind)) return { key: 'web.settings.connections.form.placesMissing' }
  if (places.length > KNOWLEDGE_CONNECTION_LIMITS.places) return { key: 'web.settings.connections.form.placesTooMany', values: { max: KNOWLEDGE_CONNECTION_LIMITS.places } }
  return null
}

export function nameProblem(name: string, taken: readonly string[]): FieldProblem | null {
  const text = name.trim()
  if (!text) return { key: 'web.settings.connections.form.nameMissing' }
  if (text.length > KNOWLEDGE_CONNECTION_LIMITS.nameChars) return { key: 'web.settings.connections.form.nameLong', values: { max: KNOWLEDGE_CONNECTION_LIMITS.nameChars } }
  return taken.some((other) => other.toLowerCase() === text.toLowerCase()) ? { key: 'web.settings.connections.form.nameTaken' } : null
}

/** What is wrong with a new connection before it is sent. */
export function connectProblems(form: ConnectionForm, taken: readonly string[], now: Date): FormProblems {
  const name = nameProblem(form.name, taken)
  const places = placesProblem(form.places, form.kind)
  return {
    ...(name ? { name } : {}),
    ...(isThroughRelay(form) && !form.server ? { server: { key: 'web.settings.connections.jira.relay.serverMissing' } } : {}),
    ...(!hasAddress(form.kind) || isThroughRelay(form) || form.address.trim() ? {} : { address: { key: 'web.settings.connections.form.addressMissing' } }),
    ...(isApp(form) ? appProblems(form) : isLinearApp(form) ? clientIdProblems(form) : isMeetingKind(form.kind) ? meetingsAppProblems(form) : {}),
    ...credentialProblems(form, now),
    ...(places ? { places } : {}),
  }
}

/** Another app may take the place of the one that reads. In Teams it stays: the app that people added there names it. */
export const changesApp = (form: Pick<ConnectionForm, 'kind' | 'proof'>): boolean => isLinearApp(form) || (isApp(form) && form.kind !== 'teams')

/** What is wrong with a new credential of a connection that exists; an empty app id keeps the app. */
export function credentialFormProblems(form: ConnectionForm, now: Date): FormProblems {
  // the tenant stays, and is not in this form
  const { tenant: _, ...app } = isMeetingKind(form.kind) ? meetingsAppProblems(form) : {}
  return {
    ...app,
    ...(isLinearApp(form) && form.clientId.trim() ? clientIdProblems(form) : {}),
    ...(isApp(form) && changesApp(form) && form.clientId.trim() && !isAppId(form.clientId) ? { clientId: { key: 'web.settings.connections.form.clientIdInvalid' } } : {}),
    ...credentialProblems(form, now),
  }
}

/** What is wrong with the sign-in that writes in a tracker (JSY-2.2): an app is another one than the one that reads, so all of it is given. */
export const writerProblems = (form: ConnectionForm, now: Date): FormProblems => ({ ...(isApp(form) ? appProblems(form) : isLinearApp(form) ? clientIdProblems(form) : {}), ...credentialProblems(form, now) })

export const hasProblems = (problems: FormProblems): boolean => Object.keys(problems).length > 0

const endOf = (form: ConnectionForm) => (['certificate', 'open', 'people'].includes(signsInWith(form)) && !isMeetingKind(form.kind) ? null : expiresAtOf(form.ends))
const tokenOf = (form: ConnectionForm) => ({ token: form.token.trim(), ...(form.kind === 'confluence_cloud' && form.organisationKey.trim() ? { organisationKey: form.organisationKey.trim() } : {}) })
const slackCredential = (form: ConnectionForm) => ({ token: form.token.trim(), signingSecret: form.signingSecret.trim() })
const mcpCredential = (form: ConnectionForm) => {
  if (form.proof === 'open') return { open: true as const }
  const [clientId, clientSecret, header] = [form.clientId, form.secret, form.header].map((text) => text.trim())
  if (form.proof === 'people') return { people: { ...(clientId ? { clientId } : {}), ...(clientId && clientSecret ? { clientSecret } : {}) } }
  return { token: form.token.trim(), ...(header ? { header } : {}) }
}
const meetingsCredential = (form: ConnectionForm) => ({ people: { clientId: form.clientId.trim(), clientSecret: form.secret.trim() } })
const secretOf = (form: ConnectionForm) => ({ secret: form.secret.trim() })
const appCredential = (form: ConnectionForm) => (form.proof === 'secret' ? secretOf(form) : { certificate: form.certificate.trim(), privateKey: form.privateKey.trim() })
const appOf = (form: ConnectionForm) => ({ tenant: form.tenant.trim(), clientId: form.clientId.trim() })

/** The credential of the form. */
const credentialOf = (form: ConnectionForm) => (form.kind === 'google_drive' ? { serviceAccountKey: form.keyFile.trim() } : form.kind === 'slack' ? slackCredential(form) : form.kind === 'mcp' ? mcpCredential(form) : isMeetingKind(form.kind) ? meetingsCredential(form) : isLinearApp(form) || isApp(form) ? appCredential(form) : tokenOf(form))
const CREDENTIAL_FIELDS = { key: 'keyFile', token: 'token', secret: 'secret', certificate: 'certificate', open: 'address', people: 'clientId' } as const satisfies Record<ReturnType<typeof signsInWith>, ConnectionField>
/** The credential's field, or its first: where a refused one is changed. */
export const credentialField = (form: Pick<ConnectionForm, 'kind' | 'proof'>): ConnectionField => CREDENTIAL_FIELDS[signsInWith(form)]

/** `accepted`: the person read which rights are too much and connects all the same. */
export function createBody(form: ConnectionForm, accepted: boolean): KnowledgeConnectionCreateBody {
  if (form.kind === 'relay') return { kind: form.kind, name: form.name.trim() }
  if (form.kind === 'jira_datacenter' && isThroughRelay(form)) return { kind: form.kind, name: form.name.trim(), relay: throughOf(form.server), places: linesOf(form.places) }
  const common = { name: form.name.trim(), credentialExpiresAt: endOf(form), ...(accepted ? { acceptExcessRights: true } : {}) }
  const places = linesOf(form.places)
  const address = form.address.trim()
  if (form.kind === 'google_drive') return { kind: form.kind, ...common, credential: { serviceAccountKey: form.keyFile.trim() } }
  if (form.kind === 'sharepoint') return { kind: form.kind, ...common, places, ...appOf(form), credential: appCredential(form) }
  if (form.kind === 'azure_devops') return { kind: form.kind, ...common, places, address, ...(isApp(form) ? { ...appOf(form), credential: appCredential(form) } : { credential: tokenOf(form) }) }
  if (form.kind === 'linear') return { kind: form.kind, ...common, places, ...(isLinearApp(form) ? { clientId: form.clientId.trim(), credential: secretOf(form) } : { credential: tokenOf(form) }) }
  if (form.kind === 'teams') return { kind: form.kind, ...common, ...appOf(form), credential: appCredential(form) }
  if (form.kind === 'slack') return { kind: form.kind, ...common, credential: slackCredential(form) }
  if (form.kind === 'teams_meetings') return { kind: form.kind, ...common, tenant: form.tenant.trim(), credential: meetingsCredential(form) }
  if (form.kind === 'zoom_meetings' || form.kind === 'google_meet') return { kind: form.kind, name: common.name, credential: meetingsCredential(form), credentialExpiresAt: common.credentialExpiresAt }
  // an MCP server names no rights, so nothing can be too much there
  if (form.kind === 'mcp') return { kind: form.kind, name: common.name, address, credential: mcpCredential(form), credentialExpiresAt: common.credentialExpiresAt }
  return form.kind === 'figma' || form.kind === 'notion' ? { kind: form.kind, ...common, credential: tokenOf(form) } : { kind: form.kind, ...common, places, address, credential: tokenOf(form) }
}

export function credentialBody(form: ConnectionForm, accepted: boolean): KnowledgeConnectionCredentialBody {
  return {
    credential: credentialOf(form),
    ...(changesApp(form) && form.clientId.trim() ? { clientId: form.clientId.trim() } : {}),
    credentialExpiresAt: endOf(form),
    ...(accepted ? { acceptExcessRights: true } : {}),
  }
}

/** The sign-in that writes in a tracker, as the server takes it. */
export const writerBody = (form: ConnectionForm): Pick<TrackerSendingBody, 'credential' | 'credentialExpiresAt'> => ({
  credential: isApp(form) ? { ...appOf(form), ...appCredential(form) } : isLinearApp(form) ? { clientId: form.clientId.trim(), ...secretOf(form) } : tokenOf(form),
  credentialExpiresAt: endOf(form),
})

// ── refusals ─────────────────────────────────────────────────────────────────

/** What the server found to be more than reading (409 `excess_rights`): the rights by name, and where it could write. */
export interface Excess {
  rights: string[]
  places: string[]
}

export interface ConnectionProblem extends SettingsProblem {
  fieldProblems?: FormProblems
  excess?: Excess
}

const words = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v !== '').slice(0, 50) : [])

/** The form's field for a path of a 400. */
function fieldOf(path: string, form: Pick<ConnectionForm, 'kind' | 'proof'>): ConnectionField | null {
  const at = path.replace(/^body\./, '')
  if (at === 'relay' || at.startsWith('relay.')) return 'server'
  if (at === 'credential.certificate') return 'certificate'
  if (at === 'credential.privateKey') return 'privateKey'
  if (at === 'credential.organisationKey') return 'organisationKey'
  if (at === 'credential.signingSecret') return 'signingSecret'
  if (at === 'credential.header') return 'header'
  // the app that writes in a tracker is given with its credential
  if (at === 'credential.tenant') return 'tenant'
  if (at === 'credential.clientId' || at === 'credential.people.clientId') return 'clientId'
  if (at === 'credential.people.clientSecret') return 'secret'
  if (at.startsWith('credential') && at !== 'credentialExpiresAt') return credentialField(form)
  if (at === 'credentialExpiresAt') return 'ends'
  if (at.startsWith('places')) return 'places'
  return at === 'name' || at === 'tenant' || at === 'clientId' || at === 'address' ? at : null
}

/** The words for a refused call of the page; the ones about a field go under it. */
export function connectionProblem(error: unknown, form?: Pick<ConnectionForm, 'kind' | 'proof' | 'places' | 'reach'>): ConnectionProblem {
  const details = (error as { details?: unknown } | null)?.details
  const code = codeOf(error)
  if (code === 'name_taken') return { key: 'web.settings.invalid', fieldProblems: { name: { key: 'web.settings.connections.form.nameTaken' } } }
  if (code === 'limit_reached') return { key: 'web.settings.connections.limitReached', values: { max: KNOWLEDGE_CONNECTION_LIMITS.perOrg } }
  if (code === 'conflict') {
    const reason = reasonOf(error)
    const found = details as { rights?: unknown; places?: unknown } | undefined
    if (reason === 'excess_rights') return { key: 'web.settings.connections.excess.title', excess: { rights: words(found?.rights), places: words(found?.places) } }
    if (reason === 'connection_paused') return { key: 'web.settings.connections.pausedNoCheck' }
  }
  if (code === 'validation_failed' && Array.isArray(details) && form) {
    const fieldProblems: FormProblems = {}
    for (const issue of details as Array<{ path?: unknown; reason?: unknown; rights?: unknown }>) {
      const field = typeof issue?.path === 'string' ? fieldOf(issue.path, form) : null
      if (!field || fieldProblems[field]) continue
      const reason = typeof issue.reason === 'string' ? issue.reason : null
      const rights = words(issue.rights)
      const place = /places\.(\d+)$/.exec(issue.path as string)
      if (reason === 'place_invalid' && place) {
        fieldProblems[field] = { key: FAMILY_KEYS[familyOf(form.kind)].placeInvalid, values: { place: linesOf(form.places)[Number(place[1])] ?? '' } }
      } else if (reason === 'rights_missing' && rights.length > 0) fieldProblems[field] = { key: 'web.settings.connections.problem.rightsMissingNamed', values: { rights: rights.join(', ') } }
      else fieldProblems[field] = { key: reason ? problemKey(reason, form.kind, isThroughRelay(form)) : 'web.settings.connections.form.refused' }
    }
    if (hasProblems(fieldProblems)) return { key: 'web.settings.invalid', fieldProblems }
  }
  return settingsProblem(error)
}
