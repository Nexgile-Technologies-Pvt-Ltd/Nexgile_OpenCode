/** What the web host adds to a workspace's own settings for sets of rules (CTL-6, docs/cloud/rule-sets.md), behind `cloud.rule_sets`. Its code loads when the page is opened. */
import { lazy, Suspense } from 'react'
import { useTranslation } from 'react-i18next'
import { i18n } from '@nexgile/shared/i18n'
import type { HostRules } from '@/host/types'
import { withSettingsStrings } from '../app-strings'
import { useSetFlag } from '../shell/flags'
import type { WorkspaceRulesProps } from './WorkspaceRules'

const WorkspaceRules = lazy(withSettingsStrings(i18n, () => import('./WorkspaceRules')))

export function hostRules(place: WorkspaceRulesProps): HostRules {
  return {
    useIsOffered: () => useSetFlag('cloud.rule_sets', place.orgId),
    List: function RulesHere() {
      const { t } = useTranslation()
      return <Suspense fallback={<p role="status" className="text-label-sm text-secondary">{t('web.shell.loading')}</p>}><WorkspaceRules {...place} /></Suspense>
    },
  }
}
