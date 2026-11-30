/**
 * A page that belongs to a feature flag (OPS-16, the route's `flag`): while the flag is off for the
 * person, in the page's organisation when it is under `/o/:orgSlug/…`, the page is not shown and
 * this says the feature is turned off for now (`web.flags.disabled`). The platform refuses the
 * feature's calls anyway; this only avoids a page of dead buttons.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { FlagKey } from '@nexgile/platform-client'
import { useFlag } from './flags'
import { useOptionalCurrentOrg } from './OrgRoute'
import { usePageHeadingFocus } from './page-heading'

export function FeatureDisabledPage({ flag }: { flag: FlagKey }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center" data-feature-flag={flag}>
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.flags.disabled')}</h1>
    </div>
  )
}

export function FlagGate({ flag, children }: { flag: FlagKey; children: ReactNode }) {
  const org = useOptionalCurrentOrg()
  const on = useFlag(flag, org?.orgId ?? null)
  return on ? <>{children}</> : <FeatureDisabledPage flag={flag} />
}
