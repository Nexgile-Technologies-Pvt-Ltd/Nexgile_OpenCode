/** CLI-10: where a page says which of its settings are kept in code. Without the settings API (`cloud.settings_api`) nothing is asked and nothing shows. */
import { Suspense } from 'react'
import type { SettingsKind } from '@nexgile/platform-client'
import { i18n } from '@nexgile/shared/i18n'
import { lazyCode } from '@nexgile/ui/lazy-part'
import { withSettingsStrings } from '../../app-strings'
import { useSetFlag } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { SETTINGS_API_FLAG } from './model'

const NOTHING = { default: () => null }
// with its words, for it also stands on pages of Cowork and Specs
const loadCard = withSettingsStrings(i18n, () => import('./KeptCard'))
// a page of settings stands without it
const KeptCard = lazyCode<typeof import('./KeptCard').default>(() => loadCard().catch(() => NOTHING))

/** Not to somebody who does one step of the set-up for another person: that step is all they see of the organisation. */
export const saysIt = (org: { handedStep?: unknown } | null, isOn: boolean): boolean => org !== null && !org.handedStep && isOn

/** `page`: the page as the settings API names it (`settingsApi.kinds`); `kinds`: only these of its settings. */
export function KeptInCode({ page, kinds }: { page: string; kinds?: readonly SettingsKind[] }) {
  const org = useOptionalCurrentOrg()
  const isOn = useSetFlag(SETTINGS_API_FLAG, org?.orgId ?? null)
  return org && saysIt(org, isOn) ? <Suspense fallback={null}><KeptCard key={`${org.orgId}/${page}`} page={page} {...(kinds && { kinds })} /></Suspense> : null
}
