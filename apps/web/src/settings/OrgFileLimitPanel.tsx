/**
 * SHW-8: the largest file that somebody may put into a workspace from their computer, a section of `/o/<slug>/settings/workspaces`
 * (docs/cloud/files-in-the-browser.md, "Large files"). Every member reads it (`orgs.fileLimit.get`); owners and admins choose a smaller
 * one than the platform's (`orgs.fileLimit.set`, audited as `org.file_limit_changed`). When somebody else changed it meanwhile, nothing
 * is saved and the page shows what holds now.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileUp } from 'lucide-react'
import type { OrgFileLimit } from '@nexgile/platform-client'
import { Choice } from '../cloud/agents/WorkspaceSettingsDialog'
import { Notice, PrimaryButton } from '../pages/page-parts'
import { reasonOf } from '../shell/errors'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { LoadFailed } from './components/LoadFailed'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsCard } from './components/SettingsCard'
import { SettingsLoading } from './components/SettingsLoading'
import { reportSettingsProblem } from './settings-crash'
import { settingsProblem, type SettingsProblem } from './settings-errors'
import { memoryWords, withStored } from './OrgContainersPanel'

/** In MB. The largest one that the platform allows stands beside them as "no limit of our own". */
const CHOICES = [10, 25, 50, 100, 250, 500, 750]
/** The value of the choice without a limit of one's own. */
const NONE = 0

export interface OrgFileLimitViewProps {
  stored: OrgFileLimit
  canEdit: boolean
  busy: boolean
  isSaved: boolean
  problem: SettingsProblem | null
  onSave(mb: number | null): void
}

export function OrgFileLimitView({ stored, canEdit, busy, isSaved, problem, onSave }: OrgFileLimitViewProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [mb, setMb] = useState(stored.mb ?? NONE)
  const most = memoryWords(stored.mostMb, locale)
  const smaller = CHOICES.filter((choice) => choice < stored.mostMb)
  const options = [{ value: NONE, label: t('web.settings.workspaces.fileLimit.none', { limit: most }) }, ...(stored.mb === null ? smaller : withStored(smaller, stored.mb)).map((value) => ({ value, label: memoryWords(value, locale) }))]
  const isChanged = mb !== (stored.mb ?? NONE)
  return (
    <div className="flex flex-col gap-4" data-org-file-limit={stored.mb ?? 'none'}>
      <p className="text-label-sm leading-relaxed text-secondary">{t('web.settings.workspaces.fileLimit.help')}</p>
      {canEdit ? (
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (!busy && isChanged) onSave(mb === NONE ? null : mb)
          }}
        >
          <fieldset disabled={busy} className="grid min-w-0 gap-4 @lg:grid-cols-2">
            <legend className="sr-only">{t('web.settings.workspaces.fileLimit.title')}</legend>
            <Choice<number> id={`${id}-limit`} label={t('web.settings.workspaces.fileLimit.label')} hint={t('web.settings.workspaces.fileLimit.hint')} value={mb} options={options} onChange={setMb} />
          </fieldset>
          <div>
            <PrimaryButton type="submit" disabled={busy || !isChanged} data-org-file-limit-save="">{t(busy ? 'web.settings.ai.saving' : 'web.settings.workspaces.fileLimit.save')}</PrimaryButton>
          </div>
        </form>
      ) : (
        <p className="text-label-sm" data-org-file-limit-read-only="">{t('web.settings.workspaces.fileLimit.readOnly', { limit: stored.mb === null ? most : memoryWords(Math.min(stored.mb, stored.mostMb), locale) })}</p>
      )}
      {isSaved && <Notice tone="info">{t('web.settings.workspaces.fileLimit.saved')}</Notice>}
      {problem && <ProblemNotice problem={problem} />}
    </div>
  )
}

export function OrgFileLimitPanel({ canEdit }: { canEdit: boolean }) {
  const { orgId } = useCurrentOrg()
  return <Panel key={orgId} orgId={orgId} canEdit={canEdit} />
}

function Panel({ orgId, canEdit }: { orgId: string; canEdit: boolean }) {
  const { t } = useTranslation()
  const [stored, setStored] = useState<OrgFileLimit | null>(null)
  const [failed, setFailed] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [isSaved, setIsSaved] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const read = useCallback(() => platform.call('orgs.fileLimit.get', { params: { orgId } }), [orgId])
  const load = useCallback(() => {
    setFailed(null)
    read().then(setStored, setFailed)
  }, [read])
  useEffect(load, [load])

  const save = async (mb: number | null) => {
    if (busy || !stored) return
    setBusy(true)
    setIsSaved(false)
    setProblem(null)
    try {
      setStored(await platform.call('orgs.fileLimit.set', { params: { orgId }, body: { mb, was: stored.mb } }))
      setIsSaved(true)
    } catch (error) {
      if (reasonOf(error) === 'changed_elsewhere') {
        setProblem({ key: 'web.settings.workspaces.fileLimit.changedElsewhere' })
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
    <SettingsCard id="settings-workspaces-file-limit" icon={FileUp} title={t('web.settings.workspaces.fileLimit.title')}>
      {failed !== null && <LoadFailed error={failed} onRetry={load} name="file-limit" />}
      {failed === null && !stored && <SettingsLoading />}
      {/* What somebody chose begins again with what is stored */}
      {stored && failed === null && <OrgFileLimitView key={`${stored.mb}`} stored={stored} canEdit={canEdit} busy={busy} isSaved={isSaved} problem={problem} onSave={(mb) => void save(mb)} />}
    </SettingsCard>
  )
}
