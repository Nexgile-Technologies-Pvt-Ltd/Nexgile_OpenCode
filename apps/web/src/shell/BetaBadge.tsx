/**
 * The "Beta" badge in the shell's header, after the product name (OPS-10 step 9), while the beta allow-list is on for
 * the signed-in person (beta.ts). Its visible text (`web.beta.badge`) is what screen readers read; it is plain text, not
 * a control. `data-beta-badge` lets the end-to-end suite find it.
 */
import { useTranslation } from 'react-i18next'
import { useBetaAllowlist } from './beta'

export function BetaBadge() {
  const { t } = useTranslation()
  if (!useBetaAllowlist()) return null
  return (
    <span data-beta-badge="" className="shell-beta rounded-full border border-border px-2 py-0.5 text-[0.6875rem] font-medium leading-4 text-foreground">
      {t('web.beta.badge')}
    </span>
  )
}
