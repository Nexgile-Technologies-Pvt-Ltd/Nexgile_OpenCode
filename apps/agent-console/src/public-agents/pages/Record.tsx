/** Who opened, changed or closed an agent for people without an account, and why. The whole story stands in the record of the area. */
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { momentIn } from '../../ui/time.ts'
import type { OpenedAgent } from '../words.ts'

export function LastChange({ agent: { state, version, changedBy, changedAt, reason } }: { agent: OpenedAgent }) {
  const { t, language } = useTexts()
  const what = state === 'closed' ? 'closed' : version === 1 ? 'opened' : 'changed'
  return (
    <div className="text-label">
      <p>{t(`public.last.${what}`, { who: changedBy.name === null ? t('shell.somebody') : visible(changedBy.name), at: momentIn(language, Date.parse(changedAt)) })}</p>
      {reason !== '' && <p className="wrap-anywhere text-secondary">{t('public.last.why', { reason: visible(reason) })}</p>}
    </div>
  )
}
