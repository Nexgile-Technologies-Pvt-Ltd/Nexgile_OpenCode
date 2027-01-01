/**
 * AGT-2.2: the words and links of an answer's proposals, without React: what each kind proposes, its button, what
 * happened once applied, where a created document is, and what the confirmation of a move or a delete says. A move or
 * a delete is applied only after the person confirmed in a dialog naming the item (`needsConfirm`). TST-2's Draft test
 * cases are created only by a person who may create test cases (`mayApply`). WI-2's work item changes (phases, cancels
 * and merges of the planning skills) are applied together with Apply changes. FB-3's `feedback` proposals triage an
 * item, change a theme or merge themes (`feedbackLine`).
 */
import { AGENT_CHAT_CONFIRMED_KINDS, testBugKey, testCaseKey, type AgentChatApplied, type AgentChatDocumentType, type AgentChatProposal, type AgentChatTargetType, type RaisedFlags } from '@nexgile/platform-client'
import { casedRequirementsOf } from '@nexgile/spec-model/cased-requirements'
import type { SpecDocKind } from '@nexgile/spec-model/types'
import { contentsPath, designDocPath, featurePath, knowledgeFilePath, projectDocPath, specContractPath, specPath, testCasePath, testsPath, themePath, workItemPath } from '../../paths'
import { cardSentence, isChange, isThere } from '../../new-change/change-card'
import type { ChatPlace } from './answer'
import { countsLine, structureCounts } from './structure'
import { formatList } from '../../../format'

type T = (key: string, values?: Record<string, unknown>) => string

/** The words of each new document's type (literal keys, so the i18n checks find them). */
const DOCUMENT_TYPE_KEYS: Record<AgentChatDocumentType, string> = {
  spec: 'specs.agent.chat.proposal.documentType.spec',
  product: 'specs.agent.chat.proposal.documentType.product',
  steering: 'specs.agent.chat.proposal.documentType.steering',
  system_design: 'specs.agent.chat.proposal.documentType.system_design',
  note: 'specs.agent.chat.proposal.documentType.note',
  feature: 'specs.agent.chat.proposal.documentType.feature',
}

/** The words of each kind of item a rename, move or delete names. */
const TARGET_TYPE_KEYS: Record<AgentChatTargetType, string> = {
  spec: 'specs.agent.chat.proposal.targetType.spec',
  document: 'specs.agent.chat.proposal.targetType.document',
  work_item: 'specs.agent.chat.proposal.targetType.work_item',
  comment: 'specs.agent.chat.proposal.targetType.comment',
  knowledge_file: 'specs.agent.chat.proposal.targetType.knowledge_file',
  knowledge_folder: 'specs.agent.chat.proposal.targetType.knowledge_folder',
}

/** What follows a deletion, by the kind of item. */
const DELETE_WHAT_KEYS: Record<AgentChatTargetType, string> = {
  spec: 'specs.agent.chat.confirm.deleteWhat.spec',
  document: 'specs.agent.chat.confirm.deleteWhat.document',
  work_item: 'specs.agent.chat.confirm.deleteWhat.work_item',
  comment: 'specs.agent.chat.confirm.deleteWhat.comment',
  knowledge_file: 'specs.agent.chat.confirm.deleteWhat.knowledge_file',
  knowledge_folder: 'specs.agent.chat.confirm.deleteWhat.knowledge_folder',
}

/** KB-2: a knowledge file or folder moves into a knowledge folder, or out of every one. */
const isKnowledgeMove = (p: ConfirmedProposal): boolean => p.kind === 'move' && (p.target.type === 'knowledge_file' || p.target.type === 'knowledge_folder')

export type DocumentProposal = Extract<AgentChatProposal, { kind: 'document' }>
/** BIG-2: whether **Create** makes a page of the agent's text, as the platform decides (`isWrittenPage` of agent-chat/with-text.ts): a note and a one-page summary always had theirs, and a new change is written later. */
export const isWrittenPage = (p: AgentChatProposal): boolean => p.kind === 'document' && p.documentType !== 'note' && !p.onePage && !isChange(p)

export type ConfirmedProposal = Extract<AgentChatProposal, { kind: 'move' | 'delete' }>

/** Whether the proposal is applied only after a confirmation dialog. */
export function needsConfirm(p: AgentChatProposal): p is ConfirmedProposal {
  return AGENT_CHAT_CONFIRMED_KINDS.includes(p.kind)
}

/** What pressing the proposal's button does: a move or a delete asks first (`ask`, the dialog), the rest apply at once. */
export function pressProposal(p: AgentChatProposal, apply: () => void, ask: (p: ConfirmedProposal) => void): void {
  if (needsConfirm(p)) ask(p)
  else apply()
}

export type FeedbackProposal = Extract<AgentChatProposal, { kind: 'feedback' }>

/** FB-3: the words of a theme's FB-2 type (literal keys, so the i18n checks find them). */
const THEME_TYPE_KEYS = {
  bug: 'specs.agent.chat.proposal.feedback.type.bug',
  feature_request: 'specs.agent.chat.proposal.feedback.type.feature_request',
  enhancement: 'specs.agent.chat.proposal.feedback.type.enhancement',
  other: 'specs.agent.chat.proposal.feedback.type.other',
} as const

const THEME_STATUS_KEYS = {
  open: 'specs.agent.chat.proposal.feedback.status.open',
  planned: 'specs.agent.chat.proposal.feedback.status.planned',
  shipped: 'specs.agent.chat.proposal.feedback.status.shipped',
  archived: 'specs.agent.chat.proposal.feedback.status.archived',
} as const

const PRIORITY_KEYS = {
  urgent: 'specs.agent.chat.proposal.feedback.priority.urgent',
  high: 'specs.agent.chat.proposal.feedback.priority.high',
  medium: 'specs.agent.chat.proposal.feedback.priority.medium',
  low: 'specs.agent.chat.proposal.feedback.priority.low',
  none: 'specs.agent.chat.proposal.feedback.priority.none',
} as const

const themeKey = (n: number) => `THM-${n}`
const itemKey = (n: number) => `FB-${n}`

/** FB-3: the changes of an update of a theme, one phrase each, in the order of the theme's page. */
export function themeChanges(change: Extract<FeedbackProposal['change'], { tool: 'update_feedback_theme' }>, t: T): string[] {
  const out: string[] = []
  if (change.brief !== undefined) out.push(change.brief === null ? t('specs.agent.chat.proposal.feedback.briefCleared') : t('specs.agent.chat.proposal.feedback.briefNew'))
  if (change.feature !== undefined) out.push(change.feature ? t('specs.agent.chat.proposal.feedback.feature', { feature: change.feature.title || change.feature.name }) : t('specs.agent.chat.proposal.feedback.featureNone'))
  if (change.type !== undefined) out.push(change.type ? t('specs.agent.chat.proposal.feedback.typeTo', { type: t(THEME_TYPE_KEYS[change.type]) }) : t('specs.agent.chat.proposal.feedback.typeNone'))
  if (change.priority !== undefined) out.push(t('specs.agent.chat.proposal.feedback.priorityTo', { priority: t(PRIORITY_KEYS[change.priority]) }))
  if (change.status !== undefined) out.push(t('specs.agent.chat.proposal.feedback.statusTo', { status: t(THEME_STATUS_KEYS[change.status]) }))
  if (change.case !== undefined) out.push(t('specs.agent.chat.proposal.feedback.caseDraft'))
  return out
}

/** FB-3: what a feedback proposal changes, naming the item and themes with their keys. */
export function feedbackLine(p: FeedbackProposal, t: T): string {
  const c = p.change
  switch (c.tool) {
    case 'triage_feedback': {
      const where = c.theme
        ? t('specs.agent.chat.proposal.feedback.intoTheme', { item: itemKey(c.item.number), title: c.item.title, theme: themeKey(c.theme.number), themeTitle: c.theme.title })
        : c.newTheme?.feature
          ? t('specs.agent.chat.proposal.feedback.intoNewThemeFeature', { item: itemKey(c.item.number), title: c.item.title, themeTitle: c.newTheme.title, feature: c.newTheme.feature.title || c.newTheme.feature.name })
          : t('specs.agent.chat.proposal.feedback.intoNewTheme', { item: itemKey(c.item.number), title: c.item.title, themeTitle: c.newTheme?.title ?? '' })
      // FDB-1: the further wishes of the message, each quoted in a theme of its own
      const further = (c.also ?? []).map((w) =>
        w.theme
          ? t('specs.agent.chat.proposal.feedback.alsoTheme', { theme: themeKey(w.theme.number), themeTitle: w.theme.title })
          : t('specs.agent.chat.proposal.feedback.alsoNewTheme', { themeTitle: w.newTheme?.title ?? '' }),
      )
      const covered = c.coveredBy ? [t('specs.agent.chat.proposal.feedback.coveredBy', { key: c.coveredBy.key, title: c.coveredBy.title })] : []
      return [where, ...further, ...covered].join(' ')
    }
    case 'update_feedback_theme':
      return t('specs.agent.chat.proposal.feedback.update', { theme: themeKey(c.theme.number), themeTitle: c.theme.title, changes: themeChanges(c, t).join(', ') })
    case 'merge_feedback_themes':
      return t('specs.agent.chat.proposal.feedback.merge', { count: c.themes.length, themes: c.themes.map((th) => `${themeKey(th.number)} ${th.title}`).join(', '), theme: themeKey(c.into.number), themeTitle: c.into.title })
  }
}

/**
 * How much a written page holds, counted in its text (`specs.full_depth`): the agent's own sentence above it was written before the second
 * agent had added to the page, and a number that a model counted is often wrong.
 */
function pageNumbers(markdown: string, t: T): string[] {
  const requirements = casedRequirementsOf(markdown, 'feature')
  const criteria = requirements.reduce((n, r) => n + r.criteria.length, 0)
  return requirements.length === 0 ? [] : [t('specs.agent.chat.work.requirements', { count: requirements.length }), t('specs.agent.chat.proposal.criteria', { count: criteria })]
}

/** The line under the proposal's summary: what it changes, naming the item. */
export function proposalLine(p: AgentChatProposal, t: T, inDepth = false): string | null {
  switch (p.kind) {
    case 'suggestion':
      return t('specs.agent.chat.proposal.suggestion', { title: p.documentTitle ?? t('specs.agent.chat.proposal.unknownDocument'), count: p.changes.length })
    case 'work_items':
      // WI-1: items extracted from a document are linked to it
      return p.source ? t('specs.agent.chat.proposal.workItemsFrom', { count: p.items.length, title: p.source.title }) : null
    case 'document': {
      if (isChange(p)) return `${cardSentence(p, t)} ${p.change.why}`
      const what = t('specs.agent.chat.proposal.document', { type: t(DOCUMENT_TYPE_KEYS[p.documentType]), title: p.title })
      // TRC-1: the files its text rests on; RUL-1: the lines of code; RUL-2: what was only concluded
      return [what, ...(inDepth && p.documentType === 'feature' ? pageNumbers(p.markdown, t) : []), ...(p.sourceCount ? [t('specs.agent.chat.proposal.sources', { count: p.sourceCount })] : []), ...(p.evidenceCount ? [t('specs.agent.chat.proposal.evidence', { count: p.evidenceCount })] : []), ...(p.concludedCount ? [t(p.evidenceCount ? 'specs.agent.chat.proposal.concluded' : 'specs.agent.chat.proposal.concludedUnnamed', { count: p.concludedCount })] : [])].join(' · ')
    }
    case 'rename':
      return t('specs.agent.chat.proposal.rename', { type: t(TARGET_TYPE_KEYS[p.target.type]), label: p.target.label, title: p.title })
    case 'move': {
      if (isKnowledgeMove(p)) return p.to ? t('specs.agent.chat.proposal.moveIntoFolder', { label: p.target.label, to: p.to.label }) : t('specs.agent.chat.proposal.moveOutOfFolder', { label: p.target.label })
      // DOC-2.1: a feature goes before or after one of the features there
      const sibling = p.before ?? p.after
      if (!sibling) return p.to ? t('specs.agent.chat.proposal.move', { label: p.target.label, to: p.to.label }) : t('specs.agent.chat.proposal.moveTop', { label: p.target.label })
      const values = { label: p.target.label, sibling: sibling.label, ...(p.to ? { to: p.to.label } : {}) }
      if (p.before) return p.to ? t('specs.agent.chat.proposal.moveBefore', values) : t('specs.agent.chat.proposal.moveTopBefore', values)
      return p.to ? t('specs.agent.chat.proposal.moveAfter', values) : t('specs.agent.chat.proposal.moveTopAfter', values)
    }
    case 'delete':
      return t('specs.agent.chat.proposal.delete', { type: t(TARGET_TYPE_KEYS[p.target.type]), label: p.target.label })
    case 'test_cases': {
      // TST-7: a change of a case that covers it already, and the bug the cases guard against
      const what = p.update
        ? t('specs.agent.chat.proposal.testCaseUpdate', { key: testCaseKey(p.update.number), title: p.update.title })
        : p.feature
          ? t('specs.agent.chat.proposal.testCasesFeature', { count: p.cases.length, feature: p.feature.title })
          : p.specTitle
            ? t('specs.agent.chat.proposal.testCases', { count: p.cases.length, spec: p.specTitle })
            : t('specs.agent.chat.proposal.testCasesNoSpec', { count: p.cases.length })
      return p.bug ? `${what} · ${t('specs.agent.chat.proposal.forBug', { bug: testBugKey(p.bug.number) })}` : what
    }
    case 'work_item_changes':
      return t('specs.agent.chat.proposal.itemChanges', { count: p.changes.length })
    case 'feedback':
      return feedbackLine(p, t)
    case 'contract':
      return p.repository
        ? t('specs.agent.chat.proposal.contractFrom', { name: p.name, spec: p.spec.title, file: `${p.repository.fullName}/${p.repository.path}` })
        : t('specs.agent.chat.proposal.contract', { name: p.name, spec: p.spec.title })
    case 'structure':
      return structureCounts(p, t)
  }
}

/** The words of the proposal's button. */
export function applyLabel(p: AgentChatProposal, t: T): string {
  switch (p.kind) {
    case 'suggestion':
      return t('specs.agent.chat.proposal.suggest')
    case 'work_items':
      return t('specs.agent.chat.proposal.create')
    case 'document':
      if (isChange(p)) return t(isThere(p) ? 'specs.newChange.card.agreeThere' : 'specs.newChange.card.agree')
      return t('specs.agent.chat.proposal.createDocument')
    case 'rename':
      return t('specs.agent.chat.proposal.renameButton')
    case 'move':
      return t('specs.agent.chat.proposal.moveButton')
    case 'delete':
      return t('specs.agent.chat.proposal.deleteButton')
    case 'test_cases':
      return t(p.update ? 'specs.agent.chat.proposal.updateCase' : 'specs.agent.chat.proposal.createDrafts')
    case 'work_item_changes':
      return t('specs.agent.chat.proposal.applyChanges')
    case 'feedback':
      return t(
        p.change.tool === 'triage_feedback'
          ? 'specs.agent.chat.proposal.feedback.triageButton'
          : p.change.tool === 'update_feedback_theme'
            ? 'specs.agent.chat.proposal.feedback.updateButton'
            : 'specs.agent.chat.proposal.feedback.mergeButton',
      )
    case 'contract':
      return t('specs.agent.chat.proposal.createDocument')
    case 'structure':
      return t('specs.agent.chat.proposal.structureCreate')
  }
}

/** SOU-2: what became of the flags of a page that was made: at their sentences, and still to come. */
export const raisedLine = (flags: RaisedFlags | undefined, t: T): string =>
  flags ? [flags.made > 0 ? t('specs.agent.chat.proposal.flags.made', { count: flags.made }) : '', flags.waiting > 0 ? t('specs.agent.chat.proposal.flags.waiting', { count: flags.waiting }) : ''].filter(Boolean).join(' ') : ''

/** What happened once the proposal was applied. */
export function appliedLine(p: AgentChatProposal, applied: AgentChatApplied, t: T): string {
  const done = doneLine(p, applied, t)
  // what it is for says something else by now than what the agent read
  const reworded = applied.reworded ?? []
  return reworded.length > 0 ? `${done} ${t('specs.agent.chat.proposal.reworded', { count: reworded.length, ids: `${reworded.slice(0, 10).join(', ')}${reworded.length > 10 ? ', …' : ''}` })}` : done
}

function doneLine(p: AgentChatProposal, applied: AgentChatApplied, t: T): string {
  const suggested = () =>
    [
      applied.suggestionIds?.length ? t('specs.agent.chat.proposal.suggested', { count: applied.suggestionIds.length }) : '',
      applied.skipped ? t(p.kind === 'document' ? 'specs.agent.chat.proposal.sectionsSkipped' : 'specs.agent.chat.proposal.skipped', { count: applied.skipped }) : '',
    ]
      .filter(Boolean)
      .join(' ')
  switch (p.kind) {
    case 'suggestion':
      return [t('specs.agent.chat.proposal.suggested', { count: applied.suggestionIds?.length ?? 0 }), applied.skipped ? t('specs.agent.chat.proposal.skipped', { count: applied.skipped }) : ''].filter(Boolean).join(' ')
    case 'work_items': {
      const made = applied.workItems ?? []
      const created = made.length > 0 ? t('specs.agent.chat.proposal.created', { keys: made.map((w) => w.key).join(', ') }) : t('specs.agent.chat.proposal.noneCreated')
      // WI-1: items that an item linked to the same document had become by the time of Create
      const duplicates = applied.duplicates ?? []
      return duplicates.length > 0 ? `${created} ${t('specs.agent.chat.proposal.duplicates', { count: duplicates.length, keys: duplicates.map((d) => d.key).join(', ') })}` : created
    }
    case 'document':
      if (isChange(p) && isThere(p)) return t('specs.newChange.made.there', { name: p.title })
      return [t(applied.textChanged ? 'specs.agent.chat.proposal.pageCreatedOwn' : applied.withText ? 'specs.agent.chat.proposal.pageCreated' : 'specs.agent.chat.proposal.documentCreated', { title: p.title }), suggested(), applied.sourcesLeft ? t('specs.agent.chat.proposal.sourcesLeft', { count: applied.sourcesLeft }) : '', raisedLine(applied.flags, t)].filter(Boolean).join(' ')
    case 'rename':
      return t('specs.agent.chat.proposal.renamed', { title: p.title })
    case 'move':
      return t('specs.agent.chat.proposal.moved')
    case 'delete':
      return t('specs.agent.chat.proposal.deleted')
    case 'test_cases': {
      const keys = (applied.testCases ?? []).map((c) => testCaseKey(c.number)).join(', ')
      const done = p.update ? t('specs.agent.chat.proposal.caseUpdated', { key: keys || testCaseKey(p.update.number) }) : t('specs.agent.chat.proposal.draftsCreated', { keys })
      return p.bug ? `${done} ${t('specs.agent.chat.proposal.linkedToBug', { bug: testBugKey(p.bug.number) })}` : done
    }
    case 'work_item_changes':
      return t('specs.agent.chat.proposal.itemsChanged', { keys: (applied.changed ?? p.changes.map((c) => c.item)).map((c) => c.key).join(', ') })
    case 'feedback': {
      const theme = applied.theme ? themeKey(applied.theme.number) : ''
      if (p.change.tool === 'triage_feedback') {
        const item = itemKey(p.change.item.number)
        const also = (applied.alsoThemes ?? []).map((a) => themeKey(a.number)).join(', ')
        return also ? t('specs.agent.chat.proposal.feedback.triagedAlso', { item, theme, also }) : t('specs.agent.chat.proposal.feedback.triaged', { item, theme })
      }
      if (p.change.tool === 'update_feedback_theme') return t('specs.agent.chat.proposal.feedback.updated', { theme })
      const moved = [t('specs.agent.chat.proposal.feedback.movedItems', { count: applied.moved?.items ?? 0 }), t('specs.agent.chat.proposal.feedback.movedQuotes', { count: applied.moved?.quotes ?? 0 })]
      return t('specs.agent.chat.proposal.feedback.merged', { theme, moved: moved.join(', ') })
    }
    case 'contract':
      return t('specs.agent.chat.proposal.documentCreated', { title: applied.contract?.name ?? p.name })
    case 'structure': {
      const made = applied.structure ? countsLine({ folders: applied.structure.folders, specs: applied.structure.specs.length, placed: applied.structure.placed }, t) : ''
      return made ? t('specs.agent.chat.proposal.structureCreated', { made }) : t('specs.agent.chat.proposal.structureNothing')
    }
  }
}

/** The pages of what the card's sentences name: the items and test cases that it made, those that were there already, and what stayed. */
export function madeLinks(p: AgentChatProposal, place: ChatPlace): Map<string, string> {
  const links = new Map<string, string>()
  const item = (key: string) => links.set(key, workItemPath(place.orgSlug, place.projectKey, key))
  const testCase = (number: number) => links.set(testCaseKey(number), testCasePath(place.orgSlug, place.projectKey, number))
  for (const w of [...(p.applied?.workItems ?? []), ...(p.applied?.duplicates ?? [])]) item(w.key)
  for (const c of p.applied?.testCases ?? []) testCase(c.number)
  for (const s of 'takenBack' in p && !p.applied ? (p.takenBack?.stays ?? []) : []) {
    if (p.kind === 'test_cases') testCase(Number(s.name.slice(s.name.lastIndexOf('-') + 1)))
    else item(s.name)
  }
  return links
}

/** A sentence in parts, those that are one of the names with its address. A name inside a longer one (`NEX-1` in `NEX-12`) is none. */
export function linkedParts(text: string, links: ReadonlyMap<string, string>): Array<{ text: string; href?: string }> {
  if (links.size === 0) return [{ text }]
  return text.split(/([\p{L}\p{N}]+-\d+)/u).flatMap((part) => {
    const href = links.get(part)
    return part === '' ? [] : [href ? { text: part, href } : { text: part }]
  })
}

/** Whether what the card did can be taken back in one press: for a day, by those who could press its button. */
export const mayTakeBack = (p: AgentChatProposal, now: number, testsWrite?: boolean | null): boolean =>
  p.applied?.backUntil !== undefined && now < Date.parse(p.applied.backUntil) && !(p.kind === 'test_cases' && testsWrite === false)

/** How many names of what stayed a sentence holds before "and 4 more". */
const STAYS_NAMED = 10

/** What Take back did, on a card that was not applied again since; null on any other. */
export function takenBackLine(p: AgentChatProposal, t: T, locale: string): string | null {
  const back = 'takenBack' in p && !p.applied ? p.takenBack : undefined
  if (!back) return null
  if (back.stays.length === 0) return t('specs.agent.chat.proposal.takenBack')
  const named = back.stays.slice(0, STAYS_NAMED).map((s) => s.name)
  const rest = back.stays.length - named.length
  const names = formatList(rest > 0 ? [...named, t('specs.agent.chat.code.more', { count: rest })] : named, { locale })
  return t(back.gone > 0 ? 'specs.agent.chat.proposal.takenBackSome' : 'specs.agent.chat.proposal.takenBackNone', { count: back.stays.length, names })
}

/** WI-2: the note before Apply changes, saying only what this plan does: phases, cancels, merges, lines for a Done when. */
export function itemChangesNote(p: Extract<AgentChatProposal, { kind: 'work_item_changes' }>, t: T, locale?: string): string {
  const phases = p.changes.some((c) => c.phase !== undefined)
  const cancels = p.changes.some((c) => c.cancel === true)
  const lead = phases && cancels ? 'specs.agent.chat.proposal.itemChangesNoteBoth' : cancels ? 'specs.agent.chat.proposal.itemChangesNoteCancels' : phases ? 'specs.agent.chat.proposal.itemChangesNotePhases' : null
  return [
    lead ? t(lead) : '',
    p.newPhases ? t('specs.agent.chat.proposal.itemChangesNoteNewPhases', { count: p.newPhases.length, names: formatList(p.newPhases.map((n) => n.name), { locale }) }) : '',
    p.changes.some((c) => c.addDoneWhen) ? t('specs.agent.chat.proposal.itemChangesNoteLines') : '',
    p.changes.some((c) => c.duplicateOf) ? t('specs.agent.chat.proposal.itemChangesNoteMerge') : '',
    cancels ? t('specs.agent.chat.proposal.itemChangesNoteRestore') : '',
  ]
    .filter(Boolean)
    .join(' ')
}

/** WI-2: what one change of a work item changes proposal does to its item, in words. */
export function itemChangeLine(c: Extract<AgentChatProposal, { kind: 'work_item_changes' }>['changes'][number], t: T): string {
  if (c.duplicateOf) return t('specs.agent.chat.proposal.itemChangeMerge', { key: c.duplicateOf.key, title: c.duplicateOf.title })
  if (c.cancel) return t('specs.agent.chat.proposal.itemChangeCancel')
  if (c.addDoneWhen) return t('specs.agent.chat.proposal.itemChangeLines', { count: c.addDoneWhen.length })
  return c.phase ? t('specs.agent.chat.proposal.itemChangePhase', { phase: c.phase.name }) : t('specs.agent.chat.proposal.itemChangeNoPhase')
}

/** TST-2: Create drafts shows only for a person who may create test cases (`tests.write`, the chat's `testsWrite`). */
export function mayApply(p: AgentChatProposal, testsWrite: boolean | null | undefined): boolean {
  return p.kind !== 'test_cases' || testsWrite === true
}

/**
 * Where the document, spec or note a `document` proposal created is (TST-2: the Draft test case made, or the project's
 * Draft cases when it made more; FB-3: the theme of a feedback change; DSI-1: the API contract), or null.
 */
export function createdHref(p: AgentChatProposal, place: ChatPlace | null): string | null {
  if (p.kind === 'test_cases' && p.applied?.testCases?.length && place) {
    const made = p.applied.testCases
    return made.length === 1 ? testCasePath(place.orgSlug, place.projectKey, made[0]!.number) : testsPath(place.orgSlug, place.projectKey, '?status=draft')
  }
  // FB-3: the theme the feedback change put the item in, changed or merged into
  if (p.kind === 'feedback') return p.applied?.theme && place ? themePath(place.orgSlug, place.projectKey, themeKey(p.applied.theme.number)) : null
  // DSI-1: the API contract it made
  if (p.kind === 'contract') return p.applied?.contract && place ? specContractPath(place.orgSlug, place.projectKey, p.applied.contract.specSlug, p.applied.contract.id) : null
  // DOC-7: the complete index, where the new folders stand
  if (p.kind === 'structure') return p.applied && place ? contentsPath(place.orgSlug, place.projectKey) : null
  if (p.kind !== 'document' || !p.applied?.created || !place) return null
  const c = p.applied.created
  switch (c.type) {
    case 'spec': {
      if (!c.specSlug) return null
      const kind: SpecDocKind = p.specType === 'bugfix' ? 'bugfix' : p.flow === 'design-first' ? 'design' : 'requirements'
      return specPath(place.orgSlug, place.projectKey, c.specSlug, kind)
    }
    case 'product':
    case 'steering':
      return c.name ? projectDocPath(place.orgSlug, place.projectKey, c.name) : null
    case 'system_design':
      return c.name ? designDocPath(place.orgSlug, place.projectKey, c.name) : null
    case 'note':
      return knowledgeFilePath(place.orgSlug, place.projectKey, c.id)
    // GRN-1.2: a living feature document opens in the Features tab
    case 'feature':
      return c.name ? featurePath(place.orgSlug, place.projectKey, c.name) : null
  }
}

/** The confirmation of a move or a delete: its title naming the item, what follows, and its buttons. */
export function confirmCopy(p: ConfirmedProposal, t: T): { title: string; description: string; confirm: string; busy: string; danger: boolean } {
  const type = t(TARGET_TYPE_KEYS[p.target.type])
  if (p.kind === 'move' && isKnowledgeMove(p)) {
    return {
      title: t('specs.agent.chat.confirm.moveTitle', { label: p.target.label }),
      description: p.to ? t('specs.agent.chat.confirm.moveIntoFolder', { to: p.to.label }) : t('specs.agent.chat.confirm.moveOutOfFolder'),
      confirm: t('specs.agent.chat.confirm.move'),
      busy: t('specs.agent.chat.confirm.moving'),
      danger: false,
    }
  }
  if (p.kind === 'move') {
    return {
      title: t('specs.agent.chat.confirm.moveTitle', { label: p.target.label }),
      description: [
        p.to ? t('specs.agent.chat.confirm.moveUnder', { to: p.to.label }) : t('specs.agent.chat.confirm.moveTop'),
        p.before ? t('specs.agent.chat.confirm.moveBefore', { sibling: p.before.label }) : p.after ? t('specs.agent.chat.confirm.moveAfter', { sibling: p.after.label }) : '',
      ]
        .filter(Boolean)
        .join(' '),
      confirm: t('specs.agent.chat.confirm.move'),
      busy: t('specs.agent.chat.confirm.moving'),
      danger: false,
    }
  }
  return {
    title: t('specs.agent.chat.confirm.deleteTitle', { type, label: p.target.label }),
    description: t(DELETE_WHAT_KEYS[p.target.type]),
    confirm: t('specs.agent.chat.confirm.delete'),
    busy: t('specs.agent.chat.confirm.deleting'),
    danger: true,
  }
}
