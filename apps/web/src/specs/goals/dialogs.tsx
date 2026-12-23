/**
 * The dialogs of goals (SCP-14): which goal requirements serve, asked when they are kept, moved or linked by hand, and why
 * a goal changed. Both send what the person read: a goal with other words by now, or a reason that somebody else wrote
 * meanwhile, is refused, and the dialog shows how it is now.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { GOALS_LIMITS, type GoalChange, type SpecGoal } from '@nexgile/platform-client'
import { goalId } from '@nexgile/spec-model/goals'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { describedBy, FIELD, Labelled } from '../demands/parts'
import { useOneAction } from '../hooks/useOneAction'
import { goalsProblem, matchesGoal, shortGoal } from './model'

/** From this many goals on, a person looks for one by its words. */
const FIND_FROM = 8

/** What the dialogs need of a goal: the page's and the document's lists have it both. */
export type ChoosableGoal = Pick<SpecGoal, 'id' | 'number' | 'words'>

function useSave(onStale: () => void) {
  const { busy, problem, setProblem, run } = useOneAction((error) => {
    const what = goalsProblem(error)
    if (what.stale) onStale()
    return what
  })
  return { busy, problem, setProblem, save: (action: () => Promise<void>) => void run(action) }
}

function Buttons({ busy, label, onClose, canSave = true }: { busy: boolean; label: string; onClose(): void; canSave?: boolean }) {
  const { t } = useTranslation()
  return (
    <>
      <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
      {canSave && <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-goal-save="">{busy ? t('specs.goals.saving') : label}</PrimaryButton>}
    </>
  )
}

export interface ChooseGoalProps {
  title: string
  description: ReactNode
  /** Those the documents have now. */
  goals: readonly ChoosableGoal[]
  /** A goal the requirements serve already: it is not offered. */
  except?: string | null
  saveLabel: string
  onSave(goal: { goalId: string; words: string }): Promise<void>
  /** The goals are read again. */
  onStale(): void
  onClose(): void
}

export function ChooseGoalDialog({ title, description, goals, except = null, saveLabel, onSave, onStale, onClose }: ChooseGoalProps) {
  const { t } = useTranslation()
  const id = useId()
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<ChoosableGoal | null>(null)
  const [isMissing, setMissing] = useState(false)
  const { busy, problem, save } = useSave(onStale)
  const list = useRef<HTMLFieldSetElement>(null)
  const all = goals.filter((g) => g.id !== except)
  const isLong = all.length >= FIND_FROM
  // the chosen one stays in sight while the person looks for another
  const isChosen = (g: ChoosableGoal) => chosen !== null && g.id === chosen.id && g.words === chosen.words
  const shown = all.filter((g) => isChosen(g) || matchesGoal(g, query))
  const isStillThere = all.some(isChosen)
  return (
    <SettingsDialog
      name="choose-goal"
      title={title}
      description={description}
      wide
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        // a goal whose words changed under the open dialog is chosen again, with the words it has now
        if (!chosen || !isStillThere) {
          setMissing(true)
          return list.current?.querySelector<HTMLElement>('input')?.focus()
        }
        save(() => onSave({ goalId: chosen.id, words: chosen.words }))
      }}
      actions={<Buttons busy={busy} label={saveLabel} onClose={onClose} canSave={all.length > 0} />}
    >
      {all.length === 0 ? (
        <p className="text-label-sm" data-goal-none-to-choose="">{t('specs.goals.choose.none')}</p>
      ) : (
        <>
          {isLong && (
            <Labelled id={`${id}-find`} label={t('specs.goals.choose.find')}>
              <input id={`${id}-find`} type="search" autoComplete="off" autoFocus className={FIELD} value={query} maxLength={200} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} data-goal-find="" />
            </Labelled>
          )}
          <fieldset ref={list} className="flex min-w-0 flex-col gap-2" aria-describedby={isMissing && !isStillThere ? `${id}-missing` : undefined}>
            <legend className="mb-1.5 text-label-sm font-medium">{t('specs.goals.choose.which')}</legend>
            {shown.map((g, i) => (
              <label key={g.id} className="flex min-w-0 items-start gap-2 text-label-sm" data-goal-choice={g.number}>
                <input type="radio" name={`${id}-goal`} className="mt-0.5 size-4 shrink-0 accent-accent-solid" autoFocus={!isLong && i === 0} checked={isChosen(g)} disabled={busy} onChange={() => { setChosen(g); setMissing(false) }} />
                <span className="min-w-0 wrap-anywhere"><span className="font-mono font-medium">{goalId(g.number)}</span>: <span dir="auto">{shortGoal(g.words)}</span></span>
              </label>
            ))}
            {shown.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.goals.choose.noMatch')}</p>}
          </fieldset>
          {isLong && <p role="status" className="sr-only">{t('specs.goals.choose.found', { count: shown.length })}</p>}
          {isMissing && !isStillThere && <p id={`${id}-missing`} role="alert" className="text-label-sm text-destructive">{t('specs.goals.choose.missing')}</p>}
        </>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function ReasonDialog({ goal, change, onSave, onStale, onClose }: { goal: Pick<SpecGoal, 'number'>; change: GoalChange; onSave(body: { reason: string | null; was: string | null }): Promise<void>; onStale(): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useState(change.reason ?? '')
  /** What the person saw: a reason that somebody else wrote is shown before it is written over. */
  const [seen, setSeen] = useState(change.reason)
  const { busy, problem, save } = useSave(onStale)
  const isRefused = problem?.stale === true
  const [theirs, setTheirs] = useState<string | null>(null)
  useEffect(() => {
    if (!isRefused || change.reason === seen) return
    setTheirs(change.reason)
    setSeen(change.reason)
  }, [isRefused, change.reason, seen])
  const reason = text.replace(/\s+/g, ' ').trim()
  const hint = [t('specs.goals.reason.hint'), theirs ? t('specs.goals.reason.theirs', { words: theirs }) : ''].filter(Boolean).join(' ')
  return (
    <SettingsDialog
      name="goal-reason"
      title={t('specs.goals.reason.title', { goal: goalId(goal.number) })}
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        if (reason === (seen ?? '')) return onClose()
        save(() => onSave({ reason: reason === '' ? null : reason, was: seen }))
      }}
      actions={<Buttons busy={busy} label={t('specs.goals.reason.save')} onClose={onClose} />}
    >
      <Labelled id={`${id}-reason`} label={t('specs.goals.reason.label')} hint={hint}>
        <textarea id={`${id}-reason`} rows={3} dir="auto" autoFocus className={FIELD} maxLength={GOALS_LIMITS.reasonChars} disabled={busy} value={text} onChange={(event) => setText(event.target.value)} {...describedBy(`${id}-reason`, { hint })} data-goal-reason-text="" />
      </Labelled>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
