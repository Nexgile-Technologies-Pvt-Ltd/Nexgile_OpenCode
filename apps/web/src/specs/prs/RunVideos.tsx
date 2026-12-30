/**
 * CWK-5: "Videos of runs", on the Pull requests tab of a project's settings: for how many days the video of how a change was tried out is
 * kept, and whether its first picture stands in the pull request. Everyone who can see the project reads them; `project.manage` changes them.
 * It has a Save of its own: a number that is typed is not saved half way. Only what was changed is sent, so two people at once keep both
 * changes.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RUN_VIDEO_DAYS, type RunVideoSettings } from '@nexgile/platform-client'
import { Notice, PrimaryButton, TextField } from '../../pages/page-parts'
import { SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION } from '../components/ProjectSettingsParts'
import { BothChanged } from '../components/SavedMeanwhile'
import { useLiveForm } from '../edit-version'
import { useUnsavedSettings } from '../hooks/useUnsaved'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** What the form says: the days as they were typed. */
export interface VideoValues {
  days: string
  picture: boolean
}
const valuesOf = (s: RunVideoSettings): VideoValues => ({ days: String(s.days), picture: s.pictureInPullRequest })

/** What the form changes; null when its number is wrong. */
export function videoChange(values: VideoValues, settings: RunVideoSettings): Partial<RunVideoSettings> | null {
  const text = values.days.trim()
  const days = /^\d{1,3}$/.test(text) ? Number(text) : 0
  if (days < RUN_VIDEO_DAYS.min || days > RUN_VIDEO_DAYS.max) return null
  return { ...(days !== settings.days ? { days } : {}), ...(values.picture !== settings.pictureInPullRequest ? { pictureInPullRequest: values.picture } : {}) }
}

export function RunVideos({ settings, canManage, onSave }: { settings: RunVideoSettings; canManage: boolean; /** The settings as they are then. */ onSave(change: Partial<RunVideoSettings>): Promise<RunVideoSettings> }) {
  const { t } = useTranslation()
  const id = useId()
  // what somebody else saves comes into the fields that this person left as they were
  const { values, setValues, set: put, theirs } = useLiveForm(settings, valuesOf)
  const [isBusy, setIsBusy] = useState(false)
  const [isSaved, setIsSaved] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const isRunning = useRef(false)
  const change = videoChange(values, settings)
  const isChanged = change === null || Object.keys(change).length > 0
  const isBlocked = isBusy || change === null || !isChanged
  useUnsavedSettings(canManage && isChanged && !isBusy)
  const set = (patch: Partial<VideoValues>) => {
    setIsSaved(false)
    put(patch)
  }

  async function save() {
    if (isRunning.current || isBlocked) return
    isRunning.current = true
    setIsBusy(true)
    setProblem(null)
    try {
      setValues(valuesOf(await onSave(change)))
      setIsSaved(true)
    } catch (error) {
      setProblem(specsProblem(error))
    } finally {
      isRunning.current = false
      setIsBusy(false)
    }
  }

  return (
    <section aria-labelledby={`${id}-title`} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-4`} data-run-videos={canManage ? 'edit' : 'read'}>
      <div className="flex flex-col gap-1">
        <h3 id={`${id}-title`} className="text-label font-semibold">{t('specs.prs.videos.title')}</h3>
        <p className="text-label-sm text-foreground/70">{t('specs.prs.videos.intro')}</p>
      </div>
      <form
        noValidate
        className="flex min-w-0 flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <TextField
          id={`${id}-days`}
          type="number"
          inputMode="numeric"
          min={RUN_VIDEO_DAYS.min}
          max={RUN_VIDEO_DAYS.max}
          className="w-28"
          label={t('specs.prs.videos.days')}
          hint={t('specs.prs.videos.daysHint')}
          value={values.days}
          disabled={!canManage || isBusy}
          error={change === null ? t('specs.prs.videos.range', { min: RUN_VIDEO_DAYS.min, max: RUN_VIDEO_DAYS.max }) : null}
          onChange={(event) => set({ days: event.target.value })}
          data-run-video-days=""
        />
        <div className="flex min-w-0 flex-col gap-1">
          <label className="flex w-fit min-w-0 items-start gap-2 text-label-sm font-medium">
            <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={values.picture} disabled={!canManage || isBusy} aria-describedby={`${id}-picture-hint`} onChange={(event) => set({ picture: event.target.checked })} data-run-video-picture="" />
            {t('specs.prs.videos.picture')}
          </label>
          <p id={`${id}-picture-hint`} className="ps-6 text-label-sm text-foreground/70">{t('specs.prs.videos.pictureHint')}</p>
        </div>
        <BothChanged fields={[theirs.days !== undefined && [t('specs.prs.videos.days'), theirs.days]]} />
        {canManage && <div><PrimaryButton type="submit" disabled={isBlocked} aria-disabled={isBlocked} data-run-videos-save="">{t(isBusy ? 'specs.prs.videos.saving' : 'specs.prs.videos.save')}</PrimaryButton></div>}
        <SpecsProblemNotice problem={problem} />
        <div aria-live="polite">{isSaved && !isChanged && <Notice tone="info">{t('specs.prs.videos.saved')}</Notice>}</div>
      </form>
    </section>
  )
}
