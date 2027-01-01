/** Somebody wants a lower class for a case or for a file in it. Another person agrees or does not, and whoever has asked can take it back. */
import { useId, useState } from 'react'
import type { ApiError } from '../api/client.ts'
import { NobodyElse } from '../people/NobodyElse.tsx'
import { useConsole, useTexts } from '../state/console.tsx'
import { ErrorWords } from '../ui/ErrorNotice.tsx'
import { FIELD } from '../ui/field.ts'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { type Failure, ReasonDialog } from '../ui/ReasonDialog.tsx'
import type { HeldChange } from './use-held.ts'
import { askInWords } from './words.ts'

const LONGEST_NOTE = 2_000

/** What to say after something about a class was not done. */
export function ClassFailed({ error, isHeard }: Pick<Failure, 'error' | 'isHeard'>) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'classes.unsure')}</Notice>
  const known = whyNot(error)
  return known ? <Notice kind="bad">{t(known)}</Notice> : <ErrorWords error={error} />
}
const WHY_NOT = { own: 'classes.problem.own', closed: 'classes.problem.closed', changed: 'classes.problem.changed', open: 'classes.problem.open', files_first: 'classes.problem.filesFirst', runs_first: 'classes.problem.runsFirst', no_rules: 'classes.problem.noRules' } as const
const whyNot = ({ reason }: ApiError) => (reason !== null && Object.hasOwn(WHY_NOT, reason) ? WHY_NOT[reason as keyof typeof WHY_NOT] : null)

interface Props extends HeldChange {
  area: string
  /** When the page heard last what holds. */
  at: number | null
  refresh(): void
  /** Where the focus goes when the buttons are gone. */
  heading(): HTMLElement | null
}

export function DecideAboutClass({ area, change, isOver, hold, at, refresh, heading }: Props) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const [note, setNote] = useState('')
  const id = useId()
  const decide = (decision: 'approved' | 'rejected' | 'withdrawn') => () => client('class_changes.decide', { params: { area, change: change.id }, body: { decision, ...(note.trim() !== '' && { note: note.trim() }) } })
  const shared = {
    reasonLabel: null, failed: (failure: Failure) => <ClassFailed {...failure} />, refresh, at, hasArrived: () => isOver, onDone: refresh, goesAway: heading,
    onOpen: () => {
      setNote('')
      hold(true)
    },
    onClose: () => hold(false),
  }
  const what = <p className="text-label break-words">{askInWords(texts, change)} <bdi>{t('classes.reason', { reason: visible(change.reason) })}</bdi></p>
  const noteField = (
    <label className="block text-label">
      <span className="mb-1 block font-medium">{t('classes.note')}</span>
      <textarea id={id} rows={2} maxLength={LONGEST_NOTE} value={note} onChange={(event) => setNote(event.target.value)} className={FIELD} />
    </label>
  )
  const about = change.file?.name ?? t('classes.theCase')
  if (change.may.includes('withdraw'))
    return (
      <div className="space-y-2">
        <ReasonDialog {...shared} label={t('classes.withdraw')} named={t('classes.withdraw.of', { what: visible(about) })} title={t('classes.withdraw.title')} confirm={t('classes.withdraw')} send={decide('withdrawn')} said={() => t('classes.withdrawn')}>
          {what}
        </ReasonDialog>
        <NobodyElse area={area} role="operator" />
      </div>
    )
  if (!change.may.includes('decide')) return null
  return (
    <div className="flex flex-wrap gap-2">
      <ReasonDialog {...shared} isForm label={t('classes.approve')} named={t('classes.approve.of', { what: visible(about) })} look="main" title={t(change.to ? 'classes.approve.title' : 'classes.approve.titleNone', { class: change.to?.name ?? '' })} confirm={t('classes.approve')} send={decide('approved')} said={() => t('classes.approved')}>
        {what}
        <p className="text-label">{t(change.to ? 'classes.approve.more' : 'classes.approve.moreNone', { class: change.to?.name ?? '' })}</p>
        {noteField}
      </ReasonDialog>
      <ReasonDialog {...shared} isForm label={t('classes.reject')} named={t('classes.reject.of', { what: visible(about) })} title={t('classes.reject.title', { class: change.from.name })} confirm={t('classes.reject')} send={decide('rejected')} said={() => t('classes.rejected')}>
        {what}
        {noteField}
      </ReasonDialog>
    </div>
  )
}
