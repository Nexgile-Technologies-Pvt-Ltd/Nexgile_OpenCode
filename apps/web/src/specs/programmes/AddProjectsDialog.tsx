/**
 * Takes projects into a programme (SGN-4): those the person can open, each with a box to tick. They go in one after the
 * other; when one is refused, those before it are in, and the dialog says why and keeps the rest ticked.
 */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Programme, SpecProjectListItem } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { SpecsProblemNotice } from '../components/parts'
import { useSpecsProjects, type SpecsClient } from '../hooks/useSpecsProject'
import type { ListSnapshot } from '../list-store'
import type { SpecsProblem } from '../specs-errors'
import { FIELD } from '../urgent/parts'
import { FILTER_FROM, programmeProblem, projectsToAdd } from './model'

export interface ProjectChoiceProps {
  programme: Programme
  projects: Pick<ListSnapshot<SpecProjectListItem>, 'status' | 'items'>
  chosen: ReadonlySet<string>
  filter: string
  busy: boolean
  onFilter(filter: string): void
  onChoose(projectId: string, on: boolean): void
}

export function ProjectChoice({ programme, projects, chosen, filter, busy, onFilter, onChoose }: ProjectChoiceProps) {
  const { t } = useTranslation()
  const all = projectsToAdd(projects.items, programme.projects, '')
  const shown = projectsToAdd(projects.items, programme.projects, filter)
  const none = projects.status === 'loading' ? 'specs.project.loading' : projects.status === 'error' ? 'specs.programmes.add.failed' : all.length === 0 ? 'specs.programmes.add.none' : 'specs.programmes.add.noMatch'
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {all.length > FILTER_FROM && <input type="search" value={filter} disabled={busy} maxLength={120} onChange={event => onFilter(event.target.value)} aria-label={t('specs.programmes.add.filter')} placeholder={t('specs.programmes.add.filter')} className={FIELD} data-programme-filter="" />}
      <div role="group" aria-label={t('specs.programmes.add.label')} tabIndex={0} className="flex max-h-72 min-w-0 flex-col gap-1.5 overflow-y-auto rounded-md border border-border p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-programme-choice={shown.length}>
        {shown.map(p => (
          <label key={p.id} className="flex items-start gap-2 text-label-sm">
            <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={chosen.has(p.id)} disabled={busy} onChange={event => onChoose(p.id, event.target.checked)} data-programme-choose={p.key} />
            <span className="min-w-0 wrap-anywhere"><span dir="auto">{p.name}</span> <span className="font-mono text-foreground/70">{p.key}</span></span>
          </label>
        ))}
        {shown.length === 0 && <p role="status" className="text-label-sm text-foreground/70">{t(none)}</p>}
      </div>
      <p aria-live="polite" className="text-label-sm text-foreground/70">{t('specs.programmes.add.chosen', { count: chosen.size })}</p>
    </div>
  )
}

export function AddProjectsDialog({ org, programme, client, onChanged, onClose }: { org: CurrentOrg; programme: Programme; client: SpecsClient; onChanged(programme: Programme): void; onClose(): void }) {
  const { t } = useTranslation()
  const { snapshot } = useSpecsProjects(org.orgId, client)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [filter, setFilter] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)

  const choose = (projectId: string, on: boolean) => {
    setProblem(null)
    setChosen(prev => {
      const next = new Set(prev)
      if (on) next.add(projectId)
      else next.delete(projectId)
      return next
    })
  }

  async function add() {
    if (running.current || chosen.size === 0) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      for (const projectId of chosen) {
        onChanged(await client.call('specs.programmes.addProject', { params: { orgId: org.orgId, programmeId: programme.id }, body: { projectId } }))
        setChosen(prev => new Set([...prev].filter(id => id !== projectId)))
      }
      onClose()
    } catch (error) {
      setProblem(programmeProblem(error))
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="programme-add"
      title={t('specs.programmes.add.title')}
      description={t('specs.programmes.add.description')}
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={() => void add()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || chosen.size === 0} aria-disabled={busy || chosen.size === 0} data-programme-add-submit="">{busy ? t('specs.programmes.add.adding') : t('specs.programmes.add.submit')}</PrimaryButton>
        </>
      }
    >
      <ProjectChoice programme={programme} projects={snapshot} chosen={chosen} filter={filter} busy={busy} onFilter={setFilter} onChoose={choose} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
