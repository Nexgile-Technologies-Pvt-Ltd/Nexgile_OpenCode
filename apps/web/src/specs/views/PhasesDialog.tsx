/**
 * The project's phases, managed from the roadmap (SPC-11 step 1's phases routes): add one with its dates, rename it,
 * change its start and target dates, move it up or down among the others, and delete it (its items go to "No phase").
 * Each change is saved at once; the roadmap's bands and lanes follow (the change also comes as a `phase.changed` event
 * to everyone else on the page).
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkItemPhase } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import type { TableClient } from './model/table-store'

export interface PhasesDialogProps {
  client: TableClient
  orgId: string
  projectId: string
  phases: readonly WorkItemPhase[]
  onChanged(): void
  onClose(): void
}

const DATE = /^\d{4}-\d{2}-\d{2}$/

export function PhasesDialog(props: PhasesDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const { client, orgId, projectId } = props
  const phases = [...props.phases].sort((a, b) => a.position - b.position)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [names, setNames] = useState<Record<string, string>>({})
  const [deleting, setDeleting] = useState<string | null>(null)
  const [draft, setDraft] = useState({ name: '', startDate: '', targetDate: '' })
  useEffect(() => setNames({}), [props.phases])

  const run = async (call: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    setProblem(null)
    try {
      await call()
      props.onChanged()
      return true
    } catch (error) {
      setProblem(specsProblem(error))
      return false
    } finally {
      setBusy(false)
    }
  }
  const update = (phaseId: string, body: { name?: string; position?: number; startDate?: string | null; targetDate?: string | null }) =>
    run(() => client.call('specs.phases.update', { params: { orgId, phaseId }, body }))
  const field = 'rounded-md border border-border bg-background px-2 py-1 text-label-sm'
  const newDatesOk = (draft.startDate === '' || DATE.test(draft.startDate)) && (draft.targetDate === '' || DATE.test(draft.targetDate)) && (draft.startDate === '' || draft.targetDate === '' || draft.startDate <= draft.targetDate)

  return (
    <SettingsDialog
      title={t('specs.views.phases.title')}
      name="phases"
      wide
      busy={busy}
      onClose={props.onClose}
      onSubmit={() => {
        const name = draft.name.trim()
        if (!name || !newDatesOk) return
        void run(() =>
          client.call('specs.phases.create', {
            params: { orgId, projectId },
            body: { name, ...(draft.startDate ? { startDate: draft.startDate } : {}), ...(draft.targetDate ? { targetDate: draft.targetDate } : {}) },
          }),
        ).then((ok) => ok && setDraft({ name: '', startDate: '', targetDate: '' }))
      }}
      actions={<SecondaryButton onClick={props.onClose}>{t('specs.views.phases.done')}</SecondaryButton>}
    >
      <div className="flex flex-col gap-4">
        <SpecsProblemNotice problem={problem} />
        {phases.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.views.phases.none')}</p>}
        <ol className="flex flex-col gap-3">
          {phases.map((p, i) => (
            <li key={p.id} className="flex flex-col gap-2 rounded-md border border-border p-2" data-phase-row={p.id}>
              <div className="flex flex-wrap items-center gap-2">
                <label className="sr-only" htmlFor={`${id}-${p.id}-name`}>{t('specs.views.phases.name')}</label>
                <input
                  id={`${id}-${p.id}-name`}
                  value={names[p.id] ?? p.name}
                  onChange={(e) => setNames((n) => ({ ...n, [p.id]: e.target.value }))}
                  onBlur={() => {
                    const next = (names[p.id] ?? p.name).trim()
                    if (next && next !== p.name) void update(p.id, { name: next })
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      ;(e.target as HTMLInputElement).blur()
                    }
                  }}
                  disabled={busy}
                  className={`${field} min-w-0 flex-1`}
                  data-phase-name={p.id}
                />
                <span className="text-caption text-foreground/70">{t('specs.views.phases.items', { count: p.itemCount })}</span>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <label className="flex flex-col gap-1 text-caption">
                  {t('specs.views.phases.start')}
                  <input type="date" value={p.startDate ?? ''} onChange={(e) => (e.target.value === '' || DATE.test(e.target.value)) && void update(p.id, { startDate: e.target.value || null })} disabled={busy} className={field} data-phase-start={p.id} />
                </label>
                <label className="flex flex-col gap-1 text-caption">
                  {t('specs.views.phases.target')}
                  <input type="date" value={p.targetDate ?? ''} onChange={(e) => (e.target.value === '' || DATE.test(e.target.value)) && void update(p.id, { targetDate: e.target.value || null })} disabled={busy} className={field} data-phase-target={p.id} />
                </label>
                <div className="ml-auto flex items-center gap-1">
                  <SecondaryButton onClick={() => void update(p.id, { position: i - 1 })} disabled={busy || i === 0} aria-label={t('specs.views.phases.upLabel', { name: p.name })} data-phase-up={p.id}>
                    {t('specs.views.phases.up')}
                  </SecondaryButton>
                  <SecondaryButton onClick={() => void update(p.id, { position: i + 1 })} disabled={busy || i === phases.length - 1} aria-label={t('specs.views.phases.downLabel', { name: p.name })} data-phase-down={p.id}>
                    {t('specs.views.phases.down')}
                  </SecondaryButton>
                  {deleting === p.id ? (
                    <DangerButton
                      onClick={() => {
                        setDeleting(null)
                        void run(() => client.call('specs.phases.delete', { params: { orgId, phaseId: p.id } }))
                      }}
                      disabled={busy}
                      data-phase-delete-confirm={p.id}
                    >
                      {t('specs.views.phases.deleteConfirm', { count: p.itemCount })}
                    </DangerButton>
                  ) : (
                    <SecondaryButton onClick={() => setDeleting(p.id)} disabled={busy} aria-label={t('specs.views.phases.deleteLabel', { name: p.name })} data-phase-delete={p.id}>
                      {t('specs.views.phases.delete')}
                    </SecondaryButton>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ol>
        <fieldset className="flex flex-col gap-2 rounded-md border border-dashed border-border p-2">
          <legend className="px-1 text-label-sm font-medium">{t('specs.views.phases.add')}</legend>
          <label className="flex flex-col gap-1 text-caption">
            {t('specs.views.phases.name')}
            <input value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} maxLength={100} disabled={busy} className={field} data-new-phase-name="" />
          </label>
          <div className="flex flex-wrap gap-2">
            <label className="flex flex-col gap-1 text-caption">
              {t('specs.views.phases.start')}
              <input type="date" value={draft.startDate} onChange={(e) => setDraft((d) => ({ ...d, startDate: e.target.value }))} disabled={busy} className={field} data-new-phase-start="" />
            </label>
            <label className="flex flex-col gap-1 text-caption">
              {t('specs.views.phases.target')}
              <input type="date" value={draft.targetDate} onChange={(e) => setDraft((d) => ({ ...d, targetDate: e.target.value }))} disabled={busy} className={field} data-new-phase-target="" />
            </label>
          </div>
          {!newDatesOk && <p className="text-caption text-destructive">{t('specs.views.roadmap.datesOrder')}</p>}
          <PrimaryButton type="submit" disabled={busy || !draft.name.trim() || !newDatesOk} className="self-start" data-new-phase-add="">
            {t('specs.views.phases.addButton')}
          </PrimaryButton>
        </fieldset>
      </div>
    </SettingsDialog>
  )
}
