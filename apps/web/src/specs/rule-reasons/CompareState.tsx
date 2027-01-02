/** SOU-5: how far the comparison is, what it cost, and what can be done about it; and the first offer to compare. */
import { useTranslation } from 'react-i18next'
import { MessageSquareQuote } from 'lucide-react'
import type { RuleReasons } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { JobTrouble } from '../agent/JobTrouble'
import { useWithoutPrice } from '../agent/without-price'
import { EmptyWays, type OtherWays } from '../components/EmptyWays'
import { useWhoCan } from '../components/only-read'
import type { PieceAction } from '../components/piece-actions'
import { SPECS_PANEL } from '../components/specs-styles'
import { featuresPath, knowledgePath, projectSettingsPath } from '../paths'
import { usd } from '../recovery/model'
import { isAtWork, stateWords } from './model'

interface Props {
  reasons: RuleReasons
  projectId: string
  orgSlug: string
  projectKey: string
  busy: boolean
  onStart(): void
  onStop(): void
}

/** Nothing was compared yet: what it is for, and the first way to it. */
function Never({ reasons, orgSlug, projectKey, onStart }: Props) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const hasRules = reasons.rules.all > 0
  const mayCompare = reasons.allowed.includes('compare')
  const main: PieceAction | null = !hasRules
    ? { label: t('specs.ruleReasons.never.features'), href: featuresPath(orgSlug, projectKey), data: { 'data-reasons-features': '' } }
    : mayCompare
      ? { label: t('specs.ruleReasons.compare.first'), onPress: onStart, data: { 'data-reasons-start': '' } }
      : null
  const others: OtherWays = [
    { label: t('specs.ruleReasons.never.tracker'), href: projectSettingsPath(orgSlug, projectKey, 'tickets'), data: { 'data-reasons-tracker': '' } },
    { label: t('specs.ruleReasons.never.knowledge'), href: knowledgePath(orgSlug, projectKey), data: { 'data-reasons-knowledge': '' } },
  ]
  return (
    <div className={SPECS_PANEL} data-reasons-never="">
      <EmptyWays
        icon={MessageSquareQuote}
        heading={t('specs.ruleReasons.never.title')}
        sentence={t(hasRules ? 'specs.ruleReasons.never.text' : 'specs.ruleReasons.never.noRules')}
        note={hasRules && !mayCompare && reasons.enabled ? who('specs.ruleReasons.never.who') : undefined}
        {...(main ? { main } : { children: null })}
        {...(hasRules && mayCompare ? { others } : {})}
      />
    </div>
  )
}

export function CompareState(props: Props) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { reasons, projectId, busy, onStart, onStop } = props
  const isUnpriced = useWithoutPrice(projectId)
  const { check, rules, allowed } = reasons
  if (check === null) return <Never {...props} />
  const words = stateWords(reasons, locale)
  // everything is compared: the page is about the reasons, and not about how they came to be
  if (words === null && check.notRead.length === 0) return null
  const atWork = isAtWork(check)
  return (
    <section className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2.5 p-4`} aria-label={t('specs.ruleReasons.state.label')} data-reasons-state={check.state}>
      <div role="status" className="flex min-w-0 flex-col gap-1.5">
        {words && <p className="text-label font-medium wrap-anywhere">{t(words.key, words.values)}</p>}
        {check.state === 'paused' && check.error !== null && <JobTrouble projectId={projectId} errorCode={check.error} at={check.startedAt} />}
        {check.notRead.length > 0 && <p className="text-label-sm wrap-anywhere" data-reasons-not-read={check.notRead.length}>{t('specs.ruleReasons.state.notRead', { count: check.notRead.length, names: check.notRead.map((r) => r.repository).join(', ') })}</p>}
      </div>
      {atWork && <progress className="reasons-progress" aria-label={t('specs.ruleReasons.state.label')} max={Math.max(check.lines?.all ?? rules.all, 1)} {...(check.lines ? { value: check.lines.done } : check.state === 'running' ? { value: rules.all - rules.waiting } : {})} />}
      {words && (
        <p className="text-label-sm text-muted-foreground" data-reasons-spent={check.spentUsd}>
          {isUnpriced ? null : <>{t('specs.ruleReasons.state.spent', { spent: usd(check.spentUsd), budget: usd(check.budgetUsd) })} </>}
          {check.startedBy?.name ? t('specs.ruleReasons.state.startedBy', { name: check.startedBy.name, date: formatDate(check.startedAt, { locale }) }) : t('specs.ruleReasons.state.startedOn', { date: formatDate(check.startedAt, { locale }) })}
        </p>
      )}
      <div className="flex min-w-0 flex-wrap gap-2 empty:hidden">
        {!atWork && words && allowed.includes('compare') && <PrimaryButton disabled={busy} onClick={onStart} data-reasons-continue="">{t('specs.ruleReasons.compare.rest')}</PrimaryButton>}
        {allowed.includes('stop') && <SecondaryButton disabled={busy} onClick={onStop} data-reasons-stop="">{t('specs.ruleReasons.stop')}</SecondaryButton>}
      </div>
    </section>
  )
}
