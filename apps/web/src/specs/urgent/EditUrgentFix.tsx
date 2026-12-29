/**
 * Changes an open urgent fix (IMP-5): its line, its pull request (until the agent read it), who owes the spec, and, for
 * people who manage the project, the date. And the dialog that withdraws one that was no urgent fix.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { URGENT_FIX_LIMITS, type UpdateUrgentFixBody, type UrgentFix } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { BothChanged, ChangedSince } from '../components/SavedMeanwhile'
import { useLiveForm } from '../edit-version'
import { dayWords, pullRequestFixed, STATE_KEYS, urgentFixProblem, type OwnerChoice, type UrgentFixProblem } from './model'
import { FIELD, Labelled, TEXT_AREA } from './parts'

export interface EditValues {
  text: string
  pullRequestUrl: string
  ownerId: string
  dueOn: string
}

export const valuesOf = (fix: UrgentFix): EditValues => ({ text: fix.text, pullRequestUrl: fix.pullRequest?.url ?? '', ownerId: fix.owner?.userId ?? '', dueOn: fix.dueOn })

/** Only what the person changed, or null. */
export function changesOf(fix: UrgentFix, values: EditValues): Omit<UpdateUrgentFixBody, 'version'> | null {
  const was = valuesOf(fix)
  const url = values.pullRequestUrl.trim()
  const out: Omit<UpdateUrgentFixBody, 'version'> = {
    ...(values.text.trim() !== was.text ? { text: values.text.trim() } : {}),
    ...(url !== was.pullRequestUrl ? { pullRequestUrl: url || null } : {}),
    ...(values.ownerId && values.ownerId !== was.ownerId ? { ownerId: values.ownerId } : {}),
    ...(values.dueOn && values.dueOn !== was.dueOn ? { dueOn: values.dueOn } : {}),
  }
  return Object.keys(out).length > 0 ? out : null
}

/** One request at a time; a refusal stays in the dialog. */
function useRun(): { busy: boolean; problem: UrgentFixProblem | null; run(action: () => Promise<void>): void } {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<UrgentFixProblem | null>(null)
  const running = useRef(false)
  return {
    busy,
    problem,
    run: action => {
      if (running.current) return
      running.current = true
      setBusy(true)
      setProblem(null)
      action()
        .catch(error => {
          setProblem(urgentFixProblem(error))
          setBusy(false)
        })
        .finally(() => {
          running.current = false
        })
    },
  }
}

export function EditUrgentFixDialog({ fix, owners, today, onSave, onClose }: { fix: UrgentFix; owners: readonly OwnerChoice[]; today: string; onSave(change: Omit<UpdateUrgentFixBody, 'version'>): Promise<void>; onClose(): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const { values, set, theirs } = useLiveForm(fix, valuesOf)
  const { busy, problem, run } = useRun()
  const changes = values.text.trim() ? changesOf(fix, values) : null
  // the owner may have left the project since
  const known = owners.some(o => o.userId === values.ownerId)
  return (
    <SettingsDialog
      name="urgent-fix-edit"
      wide
      busy={busy}
      title={t('specs.urgentFixes.edit.title')}
      onClose={onClose}
      onSubmit={() => changes && run(() => onSave(changes))}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !changes} aria-disabled={busy || !changes} data-urgent-save="">{busy ? t('specs.urgentFixes.edit.saving') : t('specs.urgentFixes.edit.save')}</PrimaryButton>
        </>
      }
    >
      <TextField id={`${id}-text`} label={t('specs.urgentFixes.field.text')} value={values.text} maxLength={URGENT_FIX_LIMITS.textChars} autoComplete="off" onChange={event => set({ text: event.target.value.replace(/[\r\n]+/g, ' ') })} data-urgent-text="" />
      <TextField
        id={`${id}-pr`}
        type="url"
        label={t('specs.urgentFixes.field.pullRequestOptional')}
        value={values.pullRequestUrl}
        maxLength={URGENT_FIX_LIMITS.urlChars}
        autoComplete="off"
        spellCheck={false}
        disabled={pullRequestFixed(fix)}
        hint={pullRequestFixed(fix) ? t('specs.urgentFixes.edit.pullRequestFixed') : undefined}
        onChange={event => set({ pullRequestUrl: event.target.value })}
        data-urgent-pr=""
      />
      <Labelled id={`${id}-owner`} label={t('specs.urgentFixes.field.owner')}>
        <select id={`${id}-owner`} className={FIELD} value={values.ownerId} onChange={event => set({ ownerId: event.target.value })} data-urgent-owner="">
          {!known && <option value={values.ownerId}>{fix.owner?.displayName ?? t('specs.members.unnamed')}</option>}
          {owners.map(o => <option key={o.userId} value={o.userId}>{o.name}</option>)}
        </select>
      </Labelled>
      <Labelled id={`${id}-due`} label={t('specs.urgentFixes.field.dueOn')} hint={fix.allowed.includes('date') ? undefined : t('specs.urgentFixes.edit.dateFixed')}>
        <input id={`${id}-due`} type="date" className={FIELD} value={values.dueOn} min={today} disabled={!fix.allowed.includes('date')} aria-describedby={fix.allowed.includes('date') ? undefined : `${id}-due-hint`} onChange={event => set({ dueOn: event.target.value })} data-urgent-due-on="" />
      </Labelled>
      <BothChanged
        fields={[
          theirs.text !== undefined && [t('specs.urgentFixes.field.text'), theirs.text],
          theirs.pullRequestUrl !== undefined && [t('specs.urgentFixes.field.pullRequestOptional'), theirs.pullRequestUrl],
          theirs.ownerId !== undefined && [t('specs.urgentFixes.field.owner'), fix.owner?.displayName ?? t('specs.members.unnamed')],
          theirs.dueOn !== undefined && [t('specs.urgentFixes.field.dueOn'), dayWords(theirs.dueOn, i18n.language)],
        ]}
      />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function WithdrawUrgentFixDialog({ fix, onWithdraw, onClose }: { fix: UrgentFix; onWithdraw(note: string): Promise<void>; onClose(): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [note, setNote] = useState('')
  const { busy, problem, run } = useRun()
  const ready = note.trim() !== ''
  return (
    <SettingsDialog
      name="urgent-fix-withdraw"
      busy={busy}
      title={t('specs.urgentFixes.withdraw.title')}
      description={<p>{t('specs.urgentFixes.withdraw.description')}</p>}
      onClose={onClose}
      onSubmit={() => ready && run(() => onWithdraw(note.trim()))}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy || !ready} aria-disabled={busy || !ready} data-urgent-withdraw="">{busy ? t('specs.urgentFixes.edit.saving') : t('specs.urgentFixes.withdraw.confirm')}</DangerButton>
        </>
      }
    >
      <ChangedSince
        row={fix}
        fields={(f) => [
          [t('specs.urgentFixes.field.state'), t(STATE_KEYS[f.state])],
          [t('specs.urgentFixes.field.text'), f.text],
          [t('specs.urgentFixes.field.pullRequestOptional'), f.pullRequest?.url ?? ''],
          [t('specs.urgentFixes.field.owner'), f.owner?.displayName ?? t('specs.members.unnamed')],
          [t('specs.urgentFixes.field.dueOn'), dayWords(f.dueOn, i18n.language)],
        ]}
      />
      <Labelled id={`${id}-note`} label={t('specs.urgentFixes.withdraw.why')}>
        <textarea id={`${id}-note`} className={TEXT_AREA} rows={3} maxLength={URGENT_FIX_LIMITS.reasonChars} value={note} onChange={event => setNote(event.target.value)} data-urgent-withdraw-note="" />
      </Labelled>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
