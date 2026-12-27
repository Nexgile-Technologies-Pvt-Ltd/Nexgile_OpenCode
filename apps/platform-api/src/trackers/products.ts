/**
 * JSY-4 (#1093): what each tracker brings to the copying (`read.ts`), to keeping both sides in step (`sync/`) and to the
 * sending of changes (`send/`). Everything that differs between Jira and Azure DevOps Boards is behind this table; nothing
 * else in `trackers/` asks which of them it is.
 */
import type { TrackerConnectionKind, WorkItemTicketField } from '@nexgile/platform-client'
import type { ConnectionSession } from '../knowledge/connections/session.ts'
import { azureClient } from './azure/client.ts'
import { htmlToMarkdown, markdownHere, markdownToHtml } from './azure/texts.ts'
import { azureWebhooks } from './azure/webhooks.ts'
import { AZURE_WRITER_PERMISSION, AZURE_WRITER_SCOPE, azureWriter } from './azure/writer.ts'
import type { TrackerClient } from './client.ts'
import { adfToMarkdown } from './jira/adf.ts'
import { cloudClient, dataCenterClient } from './jira/client.ts'
import { cut } from './jira/fields.ts'
import { markdownToAdf } from './jira/texts.ts'
import { jiraWebhooks } from './jira/webhooks.ts'
import { jiraWriter, rightsFor } from './jira/writer.ts'
import type { LevelWords } from './levels/rules.ts'
import type { TrackerWebhooks } from './webhooks.ts'
import type { TicketWriter } from './writer.ts'

/** Tickets that a tracker surely gives as they are now when they are asked for by id: a search of Jira Cloud is some seconds behind for more. */
export const READ_NOW = 50

/** How words of a work item look once they were in the tracker. */
export interface FormsThere {
  label(label: string): string
  /** What a text of ours can read like after it went through the tracker's own format. */
  thereAndBack(markdown: string): readonly string[]
}

export interface TrackerProduct {
  client(session: ConnectionSession): TrackerClient
  writer(session: ConnectionSession): TicketWriter
  /** Null: an administrator makes the webhook by hand. */
  webhooks: TrackerWebhooks | null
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
  jira_cloud: { client: cloudClient, writer: jiraWriter, webhooks: jiraWebhooks, forms: JIRA_FORMS, levels: JIRA_LEVELS, writerRights: rightsFor },
  jira_datacenter: { client: dataCenterClient, writer: jiraWriter, webhooks: null, forms: JIRA_FORMS, levels: JIRA_LEVELS, writerRights: rightsFor },
  azure_devops: {
    client: azureClient,
    writer: azureWriter,
    webhooks: azureWebhooks,
    forms: {
      // its tags are one text, with a semicolon between them
      label: (label) => oneLine(label.replace(/[;,]+/g, ' ')),
      thereAndBack: (markdown) => [htmlToMarkdown(markdownToHtml(markdown)), markdownHere(markdown)],
    },
    // a feature holds stories there; the Basic process has epics only
    levels: { epics: ['Feature', 'Epic'], nests: true },
    writerRights: () => [AZURE_WRITER_SCOPE, AZURE_WRITER_PERMISSION],
  },
}
export const productOf = (kind: TrackerConnectionKind): TrackerProduct => PRODUCTS[kind]
export const clientOf = (kind: TrackerConnectionKind, session: ConnectionSession): TrackerClient => PRODUCTS[kind].client(session)
