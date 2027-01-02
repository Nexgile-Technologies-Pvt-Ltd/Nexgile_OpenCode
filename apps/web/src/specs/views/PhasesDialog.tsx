/**
 * The project's phases, managed from the roadmap (SPC-11 step 1's phases routes): add one with its dates, rename it,
 * change its start and target dates and what was said about its time, move it up or down among the others, and delete it (its items go to "No phase").
 * Each change is saved at once; the roadmap's bands and lanes follow (the change also comes as a `phase.changed` event
 * to everyone else on the page). A field is saved from what its person began with: when somebody else changed it meanwhile, the phase says
 * what stands there now, and Enter puts theirs in its place. The lines of a note are kept, whoever wrote them.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { VIEW_LIMITS, type UpdateWorkItemPhaseBody, type WorkItemPhase } from '@nexgile/platform-client'
import { saysHalfDate } from '@nexgile/ui/half-dates'
import { formatDate } from '../../format'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { codeOf } from '../../shell/errors'
import { WordsToCopy } from '../../shell/WordsToCopy'
import { SpecsProblemNotice } from '../components/parts'
import { BothChanged, CHANGED_MEANWHILE } from '../components/SavedMeanwhile'
import { linesWithTheirs } from '../edit-version'
import { TextSave } from '../components/TextSave'
import { useWordHelp } from '../help/useWordHelp'
import { useSaveTurns } from '../hooks/save-turns'
import { useFieldDraft } from '../hooks/useFieldDraft'
import { specsProblem, unlessGone, type SpecsProblem } from '../specs-errors'
import { FromPastMark } from './FromPastMark'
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

type PhaseText = 'name' | 'startDate' | 'targetDate' | 'note'
const TEXT_KEYS = { name: 'specs.views.phases.name', startDate: 'specs.views.phases.start', targetDate: 'specs.views.phases.target', note: 'specs.views.phases.note' } as const
/** One field of a change; only a name is never empty. */
const one = (field: PhaseText, words: string) => ({ [field]: words || null }) as { name?: string } & Partial<Record<Exclude<PhaseText, 'name'>, string | null>>
/** What stands in the field by now, when the server says that somebody else was faster; else null. */
const nowIn = (error: unknown, field: PhaseText): string | null => {
  if (codeOf(error) !== 'version_conflict') return null
  const now = ((error as { details?: Partial<Record<PhaseText, unknown>> }).details ?? {})[field]
  return typeof now === 'string' ? now : now === null ? '' : null
}
const wordsOf = ({ field, now }: { field: PhaseText; now: string }) => (now && field !== 'name' && field !== 'note' ? formatDate(`${now}T00:00:00Z`, { timeZone: 'UTC' }) : now)

const DATE = /^\d{4}-\d{2}-\d{2}$/

/** What was said about the time of a phase, a line for each thing: a meeting puts "not before February" there (KNW-4). Saved when it is left. */
function PhaseNote({ id, phase, onType, onSave }: { id: string; phase: WorkItemPhase; /** What stands in the field and is not sent, or null. */ onType(words: string | null): void; onSave(note: string, was: string): Promise<boolean> }) {
  const { t } = useTranslation()
  const note = phase.note ?? ''
  const field = useFieldDraft(note)
  const back = () => {
    onType(null)
    field.back()
  }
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
        onChange={(event) => {
          field.type(event.target.value)
          onType(event.target.value)
        }}
        onFocus={field.mayResend}
        onBlur={() => {
          const next = field.draft.trim()
          if (field.isAsBefore() || next === note.trim()) return back()
          if (field.isSent(next)) return
          field.send(next)
          void onSave(next, field.from).then((isStored) => isStored && onType(null))
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') back()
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
  /** **Done** or Escape right after a field: it closes when the field is stored. When it is not, the dialog stays with the words and says why. */
  const [isLeaving, setLeaving] = useState(false)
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
        setProblem(codeOf(error) === 'version_conflict' ? CHANGED_MEANWHILE : specsProblem(error))
        return false
      }
    })
    if (!turns.busy) {
      setBusy(false)
      setIsSaving(false)
    }
    return isStored
  }
  const isWaiting = busy || isSaving
  const { onClose } = props
  const leave = () => (turns.busy ? setLeaving(true) : onClose())
  useEffect(() => {
    if (!isLeaving || isWaiting) return
    setLeaving(false)
    if (!turns.failed) onClose()
  }, [isLeaving, isWaiting, onClose, turns])
  const move = (phaseId: string, position: number) => void run(() => client.call('specs.phases.update', { params: { orgId, phaseId }, body: { position } }))

  /** What this dialog stored of a field, and what its person had begun with: their own save is no change of somebody else. */
  const stored = useRef(new Map<string, { from: string; to: string }>())
  /** What stands in a field that somebody else changed first: its person was told, so their next save replaces it. */
  const [faster, setFaster] = useState<{ phaseId: string; field: PhaseText; now: string } | null>(null)
  const save = (phaseId: string, field: PhaseText, mine: string, from: string): Promise<boolean> =>
    run(async () => {
      const key = `${phaseId}.${field}`
      const own = stored.current.get(key)
      const began = own?.from === from ? own.to : from
      const send = async (text: string, was: string): Promise<void> => {
        try {
          const body: UpdateWorkItemPhaseBody = { ...one(field, text), was: one(field, was) }
          const phase = await client.call('specs.phases.update', { params: { orgId, phaseId }, body })
          stored.current.set(key, { from, to: phase[field] ?? '' })
          setFaster(null)
        } catch (error) {
          const now = nowIn(error, field)
          if (now === null || now === was) throw error
          if (field === 'note') return send(linesWithTheirs(began, now, mine), now)
          setFaster({ phaseId, field, now })
          throw error
        }
      }
      await send(mine, faster?.phaseId === phaseId && faster.field === field ? faster.now : began)
    }, setIsSaving)
  // a start after the target is not sent: the field keeps the day that was typed, and the words say what is wrong
  const saveDay = async (p: WorkItemPhase, field: 'startDate' | 'targetDate', day: string, from: string): Promise<boolean> => {
    const { startDate, targetDate } = { ...p, ...one(field, day) }
    if (!startDate || !targetDate || startDate <= targetDate) return save(p.id, field, day, from)
    setProblem({ key: 'specs.views.phases.datesOrder' })
    return false
  }

  /** The words of a note that are not stored yet, for the moment when somebody else deletes the phase under them. */
  const typed = useRef(new Map<string, { name: string; words: string }>())
  const [lost, setLost] = useState<readonly { phaseId: string; name: string; words: string }[]>([])
  useEffect(() => {
    const here = new Set(props.phases.map((p) => p.id))
    for (const [phaseId, note] of typed.current) {
      if (here.has(phaseId)) continue
      typed.current.delete(phaseId)
      if (note.words.trim()) setLost((before) => [...before, { phaseId, ...note }])
    }
  }, [props.phases])
  const field = 'rounded-md border border-border bg-background px-2 py-1 text-label-sm'
  const newDatesOk = (draft.startDate === '' || DATE.test(draft.startDate)) && (draft.targetDate === '' || DATE.test(draft.targetDate)) && (draft.startDate === '' || draft.targetDate === '' || draft.startDate <= draft.targetDate)

  return (
    <SettingsDialog
      title={t('specs.views.phases.title')}
      besideTitle={help.button}
      name="phases"
      wide
      busy={busy}
      onClose={leave}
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
      actions={<SecondaryButton onClick={({ currentTarget }) => saysHalfDate(currentTarget.closest('dialog')) || leave()} aria-disabled={isLeaving || undefined} data-phases-done="">{isLeaving ? t('common.saving') : t('specs.views.phases.done')}</SecondaryButton>}
    >
      <div className="flex flex-col gap-4">
        {help.card}
        <SpecsProblemNotice problem={problem} />
        {lost.map((one) => (
          <div key={one.phaseId} data-phase-lost={one.phaseId}>
            <Notice tone="info">
              <p className="mb-2">{t('specs.views.phases.gone', { name: one.name })}</p>
              <ul><WordsToCopy field={{ dialog: '', label: t('specs.views.phases.note'), text: one.words }} /></ul>
            </Notice>
          </div>
        ))}
        {phases.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.views.phases.none')}</p>}
        <ol className="flex flex-col gap-3">
          {phases.map((p, i) => (
            <li key={p.id} className="flex flex-col gap-2 rounded-md border border-border p-2" data-phase-row={p.id}>
              <div role="group" aria-label={p.name} className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="sr-only" htmlFor={`${id}-${p.id}-name`}>{t('specs.views.phases.name')}</label>
                  <TextSave id={`${id}-${p.id}-name`} className={`${field} min-w-0 flex-1`} value={p.name} required onSave={(name, _version, from) => save(p.id, 'name', name, from)} data-phase-name={p.id} />
                  {p.fromPast && <FromPastMark />}
                  <span className="text-caption text-foreground/70" data-phase-counts={p.id}>{t('specs.views.phases.items', { count: p.itemCount })}{p.doneCount + p.openCount > 0 && `, ${t('specs.views.phases.doneOf', { done: p.doneCount, count: p.doneCount + p.openCount })}`}</span>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <div className="flex flex-col gap-1 text-caption">
                    <label htmlFor={`${id}-${p.id}-start`}>{t('specs.views.phases.start')}</label>
                    <TextSave id={`${id}-${p.id}-start`} type="date" className={field} value={p.startDate ?? ''} onSave={(day, _version, from) => saveDay(p, 'startDate', day, from)} data-phase-start={p.id} />
                  </div>
                  <div className="flex flex-col gap-1 text-caption">
                    <label htmlFor={`${id}-${p.id}-target`}>{t('specs.views.phases.target')}</label>
                    <TextSave id={`${id}-${p.id}-target`} type="date" className={field} value={p.targetDate ?? ''} onSave={(day, _version, from) => saveDay(p, 'targetDate', day, from)} data-phase-target={p.id} />
                  </div>
                  <div className="ml-auto flex items-center gap-1">
                    <SecondaryButton onClick={() => move(p.id, i - 1)} disabled={busy || i === 0} aria-label={t('specs.views.phases.upLabel', { name: p.name })} data-phase-up={p.id}>
                      {t('specs.views.phases.up')}
                    </SecondaryButton>
                    <SecondaryButton onClick={() => move(p.id, i + 1)} disabled={busy || i === phases.length - 1} aria-label={t('specs.views.phases.downLabel', { name: p.name })} data-phase-down={p.id}>
                      {t('specs.views.phases.down')}
                    </SecondaryButton>
                    {deleting === p.id ? (
                      <DangerButton
                        onClick={() => {
                          setDeleting(null)
                          void run(() => unlessGone(client.call('specs.phases.delete', { params: { orgId, phaseId: p.id } })))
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
                <PhaseNote
                  id={`${id}-${p.id}-note`}
                  phase={p}
                  onType={(words) => void (words === null ? typed.current.delete(p.id) : typed.current.set(p.id, { name: p.name, words }))}
                  onSave={(note, from) => save(p.id, 'note', note, from)}
                />
              </div>
              {faster?.phaseId === p.id && <BothChanged fields={[[t(TEXT_KEYS[faster.field]), wordsOf(faster)]]} how={t('specs.views.phases.replace')} />}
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
