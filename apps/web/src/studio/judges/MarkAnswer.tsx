/** One answer with everything that belongs to it, and the mark that a person gives it. What the judge said stands here only once it is marked. */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { rangeOfScale, type JudgeScale } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioJudgeAnswer, StudioJudgeInfo } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatDateTime, formatNumber } from '../../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { LoadingRows } from '../../shell/LoadingState'
import { SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { SUMMARY } from '../layout'
import { useStep } from '../release/parts'
import { nameOr } from '../release/words'
import { isUnanswered, untilGone } from '../studio-errors'
import { useKept } from '../tests/use-kept'
import { FIELD, Labelled, Refused } from './parts'
import { judgesProblem, kindOfScale, resultWords } from './words'

interface MarkAnswerProps {
  client: StudioClient
  orgId: string
  judge: StudioJudgeInfo
  scale: JudgeScale
  answer: StudioJudgeAnswer
  mayEdit: boolean
  /** Those that wait for a mark after this one. */
  nextOf: readonly string[]
  onNext(id: string | null): void
  onClose(isChanged: boolean): void
  /** The mark is saved, and no other answer waits. */
  onMarked(): void
}

const MORE = ['input', 'told', 'read', 'known', 'talk', 'calls', 'searches', 'facts'] as const

export function MarkAnswer({ client, orgId, judge, scale, answer, mayEdit, nextOf, onNext, onClose, onMarked }: MarkAnswerProps) {
  const { t } = useTranslation()
  const id = useId()
  const read = useCallback((signal: AbortSignal) => client.call('studio.judges.answer', { params: { orgId, judgeId: judge.id, answerId: answer.id } }, { signal }), [client, orgId, judge.id, answer.id])
  const { value, error, again } = useKept(read)
  const { busy, error: refused, run } = useStep(again, judgesProblem)
  const shown = value?.answer ?? answer
  const mark = shown.markIsOld ? null : shown.mark
  const [chosen, setChosen] = useState<number | null>(mark)
  // somebody else marked it meanwhile: their mark is what is there now
  const [seen, setSeen] = useState(mark)
  if (seen !== mark) {
    setSeen(mark)
    setChosen(mark)
  }
  const [isChanged, setIsChanged] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [sent, setSent] = useState<number | null>(null)
  const mayMark = mayEdit && !answer.isReady
  const { least, most } = rangeOfScale(scale)
  const first = useRef<HTMLHeadingElement>(null)
  // The answer is read first, as soon as it is there. Whoever went on with the keys meanwhile stays where they are
  const start = useRef<Element | null>(null)
  useEffect(() => { start.current = document.activeElement }, [])
  const isThere = value !== null
  useEffect(() => { if (isThere && (document.activeElement === start.current || isFocusLost())) first.current?.focus() }, [isThere])
  const counts = { kind: kindOfScale(scale) }
  const goOn = () => {
    if (nextOf.length > 0) onNext(nextOf[0]!)
    else onMarked()
  }
  // no answer came, and what was read after that says that the mark is there
  const isMarked = sent !== null && sent === mark && isUnanswered(refused)
  const going = useRef(goOn)
  useEffect(() => { going.current = goOn })
  useEffect(() => { if (isMarked) going.current() }, [isMarked])
  const send = (next: number) => run('mark', async () => {
    // also when no answer comes: the list behind the dialog is read again
    setIsChanged(true)
    setSent(next)
    await client.call('studio.judges.mark', { params: { orgId, judgeId: judge.id, answerId: answer.id }, body: { mark: next, was: shown.mark, version: judge.version } })
    goOn()
  })
  const remove = () => run('delete', async () => {
    await untilGone(client.call('studio.judges.deleteAnswer', { params: { orgId, judgeId: judge.id, answerId: answer.id } }), () => read(AbortSignal.timeout(10_000)))
    onClose(true)
  })
  const isWaiting = nextOf.length > 0
  return (
    <SettingsDialog
      name="judge-answer" wide="lg" scrollBody title={<span dir="auto">{written(answer.name)}</span>} busy={busy !== null} onClose={() => onClose(isChanged)}
      onSubmit={mayMark && !isDeleting ? () => { if (chosen !== null && chosen !== mark) void send(chosen); else if (chosen !== null && isWaiting) onNext(nextOf[0]!) } : undefined}
      actions={isDeleting ? (
        <>
          <p className="me-auto min-w-0 text-label-sm">{t('studio.judges.mark.deleteAsk')}</p>
          <SecondaryButton onClick={() => setIsDeleting(false)} disabled={busy !== null}>{t('cloud.common.cancel')}</SecondaryButton>
          <DangerButton onClick={() => void remove()} disabled={busy !== null} data-delete-answer="yes">{t('studio.judges.mark.delete')}</DangerButton>
        </>
      ) : (
        <>
          {mayMark && <SecondaryButton onClick={() => setIsDeleting(true)} disabled={busy !== null} className="me-auto" data-delete-answer="">{t('studio.judges.mark.delete')}</SecondaryButton>}
          <SecondaryButton onClick={() => onClose(isChanged)} disabled={busy !== null}>{t('common.close')}</SecondaryButton>
          {mayMark && isWaiting && <SecondaryButton onClick={() => onNext(nextOf[0]!)} disabled={busy !== null} data-skip-answer="">{t('studio.judges.mark.skip')}</SecondaryButton>}
          {mayMark && <PrimaryButton type="submit" disabled={busy !== null || chosen === null || (chosen === mark && !isWaiting)} data-save-mark="">{t(busy === 'mark' ? 'studio.judges.saving' : isWaiting ? 'studio.judges.mark.saveNext' : 'studio.judges.mark.save')}</PrimaryButton>}
        </>
      )}
    >
      <div className="flex min-w-0 flex-col gap-4" data-answer-shown={answer.id}>
        {error !== null && <Refused error={error} />}
        {!value && error === null && <LoadingRows label={t('studio.judges.reading')} />}
        {value && (
          <>
            <section aria-labelledby={`${id}-text`} className="flex min-w-0 flex-col gap-1">
              <h3 ref={first} tabIndex={-1} id={`${id}-text`} className="text-label-sm font-medium outline-none">{t('studio.judges.mark.answer')}</h3>
              {value.text === '' ? <p className="text-secondary">{t('studio.judges.mark.empty')}</p> : <div tabIndex={0} role="group" aria-labelledby={`${id}-text`} dir="auto" className="max-h-72 min-w-0 overflow-y-auto rounded-md border border-border bg-sunken px-3 py-2 whitespace-pre-wrap outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent" data-answer-words="">{written(value.text)}</div>}
            </section>
            {MORE.filter((field) => value[field]).map((field) => (
              <details key={field} className="min-w-0" open={field === 'input' && value[field]!.length < 600}>
                <summary className={SUMMARY}>{t(`studio.judges.texts.${field}`)}</summary>
                <div dir="auto" className="mt-1 max-h-60 overflow-y-auto px-3 py-2 text-label-sm whitespace-pre-wrap wrap-anywhere">{written(value[field]!)}</div>
              </details>
            ))}
            {mayMark && <Marks scale={scale} value={chosen} disabled={busy !== null} onChange={setChosen} least={least} most={most} question={t('studio.judges.mark.how')} />}
            {(!mayMark || mark !== null) && (
              <p className={mayMark ? 'text-label-sm text-secondary' : undefined} data-answer-mark-shown="">{mark === null ? t('studio.judges.people.notMarked') : t(answer.isReady ? 'studio.judges.mark.byWriter' : 'studio.judges.mark.by', { result: resultWords(t, counts, mark), name: nameOr(t, shown.markedBy), time: shown.markedAt ? formatDateTime(shown.markedAt) : '' })}</p>
            )}
            {shown.markIsOld && <p className="text-label-sm text-secondary">{t('studio.judges.mark.old')}</p>}
            <SaidHere>
              {value.said.length > 0 && (
                <section aria-label={t('studio.judges.mark.judgeSaid')} className="flex min-w-0 flex-col gap-2 rounded-lg bg-sunken px-3 py-2" data-judge-said={value.said.length}>
                  <h3 className="text-label-sm font-medium">{t('studio.judges.mark.judgeSaid')}{shown.judged && !shown.judged.agrees && ` ${t('studio.judges.mark.differs')}`}</h3>
                  {value.said.map(({ result, reason }, index) => (
                    <div key={index} className="min-w-0">
                      <p className="font-semibold">{result === null ? t('studio.judges.people.noResult') : resultWords(t, counts, result)}</p>
                      {reason && <p dir="auto" className="text-label-sm whitespace-pre-line wrap-anywhere">{written(reason)}</p>}
                    </div>
                  ))}
                </section>
              )}
            </SaidHere>
          </>
        )}
        <Refused error={refused} />
      </div>
    </SettingsDialog>
  )
}

/** The scale to mark on: a choice for each result, and a number for percent. */
function Marks({ scale, value, onChange, least, most, disabled, question }: { scale: JudgeScale; value: number | null; onChange(result: number): void; least: number; most: number; disabled: boolean; question: string }) {
  const { t } = useTranslation()
  const id = useId()
  if (scale === 'percent') {
    return (
      <Labelled id={id} label={question} hint={t('studio.judges.mark.percentHint')}>
        <input id={id} aria-describedby={`${id}-hint`} type="number" inputMode="numeric" min={0} max={100} step={1} value={value ?? ''} disabled={disabled} onChange={(event) => { if (event.target.value !== '') onChange(Math.min(100, Math.max(0, Math.trunc(event.target.valueAsNumber)))) }} className={`${FIELD} h-9 w-32`} data-mark-percent="" />
      </Labelled>
    )
  }
  const levels = typeof scale === 'object' && 'levels' in scale ? scale.levels : null
  const points = typeof scale === 'object' && 'points' in scale ? scale.points : null
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" disabled={disabled} data-marks="">
      <legend className="mb-1 text-label-sm font-medium">{question}</legend>
      {points && <ul className="flex min-w-0 list-disc flex-col gap-0.5 ps-5 text-label-sm marker:text-accent">{points.map((point, index) => <li key={index} dir="auto" className="wrap-anywhere">{point}</li>)}</ul>}
      <div className={levels ? 'flex min-w-0 flex-col gap-1' : 'flex min-w-0 flex-wrap gap-2'}>
        {Array.from({ length: most - least + 1 }, (_, index) => least + index).map((result) => (
          <label key={result} className={`flex min-h-10 min-w-0 cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 ${value === result ? 'border-accent-solid bg-accent-tint' : 'border-border'}`}>
            <input type="radio" name={id} value={result} checked={value === result} onChange={() => onChange(result)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-mark={result} />
            <span dir="auto" className="min-w-0 wrap-anywhere">{levels ? t('studio.judges.mark.level', { number: formatNumber(result), text: levels[result - 1] }) : points ? t('studio.judges.mark.points', { number: formatNumber(result), most: formatNumber(most) }) : resultWords(t, { kind: 'yes_no' }, result)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
