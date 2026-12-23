/**
 * Programmes, a tab of a project's settings (SGN-4): the programmes the project is in, for its Owners and Admins. They
 * decide for each one whether it may read the project's numbers, say which release of the project belongs to each of its
 * planned releases (`ReleaseChoices.tsx`), and can take the project out. Being in a programme gives nobody a right on the
 * project.
 */
import { useCallback, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectProgramme, ProjectProgrammes, SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate } from '../../settings/format'
import { DangerButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION, ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { programmePath } from '../paths'
import { PROJECT_NAME_MAX } from '../project-form'
import type { SpecsProblem } from '../specs-errors'
import { programmeProblem } from './model'
import { ReleaseChoices, useReleaseChoices } from './ReleaseChoices'

export function ProgrammeSetting({ programme: p, orgSlug, busy, problem, onPublish, onLeave, children }: { programme: ProjectProgramme; orgSlug: string; busy: boolean; problem: SpecsProblem | null; onPublish(publishes: boolean): void; onLeave(): void; children?: ReactNode }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const name = <span {...nameProps(p.name, PROJECT_NAME_MAX)} />
  const date = formatDate(p.addedAt, i18n.language || 'en') ?? ''
  return (
    <li className={`${PROJECT_SETTINGS_SECTION} flex min-w-0 flex-col gap-3`} data-project-programme={p.id}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="min-w-0 text-label font-semibold wrap-anywhere">{p.key ? <ShellLink href={programmePath(orgSlug, p.key)} className="underline underline-offset-2">{name}</ShellLink> : name}</h3>
          <p className="text-label-sm text-foreground/70 wrap-anywhere">{p.addedByName ? t('specs.programmes.settings.addedBy', { name: p.addedByName, date }) : t('specs.programmes.settings.added', { date })}</p>
        </div>
        <DangerButton className="min-h-9" disabled={busy} onClick={onLeave} aria-label={t('specs.programmes.settings.leaveOf', { name: p.name })} data-programme-leave="">{t('specs.programmes.settings.leave')}</DangerButton>
      </div>
      <div className="flex flex-col gap-1">
        <label className="flex w-fit items-start gap-2 text-label-sm font-medium">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={p.publishes} aria-disabled={busy || undefined} aria-describedby={`${id}-hint`} onChange={event => onPublish(event.target.checked)} data-programme-publish={p.publishes} />
          {t('specs.programmes.settings.publish')}
        </label>
        <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t('specs.programmes.settings.publishHint')}</p>
      </div>
      <SpecsProblemNotice problem={problem} />
      {children}
    </li>
  )
}

export function ProgrammesSettings({ org, project, client, onNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed(): void }) {
  const { t } = useTranslation()
  const params = { orgId: org.orgId, projectId: project.id }
  const read = useCallback(() => client.call('specs.programmes.ofProject', { params: { orgId: org.orgId, projectId: project.id } }), [client, org.orgId, project.id])
  const { state, reload } = useQuietRead<ProjectProgrammes>(read, org.orgId, project.id)
  const choices = useReleaseChoices(client, org.orgId, project.id)
  /** What was asked for and is on its way: the box shows it at once, and goes back when it is refused. */
  const [busy, setBusy] = useState<Pick<ProjectProgramme, 'id' | 'publishes'> | null>(null)
  const [problem, setProblem] = useState<{ id: string; problem: SpecsProblem } | null>(null)
  const [said, setSaid] = useState('')
  const [leaving, setLeaving] = useState<ProjectProgramme | null>(null)
  const running = useRef(false)

  async function publish(p: ProjectProgramme, publishes: boolean) {
    if (running.current) return
    running.current = true
    setBusy({ id: p.id, publishes })
    setProblem(null)
    setSaid('')
    try {
      await client.call('specs.programmes.publish', { params: { ...params, programmeId: p.id }, body: { publishes } })
      await reload(true)
      setSaid(t(publishes ? 'specs.programmes.settings.published' : 'specs.programmes.settings.stopped', { name: p.name }))
    } catch (error) {
      const found = programmeProblem(error)
      if (found.notAllowed) onNotAllowed()
      // the programme was archived, or the project taken out, meanwhile
      else if (found.gone) await reload(true)
      setProblem({ id: p.id, problem: found })
    } finally {
      running.current = false
      setBusy(null)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <ProjectSettingsHeading title={t('specs.programmes.title')} description={t('specs.programmes.settings.intro')} />
      {state.status === 'loading' && <SkeletonRows rows={2} label={t('specs.programmes.settings.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={programmeProblem(state.error)} onRetry={() => void reload(false)} />}
      {state.status === 'ready' && state.value.items.length === 0 && <p className="text-label-sm text-foreground/70" data-programmes-none="">{t('specs.programmes.settings.none')}</p>}
      {state.status === 'ready' && state.value.items.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-4">
          {state.value.items.map(p => (
            <ProgrammeSetting key={p.id} programme={busy?.id === p.id ? { ...p, publishes: busy.publishes } : p} orgSlug={org.slug} busy={busy !== null} problem={problem?.id === p.id ? problem.problem : null} onPublish={publishes => void publish(p, publishes)} onLeave={() => setLeaving(p)}>
              <ReleaseChoices programmeId={p.id} org={org} projectId={project.id} projectKey={project.key} client={client} choices={choices} onNotAllowed={onNotAllowed} />
            </ProgrammeSetting>
          ))}
        </ul>
      )}
      <p aria-live="polite" className="text-label-sm empty:sr-only" data-programme-said="">{said}</p>
      {leaving && (
        <ConfirmDialog
          name="programme-leave"
          danger
          title={t('specs.programmes.settings.leaveTitle', { name: leaving.name })}
          description={<p>{t('specs.programmes.remove.description')}</p>}
          confirmLabel={t('specs.programmes.settings.leave')}
          busyLabel={t('specs.programmes.remove.busy')}
          describe={programmeProblem}
          onClose={() => setLeaving(null)}
          onConfirm={async () => {
            try {
              await client.call('specs.programmes.leave', { params: { ...params, programmeId: leaving.id } })
            } catch (error) {
              if (!programmeProblem(error).gone) throw error
            }
            setLeaving(null)
            await reload(true)
          }}
        />
      )}
    </div>
  )
}
