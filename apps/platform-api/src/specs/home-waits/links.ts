/**
 * Where the button of each line of "Waits for you" leads (SHL-3), for what is not the web app: the agent hands the address to the
 * person. The web app builds the same ones (`waitHref` of `apps/web/src/specs/home/waits.ts`).
 */
import { LATE_ITEM_STATUSES, type ProjectWait } from '@nexgile/platform-client'

export interface WaitLinks {
  /** The web app's address, without a path. */
  origin: string
  orgSlug: string
  /** The project's page. */
  project: string
  document(document: { id: string; kind: string; name: string | null; specSlug: string | null }): string
}

const enc = encodeURIComponent

export function waitUrl(wait: ProjectWait, { origin, orgSlug, project, document }: WaitLinks): string {
  const at = (one: Extract<ProjectWait, { kind: 'comment' }>['document']) => document({ id: one.documentId, kind: one.kind, name: one.name, specSlug: one.specSlug })
  switch (wait.kind) {
    case 'urgent_fix':
      return `${project}/urgent-fixes/${enc(wait.fixId)}`
    case 'late_items':
      return wait.key ? `${project}/items/${enc(wait.key)}` : `${project}/items?view=mine&status=${LATE_ITEM_STATUSES.join(',')}&assignee=me&due=overdue`
    case 'approval':
      return `${at(wait.document)}?panel=approvals`
    case 'comment':
      return `${at(wait.document)}?thread=${enc(wait.threadId)}`
    case 'blocked_item':
    case 'reworded_item':
      return `${project}/items/${enc(wait.key)}`
    case 'automation_call':
      return `${project}/automations/runs/${enc(wait.runId)}`
    case 'question_set':
      return `${origin}/answer/${enc(orgSlug)}/${enc(wait.setId)}`
    case 'sent_page':
      return `${project}/take-over?sent=1`
    case 'rule_check':
      return `${project}/checks?first=rules`
    case 'rule_sample':
      return `${project}/old-system?${new URLSearchParams({ system: wait.systemId, step: 'experts' })}`
    case 'expert_question':
      return `${project}/checks`
    case 'restricted_text':
      return `${project}/waiting-texts`
    case 'contract_clause':
      return `${project}/demands?${new URLSearchParams({ list: wait.listId, demand: wait.demandId })}`
    case 'open_point':
      return `${project}/open-points/OP-${wait.number}`
    case 'proposed_point':
      return `${project}/open-points${wait.number === null ? '?state=proposed' : `/OP-${wait.number}`}`
    case 'refused_feedback':
      return `${project}/feedback/connect?sender=${enc(wait.senderId)}`
    case 'difference':
      return `${project}/differences/${wait.number}`
    case 'wrong_code':
      return wait.place === 'item' ? `${project}/items/${enc(wait.key)}` : `${project}/tests/bugs/${enc(wait.key.slice(wait.key.indexOf('-') + 1))}`
    case 'meeting':
      return `${project}/knowledge/${enc(wait.fileId)}?panel=meeting`
    case 'chat_question':
      return `${project}/ask?chat=${enc(wait.chatId)}`
    case 'written_page':
      return `${project}/take-over?chat=${enc(wait.chatId)}`
    case 'long_run':
      return wait.needs === 'pages' ? `${project}/take-over?run=${enc(wait.runId)}` : wait.needs === 'decisions' ? `${project}/recovery/report?run=${enc(wait.runId)}` : `${project}/recovery`
    case 'past_work':
      return `${project}/items/past`
    case 'page_alert':
      return `${at(wait.document)}?alert=${wait.alert}`
    case 'old_system':
      return `${project}/old-system?${new URLSearchParams({ system: wait.systemId, step: wait.step })}`
    case 'suggestion':
      return `${at(wait.document)}?suggestion=${enc(wait.suggestionId)}`
    case 'status_proposal':
      return `${project}/items?${new URLSearchParams({ check: wait.jobId, proposal: wait.proposalId })}`
    case 'skill_proposal':
      return `${project}/automations?sheet=proposal:${enc(wait.proposalId)}`
  }
}
