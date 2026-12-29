/** What stands in the place of a feature's rules that could not be read. A form of every page shows it, so it needs none of the Rules tab. */
import { useTranslation } from 'react-i18next'
import { SecondaryButton } from '../../pages/page-parts'
import { codeOf } from '../../shell/errors'
import { specsProblem } from '../specs-errors'

/** The sentence of a failed read or change; the kill switch has its own. */
export function rulesProblemKey(error: unknown): string {
  return codeOf(error) === 'feature_disabled' ? 'specs.rules.turnedOff' : specsProblem(error).key
}

export function RulesError({ error, onRetry }: { error: unknown; onRetry(): void }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col items-start gap-2 text-label-sm" role="alert" data-rules-error="">
      <p>{t(rulesProblemKey(error))}</p>
      {codeOf(error) !== 'feature_disabled' && <SecondaryButton onClick={onRetry}>{t('specs.rules.retry')}</SecondaryButton>}
    </div>
  )
}
