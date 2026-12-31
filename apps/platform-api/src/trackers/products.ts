/**
 * JSY-4 (#1093): what each tracker brings to the copying (`read.ts`), to keeping both sides in step (`sync/`) and to the
 * sending of changes (`send/`). Everything that differs between Jira, Azure DevOps Boards, GitHub Issues, GitLab Issues and Linear is
 * behind this table; nothing else in `trackers/` asks which of them it is.
 */
import type { TrackerConnectionKind, WorkItemTicketField } from '@nexgile/platform-client'
import type { ConnectionSession } from '../knowledge/connections/session.ts'
import { azureClient } from './azure/client.ts'
import { htmlToMarkdown, markdownHere, markdownToHtml } from './azure/texts.ts'
import { azureWebhooks } from './azure/webhooks.ts'
import { AZURE_WRITER_PERMISSION, AZURE_WRITER_SCOPE, azureWriter } from './azure/writer.ts'
import type { TrackerClient, TrackerProjectRef } from './client.ts'
import { githubClient } from './github/client.ts'
import { GITHUB_WRITER_PERMISSION, GITHUB_WRITER_ROLE, githubWriter } from './github/writer.ts'
import { gitlabClient } from './gitlab/client.ts'
import { thereAndBack } from './gitlab/fields.ts'
import { GITLAB_WRITER_ROLE, GITLAB_WRITER_SCOPE, gitlabWriter } from './gitlab/writer.ts'
import { issueTextHere, issueTextThere } from './issue-texts.ts'
import { adfToMarkdown } from './jira/adf.ts'
import { cloudClient, dataCenterClient } from './jira/client.ts'
import { cut } from './jira/fields.ts'
import { markdownToAdf } from './jira/texts.ts'
import { jiraTalk } from './jira/talk.ts'
import { jiraWebhooks } from './jira/webhooks.ts'
import { jiraWriter, rightsFor } from './jira/writer.ts'
import type { LevelWords } from './levels/rules.ts'
import { linearClient } from './linear/client.ts'
import { thereAndBack as thereAndBackInLinear } from './linear/texts.ts'
import { linearTalk } from './linear/talk.ts'
import { linearWebhooks } from './linear/webhooks.ts'
import { LINEAR_WRITER_ACCESS, LINEAR_WRITER_SCOPE, linearWriter } from './linear/writer.ts'
import type { TrackerTalk } from './talk.ts'
import type { TrackerWebhooks } from './webhooks.ts'
import type { TicketWriter } from './writer.ts'

/** Tickets that a tracker surely gives as they are now when they are asked for by id: a search of Jira Cloud is some seconds behind for more. */
export const READ_NOW = 50

/** How words of a work item look once they were in the tracker. */
export interface FormsThere {
  label(label: string): string
  /** What a text of ours can read like after it went through the tracker's own format. */
  thereAndBack(markdown: string): readonly string[]
  /** Nothing but its status says why a ticket was closed: no resolution, and no reason. */
  noReasons?: true
}

export interface TrackerProduct {
  client(session: ConnectionSession): TrackerClient
  /** For the tickets of one project. */
  writer(session: ConnectionSession, project: Pick<TrackerProjectRef, 'externalId' | 'key'>): TicketWriter
  /** Null: an administrator makes the webhook by hand. */
  webhooks: TrackerWebhooks | null
  /** DOR-7: an agent can be asked in a ticket and answers there. Null: its labels alone start work. */
  talk: TrackerTalk | null
  forms: FormsThere
  /** How a spec, its requirements and its tasks stand under each other there (levels/). */
  levels: LevelWords
  /** What the credential that writes needs for these fields, by the tracker's own names. */
  writerRights(sends: readonly WorkItemTicketField[]): readonly string[]
}

const oneLine = (label: string) => cut(label.trim().replace(/\s+/g, ' '), 255)
const JIRA_FORMS: FormsThere = {
  // a label of Jira has no space in it
  label: (label) => oneLine(label).replaceAll(' ', '-'),
  thereAndBack: (markdown) => [adfToMarkdown(markdownToAdf(markdown))],
}

const JIRA_LEVELS: LevelWords = { epics: ['Epic'], nests: false }

const PRODUCTS: Readonly<Record<TrackerConnectionKind, TrackerProduct>> = {
  jira_cloud: { client: cloudClient, writer: jiraWriter, webhooks: jiraWebhooks, talk: jiraTalk(true), forms: JIRA_FORMS, levels: JIRA_LEVELS, writerRights: rightsFor },
  jira_datacenter: { client: dataCenterClient, writer: jiraWriter, webhooks: null, talk: jiraTalk(false), forms: JIRA_FORMS, levels: JIRA_LEVELS, writerRights: rightsFor },
  azure_devops: {
    client: azureClient,
    writer: azureWriter,
    webhooks: azureWebhooks,
    talk: null,
    forms: {
      // its tags are one text, with a semicolon between them
      label: (label) => oneLine(label.replace(/[;,]+/g, ' ')),
      thereAndBack: (markdown) => [htmlToMarkdown(markdownToHtml(markdown)), markdownHere(markdown)],
    },
    // a feature holds stories there; the Basic process has epics only
    levels: { epics: ['Feature', 'Epic'], nests: true },
    writerRights: () => [AZURE_WRITER_SCOPE, AZURE_WRITER_PERMISSION],
  },
  github_issues: {
    client: githubClient,
    writer: githubWriter,
    webhooks: null,
    talk: null,
    forms: { label: oneLine, thereAndBack: (markdown) => [issueTextHere(issueTextThere(markdown))] },
    levels: { epics: ['Epic', 'Initiative', 'Issue with sub-issues'], nests: true },
    writerRights: () => [GITHUB_WRITER_PERMISSION, GITHUB_WRITER_ROLE],
  },
  gitlab_issues: {
    client: gitlabClient,
    writer: gitlabWriter,
    webhooks: null,
    talk: null,
    forms: { label: (label) => oneLine(label.replace(/,+/g, ' ')), thereAndBack: (markdown) => [thereAndBack(markdown)], noReasons: true },
    levels: { epics: ['Epic'], nests: false },
    writerRights: () => [GITLAB_WRITER_SCOPE, GITLAB_WRITER_ROLE],
  },
  linear: {
    client: linearClient,
    writer: linearWriter,
    webhooks: linearWebhooks,
    talk: linearTalk,
    forms: { label: oneLine, thereAndBack: thereAndBackInLinear, noReasons: true },
    levels: { epics: ['Issue with sub-issues'], nests: true },
    writerRights: () => [LINEAR_WRITER_SCOPE, LINEAR_WRITER_ACCESS],
  },
}
export const productOf = (kind: TrackerConnectionKind): TrackerProduct => PRODUCTS[kind]
export const clientOf = (kind: TrackerConnectionKind, session: ConnectionSession): TrackerClient => PRODUCTS[kind].client(session)
