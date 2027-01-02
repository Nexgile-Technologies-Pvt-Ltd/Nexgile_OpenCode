/** RPL-9: whether the project of this page can only be read by everybody, because its system was switched off. `ProjectFrame` says it. */
import { createContext, useCallback, useContext } from 'react'
import { useTranslation } from 'react-i18next'

export const OnlyRead = createContext(false)

/** What stands in the place of who can do something, where nobody can; null while somebody can. */
export function useOnlyReadWords(): string | null {
  const { t } = useTranslation()
  return useContext(OnlyRead) ? t('specs.closing.note.onlyRead') : null
}

/** The sentences that name who can do what the reader cannot. */
export const WHO_CAN: ReadonlySet<string> = new Set([
  'specs.agent.chat.changes.cannotDecide',
  'specs.agent.getStarted.language.whoMay',
  'specs.approvals.templates.defaultReadOnly',
  'specs.automations.driftOffer.ask',
  'specs.automations.driftOffer.askNobody',
  'specs.automations.editor.riskyHint',
  'specs.automations.editor.webhookAdminOnly',
  'specs.automations.errors.adminsOnlyLearning',
  'specs.automations.learned.aboutRead',
  'specs.automations.learned.hinder.noRight',
  'specs.automations.learned.try.hinder.noRight',
  'specs.automations.recommended.adminsOnly',
  'specs.automations.recommended.introRead',
  'specs.changes.stuck.ask',
  'specs.changes.stuck.askBack',
  'specs.changes.stuck.do',
  'specs.changes.stuck.doBack',
  'specs.cloudRun.button.noRights',
  'specs.codeAreas.whoCan',
  'specs.codeFolders.note.whoCan',
  'specs.codeOwners.whoCan',
  'specs.differences.answers.mayNotCode',
  'specs.differences.answers.mayNotText',
  'specs.differences.offer.adminsCan',
  'specs.differences.offer.whoCan',
  'specs.differences.whoCan.people',
  'specs.differences.whoCan.roles',
  'specs.drift.responsibleMissing',
  'specs.drift.settings.readOnly',
  'specs.features.tree.refused.readOnly',
  'specs.forks.noneReader',
  'specs.goals.intro.read',
  'specs.impact.none.textReader',
  'specs.knowledge.adding.empty.reader',
  'specs.knowledge.mail.whoChanges',
  'specs.knowledge.meeting.not.role',
  'specs.knowledge.meeting.readOnly',
  'specs.knowledge.pages.deleted.cannot',
  'specs.lostPrograms.none.reader',
  'specs.newCode.notices.readOnly',
  'specs.oddities.proposed',
  'specs.oldSpecs.list.noneReader',
  'specs.oldSystem.next.reader',
  'specs.openPoints.assumption.proposed',
  'specs.openPoints.page.proposed',
  'specs.parity.emptyReader',
  'specs.pastWork.never.who',
  'specs.productDocs.page.emptyReadOnly',
  'specs.project.cases.readOnly',
  'specs.project.templates.readOnly',
  'specs.project.writingStandard.readOnly',
  'specs.projectRequests.list.closed',
  'specs.projectRequests.settings.readOnly',
  'specs.prs.settings.readOnly',
  'specs.publishing.state.asks',
  'specs.recovery.check.now.waitsForBudget',
  'specs.recovery.now.waitsForBudget',
  'specs.recovery.pause.readingBudget',
  'specs.recovery.tree.reader',
  'specs.recovery.tree.readers',
  'specs.ruleReasons.never.who',
  'specs.scope.hintRead',
  'specs.secondLook.noneReader',
  'specs.security.contacts.ownersChange',
  'specs.standards.project.kindsRead',
  'specs.submodules.whoCan',
  'specs.terms.readOnly',
  'specs.trackers.mapping.readOnly',
  'specs.urgentFixes.settings.readOnly',
  'specs.variants.readOnly',
  'specs.whatChanged.noneReader',
  'specs.wholeProduct.who',
  'specs.wholeProduct.whoNobody',
  'specs.wordChanges.reader.some',
  'specs.workItems.statuses.readOnly',
])
/** The same, where the sentence also says that there is nothing yet. */
export const WHO_CAN_BEGIN: ReadonlySet<string> = new Set([
  'specs.apiCallers.code.neverReader',
  'specs.configTables.list.noneReader',
  'specs.demands.empty',
  'specs.oldSystem.first.noRepository',
  'specs.oldSystem.first.reader',
  'specs.recovery.emptyReader',
  'specs.ruleSamples.first.reader',
  'specs.shared.emptyRead',
  'specs.unusedCode.look.noneReader',
  'specs.wordChanges.reader.none',
])

/**
 * `t` for a place that says who can do something: where the project can only be read nobody can, and it says that (#2550). Any other key
 * is said as it is, so `who(mayEdit ? 'specs.goals.intro' : 'specs.goals.intro.read')` is right too.
 */
export function useWhoCan(): (key: string, values?: Record<string, unknown>) => string {
  const { t } = useTranslation()
  const onlyRead = useContext(OnlyRead)
  return useCallback((key, values) => {
    if (onlyRead && WHO_CAN.has(key)) return t('specs.closing.note.onlyRead')
    if (onlyRead && WHO_CAN_BEGIN.has(key)) return t('specs.closing.note.nothingHere')
    return t(key, values)
  }, [t, onlyRead])
}
