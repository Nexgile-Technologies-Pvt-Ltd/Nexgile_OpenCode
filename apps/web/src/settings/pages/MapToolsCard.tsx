/**
 * **The company map in other AI tools** on Settings, API tokens (USE-8, `docs/cloud/company-map-from-other-tools.md`): one switch for the whole organisation. Shown while `cloud.company_map`
 * is on, to owners and admins, as the page itself. What a tool may do is what its person allowed it, on the page where they signed in.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Waypoints } from 'lucide-react'
import { guidePath } from '../../guides/guides'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsTableSkeleton } from '../components/SettingsLoading'
import { SettingsSwitch } from '../components/SettingsSwitch'
import { useLoaded } from '../components/use-loaded'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { settingsProblem, type SettingsProblem } from '../settings-errors'

const REFRESH_MS = 20_000

export function MapToolsRow({ isOpen, busy, onPress }: { isOpen: boolean; busy: boolean; onPress(isOpen: boolean): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 items-start justify-between gap-4" data-map-tools={isOpen ? 'open' : 'closed'}>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={`${id}-name`} className="text-label font-semibold">{t('web.settings.apiTokens.map.switch')}</h3>
        <p id={`${id}-hint`} className="max-w-prose text-label-sm text-secondary">
          {t('web.settings.apiTokens.map.intro')}{' '}
          <a href={guidePath('company-map-tools')} target="_blank" rel="noreferrer noopener" aria-label={t('web.settings.apiTokens.map.guideOf')} className="font-medium whitespace-nowrap text-accent underline underline-offset-4">{t('web.settings.apiTokens.map.guide')}</a>
        </p>
      </div>
      <SettingsSwitch checked={isOpen} aria-disabled={busy} aria-labelledby={`${id}-name`} aria-describedby={`${id}-hint`} onChange={event => onPress(event.target.checked)} data-map-tools-switch="" />
    </div>
  )
}

export function MapToolsCard() {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [told, setTold] = useState('')
  const running = useRef(false)
  const { state, reload, refresh, set } = useLoaded(`map-tools:${orgId}`, async () => (await platform.call('companyMap.list', { params: { orgId }, query: { limit: 1 } })).settings.otherTools)
  // what was read while a press was on its way is older than its answer
  usePeriodicRefresh(() => { if (!running.current) void refresh() }, REFRESH_MS)

  async function press(isOpen: boolean) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    setTold('')
    try {
      const { otherTools } = await platform.call('companyMap.settings', { params: { orgId }, body: { otherTools: isOpen } })
      set(otherTools)
      setTold(t(otherTools ? 'web.settings.apiTokens.map.opened' : 'web.settings.apiTokens.map.closed'))
    } catch (error) {
      setProblem(settingsProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <SettingsCard id={`${id}-title`} icon={Waypoints} title={t('web.settings.apiTokens.map.title')}>
      {problem && <ProblemNotice problem={problem} inline />}
      {state.status === 'loading' && <SettingsTableSkeleton />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} />}
      {state.status === 'ready' && <MapToolsRow isOpen={state.data} busy={busy} onPress={isOpen => void press(isOpen)} />}
      <p role="status" data-press-result="" className={told ? 'text-label-sm text-secondary' : 'sr-only'} data-map-tools-told="">{told}</p>
    </SettingsCard>
  )
}
