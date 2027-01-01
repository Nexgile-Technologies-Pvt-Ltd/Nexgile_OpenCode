/**
 * MCH-5: Docker and system packages in the workspaces, a section of `/o/<slug>/settings/workspaces` while the switch
 * `cloud.containers` is on for the organisation (docs/cloud/docker-in-a-workspace.md). Every member reads it (`orgs.containers.get`);
 * owners and admins turn Docker on and off, which is saved at once, and set the most memory and disk (`orgs.containers.set`, audited
 * as `org.containers_changed`). Where every machine said that it cannot have Docker, it cannot be turned on, and the page says why.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Container } from 'lucide-react'
import type { OrgContainers } from '@nexgile/platform-client'
import { Choice } from '../cloud/agents/WorkspaceSettingsDialog'
import { formatNumber } from '../format'
import { Notice, PrimaryButton } from '../pages/page-parts'
import { reasonOf } from '../shell/errors'
import { useSetFlag } from '../shell/flags'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { LoadFailed } from './components/LoadFailed'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsCard } from './components/SettingsCard'
import { SettingsGuide } from './components/SettingsGuide'
import { SettingsLoading } from './components/SettingsLoading'
import { SettingsSwitch } from './components/SettingsSwitch'
import { reportSettingsProblem } from './settings-crash'
import { settingsProblem, type SettingsProblem } from './settings-errors'
import { formatBytes } from './usage-format'

const MEMORY_MB = [512, 1024, 2048, 3072, 4096, 6144, 8192, 12_288, 16_384]
const DISK_GB = [2, 4, 8, 12, 16, 24, 32, 50, 75, 100, 150, 200]
/** With the value that is stored, which need not be one of ours. */
export const withStored = (choices: readonly number[], stored: number) => (choices.includes(stored) ? [...choices] : [...choices, stored].sort((a, b) => a - b))

export const memoryWords = (mb: number, locale: string) => formatBytes(mb * 1024 ** 2, locale)
export const diskWords = (gb: number, locale: string) => formatBytes(gb * 1024 ** 3, locale)

const SAVED = { on: 'web.settings.workspaces.containers.savedOn', off: 'web.settings.workspaces.containers.savedOff', limits: 'web.settings.workspaces.containers.savedLimits' } as const

export interface OrgContainersViewProps {
  stored: OrgContainers
  canEdit: boolean
  busy: boolean
  /** What was saved last, since the page opened. */
  saved: 'on' | 'off' | 'limits' | null
  problem: SettingsProblem | null
  onSwitch(isOn: boolean): void
  onLimits(memoryMb: number, diskGb: number): void
}

export function OrgContainersView({ stored, canEdit, busy, saved, problem, onSwitch, onLimits }: OrgContainersViewProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [memoryMb, setMemoryMb] = useState(stored.memoryMb)
  const [diskGb, setDiskGb] = useState(stored.diskGb)
  const { places } = stored
  const nowhere = places.works === 0 && places.cannot > 0
  const isChanged = memoryMb !== stored.memoryMb || diskGb !== stored.diskGb
  return (
    <div className="flex flex-col gap-4" data-org-containers={stored.isOn ? 'on' : 'off'}>
      <p id={`${id}-help`} className="text-label-sm leading-relaxed text-secondary">{t('web.settings.workspaces.containers.help')} <SettingsGuide guide="workspace-machines" section="docker-and-system-packages" /></p>
      {canEdit ? (
        <label className="flex cursor-pointer items-center gap-3 border-t border-border pt-4 text-label-sm font-medium">
          <SettingsSwitch
            checked={stored.isOn}
            disabled={busy || (nowhere && !stored.isOn)}
            aria-describedby={places.reason ? `${id}-help ${id}-places` : `${id}-help`}
            onChange={(event) => onSwitch(event.target.checked)}
            data-org-containers-switch=""
          />
          {t('web.settings.workspaces.containers.label')}
        </label>
      ) : (
        <p className="text-label-sm" data-org-containers-read-only="">
          {stored.isOn
            ? t('web.settings.workspaces.containers.onReadOnly', { memory: memoryWords(stored.memoryMb, locale), disk: diskWords(stored.diskGb, locale) })
            : t('web.settings.workspaces.containers.offReadOnly')}
        </p>
      )}
      {places.reason && (
        <p id={`${id}-places`} className="rounded-md bg-sunken px-3 py-2 text-label-sm text-secondary wrap-anywhere" data-org-containers-places={nowhere ? 'nowhere' : 'some'}>
          {nowhere
            ? t(stored.isOn ? 'web.settings.workspaces.containers.nowhere' : 'web.settings.workspaces.containers.notPossible', { reason: places.reason })
            : t('web.settings.workspaces.containers.notEverywhere', { count: places.cannot, number: formatNumber(places.cannot, { locale }), reason: places.reason })}
        </p>
      )}
      {canEdit && stored.isOn && (
        <form
          className="flex flex-col gap-4 border-t border-border pt-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (!busy && isChanged) onLimits(memoryMb, diskGb)
          }}
        >
          <fieldset disabled={busy} className="grid min-w-0 gap-4 @lg:grid-cols-2">
            <legend className="sr-only">{t('web.settings.workspaces.containers.limits')}</legend>
            <Choice<number> id={`${id}-memory`} label={t('web.settings.workspaces.containers.memory')} hint={t('web.settings.workspaces.containers.memoryHint')} value={memoryMb} options={withStored(MEMORY_MB, stored.memoryMb).map((value) => ({ value, label: memoryWords(value, locale) }))} onChange={setMemoryMb} />
            <Choice<number> id={`${id}-disk`} label={t('web.settings.workspaces.containers.disk')} hint={t('web.settings.workspaces.containers.diskHint')} value={diskGb} options={withStored(DISK_GB, stored.diskGb).map((value) => ({ value, label: diskWords(value, locale) }))} onChange={setDiskGb} />
          </fieldset>
          <div>
            <PrimaryButton type="submit" disabled={busy || !isChanged} data-org-containers-save="">{t(busy ? 'web.settings.ai.saving' : 'web.settings.workspaces.containers.save')}</PrimaryButton>
          </div>
        </form>
      )}
      {saved && <Notice tone="info">{t(SAVED[saved])}</Notice>}
      {problem && <ProblemNotice problem={problem} />}
    </div>
  )
}

export function OrgContainersPanel({ canEdit }: { canEdit: boolean }) {
  const { orgId } = useCurrentOrg()
  return useSetFlag('cloud.containers', orgId) ? <Panel key={orgId} orgId={orgId} canEdit={canEdit} /> : null
}

function Panel({ orgId, canEdit }: { orgId: string; canEdit: boolean }) {
  const { t } = useTranslation()
  const [stored, setStored] = useState<OrgContainers | null>(null)
  const [failed, setFailed] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<OrgContainersViewProps['saved']>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const read = useCallback(() => platform.call('orgs.containers.get', { params: { orgId } }), [orgId])
  const load = useCallback(() => {
    setFailed(null)
    read().then(setStored, setFailed)
  }, [read])
  useEffect(load, [load])

  const save = async (change: Partial<Pick<OrgContainers, 'isOn' | 'memoryMb' | 'diskGb'>>) => {
    if (busy || !stored) return
    setBusy(true)
    setSaved(null)
    setProblem(null)
    try {
      const { isOn, memoryMb, diskGb, version } = { ...stored, ...change }
      setStored(await platform.call('orgs.containers.set', { params: { orgId }, body: { isOn, memoryMb, diskGb, version } }))
      setSaved(change.isOn === undefined ? 'limits' : change.isOn ? 'on' : 'off')
    } catch (error) {
      const reason = reasonOf(error)
      if (reason === 'version_conflict' || reason === 'containers_not_possible') {
        // What holds now is shown, and why nothing was saved
        setProblem({ key: reason === 'version_conflict' ? 'web.settings.workspaces.containers.changedElsewhere' : 'web.settings.workspaces.containers.notSaved' })
        await read().then(setStored, setFailed)
      } else {
        const found = settingsProblem(error)
        if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'workspaces')
        setProblem(found)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsCard id="settings-workspaces-containers" icon={Container} title={t('web.settings.workspaces.containers.title')}>
      {failed !== null && <LoadFailed error={failed} onRetry={load} name="containers" />}
      {failed === null && !stored && <SettingsLoading />}
      {/* The limits that somebody chose begin again with what is stored */}
      {stored && failed === null && <OrgContainersView key={stored.version} stored={stored} canEdit={canEdit} busy={busy} saved={saved} problem={problem} onSwitch={(isOn) => void save({ isOn })} onLimits={(memoryMb, diskGb) => void save({ memoryMb, diskGb })} />}
    </SettingsCard>
  )
}
