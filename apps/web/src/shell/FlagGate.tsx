/**
 * A page that belongs to a feature flag (OPS-16, the route's `flag`): while the flag is off for the
 * person, in the page's organisation when it is under `/o/:orgSlug/…`, the page is not shown and
 * this says the feature is turned off for now (`web.flags.disabled`). The platform refuses the
 * feature's calls anyway; this only avoids a page of dead buttons.
 *
 * A flag that is off by default (`offByDefault`, STU-1's Studio) is asked for first: the page of an area that most people do
 * not have must not flash before the answer says that it is off.
 */
import { lazy, Suspense, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { FlagKey } from '@nexgile/platform-client'
import { useAnyFlagOffByDefault, useFlag } from './flags'
import { LoadingScreen } from './LoadingScreen'
import { useOptionalCurrentOrg } from './OrgRoute'
import { usePageHeadingFocus } from './page-heading'
import { ShellLink } from './ShellLink'

// its links know the pages of the settings, which the first page of the app should not load
const UsesNoAiPage = lazy(() => import('./UsesNoAiPage').then(module => ({ default: module.UsesNoAiPage })))

/** The switches that the organisation turns itself, on the page of its settings that says what each is (RDY-1). */
const NEW_PARTS = 'studio.gaps.'

export function FeatureDisabledPage({ flag }: { flag: FlagKey }) {
  const { t } = useTranslation()
  const org = useOptionalCurrentOrg()
  const usesAi = useFlag('cloud.ai', org?.orgId ?? null)
  // where nobody uses AI, what agents are for is not away for a while. Studio is where agents are built
  const why = org && !usesAi ? { 'studio.enabled': 'web.noAi.studio', 'cloud.ai': 'web.noAi.page' }[flag as string] : undefined
  return why ? <Suspense fallback={<LoadingScreen />}><UsesNoAiPage text={t(why)} /></Suspense> : <DisabledForNow flag={flag} />
}

function DisabledForNow({ flag }: { flag: FlagKey }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const org = useOptionalCurrentOrg()
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-4 py-8 text-center" data-feature-flag={flag}>
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('web.flags.disabled')}</h1>
      {org && flag.startsWith(NEW_PARTS) && (
        <>
          <p className="text-label">{t('web.flags.newPart')}</p>
          <ShellLink href={`/o/${encodeURIComponent(org.slug)}/settings/new-parts`} className="inline-flex items-center text-label pointer-coarse:min-h-11 font-medium text-accent underline underline-offset-2">{t('web.flags.newPartLook')}</ShellLink>
        </>
      )}
    </div>
  )
}

/** `or`: the flag, or flags, of other parts of the page, also off by default. The page shows as soon as one of all of them is on. */
export function FlagGate({ flag, offByDefault = false, or, children }: { flag: FlagKey; offByDefault?: boolean; or?: FlagKey | readonly FlagKey[] | undefined; children: ReactNode }) {
  return offByDefault ? <OffByDefaultGate flag={flag} or={or}>{children}</OffByDefaultGate> : <OnByDefaultGate flag={flag}>{children}</OnByDefaultGate>
}

function OffByDefaultGate({ flag, or, children }: { flag: FlagKey; or: FlagKey | readonly FlagKey[] | undefined; children: ReactNode }) {
  const org = useOptionalCurrentOrg()
  const state = useAnyFlagOffByDefault([flag, ...(or === undefined ? [] : typeof or === 'string' ? [or] : or)], org?.orgId ?? null)
  if (state === 'wait') return <LoadingScreen />
  return state === 'on' ? <>{children}</> : <FeatureDisabledPage flag={flag} />
}

function OnByDefaultGate({ flag, children }: { flag: FlagKey; children: ReactNode }) {
  const org = useOptionalCurrentOrg()
  const on = useFlag(flag, org?.orgId ?? null)
  return on ? <>{children}</> : <FeatureDisabledPage flag={flag} />
}
