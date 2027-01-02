/** What came of one case: a line about what was done, and the button that fits. The next case comes by itself, so most of them take one press. */
import { useEffect, useId, useRef, useState } from 'react'
import { type Shown, useConsole, useTexts } from '../state/console.tsx'
import { useActWith } from '../ui/act.tsx'
import { Button } from '../ui/Button.tsx'
import { FIELD } from '../ui/field.ts'
import { Notice } from '../ui/Notice.tsx'
import type { Answer } from '../api/client.ts'
import { ACT_WORDS } from './parts.tsx'
import { isOutcome, LONGEST_NOTE, nameIn, type Outcome, OUTCOMES, type RunInRecheck } from './words.ts'

export interface SayOneProps {
  area: string
  recheck: string
  row: RunInRecheck
  known: Shown<Answer<'rechecks.runs'>>
  refresh(): Promise<void>
  onSaid(row: RunInRecheck, outcome: Outcome | null, wasOpen: boolean): void
  /** The next one, and this one later. */
  onLater(): void
  /** The next one is on its way. */
  isGoingOn: boolean
  mayRepeat: boolean
}

export function SayOne({ area, recheck, row, known, refresh, onSaid, onLater, isGoingOn, mayRepeat }: SayOneProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const id = useId()
  const was = isOutcome(row.state) ? row.state : null
  /** Of a case of which somebody has said it already, the form comes after a press. */
  const [isChanging, setChanging] = useState(false)
  const [note, setNote] = useState(was === null ? '' : (row.note ?? ''))
  const [lacks, setLacks] = useState(false)
  const [other, setOther] = useState<Answer<'rechecks.decide'>['others'][number] | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const both = { data: known.data, at: known.at, refresh: async (): Promise<void> => void (await Promise.all([known.refresh(), refresh()])) }
  const act = useActWith(both, ACT_WORDS)
  useEffect(() => {
    if (isChanging) field.current?.focus()
  }, [isChanging])
  const say = (outcome: Outcome | null): void => {
    const words = note.trim()
    const isMissing = outcome === 'stays' && words === ''
    setLacks(isMissing)
    if (isMissing) return field.current?.focus()
    setOther(null)
    let answer: Answer<'rechecks.decide'> | null = null
    const send = async (): Promise<void> => {
      answer = await client('rechecks.decide', { params: { area, recheck }, body: { runs: [row.run], outcome, was, ...(words !== '' && outcome !== null && { note: words }) } })
    }
    void act.run(send, {
      isDone: ({ runs }) => runs[0]?.state === (outcome ?? 'open') && (outcome === null || runs[0]?.note === (words || null)),
      // the page says it, with the next one
      said: '',
      onDone: () => {
        const theirs = answer?.others[0]
        if (theirs) {
          return setOther(theirs)
        }
        setChanging(false)
        onSaid(row, outcome, was === null)
      },
    })
  }
  /** To the button that opened the form: whoever has only the keyboard goes on from there. */
  const hasLeft = useRef(false)
  useEffect(() => {
    if (isChanging || !hasLeft.current) return
    hasLeft.current = false
    document.getElementById(`${id}-change`)?.focus()
  }, [isChanging])
  const back = (): void => {
    hasLeft.current = true
    setChanging(false)
    setLacks(false)
  }
  const isForm = was === null || isChanging
  return (
    <div data-say className="space-y-3 border-t border-subtle pt-4 text-label">
      {other && <div role="alert"><Notice>{other.by === null || other.outcome === null ? t('rechecks.other.open') : t('rechecks.other', { who: nameIn(texts, other.by), outcome: t(`rechecks.state.${other.outcome}`) })}</Notice></div>}
      {was !== null && !isChanging && <Button id={`${id}-change`} onClick={() => { setNote(row.note ?? ''); setChanging(true) }}>{t('rechecks.change.said')}</Button>}
      {isForm && (
        <fieldset className="space-y-3">
          <legend className="mb-1 text-label-lg font-semibold">{t('rechecks.say')}</legend>
          <p className="text-secondary">{t(mayRepeat ? 'rechecks.say.how.repeat' : 'rechecks.say.how')}</p>
          <div>
            <label htmlFor={`${id}-note`} className="mb-1 block font-medium">{t('rechecks.note')}</label>
            <textarea ref={field} id={`${id}-note`} rows={2} maxLength={LONGEST_NOTE} value={note} aria-invalid={lacks} aria-describedby={`${lacks ? `${id}-lacks ` : ''}${id}-hint`} onChange={(event) => { setNote(event.target.value); setLacks(false) }} className={FIELD} />
            {lacks && <p id={`${id}-lacks`} role="alert" className="font-medium text-destructive">{t('rechecks.note.missing')}</p>}
            <p id={`${id}-hint`} className="mt-1 text-secondary">{t('rechecks.note.what')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {OUTCOMES.map((outcome) => <Button key={outcome} data-outcome={outcome} disabled={act.isBusy || isGoingOn} onClick={() => say(outcome)}>{t(`rechecks.state.${outcome}`)}</Button>)}
            {was === null && <Button disabled={act.isBusy || isGoingOn} onClick={onLater} className="sm:ms-auto">{t('rechecks.later')}</Button>}
            {was !== null && <Button data-outcome="open" disabled={act.isBusy} onClick={() => say(null)}>{t('rechecks.say.open')}</Button>}
            {was !== null && <Button disabled={act.isBusy} onClick={back}>{t('reason.back')}</Button>}
          </div>
        </fieldset>
      )}
      <div className="empty:hidden">{act.trouble}</div>
    </div>
  )
}
