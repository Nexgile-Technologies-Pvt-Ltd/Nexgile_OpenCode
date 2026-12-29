/**
 * The project's phases, managed from the roadmap (SPC-11 step 1's phases routes): add one with its dates, rename it,
 * change its start and target dates and what was said about its time, move it up or down among the others, and delete it (its items go to "No phase").
 * Each change is saved at once; the roadmap's bands and lanes follow (the change also comes as a `phase.changed` event
 * to everyone else on the page).
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { VIEW_LIMITS, type WorkItemPhase } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { TextSave } from '../components/TextSave'
import { useWordHelp } from '../help/useWordHelp'
import { useSaveTurns } from '../hooks/save-turns'
import { useFieldDraft } from '../hooks/useFieldDraft'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import type { TableClient } from './model/table-store'

export interface PhasesDialogProps {
  client: TableClient
  orgId: string
  projectId: string
  phases: readonly WorkItemPhase[]
  /** Reads the phases again: the next save waits until the fields show what is stored. */
  onChanged(): void | Promise<void>
  onClose(): void
}

const DATE = /^\d{4}-\d{2}-\d{2}$/

/** What was said about the time of a phase, a line for each thing: a meeting puts "not before February" there (KNW-4). Saved when it is left. */
function PhaseNote({ id, phase, onSave }: { id: string; phase: WorkItemPhase; onSave(note: string | null): void }) {
  const { t } = useTranslation()
  const note = phase.note ?? ''
  const field = useFieldDraft(note)
  return (
    <div className="flex flex-col gap-1 text-caption">
      <label htmlFor={id}>{t('specs.views.phases.note')}</label>
      <textarea
        id={id}
        rows={Math.min(4, Math.max(1, field.draft.split('\n').length))}
        maxLength={VIEW_LIMITS.phaseNoteChars}
        className="min-w-0 rounded-md border border-border bg-background px-2 py-1 text-label-sm"
        value={field.draft}
        data-is-stored={field.isStored ? '' : undefined}
        onChange={(event) => field.type(event.target.value)}
        onFocus={field.mayResend}
        onBlur={() => {
          const next = field.draft.trim()
          if (field.isAsBefore() || next === note.trim()) return field.back()
          if (field.isSent(next)) return
          field.send(next)
          onSave(next || null)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') field.back()
        }}
        data-phase-note={phase.id}
      />
    </div>
  )
}

export function PhasesDialog(props: PhasesDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const { client, orgId, projectId } = props
  const phases = [...props.phases].sort((a, b) => a.position - b.position)
  /** A phase is moved, deleted or added: the buttons wait, for the places of the phases change. */
  const [busy, setBusy] = useState(false)
  /** A field is stored: the dialog stays open, and the buttons stay usable, or the click that leaves the field is lost. */
  const [isSaving, setIsSaving] = useState(false)
  const turns = useSaveTurns()
  const help = useWordHelp('phase', phases.length === 0)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [draft, setDraft] = useState({ name: '', startDate: '', targetDate: '' })

  const run = async (call: () => Promise<unknown>, setWaiting = setBusy): Promise<boolean> => {
    if (!turns.busy) setProblem(null)
    setWaiting(true)
    const isStored = await turns.take(async () => {
      try {
        await call()
        await props.onChanged()
        return true
      } catch (error) {
        setProblem(specsProblem(error))
        return false
      }
    })
    if (!turns.busy) {
      setBusy(false)
      setIsSaving(false)
    }
    return isStored
  }
  const update = (phaseId: string, body: { name?: string; position?: number; startDate?: string | null; targetDate?: string | null; note?: string | null }) =>
    run(() => client.call('specs.phases.update', { params: { orgId, phaseId }, body }), body.position === undefined ? setIsSaving : setBusy)
  // a start after the target is not sent: the field keeps the day that was typed, and the words say what is wrong
  const setDay = (p: WorkItemPhase, change: { startDate?: string | null; targetDate?: string | null }) => {
    const { startDate, targetDate } = { ...p, ...change }
    if (startDate && targetDate && startDate > targetDate) return setProblem({ key: 'specs.views.phases.datesOrder' })
    void update(p.id, change)
  }
  const field = 'rounded-md border border-border bg-background px-2 py-1 text-label-sm'
  const newDatesOk = (draft.startDate === '' || DATE.test(draft.startDate)) && (draft.targetDate === '' || DATE.test(draft.targetDate)) && (draft.startDate === '' || draft.targetDate === '' || draft.startDate <= draft.targetDate)

  return (
    <SettingsDialog
      title={t('specs.views.phases.title')}
      besideTitle={help.button}
      name="phases"
      wide
      busy={busy || isSaving}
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
        {help.card}
        <SpecsProblemNotice problem={problem} />
        {phases.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.views.phases.none')}</p>}
        <ol className="flex flex-col gap-3">
          {phases.map((p, i) => (
            <li key={p.id} className="flex flex-col gap-2 rounded-md border border-border p-2" data-phase-row={p.id}>
              <div className="flex flex-wrap items-center gap-2">
                <label className="sr-only" htmlFor={`${id}-${p.id}-name`}>{t('specs.views.phases.name')}</label>
                <TextSave id={`${id}-${p.id}-name`} className={`${field} min-w-0 flex-1`} value={p.name} required onSave={(name) => void update(p.id, { name })} data-phase-name={p.id} />
                <span className="text-caption text-foreground/70" data-phase-counts={p.id}>{t('specs.views.phases.items', { count: p.itemCount })}{p.doneCount + p.openCount > 0 && `, ${t('specs.views.phases.doneOf', { done: p.doneCount, count: p.doneCount + p.openCount })}`}</span>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <div className="flex flex-col gap-1 text-caption">
                  <label htmlFor={`${id}-${p.id}-start`}>{t('specs.views.phases.start')}</label>
                  <TextSave id={`${id}-${p.id}-start`} type="date" className={field} value={p.startDate ?? ''} onSave={(day) => setDay(p, { startDate: day || null })} data-phase-start={p.id} />
                </div>
                <div className="flex flex-col gap-1 text-caption">
                  <label htmlFor={`${id}-${p.id}-target`}>{t('specs.views.phases.target')}</label>
                  <TextSave id={`${id}-${p.id}-target`} type="date" className={field} value={p.targetDate ?? ''} onSave={(day) => setDay(p, { targetDate: day || null })} data-phase-target={p.id} />
                </div>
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
              <PhaseNote id={`${id}-${p.id}-note`} phase={p} onSave={(note) => void update(p.id, { note })} />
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
          {!newDatesOk && <p className="text-caption text-destructive">{t('specs.views.phases.datesOrder')}</p>}
          <PrimaryButton type="submit" disabled={busy || !draft.name.trim() || !newDatesOk} className="self-start" data-new-phase-add="">
            {t('specs.views.phases.addButton')}
          </PrimaryButton>
        </fieldset>
      </div>
    </SettingsDialog>
  )
}
