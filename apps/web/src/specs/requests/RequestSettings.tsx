/**
 * Requests, a tab of a project's settings (SGN-5): whether other projects may send requests here, and who hears of them
 * and may answer them beside the project's Owners and Admins. Everyone who can see the project reads them;
 * `project.manage` changes them.
 */
import { useCallback, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectRequestSettings, SpecProjectDetail, UpdateProjectRequestSettingsBody } from '@nexgile/platform-client'
import { Notice, PrimaryButton } from '../../pages/page-parts'
import { saveSettings } from '../../settings/merge-settings'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION, ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { BothChanged } from '../components/SavedMeanwhile'
import { useLiveForm } from '../edit-version'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { useChangedSettings } from '../hooks/use-changed-settings'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useUnsavedSettings } from '../hooks/useUnsaved'
import { projectRequestsPath } from '../paths'
import { projectAllows } from '../permissions'
import type { OwnerChoice } from '../urgent/model'
import { FIELD, Labelled } from '../urgent/parts'
import { useOwners } from '../urgent/useOwners'
import { requestProblem, viewSearch, type RequestProblem } from './model'

type Rules = Omit<UpdateProjectRequestSettingsBody, 'expected'>
const rulesOf = (s: ProjectRequestSettings): Rules => ({ allowed: s.allowed, personId: s.person?.userId ?? null })
const valuesOf = (s: ProjectRequestSettings) => ({ allowed: s.allowed, personId: s.person?.userId ?? '' })

/** `alone`: in a personal space nobody else is there who could hear of a request. */
export function RequestSettingsForm({ alone = false, settings, people, mayChange, onSave }: { alone?: boolean; settings: ProjectRequestSettings; people: readonly OwnerChoice[]; mayChange: boolean; onSave(rules: Rules, before: Rules): Promise<ProjectRequestSettings> }) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const id = useId()
  // what somebody else saves comes into the fields that this person left as they were
  const { values: { allowed, personId }, setValues, set, theirs } = useLiveForm(settings, valuesOf)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [problem, setProblem] = useState<RequestProblem | null>(null)
  const running = useRef(false)
  const dirty = allowed !== settings.allowed || personId !== (settings.person?.userId ?? '')
  // the person may not be read yet, or may have lost their right to edit since
  useUnsavedSettings(mayChange && dirty && !busy)
  const known = personId === '' || people.some(p => p.userId === personId)

  async function save() {
    if (running.current || !dirty) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      // also what somebody else saved meanwhile
      setValues(valuesOf(await onSave({ allowed, personId: personId || null }, rulesOf(settings))))
      setSaved(true)
    } catch (error) {
      setProblem(requestProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <form
      noValidate
      className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-4`}
      onSubmit={event => {
        event.preventDefault()
        void save()
      }}
      data-request-settings={mayChange ? 'edit' : 'read'}
    >
      <div className="flex flex-col gap-1">
        <label className="flex w-fit pointer-coarse:min-h-11 items-start gap-2 text-label-sm font-medium">
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0"
            checked={allowed}
            disabled={!mayChange || busy}
            aria-describedby={`${id}-allowed-hint`}
            onChange={event => {
              setSaved(false)
              set({ allowed: event.target.checked })
            }}
            data-request-setting="allowed"
          />
          {t('specs.projectRequests.settings.allowed')}
        </label>
        <p id={`${id}-allowed-hint`} className="text-label-sm text-foreground/70">{t('specs.projectRequests.settings.allowedHint')}</p>
      </div>
      {!alone && <Labelled id={`${id}-person`} label={t('specs.projectRequests.settings.person')} hint={t('specs.projectRequests.settings.personHint')}>
        <select
          id={`${id}-person`}
          className={`${FIELD} max-w-80`}
          value={personId}
          disabled={!mayChange || busy}
          aria-describedby={`${id}-person-hint`}
          onChange={event => {
            setSaved(false)
            set({ personId: event.target.value })
          }}
          data-request-setting="person"
        >
          <option value="">{t('specs.projectRequests.settings.owners')}</option>
          {!known && <option value={personId}>{settings.person?.displayName ?? t('specs.members.unnamed')}</option>}
          {people.map(p => <option key={p.userId} value={p.userId}>{p.name}</option>)}
        </select>
      </Labelled>}
      <BothChanged fields={[theirs.personId !== undefined && [t('specs.projectRequests.settings.person'), settings.person ? (settings.person.displayName ?? t('specs.members.unnamed')) : t('specs.projectRequests.settings.owners')]]} />
      {mayChange ? <div><PrimaryButton type="submit" disabled={busy || !dirty} aria-disabled={busy || !dirty} data-request-settings-save="">{busy ? t('specs.projectRequests.saving') : t('specs.projectRequests.edit.save')}</PrimaryButton></div> : <p className="text-label-sm text-foreground/70" data-request-settings-read-only="">{who('specs.projectRequests.settings.readOnly')}</p>}
      <SpecsProblemNotice problem={problem} />
      <div aria-live="polite">{saved && !dirty && <Notice tone="info">{t('specs.projectRequests.settings.saved')}</Notice>}</div>
    </form>
  )
}

export function RequestSettings({ org, project, client, onNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed(): void }) {
  const { t } = useTranslation()
  const read = useCallback(async () => (await client.call('specs.projectRequests.list', { params: { orgId: org.orgId, projectId: project.id }, query: { side: 'received', limit: 1 } })).settings, [client, org.orgId, project.id])
  const { state, reload } = useQuietRead<ProjectRequestSettings>(read, org.orgId, null)
  useChangedSettings(org.orgId, project.id, ['specs.project_request.settings_changed'], () => void reload(true))
  const people = useOwners(client, org.orgId, project, null)
  return (
    <div className="flex flex-col gap-5">
      <ProjectSettingsHeading title={t('specs.project.settings.requests')} description={t('specs.projectRequests.settings.intro')}>
        <ShellLink href={projectRequestsPath(org.slug, project.key, viewSearch({ side: 'received', show: 'open' }))} className="w-fit text-label-sm underline underline-offset-2">{t('specs.projectRequests.side.received')}</ShellLink>
      </ProjectSettingsHeading>
      {state.status === 'loading' && <SkeletonRows rows={2} label={t('specs.projectRequests.list.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={requestProblem(state.error)} onRetry={() => void reload(false)} />}
      {state.status === 'ready' && (
        <RequestSettingsForm
          alone={org.personal}
          settings={state.value}
          people={people}
          mayChange={projectAllows(project, 'project.manage')}
          onSave={async (rules, before) => {
            let now: ProjectRequestSettings
            try {
              now = await saveSettings(rules, before, (next, expected) => client.call('specs.projectRequests.settings', { params: { orgId: org.orgId, projectId: project.id }, body: { ...next, expected } }))
            } catch (error) {
              if (requestProblem(error).notAllowed) onNotAllowed()
              throw error
            }
            await reload(true)
            return now
          }}
        />
      )}
    </div>
  )
}
