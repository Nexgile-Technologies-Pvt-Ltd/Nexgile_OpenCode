/**
 * The guides for a customer's administrators (SRC-2, #896): `docs/specs/connect-sharepoint.md`,
 * `connect-google-drive.md` and `connect-notion.md` (SRC-12), `connect-confluence.md`, `connect-jira.md` (JSY-1.1), `connect-azure-boards.md` (JSY-4), `connect-figma.md` (DSI-5), `connect-relay.md` (SRC-10), `connect-slack.md` and `connect-teams.md` (SRC-13), `connect-teams-meetings.md`, `connect-zoom.md` and `connect-google-meet.md` (KNW-6) and
 * `docs/cloud/azure-devops.md` (RPO-3.1), `bitbucket.md` and `bitbucket-server.md` (RPO-4), `gitlab.md` and `git-server.md` (PLT-06), `git-relay.md` (RPO-9), `show-others.md` (the epic #2298), `phone-voice-languages.md` (the epic #2304), `automations.md` (the epic #2299), `company-control.md` (the epic #2303), `signed-commits.md` (PRQ-7), `inner-systems.md` (MCH-12), `workspace-machines.md` (the epic #2297), `allowed-addresses.md` (CTL-4), `message-rules.md` (CTL-13), `plugin-rules.md` (CTL-14), `cloud-sign-in.md` (MCH-13), `customer-keys.md` (CTL-9), `benefit.md` (CTL-11), `api-threads.md` (DOR-2), `terminal/cloud.md` of `docs` (CLI-2), `settings-api.md` (CLI-10), `slack.md` (DOR-5), for the people who run an API gateway `export-api-logs.md` (IMP-4), for the people who know the test system `test-accounts-file.md` (#1740), and for those who build the application that gets a feedback button `feedback-button.md` (BTN-3), which the app shows at `/guides/<name>` without signing in, so that a person can send the address to their IT.
 * One text for the documentation and the app: the build reads the files (build/guides.ts).
 *
 * A guide starts with its title (`# …`) and is written in the Markdown of `../legal/markdown.ts`, with code blocks and pictures.
 *
 * The guides of the company map (PRV-5) are for everybody who uses it: the first page of an empty map opens `company-map`, and Help the one of the tab that is open (`MAP_TABS`).
 *
 * `whats-new` (WLK-5, `docs/specs/whats-new.md`) is for everybody who works with Specs, `whats-new-cowork` (LST-6, `docs/cloud/what-is-new-in-cowork.md`) for everybody who works in Cowork: Help opens them.
 */
import type { KnowledgeConnectionKind } from '@nexgile/platform-client'
import { markdownProblems, parseMarkdown, type Block } from '../legal/markdown'

/** Each guide's name in its address, and its file from the repository's root. */
export const GUIDE_FILES = {
  'connect-sharepoint': 'docs/specs/connect-sharepoint.md',
  'connect-google-drive': 'docs/specs/connect-google-drive.md',
  'connect-confluence': 'docs/specs/connect-confluence.md',
  'connect-notion': 'docs/specs/connect-notion.md',
  'connect-relay': 'docs/specs/connect-relay.md',
  'connect-jira': 'docs/specs/connect-jira.md',
  'connect-azure-boards': 'docs/specs/connect-azure-boards.md',
  'connect-github-issues': 'docs/specs/connect-github-issues.md',
  'connect-gitlab-issues': 'docs/specs/connect-gitlab-issues.md',
  'connect-linear': 'docs/specs/connect-linear.md',
  'connect-figma': 'docs/specs/connect-figma.md',
  'connect-slack': 'docs/specs/connect-slack.md',
  'connect-teams': 'docs/specs/connect-teams.md',
  'connect-mcp': 'docs/specs/connect-mcp.md',
  'connect-teams-meetings': 'docs/specs/connect-teams-meetings.md',
  'connect-zoom': 'docs/specs/connect-zoom.md',
  'connect-google-meet': 'docs/specs/connect-google-meet.md',
  'meetings-arrive': 'docs/specs/meetings-arrive.md',
  'connect-azure-devops': 'docs/cloud/azure-devops.md',
  'connect-bitbucket': 'docs/cloud/bitbucket.md',
  'connect-bitbucket-server': 'docs/cloud/bitbucket-server.md',
  'connect-gitlab': 'docs/cloud/gitlab.md',
  'connect-git-server': 'docs/cloud/git-server.md',
  'connect-git-relay': 'docs/cloud/git-relay.md',
  'signed-commits': 'docs/cloud/signed-commits.md',
  'repository-rights': 'docs/cloud/repository-rights.md',
  'inner-systems': 'docs/cloud/inner-systems.md',
  'workspace-machines': 'docs/cloud/workspace-machines.md',
  'allowed-addresses': 'docs/cloud/allowed-addresses.md',
  'message-rules': 'docs/cloud/message-rules.md',
  'plugin-rules': 'docs/cloud/plugin-rules.md',
  'cloud-sign-in': 'docs/cloud/cloud-sign-in.md',
  'customer-keys': 'docs/cloud/customer-keys.md',
  leaving: 'docs/cloud/leaving.md',
  benefit: 'docs/cloud/benefit.md',
  knowledge: 'docs/cloud/knowledge.md',
  'pull-requests': 'docs/cloud/pull-requests.md',
  'phone-voice-languages': 'docs/cloud/phone-voice-languages.md',
  'weak-code': 'docs/cloud/weak-code.md',
  'api-threads': 'docs/cloud/api-threads.md',
  'settings-api': 'docs/cloud/settings-api.md',
  'terminal-cloud': 'docs/terminal/cloud.md',
  'workspace-ssh': 'docs/cloud/ssh.md',
  'own-computers': 'docs/desktop/share-a-folder.md',
  'settings-as-code': 'docs/cloud/settings-as-code.md',
  'cowork-slack': 'docs/cloud/slack.md',
  'cowork-teams': 'docs/cloud/teams.md',
  'show-others': 'docs/cloud/show-others.md',
  automations: 'docs/cloud/automations.md',
  'company-control': 'docs/cloud/company-control.md',
  'ticket-agents': 'docs/cloud/agents-in-tickets.md',
  'comment-commands': 'docs/cloud/pull-request-commands.md',
  'threads-from-tools': 'docs/cloud/threads-from-other-tools.md',
  'api-logs': 'docs/specs/export-api-logs.md',
  'test-accounts': 'docs/specs/test-accounts-file.md',
  'good-examples': 'docs/specs/good-examples.md',
  'feedback-button': 'docs/specs/feedback-button.md',
  'whats-new': 'docs/specs/whats-new.md',
  'whats-new-cowork': 'docs/cloud/what-is-new-in-cowork.md',
  'company-map': 'docs/cloud/company-map-begin.md',
  'company-map-entries': 'docs/cloud/company-map-entries.md',
  'company-map-sources': 'docs/cloud/company-map-sources.md',
  'company-map-ask': 'docs/cloud/company-map-ask.md',
  'company-map-graph': 'docs/cloud/company-map-graph.md',
  'company-map-watched': 'docs/cloud/company-map-watched-numbers.md',
  'company-map-notes': 'docs/cloud/company-map-notes.md',
  'company-map-drafts': 'docs/cloud/company-map-drafts.md',
  'company-map-versions': 'docs/cloud/company-map-versions.md',
  'company-map-quality': 'docs/cloud/company-map-quality.md',
  'company-map-run': 'docs/cloud/company-map-run.md',
  'company-map-tools': 'docs/cloud/company-map-from-other-tools.md',
  'company-map-as-code': 'docs/cloud/company-map-as-code.md',
} as const
export type GuideId = keyof typeof GUIDE_FILES
export const GUIDES = Object.keys(GUIDE_FILES) as GuideId[]

/** The guide that explains a kind of connection. */
export const CONNECTION_GUIDES: Readonly<Record<KnowledgeConnectionKind, GuideId>> = {
  sharepoint: 'connect-sharepoint',
  google_drive: 'connect-google-drive',
  confluence_cloud: 'connect-confluence',
  confluence_datacenter: 'connect-confluence',
  notion: 'connect-notion',
  relay: 'connect-relay',
  jira_cloud: 'connect-jira',
  jira_datacenter: 'connect-jira',
  azure_devops: 'connect-azure-boards',
  github_issues: 'connect-github-issues',
  gitlab_issues: 'connect-gitlab-issues',
  linear: 'connect-linear',
  figma: 'connect-figma',
  slack: 'connect-slack',
  teams: 'connect-teams',
  mcp: 'connect-mcp',
  teams_meetings: 'connect-teams-meetings',
  zoom_meetings: 'connect-zoom',
  google_meet: 'connect-google-meet',
}

export interface Guide {
  title: string
  blocks: Block[]
}
export type GuidePages = Partial<Record<GuideId, Guide>>

export const isGuide = (id: string | undefined): id is GuideId => id !== undefined && Object.hasOwn(GUIDE_FILES, id)

export const guidePath = (id: GuideId): string => `/guides/${id}`

const TITLE = /^# (.+)\n/

/** A link from one document to another, such as `[ask](company-map-ask.md#and-then)`. */
const TO_DOCUMENT = /\[([^\]\n]+)\]\((?!https?:|\/|#)([^()\s#]+\.md)(#[^()\s]*)?\)/g
/**
 * The text of a guide as the app shows it. In the repository it leads to the documents beside it: one that the app shows too opens here, and of any other, which is for people who
 * build or run the product, only the words stay.
 */
export function asShown(source: string, file: string): string {
  const shown = new Map(GUIDES.map((id) => [`/${GUIDE_FILES[id]}`, id]))
  return source.replace(TO_DOCUMENT, (_, text: string, to: string, part = '') => {
    const id = shown.get(new URL(to, `https://docs/${file}`).pathname)
    return id === undefined ? text : `[${text}](${guidePath(id)}${part})`
  })
}

export function readGuide(source: string): Guide | null {
  const text = source.replace(/\r\n?/g, '\n')
  const title = TITLE.exec(text)?.[1]?.trim()
  return title ? { title, blocks: parseMarkdown(text.replace(TITLE, '')) } : null
}

/** Why a guide cannot be shown as it is written. */
export function guideProblems(source: string): string[] {
  const text = source.replace(/\r\n?/g, '\n')
  // the title's line stays as an empty one: the numbers in the problems are the file's
  return TITLE.test(text) ? markdownProblems(text.replace(TITLE, '\n'), { code: true, images: true }) : ['no title: the first line must be "# …"']
}
