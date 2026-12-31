/** CLI-10: where a page says which of its settings are kept in code. Without the settings API (`cloud.settings_api`) nothing is asked and nothing shows. */
import { Suspense } from 'react'
import type { SettingsKind } from '@nexgile/platform-client'
import { lazyCode } from '@nexgile/ui/lazy-part'
import { useSetFlag } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { SETTINGS_API_FLAG } from './model'

const NOTHING = { default: () => null }
// a page of settings stands without it
const KeptCard = lazyCode<typeof import('./KeptCard').default>(() => import('./KeptCard').catch(() => NOTHING))

/** `page`: the page as the settings API names it (`settingsApi.kinds`); `kinds`: only these of its settings. */
export function KeptInCode({ page, kinds }: { page: string; kinds?: readonly SettingsKind[] }) {
  const org = useOptionalCurrentOrg()
  const isOn = useSetFlag(SETTINGS_API_FLAG, org?.orgId ?? null)
  return org && !org.handedStep && isOn ? <Suspense fallback={null}><KeptCard key={`${org.orgId}/${page}`} page={page} {...(kinds && { kinds })} /></Suspense> : null
}
