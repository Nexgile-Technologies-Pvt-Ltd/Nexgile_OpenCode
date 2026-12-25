/**
 * A page that belongs to a feature flag (OPS-16, the route's `flag`): while the flag is off for the
 * person, in the page's organisation when it is under `/o/:orgSlug/…`, the page is not shown and
 * this says the feature is turned off for now (`web.flags.disabled`). The platform refuses the
 * feature's calls anyway; this only avoids a page of dead buttons.
 *
 * A flag that is off by default (`offByDefault`, STU-1's Studio) is asked for first: the page of an area that most people do
 * not have must not flash before the answer says that it is off.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { FlagKey } from '@nexgile/platform-client'
import { useFlag, useFlagOffByDefault } from './flags'
import { LoadingScreen } from './LoadingScreen'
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

export function FlagGate({ flag, offByDefault = false, children }: { flag: FlagKey; offByDefault?: boolean; children: ReactNode }) {
  return offByDefault ? <OffByDefaultGate flag={flag}>{children}</OffByDefaultGate> : <OnByDefaultGate flag={flag}>{children}</OnByDefaultGate>
}

function OffByDefaultGate({ flag, children }: { flag: FlagKey; children: ReactNode }) {
  const org = useOptionalCurrentOrg()
  const state = useFlagOffByDefault(flag, org?.orgId ?? null)
  if (state === 'wait') return <LoadingScreen />
  return state === 'on' ? <>{children}</> : <FeatureDisabledPage flag={flag} />
}

function OnByDefaultGate({ flag, children }: { flag: FlagKey; children: ReactNode }) {
  const org = useOptionalCurrentOrg()
  const on = useFlag(flag, org?.orgId ?? null)
  return on ? <>{children}</> : <FeatureDisabledPage flag={flag} />
}
