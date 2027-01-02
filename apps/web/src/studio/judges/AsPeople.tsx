/**
 * "Does it judge as people do?" (QUA-1): somebody marks answers, the judge gets the same ones without the marks, and both stand beside each
 * other. What the judge said is never shown to whoever has not marked the answer yet.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert } from 'lucide-react'
import { ENOUGH_MARKS } from '@nexgile/agent-spec/judges'
import type { JudgeScale } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioJudgeAnswer, StudioJudgeInfo, StudioJudgeMeasurement } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatDateTime, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { LoadingRows } from '../../shell/LoadingState'
import { LINK, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { useStep } from '../release/parts'
import { nameOr } from '../release/words'
import { dollars } from '../runtimes/runtime-words'
import { useKeptFresh } from '../tests/use-kept'
import { AddAnswers } from './AddAnswers'
import { MarkAnswer } from './MarkAnswer'
import { Measure } from './Measure'
import { BADGE, Card, Refused, Segments } from './parts'
import { agreementWords, judgesProblem, resultWords } from './words'

interface AsPeopleProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  orgSlug: string
  judge: StudioJudgeInfo
  /** Null: this page does not know the scale, which a newer program may have. */
  scale: JudgeScale | null
  mayEdit: boolean
  onSay(words: string): void
  /** The numbers of the judge are other ones now. */
  onChanged(): void
}

type Which = 'all' | 'differ' | 'open'
const PAGE = 25
/** So often the page looks while the judge is at work. */
const LOOK_MS = 3_000
const isOpen = (measurement: StudioJudgeMeasurement | null): boolean => measurement !== null && (measurement.state === 'waiting' || measurement.state === 'running')

export function AsPeople({ client, params, orgSlug, judge, scale, mayEdit, onSay, onChanged }: AsPeopleProps) {
  const { t } = useTranslation()
  const { orgId } = params
  // eslint-disable-next-line react-hooks/exhaustive-deps -- another version counts in another way, so its marks and its results are other ones
  const read = useCallback((signal: AbortSignal) => client.call('studio.judges.answers', { params: { orgId, judgeId: judge.id } }, { signal }), [client, orgId, judge.id, judge.version])
  const { value, error, again } = useKeptFresh(read)
  const [dialog, setDialog] = useState<'add' | 'measure' | { answer: string; isRow: boolean } | null>(null)
  const [which, setWhich] = useState<Which>('all')
  const [most, setMost] = useMoreLines(PAGE)
  const { busy, error: refused, run } = useStep(again, judgesProblem)
  const measurement = value?.measurement ?? null
  const isRunning = isOpen(measurement)
  useEffect(() => {
    if (!isRunning) return
    const timer = setInterval(again, LOOK_MS)
    return () => clearInterval(timer)
  }, [isRunning, again])
  // The share of the list comes with the result
  const was = useRef(isRunning)
  useEffect(() => {
    if (was.current && !isRunning) onChanged()
    was.current = isRunning
  }, [isRunning, onChanged])
  const answers = useMemo(() => value?.answers ?? [], [value])
  const marked = answers.filter(({ mark, markIsOld }) => mark !== null && !markIsOld).length
  const unmarked = answers.filter(({ mark, markIsOld, isReady }) => !isReady && (mark === null || markIsOld))
  const differ = answers.filter(({ judged }) => judged !== null && !judged.agrees)
  const shown = which === 'differ' ? differ : which === 'open' ? unmarked : answers
  const row = typeof dialog === 'object' && dialog ? answers.find(({ id }) => id === dialog.answer) : undefined
  const stop = () => void run('stop', async () => {
    if (!measurement?.projectId) return
    await client.call('studio.judges.stop', { params: { orgId, projectId: measurement.projectId, judgeId: judge.id, id: measurement.id } })
    onSay(t('studio.judges.measure.stopped'))
    again()
  })
  const close = (isChanged: boolean) => {
    setDialog(null)
    if (isChanged) { again(); onChanged() }
  }
  /** The last answer that waited has its mark. */
  const didMarkLast = useRef(false)
  const allMarked = () => {
    didMarkLast.current = true
    onSay(t('studio.judges.did.marked'))
    close(true)
  }
  // the button that began it is gone then, and the next thing to do gets the focus
  const isNoneWaiting = unmarked.length === 0
  useEffect(() => {
    if (!isNoneWaiting || !didMarkLast.current) return
    didMarkLast.current = false
    focusSoon(() => document.querySelector<HTMLElement>('[data-judges-part="as-people"] [data-measure]:enabled'))
  }, [isNoneWaiting])
  const showsMarks = answers.length > 0
  return (
    <Card
      name="as-people" title={t('studio.judges.people.title')}
      aside={mayEdit && value && (isRunning
        // one that somebody started in a project that this person does not see goes on without them
        ? measurement?.projectId && <SecondaryButton onClick={stop} disabled={busy !== null} data-stop-measuring="">{t('studio.judges.measure.stop')}</SecondaryButton>
        : <PrimaryButton onClick={() => setDialog('measure')} disabled={marked === 0} data-measure="">{t('studio.judges.measure.button')}</PrimaryButton>)}
    >
      <p className="text-label-sm text-secondary">{judge.isReady ? value && t('studio.judges.people.aboutReady', { number: formatNumber(answers.filter(({ isReady }) => isReady).length) }) : t('studio.judges.people.about', { enough: formatNumber(ENOUGH_MARKS) })}</p>
      {error !== null && <><Refused error={error} /><SecondaryButton onClick={again} className="w-fit">{t('common.retry')}</SecondaryButton></>}
      {!value && error === null && <LoadingRows label={t('studio.judges.people.reading')} />}
      <SaidHere>{measurement && isRunning && <Running measurement={measurement} />}</SaidHere>
      {measurement && !isRunning && <Measured measurement={measurement} judge={judge} />}
      <Refused error={refused} />
      {value && (
        <p className="text-label-sm" data-answers-marked={marked}>
          {answers.length === 0 ? t('studio.judges.people.none') : t('studio.judges.people.marked', { count: answers.length, number: formatNumber(answers.length), marked: formatNumber(marked) })}
          {marked > 0 && marked < ENOUGH_MARKS && ` ${t('studio.judges.people.moreNeeded', { count: ENOUGH_MARKS - marked, number: formatNumber(ENOUGH_MARKS - marked) })}`}
          {answers.some(({ markIsOld }) => markIsOld) && ` ${t('studio.judges.people.oldMarks')}`}
        </p>
      )}
      {mayEdit && value && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {unmarked.length > 0 && scale && <SecondaryButton onClick={() => setDialog({ answer: unmarked[0]!.id, isRow: false })} data-mark-next={unmarked.length}>{t('studio.judges.people.mark', { count: unmarked.length, number: formatNumber(unmarked.length) })}</SecondaryButton>}
          <SecondaryButton onClick={() => setDialog('add')} disabled={answers.filter(({ isReady }) => !isReady).length >= value.limit} data-add-answers="">{t('studio.judges.people.add')}</SecondaryButton>
        </div>
      )}
      {showsMarks && (differ.length > 0 || unmarked.length > 0) && (
        <Segments
          name="answers" label={t('studio.judges.people.which')} value={which} onChange={(next) => { setWhich(next); setMost(PAGE) }}
          options={[['all', t('studio.judges.people.all')], ...(differ.length > 0 || which === 'differ' ? [['differ', t('studio.judges.people.differ', { number: formatNumber(differ.length) })] as const] : []), ...(unmarked.length > 0 || which === 'open' ? [['open', t('studio.judges.people.open', { number: formatNumber(unmarked.length) })] as const] : [])]}
        />
      )}
      {showsMarks && (shown.length === 0 ? <p className="text-label-sm text-secondary">{t('studio.judges.people.noneOfThese')}</p> : (
        <table className="w-full table-fixed border-collapse" data-answers={shown.length}>
          <caption className="sr-only">{t('studio.judges.people.caption')}</caption>
          <thead>
            <tr className="border-b border-border text-label-sm text-secondary">
              <th scope="col" className="py-2 pe-2 text-start font-medium">{t('studio.judges.people.answer')}</th>
              <th scope="col" className="w-[18%] py-2 pe-2 text-start font-medium">{t('studio.judges.people.you')}</th>
              <th scope="col" className="w-[36%] py-2 text-start font-medium">{t('studio.judges.people.judge')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, most).map((answer) => (
              <tr key={answer.id} className="border-b border-border align-top last:border-0" data-answer={answer.name}>
                <th scope="row" className="min-w-0 py-2 pe-2 text-start font-normal">
                  <button type="button" onClick={() => setDialog({ answer: answer.id, isRow: true })} dir="auto" className={`${LINK} text-start wrap-anywhere`} data-open-answer={answer.id}>{written(answer.name)}</button>
                </th>
                <td className="py-2 pe-2 tabular-nums" data-answer-mark="">{markWords(answer)}</td>
                <td className="py-2 tabular-nums" data-answer-judged=""><Judged answer={answer} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
      {shown.length > most && <SecondaryButton onClick={() => setMost(most + 100)} className="w-fit" data-more-answers="">{t('studio.judges.list.more', { shown: formatNumber(most), all: formatNumber(shown.length) })}</SecondaryButton>}
      {dialog === 'add' && value && <AddAnswers client={client} orgId={orgId} judgeId={judge.id} looksAt={judge.looksAt} onClose={() => setDialog(null)} onAdded={(count) => { setDialog(null); onSay(t('studio.judges.did.added', { count, number: formatNumber(count) })); again() }} />}
      {dialog === 'measure' && value && (
        <Measure client={client} params={params} orgSlug={orgSlug} judge={judge} places={value.places} last={measurement} answers={answers.filter(({ mark, markIsOld }) => mark !== null && !markIsOld).length} onClose={() => setDialog(null)} onStarted={() => { setDialog(null); again() }} />
      )}
      {row && scale && (
        <MarkAnswer
          key={row.id} client={client} orgId={orgId} judge={judge} scale={scale} answer={row} mayEdit={mayEdit}
          // From the button, one after the other. From a line, this one alone
          nextOf={typeof dialog === 'object' && dialog && !dialog.isRow ? unmarked.filter(({ id }) => id !== row.id).map(({ id }) => id) : []}
          onNext={(id) => { again(); setDialog(id === null ? null : { answer: id, isRow: false }) }}
          onClose={close}
          onMarked={() => (unmarked.some(({ id }) => id !== row.id) ? close(true) : allMarked())}
        />
      )}
    </Card>
  )

  function markWords({ mark, markIsOld }: StudioJudgeAnswer): string {
    if (mark === null) return t('studio.judges.people.notMarked')
    return markIsOld ? t('studio.judges.people.markOld') : resultWords(t, judge.counts, mark)
  }
  function Judged({ answer: { judged } }: { answer: StudioJudgeAnswer }) {
    if (judged === null) return <span className="text-secondary">{t('studio.judges.people.notJudged')}</span>
    return (
      <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
        {judged.result === null ? t('studio.judges.people.noResult') : resultWords(t, judge.counts, judged.result)}
        {!judged.agrees && <span className={`${BADGE} gap-1 border border-[color:var(--info-solid,var(--border-control))] bg-sunken`} data-look-at-it=""><TriangleAlert aria-hidden="true" className="size-3.5" />{t('studio.judges.people.lookAtIt')}</span>}
      </span>
    )
  }
}

function Running({ measurement: { state, runtime, area, answers, times } }: { measurement: StudioJudgeMeasurement }) {
  const { t } = useTranslation()
  return (
    <p dir="auto" className="rounded-md bg-fill-selected px-3 py-2 text-label-sm wrap-anywhere" data-measuring={state}>
      {t(state === 'waiting' ? 'studio.judges.measure.waiting' : 'studio.judges.measure.running', { runtime, area, count: answers, number: formatNumber(answers) })} {times > 1 && t('studio.judges.measure.timesEach', { times: formatNumber(times) })} {t('studio.judges.measure.leave')}
    </p>
  )
}

function Measured({ measurement, judge }: { measurement: StudioJudgeMeasurement; judge: StudioJudgeInfo }) {
  const { t } = useTranslation()
  const { state, message, compared, agreed, none, steady, times, answers, model, costUsd, endedAt, startedBy, runtime, area } = measurement
  const by = t('studio.judges.measure.by', { name: nameOr(t, startedBy), runtime, area, time: formatDateTime(endedAt ?? measurement.startedAt) })
  if (state === 'stopped') return <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-measured="stopped">{t('studio.judges.measure.wasStopped')} {by}</p>
  if (state === 'failed') return <Notice><p dir="auto" className="wrap-anywhere" data-measured="failed"><span className="font-medium">{t('studio.judges.measure.failed')}</span> {message}</p></Notice>
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg bg-sunken px-3 py-2" data-measured="done" data-compared={compared} data-agreed={agreed}>
      <p className="font-semibold">{compared < ENOUGH_MARKS ? t('studio.judges.measure.few', { count: compared, number: formatNumber(compared), agreed: formatNumber(agreed), enough: formatNumber(ENOUGH_MARKS) }) : t('studio.judges.measure.share', { share: agreementWords(t, judge.counts, { compared, agreed }), agreed: formatNumber(agreed), number: formatNumber(compared) })}</p>
      {none > 0 && <p className="text-label-sm">{t('studio.judges.measure.none', { count: none, number: formatNumber(none) })}</p>}
      {steady !== null && <p className="text-label-sm" data-steady={steady}>{t('studio.judges.measure.steady', { count: answers, number: formatNumber(answers), steady: formatNumber(steady), times: formatNumber(times) })}</p>}
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{by} {model && t('studio.judges.measure.model', { model })} {costUsd !== null && t('studio.judges.measure.cost', { cost: dollars(costUsd) })}</p>
    </div>
  )
}
