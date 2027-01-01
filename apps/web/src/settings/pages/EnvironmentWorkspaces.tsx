/**
 * The workspaces that began with a version of an environment (MCH-4), on its page: which version each has, whose it is and whether it runs. A person
 * sees the ones that they have access to, and how many there are besides; whoever manages all workspaces sees all, and opens only their own.
 */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { SquareTerminal } from 'lucide-react'
import type { EnvironmentView, EnvironmentWorkspaces as Answer } from '@nexgile/platform-client'
import { stateKeyOf } from '../../cloud/agents/state-labels'
import { workspacePath } from '../../cloud/agents/agents-model'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { LoadFailed } from '../components/LoadFailed'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsLoading } from '../components/SettingsLoading'
import { usePagedList } from '../components/use-paged-list'
import { useToldApartInOrg } from '../told-apart-in-org'

const PAGE = 10

export function EnvironmentWorkspaces({ environment }: { environment: Pick<EnvironmentView, 'id' | 'workspaces'> }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [snapshot, list] = usePagedList<Answer['items'][number], Answer>(`environment-workspaces:${environment.id}`, cursor =>
    platform.call('environments.workspaces.list', { params: { orgId: org.orgId, environmentId: environment.id }, query: { limit: PAGE, ...(cursor ? { cursor } : {}) } }), { quiet: true, keyOf: w => w.id })
  const named = useToldApartInOrg(org.orgId, snapshot.items)
  // The page reads the environments again now and then: one more or one less, and this list reads too
  const seen = useRef(environment.workspaces)
  useEffect(() => {
    if (seen.current === environment.workspaces) return
    seen.current = environment.workspaces
    void list.refresh()
  }, [environment.workspaces, list])
  const others = snapshot.page?.others ?? 0
  return (
    <SettingsCard id="settings-environment-workspaces" title={t('web.settings.environments.usedBy.title')} icon={SquareTerminal}>
      {snapshot.status === 'loading' && <SettingsLoading />}
      {snapshot.status === 'error' && <LoadFailed error={snapshot.error} onRetry={() => void list.load()} name="environment-workspaces" />}
      {snapshot.items.length > 0 && (
        <ul className="flex flex-col" aria-label={t('web.settings.environments.usedBy.title')}>
          {named.map(w => (
            <li key={w.id} className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-border py-2 text-label-sm" data-environment-workspace={w.id}>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {w.mayOpen
                  ? <ShellLink href={workspacePath(org.slug, w.id)} className="rounded-sm font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><span {...nameProps(w.name)} /></ShellLink>
                  : <span className="font-medium" {...nameProps(w.name)} />}
                {w.owner?.displayName && <span className="block text-caption text-tertiary"><span {...nameProps(w.owner.displayName)} /></span>}
              </span>
              <span className="text-secondary">{t('web.settings.environments.version', { number: w.number })}</span>
              <span className="text-tertiary">{t(stateKeyOf({ state: w.state, desiredState: w.state === 'stopped' ? 'stopped' : 'running' }))}</span>
            </li>
          ))}
        </ul>
      )}
      {snapshot.hasMore && <div><SecondaryButton className="!text-label-sm" disabled={snapshot.loadingMore} onClick={() => void list.loadMore()}>{t('web.settings.table.loadMore')}</SecondaryButton></div>}
      {others > 0 && <p className="text-label-sm text-secondary" data-environment-workspaces-others={others}>{t(snapshot.items.length > 0 ? 'web.settings.environments.usedBy.more' : 'web.settings.environments.usedBy.others', { count: others })}</p>}
    </SettingsCard>
  )
}
