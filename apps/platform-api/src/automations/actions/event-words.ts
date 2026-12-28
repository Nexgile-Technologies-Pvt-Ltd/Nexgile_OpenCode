/**
 * What a webhook's body can say of its event beside the ids, so that a message in a team's channel (Slack, Microsoft
 * Teams) is of use to whoever reads it:
 *
 * - `{{event.project}}`: the project's key;
 * - `{{event.text}}`: one sentence, "Document approved in NEX: Requirements". In English, as Nexgile's emails are;
 * - `{{event.link}}`: the page in the web app of what the event is about, or the run's page when it is about no record
 *   (a schedule, a push) or the record is gone.
 *
 * They are worked out when the webhook is sent and not kept on the run. As in a run's summary, no title, name or text
 * of a record is among them; a link holds what the address of the page holds (a spec's short name).
 */
import type { OrgTx } from '@nexgile/db'
import type { AutomationDocumentKind } from '@nexgile/platform-client'
import { emailTranslator } from '../../notifications/email/templates/layout.ts'
import { automationRunPath, specsDocumentPath, workItemPath } from '../../notifications/email/templates/index.ts'
import { documentLink } from '../../specs/document-link.ts'

type Summary = Readonly<Record<string, string | number | boolean | null>>

export interface EventWords {
  project: string
  text: string
  link: string
}

const DOCUMENT_KEYS: Readonly<Record<AutomationDocumentKind, string>> = {
  requirements: 'specs.automations.documentKind.requirements',
  bugfix: 'specs.automations.documentKind.bugfix',
  design: 'specs.automations.documentKind.design',
  tasks: 'specs.automations.documentKind.tasks',
  product: 'specs.automations.documentKind.product',
  steering: 'specs.automations.documentKind.steering',
  system_design: 'specs.automations.documentKind.systemDesign',
  feature: 'specs.automations.documentKind.feature',
}

const STATUS_KEYS: Readonly<Record<string, string>> = {
  backlog: 'specs.workItems.status.backlog',
  ready: 'specs.workItems.status.ready',
  blocked: 'specs.workItems.status.blocked',
  in_progress: 'specs.workItems.status.inProgress',
  in_review: 'specs.workItems.status.inReview',
  done: 'specs.workItems.status.done',
  canceled: 'specs.workItems.status.canceled',
}

/** The sentences that name a document, a record by its key, or nothing but the project. */
const DOCUMENT_TEXTS: Readonly<Record<string, string>> = {
  document_created: 'specs.automations.message.documentCreated',
  document_edited: 'specs.automations.message.documentEdited',
  review_requested: 'specs.automations.message.reviewRequested',
  phase_approved: 'specs.automations.message.phaseApproved',
  phase_reopened: 'specs.automations.message.phaseReopened',
}
const RECORD_TEXTS: Readonly<Record<string, string>> = {
  work_item_created: 'specs.automations.message.workItemCreated',
  work_item_labeled: 'specs.automations.message.workItemLabeled',
  feedback_created: 'specs.automations.message.feedbackCreated',
  test_case_created: 'specs.automations.message.testCaseCreated',
  test_case_edited: 'specs.automations.message.testCaseEdited',
  bug_reported: 'specs.automations.message.bugReported',
}
const PROJECT_TEXTS: Readonly<Record<string, string>> = {
  knowledge_file_added: 'specs.automations.message.knowledgeFileAdded',
  knowledge_file_changed: 'specs.automations.message.knowledgeFileChanged',
  release_frozen: 'specs.automations.message.releaseFrozen',
  code_push: 'specs.automations.message.codePush',
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null)
const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const enc = encodeURIComponent

/** What the event is about: its page (without the web app's address), its key (`NEX-12`, `BUG-3`) and a document's kind. */
interface Subject {
  path: string | null
  record?: string
  documentKind?: string
}

/** The sentence of an event; that of a Test says so, as people in the channel read it like any other. Pure. */
export function eventText(summary: Summary, project: string, about: Pick<Subject, 'record' | 'documentKind'>): string {
  const text = sentence(summary, project, about)
  return summary.test === true ? say('specs.automations.message.test', { text }) : text
}

const say = (key: string, values: Readonly<Record<string, string | number>> = {}): string => String(emailTranslator()(key, values))

function sentence(summary: Summary, project: string, about: Pick<Subject, 'record' | 'documentKind'>): string {
  const type = str(summary.type) ?? ''
  const documentKey = Object.hasOwn(DOCUMENT_KEYS, about.documentKind ?? '') ? DOCUMENT_KEYS[about.documentKind as AutomationDocumentKind] : null
  if (Object.hasOwn(DOCUMENT_TEXTS, type)) return say(DOCUMENT_TEXTS[type]!, { project, document: say(documentKey ?? 'specs.automations.message.document') })
  if (type === 'work_item_status' && about.record && Object.hasOwn(STATUS_KEYS, String(summary.statusTo))) return say('specs.automations.message.workItemStatus', { item: about.record, status: say(STATUS_KEYS[String(summary.statusTo)]!) })
  if (Object.hasOwn(RECORD_TEXTS, type) && about.record) return say(RECORD_TEXTS[type]!, { project, item: about.record })
  if (type === 'test_run_completed') return say('specs.automations.message.testRunCompleted', { project, passed: count(summary.pass), failed: count(summary.fail) })
  return say(Object.hasOwn(PROJECT_TEXTS, type) ? PROJECT_TEXTS[type]! : 'specs.automations.message.other', { project })
}

/** What the event of a run's summary is about. */
async function subjectOf(tx: OrgTx, orgSlug: string, project: string, summary: Summary): Promise<Subject> {
  const page = `/o/${enc(orgSlug)}/specs/${enc(project)}`
  const id = str(summary.objectId)
  const documentId = str(summary.documentId) ?? (summary.objectType === 'spec_document' ? id : null)
  if (documentId && UUID.test(documentId)) {
    const link = await documentLink(tx, documentId)
    return link ? { path: specsDocumentPath({ orgSlug }, link), documentKind: link.documentKind } : { path: null, ...(str(summary.phase) ? { documentKind: str(summary.phase)! } : {}) }
  }
  if (!id || !UUID.test(id)) return { path: null }
  const numbered = (key: unknown, prefix: string, path: string): Subject | null => {
    const m = typeof key === 'string' ? new RegExp(`^${prefix}-([1-9][0-9]{0,8})$`).exec(key) : null
    return m ? { path: `${page}/${path}/${m[1]}`, record: m[0] } : null
  }
  switch (summary.objectType) {
    case 'spec': {
      const [doc] = await tx.named('automations.event_spec_document')<{ id: string }>`
        select id from spec_documents where org_id = ${tx.orgId} and spec_id = ${id} and kind in ('requirements', 'bugfix', 'design', 'tasks') and deleted_at is null order by created_at, id limit 1`
      const link = doc ? await documentLink(tx, doc.id) : null
      return link ? { path: specsDocumentPath({ orgSlug }, link), documentKind: link.documentKind } : { path: null }
    }
    case 'work_item': {
      const [item] = await tx.named('automations.event_work_item')<{ number: number }>`select number from work_items where org_id = ${tx.orgId} and id = ${id}`
      if (!item) return { path: null }
      const itemKey = `${project}-${item.number}`
      return { path: workItemPath({ orgSlug }, { projectKey: project, itemKey }), record: itemKey }
    }
    case 'feedback_item': {
      const key = /^FB-[1-9][0-9]{0,8}$/.exec(String(summary.feedback))?.[0]
      return key ? { path: `${page}/feedback/${key}`, record: key } : { path: `${page}/feedback` }
    }
    case 'knowledge_file':
      return { path: `${page}/knowledge/${id}` }
    case 'test_case':
      return numbered(summary.case, 'TC', 'tests/cases') ?? { path: null }
    case 'test_bug':
      return numbered(summary.bug, 'BUG', 'tests/bugs') ?? { path: null }
    case 'test_run':
      return { path: `${page}/tests/runs/${id}` }
    case 'release':
      return { path: `${page}/releases/${id}` }
    default:
      return { path: null }
  }
}

/** The values above for a run, or null when its project is gone. */
export async function eventWords(tx: OrgTx, publicUrl: string, run: { id: string; projectId: string; summary: Summary }): Promise<EventWords | null> {
  const [place] = await tx.named('automations.event_place')<{ project: string; orgSlug: string }>`
    select p.key as project, o.slug as "orgSlug" from spec_projects p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} and p.id = ${run.projectId}`
  if (!place) return null
  const about = await subjectOf(tx, place.orgSlug, place.project, run.summary)
  return {
    project: place.project,
    text: eventText(run.summary, place.project, about),
    link: `${publicUrl}${about.path ?? automationRunPath({ orgSlug: place.orgSlug }, { projectKey: place.project, runId: run.id })}`,
  }
}
