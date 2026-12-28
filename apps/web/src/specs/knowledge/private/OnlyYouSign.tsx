/** KNW-3: the sign on what nobody else sees, where it stands among what everybody finds. */
import { useTranslation } from 'react-i18next'
import { Lock } from 'lucide-react'

export function OnlyYouSign() {
  const { t } = useTranslation()
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border px-2 py-0.5 text-label-sm" data-only-you="">
      <Lock aria-hidden="true" className="size-3" />
      {t('specs.knowledge.private.name')}
    </span>
  )
}
