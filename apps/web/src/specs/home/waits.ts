/**
 * The words, the button and the way of each line of "Waits for you" (SHL-3), without React. What waits and in which order the
 * server says (`specs-home.ts` of `packages/platform-client`), so that the home, the page of the whole list and the agent agree.
 *
 * A button leads to the place where the thing is done, never only to its page: the comment is open, the suggestion or the passage
 * is in view, the proposal is open in its panel.
 */
import { dateInTimeZone } from '@nexgile/platform-client'
import type { FindingKind, HomePageAlert, LongRunNeed, PastWorkNeed, ProjectWait, ProjectWaitAction, ProjectWaitKind, SkillProposalKind } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { browserTimeZone, formatDateTime, formatNumber, startSentence } from '../../format'
import { shortText } from '../../short-text'
import { memberQuestionsPath } from '../../guest/paths'
import { apart } from '../../shell/display'
import { documentPath } from '../agent/chat/answer-changes'
import { toolWords } from '../automations/model'
import { sawWords } from '../automations/proposals-model'
import { DELIVERY_KEYS, demandsHref, todayOf } from '../demands/model'
import { STEP_KEYS } from '../old-system/model'
import { NO_FILTERS, POINT_KIND_KEYS, pointFiltersSearch } from '../open-points/model'
import { alertHref, askedApprovalPath, askPath, assignBugPath, assignItemPath, automationRunPath, differencePath, feedbackConnectPath, lateItemsPath, meetingPath, oldSystemStepPath, openPointPath, openPointsPath, pastWorkPath, projectPath, recoveryPath, reviewWalkHref, ruleChecksPath, rulesFirstPath, runReportPath, skillProposalPath, statusProposalPath, suggestionHref, takeOverPath, testBugPath, threadHref, urgentFixPath, waitingTextsPath, workItemPath } from '../paths'
import { dayWords } from '../urgent/model'
import { homeDocumentLabel, PHASE_DOCUMENT_KEYS, type HomePlace } from './home-model'

export type Translate = (key: string, values?: Record<string, unknown>) => string

export const ACTION_KEYS: Readonly<Record<ProjectWaitAction, string>> = {
  decide: 'specs.project.waits.action.decide',
  answer: 'specs.project.waits.action.answer',
  review: 'specs.project.waits.action.review',
  settle: 'specs.project.waits.action.settle',
  read: 'specs.project.waits.action.read',
  unblock: 'specs.project.waits.action.unblock',
  assign: 'specs.project.waits.action.assign',
  begin: 'specs.project.waits.action.begin',
  finish: 'specs.project.waits.action.finish',
  draft_tests: 'specs.alerts.draftTests',
  ask_approval: 'specs.alerts.askApproval',
  go_on: 'specs.oldSystem.next.goOn',
}

/** The word on the chip of a line. */
export const CHIP_KEYS: Readonly<Record<Exclude<ProjectWaitKind, 'page_alert'> | 'code_differs', string>> = {
  urgent_fix: 'specs.project.waits.chip.urgentFix',
  late_items: 'specs.project.waits.chip.lateItems',
  approval: 'specs.project.waits.chip.approval',
  comment: 'specs.project.waits.chip.comment',
  blocked_item: 'specs.project.waits.chip.blockedItem',
  automation_call: 'specs.project.waits.chip.automationCall',
  question_set: 'specs.project.waits.chip.questionSet',
  sent_page: 'specs.project.waits.chip.sentPage',
  rule_check: 'specs.project.waits.chip.ruleCheck',
  rule_sample: 'specs.project.waits.chip.ruleCheck',
  expert_question: 'specs.project.waits.chip.expertQuestion',
  restricted_text: 'specs.project.waits.chip.restrictedText',
  contract_clause: 'specs.project.waits.chip.contractClause',
  open_point: 'specs.project.waits.chip.openPoint',
  refused_feedback: 'specs.project.waits.chip.refusedFeedback',
  difference: 'specs.pieces.kind.differs',
  code_differs: 'specs.project.waits.chip.codeDiffers',
  wrong_code: 'specs.project.waits.chip.wrongCode',
  reworded_item: 'specs.project.waits.chip.rewordedItem',
  chat_question: 'specs.project.waits.chip.chatQuestion',
  meeting: 'specs.project.waits.chip.meeting',
  old_system: 'specs.project.waits.chip.oldSystem',
  long_run: 'specs.project.waits.chip.longRun',
  past_work: 'specs.project.waits.chip.pastWork',
  written_page: 'specs.project.waits.chip.sentPage',
  suggestion: 'specs.project.waits.chip.suggestion',
  proposed_point: 'specs.project.waits.chip.openPoint',
  status_proposal: 'specs.project.waits.chip.statusProposal',
  skill_proposal: 'specs.project.waits.chip.skillProposal',
}

/** PGE-6: what is said beside the page, on the chip and as the reason. */
const ALERT_KEYS: Readonly<Record<HomePageAlert, { chip: string; why: string }>> = {
  value_elsewhere: { chip: 'specs.project.waits.chip.outOfDate', why: 'specs.project.waits.valueElsewhere' },
  untested: { chip: 'specs.project.waits.chip.untested', why: 'specs.alerts.untested.title' },
  source_changed: { chip: 'specs.project.waits.chip.sourceChanged', why: 'specs.project.waits.sourcesChanged' },
  summary_behind: { chip: 'specs.project.waits.chip.sourceChanged', why: 'specs.summary.behind.title' },
  design_behind: { chip: 'specs.project.waits.chip.outOfDate', why: 'specs.featureDesigns.behindTitle' },
  work_behind: { chip: 'specs.project.waits.chip.rewordedItem', why: 'specs.alerts.workBehind.title' },
  ready: { chip: 'specs.project.waits.chip.ready', why: 'specs.project.waits.nobodyAsked' },
}

/** All of a kind together: the choices above the whole list, and what a list that could not be read is called. */
export const KIND_KEYS: Readonly<Record<ProjectWaitKind, string>> = {
  urgent_fix: 'specs.project.waits.kind.urgentFix',
  late_items: 'specs.project.waits.kind.lateItems',
  approval: 'specs.project.waits.kind.approval',
  comment: 'specs.project.waits.kind.comment',
  blocked_item: 'specs.project.waits.kind.blockedItem',
  automation_call: 'specs.project.waits.kind.automationCall',
  question_set: 'specs.project.waits.kind.questionSet',
  sent_page: 'specs.project.waits.kind.sentPage',
  rule_check: 'specs.project.waits.kind.ruleCheck',
  rule_sample: 'specs.project.waits.kind.ruleSample',
  expert_question: 'specs.project.waits.kind.expertQuestion',
  restricted_text: 'specs.project.waits.kind.restrictedText',
  contract_clause: 'specs.project.waits.kind.contractClause',
  open_point: 'specs.project.waits.kind.openPoint',
  refused_feedback: 'specs.project.waits.kind.refusedFeedback',
  difference: 'specs.project.waits.kind.difference',
  wrong_code: 'specs.project.waits.kind.wrongCode',
  reworded_item: 'specs.project.waits.kind.rewordedItem',
  chat_question: 'specs.project.waits.kind.chatQuestion',
  meeting: 'specs.project.waits.kind.meeting',
  page_alert: 'specs.project.waits.kind.pageAlert',
  old_system: 'specs.project.waits.kind.oldSystem',
  long_run: 'specs.project.waits.kind.longRun',
  past_work: 'specs.project.waits.kind.pastWork',
  written_page: 'specs.project.waits.kind.writtenPage',
  suggestion: 'specs.project.waits.kind.suggestion',
  proposed_point: 'specs.project.waits.kind.proposedPoint',
  status_proposal: 'specs.project.waits.kind.statusProposal',
  skill_proposal: 'specs.project.waits.kind.skillProposal',
}

export type ChipTone = 'urgent' | 'approve' | 'differs' | 'proposed' | 'plain'
/** What a line's chip shows: what is wrong with a passage has the look it has everywhere (UIK-3). */
export type WaitChip = { finding: FindingKind } | { key: string; tone: ChipTone }

const TONES: Readonly<Partial<Record<ProjectWaitKind, ChipTone>>> = { urgent_fix: 'urgent', late_items: 'urgent', blocked_item: 'urgent', refused_feedback: 'urgent', approval: 'approve', difference: 'differs', wrong_code: 'differs', reworded_item: 'differs', meeting: 'proposed', written_page: 'proposed', suggestion: 'proposed', proposed_point: 'proposed', status_proposal: 'proposed', skill_proposal: 'proposed' }

export function chipOf(wait: ProjectWait): WaitChip {
  if (wait.kind === 'comment' && wait.finding) return { finding: wait.finding }
  if (wait.kind === 'difference' && wait.sides.some((s) => s.kind === 'code')) return { key: CHIP_KEYS.code_differs, tone: 'differs' }
  if (wait.kind === 'page_alert') return { key: ALERT_KEYS[wait.alert].chip, tone: wait.alert === 'ready' ? 'approve' : 'plain' }
  return { key: CHIP_KEYS[wait.kind], tone: TONES[wait.kind] ?? 'plain' }
}

/** Where its button leads. */
export function waitHref(wait: ProjectWait, place: HomePlace): string {
  const { orgSlug, projectKey } = place
  const pathOf = (document: Parameters<typeof documentPath>[0]) => documentPath(document, place) ?? projectPath(orgSlug, projectKey)
  switch (wait.kind) {
    case 'urgent_fix':
      return urgentFixPath(orgSlug, projectKey, wait.fixId)
    case 'late_items':
      return wait.key ? workItemPath(orgSlug, projectKey, wait.key) : lateItemsPath(orgSlug, projectKey)
    case 'approval':
      return wait.document.specSlug ? askedApprovalPath(orgSlug, projectKey, wait.document.specSlug, wait.phase) : pathOf(wait.document)
    case 'comment':
      return threadHref(pathOf(wait.document), wait.threadId)
    case 'blocked_item':
    case 'reworded_item':
      return workItemPath(orgSlug, projectKey, wait.key)
    case 'automation_call':
      return automationRunPath(orgSlug, projectKey, wait.runId)
    case 'question_set':
      return memberQuestionsPath(orgSlug, wait.setId)
    case 'sent_page':
      return takeOverPath(orgSlug, projectKey, { sent: true })
    case 'rule_check':
      return rulesFirstPath(orgSlug, projectKey)
    case 'rule_sample':
      return oldSystemStepPath(orgSlug, projectKey, wait.systemId, 'experts')
    case 'expert_question':
      return ruleChecksPath(orgSlug, projectKey)
    case 'restricted_text':
      return waitingTextsPath(orgSlug, projectKey)
    case 'contract_clause':
      return demandsHref(orgSlug, projectKey, { list: wait.listId, demand: wait.demandId })
    case 'open_point':
      return openPointPath(orgSlug, projectKey, wait.number)
    case 'proposed_point':
      return wait.number === null ? openPointsPath(orgSlug, projectKey, pointFiltersSearch({ ...NO_FILTERS, state: 'proposed' })) : openPointPath(orgSlug, projectKey, wait.number)
    case 'refused_feedback':
      return feedbackConnectPath(orgSlug, projectKey, `?sender=${encodeURIComponent(wait.senderId)}`)
    case 'difference':
      return differencePath(orgSlug, projectKey, wait.number)
    case 'wrong_code':
      return wait.place === 'item' ? (wait.action === 'assign' ? assignItemPath(orgSlug, projectKey, wait.key) : workItemPath(orgSlug, projectKey, wait.key)) : (wait.action === 'assign' ? assignBugPath : testBugPath)(orgSlug, projectKey, Number(wait.key.slice(wait.key.indexOf('-') + 1)))
    case 'chat_question':
      return askPath(orgSlug, projectKey, wait.chatId)
    case 'written_page':
      return takeOverPath(orgSlug, projectKey, { chat: wait.chatId })
    case 'meeting':
      return meetingPath(orgSlug, projectKey, wait.fileId)
    case 'page_alert':
      return alertHref(pathOf(wait.document), wait.alert)
    case 'old_system':
      return oldSystemStepPath(orgSlug, projectKey, wait.systemId, wait.step)
    case 'long_run':
      return wait.needs === 'pages' ? takeOverPath(orgSlug, projectKey, { run: wait.runId }) : wait.needs === 'decisions' ? runReportPath(orgSlug, projectKey, wait.runId) : recoveryPath(orgSlug, projectKey)
    case 'past_work':
      return pastWorkPath(orgSlug, projectKey)
    case 'suggestion':
      return suggestionHref(pathOf(wait.document), wait.suggestionId)
    case 'status_proposal':
      return statusProposalPath(orgSlug, projectKey, wait)
    case 'skill_proposal':
      return skillProposalPath(orgSlug, projectKey, wait.proposalId)
  }
}

/** RVW-5: for two or more findings of one page, the way to go through all of them; it stands on the first of these lines. */
export function reviewWalksFrom(waits: readonly ProjectWait[], place: HomePlace): ReadonlyMap<string, string> {
  const pages = new Map<string, Extract<ProjectWait, { kind: 'comment' }>[]>()
  for (const wait of waits) if (wait.kind === 'comment' && wait.finding) pages.set(wait.document.documentId, [...(pages.get(wait.document.documentId) ?? []), wait])
  const ways = new Map<string, string>()
  for (const [first, second] of pages.values()) {
    const path = second ? documentPath(first!.document, place) : null
    if (path) ways.set(first!.id, reviewWalkHref(path))
  }
  return ways
}

/** What a line is about, in one line. */
export function waitTitle(wait: ProjectWait, t: Translate): string {
  switch (wait.kind) {
    case 'approval':
      return t('specs.project.waits.title.approval', { document: t(PHASE_DOCUMENT_KEYS[wait.phase]), title: apart(wait.title ?? wait.document.title) })
    case 'page_alert':
    case 'suggestion':
      return homeDocumentLabel(wait.document)
    case 'urgent_fix':
    case 'blocked_item':
    case 'reworded_item':
    case 'wrong_code':
    case 'status_proposal':
      return [wait.key, apart(wait.title ?? '')].filter(Boolean).join(' ')
    case 'contract_clause':
      return [wait.number, apart(wait.title ?? wait.listName ?? '')].filter(Boolean).join(' ')
    case 'sent_page':
      return t('specs.project.waits.sentPages', { count: wait.waiting, n: formatNumber(wait.waiting) })
    case 'rule_check':
      return t('specs.project.attention.rulesWaiting', { count: wait.waiting })
    // a chat is called what somebody typed first, which can be a long order to the agent
    case 'written_page':
      return t('specs.project.waits.writtenPages', { count: wait.waiting, n: formatNumber(wait.waiting) })
    case 'rule_sample':
      return t(wait.size !== undefined && wait.size > wait.waiting ? 'specs.ruleSamples.waiting.rulesOf' : 'specs.ruleSamples.waiting.rules', { count: wait.waiting, number: formatNumber(wait.waiting), size: formatNumber(wait.size ?? 0) })
    case 'expert_question':
      return wait.waiting > 0 ? t('specs.project.attention.expertQuestionsWaiting', { count: wait.waiting }) : t('specs.project.attention.answersToRead', { count: wait.toRead })
    case 'restricted_text':
      return t('specs.restricted.waiting.count', { count: wait.waiting, n: formatNumber(wait.waiting) })
    case 'comment':
      return wait.title ?? t('specs.project.waits.title.comment', { document: homeDocumentLabel(wait.document) })
    case 'skill_proposal':
      return t(LEARNED_KEYS[wait.change], { name: apart(wait.title ?? '') })
    case 'late_items':
      return wait.key ? [wait.key, apart(wait.title ?? '')].filter(Boolean).join(' ') : t('specs.project.waits.lateItems', { count: wait.waiting })
    case 'proposed_point':
      return wait.title ?? t('specs.project.waits.points', { count: wait.waiting })
    case 'open_point':
    case 'refused_feedback':
    case 'difference':
    case 'question_set':
    case 'automation_call':
    case 'chat_question':
    case 'meeting':
    case 'old_system':
      return wait.title ?? t(CHIP_KEYS[wait.kind])
    case 'long_run':
      return t(RUN_KEYS[wait.needs].title)
    case 'past_work':
      return t(PAST_KEYS[wait.needs].title)
  }
}

/** WLK-1: a long run that writes the product, and what it needs of its person. The pages of one that is over, and what stands open in them, are said with their number. */
const RUN_KEYS: Readonly<Record<LongRunNeed, { title: string; why: string }>> = {
  tree: { title: 'specs.project.waits.longRun.tree', why: 'specs.project.waits.longRun.treeWhy' },
  go_on: { title: 'specs.project.waits.longRun.goOn', why: 'specs.project.waits.longRun.goOnWhy' },
  pages: { title: 'specs.project.waits.longRun.pages', why: 'specs.project.waits.writtenPages' },
  decisions: { title: 'specs.project.waits.longRun.decisions', why: 'specs.project.waits.longRun.decisionsWhy' },
}

/** PAS-2: the finished work of the past. How many items there are says its page, to whoever may see them. */
const PAST_KEYS: Readonly<Record<PastWorkNeed, { title: string; why: string }>> = {
  go_on: { title: 'specs.project.waits.pastWork.goOn', why: 'specs.project.waits.longRun.goOnWhy' },
  items: { title: 'specs.project.waits.pastWork.items', why: 'specs.project.waits.pastWork.itemsWhy' },
}

const LEARNED_KEYS: Readonly<Record<SkillProposalKind, string>> = {
  change_skill: 'specs.project.waits.learned.changeSkill',
  new_skill: 'specs.project.waits.learned.newSkill',
  new_automation: 'specs.project.waits.learned.newAutomation',
  remove_skill: 'specs.project.waits.learned.removeSkill',
  remove_automation: 'specs.project.waits.learned.removeAutomation',
}

const SIDE_KEYS = { requirement: 'specs.project.waits.side.requirement', design: 'specs.project.waits.side.design', code: 'specs.project.waits.side.code' } as const

const IS_WORK: ReadonlySet<ProjectWaitKind> = new Set(['late_items', 'blocked_item', 'wrong_code', 'reworded_item'])

/** Why it waits, who asked and since when, in short parts. `late`: its last day is over. */
export function waitDetails(wait: ProjectWait, t: Translate, now: number, locale: string): Array<{ text: string; late?: boolean }> {
  const when = relativeTime(wait.since, now, locale) ?? ''
  const name = wait.person ? (wait.person.name ?? t('specs.approvals.someone')) : null
  const asked = { text: name ? t('specs.project.attention.askedBy', { name, when }) : t('specs.project.attention.asked', { when }) }
  // a work item is late where the reader is, as on the page Work; every other last day is meant in UTC
  const today = IS_WORK.has(wait.kind) ? dateInTimeZone(now, browserTimeZone() ?? 'UTC') : todayOf(now)
  const isLate = wait.dueOn !== null && wait.dueOn < today
  const date = wait.dueOn === null ? '' : dayWords(wait.dueOn, locale)
  const due = wait.dueOn === null ? [] : [{ text: t(isLate ? 'specs.project.attention.clauseOverdue' : 'specs.project.attention.clauseDue', { date }), late: isLate }]
  switch (wait.kind) {
    case 'urgent_fix':
      return [{ text: name ? t('specs.project.waits.urgent.owedBy', { name, date }) : t('specs.project.waits.urgent.owed', { date }), late: true }]
    case 'approval': {
      const { open, settled } = wait.comments
      return [
        asked,
        // SGN-8: somebody else was asked, for whom the person stands in
        ...(wait.standsInFor ? [{ text: t('specs.deputies.home.why', { name: wait.standsInFor.name ?? t('specs.approvals.someone') }) }] : []),
        ...(open > 0 ? [{ text: t('specs.project.waits.comments.open', { count: open }) }] : settled > 0 ? [{ text: t('specs.project.waits.comments.settled', { count: settled }) }] : []),
      ]
    }
    case 'comment': {
      const document = homeDocumentLabel(wait.document)
      return [
        { text: wait.byAgent ? t('specs.project.waits.wroteAgent', { document, when }) : t('specs.project.waits.wrote', { name: name ?? t('specs.approvals.someone'), document, when }) },
        ...(wait.quote ? [{ text: t('specs.project.waits.about', { quote: wait.quote }) }] : []),
      ]
    }
    case 'late_items':
      return wait.waiting === 1 ? due : [{ text: t('specs.project.waits.lateItemsFirst', { date }), late: true }]
    case 'blocked_item':
      return [
        { text: wait.reason || t('specs.project.waits.noReason') },
        { text: wait.byAgent ? t('specs.project.waits.blockedAgent', { when }) : name ? t('specs.project.waits.blockedBy', { name, when }) : t('specs.project.waits.blocked', { when }) },
        ...due,
      ]
    case 'reworded_item':
      return [{ text: t('specs.project.waits.reworded', { count: wait.count, ids: wait.criteria.slice(0, 3).join(', ') + (wait.count > 3 ? ', …' : '') }) }, { text: when }, ...due]
    case 'automation_call':
      return [
        ...(wait.about ? [{ text: t('specs.project.waits.aboutRecord', { name: [wait.about.key, apart(wait.about.title)].filter(Boolean).join(' ') }) }] : []),
        { text: t(wait.test ? 'specs.project.attention.automationCallTest' : 'specs.project.attention.automationCall', { action: toolWords(wait.tool, (k) => t(k)), when }) },
        ...(wait.weight === 'urgent' ? [{ text: t('specs.project.waits.until', { date: formatDateTime(wait.expiresAt, { locale }) }), late: true }] : []),
      ]
    case 'question_set':
      return [asked, { text: t('specs.project.waits.questions', { count: wait.waiting }) }, ...due]
    case 'sent_page':
      return [{ text: name ? t('specs.project.waits.sentPagesBy', { name, when }) : when }]
    case 'rule_check':
      return [asked, { text: t('specs.project.waits.rules', { count: wait.waiting }) }]
    case 'rule_sample':
      return [...(name ? [asked] : []), ...(wait.title ? [{ text: t('specs.ruleSamples.waiting.of', { name: wait.title }) }] : [])]
    case 'expert_question':
      return [asked]
    case 'restricted_text':
      return [{ text: t('specs.project.waits.restricted', { when }) }]
    case 'open_point':
      return [
        { text: t(wait.isQuestion ? 'specs.openPoints.kind.question' : POINT_KIND_KEYS[wait.pointKind]) },
        ...(name ? [asked] : []),
        ...(wait.standsInFor ? [{ text: t('specs.deputies.home.why', { name: wait.standsInFor.name ?? t('specs.approvals.someone') }) }] : []),
        ...due,
      ]
    case 'proposed_point':
      return [{ text: t('specs.project.waits.agentAdded', { count: wait.waiting, when }) }]
    case 'refused_feedback':
      return [{ text: t('specs.project.waits.refusedFrom', { address: wait.from.replace(/^https?:\/\//, ''), when }) }]
    case 'contract_clause':
      return [...due, { text: t(DELIVERY_KEYS[wait.delivery]) }, { text: wait.listName }]
    case 'difference': {
      const says = wait.sides.filter((s) => s.value !== null).map((s) => t(SIDE_KEYS[s.kind], { value: s.value }))
      return [
        ...(says.length > 0 ? [{ text: startSentence(says.join(', '), locale) }] : []),
        { text: name ? t('specs.project.attention.askedBy', { name, when }) : wait.pullRequest ? t('specs.project.waits.foundInPullRequest', { number: wait.pullRequest, when }) : t('specs.project.waits.found', { when }) },
      ]
    }
    case 'wrong_code':
      return [
        ...(wait.priority === 'high' || wait.priority === 'urgent' ? [{ text: t(wait.priority === 'high' ? 'specs.project.waits.wrongCode.high' : 'specs.project.waits.wrongCode.urgent') }] : []),
        { text: t(wait.isMine ? 'specs.project.waits.wrongCode.mine' : 'specs.project.waits.wrongCode.nobodys') },
        { text: name ? t('specs.project.waits.wrongCode.decidedBy', { name, when }) : t('specs.project.waits.wrongCode.decided', { when }) },
        ...due,
      ]
    case 'meeting':
      return [{ text: t('specs.project.waits.decisions', { count: wait.waiting }) }, name ? asked : { text: t('specs.project.waits.meetingRead', { when }) }]
    case 'chat_question':
      return [{ text: t('specs.project.waits.agentAsks', { count: wait.waiting }) }, { text: when }]
    case 'written_page':
      return [...(wait.title ? [{ text: t('specs.project.waits.inChat', { title: shortText(wait.title, 60) }) }] : []), { text: when }]
    case 'long_run':
      return [{ text: t(RUN_KEYS[wait.needs].why, { count: wait.waiting, n: formatNumber(wait.waiting) }) }, { text: when }]
    case 'past_work':
      return [{ text: t(PAST_KEYS[wait.needs].why) }, { text: when }]
    case 'page_alert':
      return [{ text: t(ALERT_KEYS[wait.alert].why, { count: wait.count }) }, { text: when }]
    case 'old_system':
      return [{ text: wait.differences ? t('specs.project.waits.oldSystemDifferences', { count: wait.differences, number: formatNumber(wait.differences) }) : t('specs.project.waits.oldSystemStep', { step: t(STEP_KEYS[wait.step]) }) }]
    case 'suggestion':
      return [{ text: t(wait.byAgent ? 'specs.project.waits.proposedAgent' : name ? 'specs.project.waits.proposedBy' : 'specs.project.waits.proposed', { count: wait.pending, name, when }) }]
    case 'status_proposal':
      return [{ text: t(wait.verdict === 'done' ? 'specs.project.attention.proposedDone' : 'specs.project.attention.proposedPartial', { when }) }]
    case 'skill_proposal':
      return [{ text: sawWords(wait, locale, t) }, { text: when }]
  }
}

/** The face at the end of a line: who waits for the person. The agent has none. */
export const faceOf = (wait: ProjectWait): string | null => (wait.byAgent ? null : (wait.person?.name ?? null))

const WALK_KEYS: Readonly<Record<number, string>> = { 1: 'specs.project.waits.walk.one', 2: 'specs.project.waits.walk.two', 3: 'specs.project.waits.walk.three', 4: 'specs.project.waits.walk.four', 5: 'specs.project.waits.walk.five' }
/** "Let the agent go through all five with me": the lines that are on the home. */
export const walkKey = (shown: number): string => WALK_KEYS[shown] ?? 'specs.project.waits.walk.five'
