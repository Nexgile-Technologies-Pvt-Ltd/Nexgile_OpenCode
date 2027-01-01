/**
 * One step that decides between classes, with its marked cases (FLW-6): people say which class is right, the model says how sure it is of the
 * same cases without the marks, and the page says what a score is worth. What the model said is never shown before a case is marked.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert } from 'lucide-react'
import { filePath } from '@nexgile/agent-spec/schema'
import { ENOUGH_CASES } from '@nexgile/agent-spec/scores'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioClassCase, StudioClassList, StudioClassMeasurement } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatDateTime, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { LoadingRows } from '../../shell/LoadingState'
import { LINK, SaidHere } from '../changes/parts'
import type { Editing } from '../edit/use-editing'
import type { StudioClient } from '../home-store'
import { BADGE, Card, Refused, Segments } from '../judges/parts'
import { useOnce } from '../once'
import { useStep } from '../release/parts'
import { nameOr } from '../release/words'
import { dollars } from '../runtimes/runtime-words'
import { useKeptFresh } from '../tests/use-kept'
import { numberWords } from '../words'
import { AddCases } from './AddCases'
import { MarkCase } from './MarkCase'
import { MeasureScores } from './MeasureScores'
import { differs, isMarked, worthOf, type ClassStep } from './steps'
import { classesProblem, classTitle } from './words'
import { Worth } from './Worth'

interface StepScoresProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  orgSlug: string
  of: ClassStep
  /** Null: this person can look, and change nothing. */
  editing: Editing | null
  /** Cases of steps that the package does not have any more. */
  gone: StudioClassList['steps']
  heading: RefObject<HTMLHeadingElement>
  /** The way to the step in the picture, and what is not saved. */
  head: ReactNode
  onSay(words: string): void
  /** The project has a newer version than this page. */
  onStale(): void
  /** Cases came, went or were measured. */
  onChanged(): void
}

type Which = 'all' | 'differ' | 'open'
const PAGE = 25
/** So often the page looks while the model is at work. */
const LOOK_MS = 3_000
const isOpen = (measurement: StudioClassMeasurement | null): boolean => measurement !== null && (measurement.state === 'waiting' || measurement.state === 'running')

export function StepScores({ client, params: { orgId, projectId }, orgSlug, of: { workflow, within, step }, editing, gone, heading, head, onSay, onStale, onChanged }: StepScoresProps) {
  const { t } = useTranslation()
  const mayEdit = editing !== null
  const params = useMemo(() => ({ orgId, projectId, workflow, step: step.id }), [orgId, projectId, workflow, step.id])
  const read = useCallback((signal: AbortSignal) => client.call('studio.classes.get', { params }, { signal }), [client, params])
  const { value, error, again } = useKeptFresh(read)
  const [dialog, setDialog] = useState<'add' | 'measure' | 'empty' | { one: string; isRow: boolean } | null>(null)
  const [which, setWhich] = useState<Which>('all')
  const [most, setMost] = useMoreLines(PAGE)
  const { busy, error: refused, run } = useStep(again, classesProblem)
  const once = useOnce()
  const measurement = value?.measurement ?? null
  const isRunning = isOpen(measurement)
  useEffect(() => {
    if (!isRunning) return
    const timer = setInterval(again, LOOK_MS)
    return () => clearInterval(timer)
  }, [isRunning, again])
  const cases = useMemo(() => value?.cases ?? [], [value])
  const worth = useMemo(() => value && worthOf(step, value), [step, value])
  const unmarked = useMemo(() => cases.filter((one) => !isMarked(step, one)), [cases, step])
  const differ = useMemo(() => cases.filter((one) => isMarked(step, one) && differs(one)), [cases, step])
  const marked = cases.length - unmarked.length
  const shown = which === 'differ' ? differ : which === 'open' ? unmarked : cases
  const row = typeof dialog === 'object' && dialog ? cases.find(({ id }) => id === dialog.one) : undefined
  const title = written(step.title)
  const changed = () => { again(); onChanged() }
  const close = (isChanged: boolean) => {
    setDialog(null)
    if (isChanged) changed()
  }
  const stop = () => void run('stop', async () => {
    await client.call('studio.classes.stop', { params: { ...params, id: measurement!.id } })
    onSay(t('studio.judges.measure.stopped'))
    again()
  })
  const take = (from: StudioClassList['steps'][number]) => void run('take', async () => {
    const body = { workflow: from.workflow, step: from.step }
    await once(body, (idempotencyKey) => client.call('studio.classes.take', { params, body }, { idempotencyKey }))
    onSay(t('studio.classes.did.taken', { count: from.cases, number: formatNumber(from.cases) }))
    changed()
  })
  // the button that began it is gone when the last case has its mark, and the next thing to do gets the focus
  const didMarkLast = useRef(false)
  const isNoneWaiting = unmarked.length === 0
  useEffect(() => {
    if (!isNoneWaiting || !didMarkLast.current) return
    didMarkLast.current = false
    focusSoon(() => document.querySelector<HTMLElement>('[data-judges-part="worth"] [data-measure]:enabled'))
  }, [isNoneWaiting])
  const allMarked = () => {
    didMarkLast.current = true
    onSay(t('studio.classes.did.marked'))
    close(true)
  }
  const place = { do: 'setField' as const, file: filePath('workflows', workflow), step: step.id, path: ['set_right'] }
  return (
    <>
      <div className="flex min-w-0 flex-col gap-1">
        <h2 ref={heading} tabIndex={-1} dir="auto" className="text-title font-semibold outline-none wrap-anywhere">{t('studio.classes.titleOf', { title })}</h2>
        <p dir="auto" className="text-secondary wrap-anywhere">{t('studio.classes.of', { question: written(step.question ?? step.title), workflow: written(within) })}</p>
      </div>
      {head}
      <Refused error={refused} problemOf={classesProblem} />
      <Card
        name="worth" title={t('studio.classes.worth.title')}
        aside={mayEdit && value && (isRunning
          ? <SecondaryButton onClick={stop} disabled={busy !== null} data-stop-measuring="">{t('studio.judges.measure.stop')}</SecondaryButton>
          : <PrimaryButton onClick={() => setDialog('measure')} disabled={marked === 0} data-measure="">{t('studio.judges.measure.button')}</PrimaryButton>)}
      >
        <p className="text-label-sm text-secondary">{t('studio.classes.about', { enough: formatNumber(ENOUGH_CASES) })}</p>
        {error !== null && <><Refused error={error} problemOf={classesProblem} /><SecondaryButton onClick={again} className="w-fit">{t('common.retry')}</SecondaryButton></>}
        {!value && error === null && <LoadingRows label={t('studio.classes.reading')} />}
        <SaidHere>{measurement && isRunning && <Running measurement={measurement} />}</SaidHere>
        {measurement && !isRunning && <Measured measurement={measurement} />}
        {value && worth && (
          <Worth
            step={step} worth={worth} isLocked={editing?.isLocked ?? true}
            onSet={editing && ((next) => {
              const done = editing.run({ ...place, value: next === undefined ? undefined : { cases: next.cases, of: next.of, points: next.points.map(({ said, right }) => ({ said, right })) } }, t(next === undefined ? 'studio.classes.did.unset' : 'studio.classes.did.set', { title }))
              if (done) onSay(t(next === undefined ? 'studio.classes.did.unset' : 'studio.classes.did.set', { title }))
            })}
          />
        )}
      </Card>
      {value && (
        <Card name="cases" title={t('studio.classes.cases.title')}>
          <p className="text-label-sm" data-cases-count={cases.length} data-cases-marked={marked}>
            {cases.length === 0 ? t('studio.classes.cases.none') : t('studio.classes.cases.marked', { count: cases.length, number: formatNumber(cases.length), marked: formatNumber(marked) })}
            {cases.length > 0 && marked < ENOUGH_CASES && ` ${t('studio.classes.cases.moreNeeded', { count: ENOUGH_CASES - marked, number: formatNumber(ENOUGH_CASES - marked) })}`}
          </p>
          {mayEdit && cases.length === 0 && gone.map((from) => (
            <div key={`${from.workflow} ${from.step}`} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border px-3 py-2 text-label-sm" data-gone-step={from.step}>
              <p dir="auto" className="min-w-0 flex-1 basis-60 wrap-anywhere">{t('studio.classes.gone.of', { count: from.cases, number: formatNumber(from.cases), step: from.step, workflow: from.workflow })}</p>
              <SecondaryButton onClick={() => take(from)} disabled={busy !== null} aria-label={t('studio.classes.gone.takeOf', { step: from.step })} data-take-cases={from.step}>{t('studio.classes.gone.take')}</SecondaryButton>
            </div>
          ))}
          {mayEdit && (
            <div className="flex min-w-0 flex-wrap gap-2">
              {unmarked.length > 0 && <PrimaryButton onClick={() => setDialog({ one: unmarked[0]!.id, isRow: false })} data-mark-next={unmarked.length}>{t('studio.classes.cases.mark', { count: unmarked.length, number: formatNumber(unmarked.length) })}</PrimaryButton>}
              <SecondaryButton onClick={() => setDialog('add')} disabled={cases.length >= value.limit} data-add-cases="">{t('studio.classes.cases.add')}</SecondaryButton>
              {cases.length > 0 && <SecondaryButton onClick={() => setDialog('empty')} disabled={isRunning} data-empty-cases="">{t('studio.classes.cases.deleteAll')}</SecondaryButton>}
            </div>
          )}
          {(differ.length > 0 || (unmarked.length > 0 && marked > 0) || which !== 'all') && (
            <Segments<Which>
              name="cases" label={t('studio.classes.cases.which')} value={which} onChange={(next) => { setWhich(next); setMost(PAGE) }}
              options={[['all', t('studio.judges.people.all')], ...(differ.length > 0 || which === 'differ' ? [['differ', t('studio.judges.people.differ', { number: formatNumber(differ.length) })] as const] : []), ...(unmarked.length > 0 || which === 'open' ? [['open', t('studio.judges.people.open', { number: formatNumber(unmarked.length) })] as const] : [])]}
            />
          )}
          {cases.length > 0 && (shown.length === 0 ? <p className="text-label-sm text-secondary">{t('studio.classes.cases.noneOfThese')}</p> : (
            <table className="w-full table-fixed border-collapse" data-cases={shown.length}>
              <caption className="sr-only">{t('studio.classes.cases.caption')}</caption>
              <thead>
                <tr className="border-b border-border text-label-sm text-secondary">
                  <th scope="col" className="py-2 pe-2 text-start font-medium">{t('studio.classes.mark.case')}</th>
                  <th scope="col" className="w-[24%] py-2 pe-2 text-start font-medium">{t('studio.classes.cases.right')}</th>
                  <th scope="col" className="w-[30%] py-2 text-start font-medium">{t('studio.classes.mark.modelSaid')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.slice(0, most).map((one) => (
                  <tr key={one.id} className="border-b border-border align-top last:border-0" data-case={one.id}>
                    <th scope="row" className="min-w-0 py-2 pe-2 text-start font-normal">
                      <button type="button" onClick={() => setDialog({ one: one.id, isRow: true })} dir="auto" className={`${LINK} line-clamp-2 text-start wrap-anywhere`} data-open-case={one.id}>{written(one.excerpt)}</button>
                    </th>
                    <td dir="auto" className="py-2 pe-2 wrap-anywhere" data-case-class={one.class ?? ''}>{one.class === null ? t('studio.judges.people.notMarked') : isMarked(step, one) ? classTitle(step, one.class) : t('studio.classes.cases.goneClass', { class: one.class })}</td>
                    <td className="py-2 tabular-nums" data-case-said={one.said?.class ?? ''}><Said one={one} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
          {shown.length > most && <SecondaryButton onClick={() => setMost(most + 100)} className="w-fit" data-more-cases="">{t('studio.judges.list.more', { shown: formatNumber(most), all: formatNumber(shown.length) })}</SecondaryButton>}
        </Card>
      )}
      {dialog === 'add' && value && <AddCases client={client} params={params} step={step} room={value.limit - cases.length} onClose={() => setDialog(null)} onAdded={(count) => { setWhich('all'); onSay(t('studio.classes.did.added', { count, number: formatNumber(count) })); close(true) }} />}
      {dialog === 'measure' && value && (
        <MeasureScores client={client} params={params} orgSlug={orgSlug} step={step} places={value.places} last={measurement} cases={marked} onStale={onStale} onClose={() => setDialog(null)} onStarted={() => { setDialog(null); again() }} />
      )}
      {dialog === 'empty' && (
        <ConfirmDialog
          danger name="delete-cases" title={t('studio.classes.delete.title', { count: cases.length, number: formatNumber(cases.length) })} description={<p>{t('studio.classes.delete.about')}</p>}
          confirmLabel={t('studio.classes.delete.yes')} busyLabel={t('studio.classes.saving')} onClose={() => setDialog(null)} describe={(caught) => { const { key, values } = classesProblem(t, caught); return { key, values } }}
          onConfirm={async () => {
            await client.call('studio.classes.delete', { params, body: { cases: cases.map(({ id }) => id) } })
            setWhich('all')
            onSay(t('studio.classes.did.deleted'))
            close(true)
          }}
        />
      )}
      {row && (
        <MarkCase
          key={row.id} client={client} params={params} step={step} one={row} mayEdit={mayEdit}
          // From the button, one after the other. From a line, this one alone
          nextOf={typeof dialog === 'object' && dialog && !dialog.isRow ? unmarked.filter(({ id }) => id !== row.id).map(({ id }) => id) : []}
          onNext={(id) => { again(); setDialog({ one: id, isRow: false }) }}
          onClose={close}
          onMarked={() => (unmarked.some(({ id }) => id !== row.id) ? close(true) : allMarked())}
        />
      )}
    </>
  )

  function Said({ one }: { one: StudioClassCase }) {
    if (one.said === null) return <span className="text-secondary">{t('studio.judges.people.notJudged')}</span>
    const { class: chosen, score } = one.said
    if (chosen === null || score === null) return t('studio.judges.people.noResult')
    return (
      <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span dir="auto" className="wrap-anywhere">{t('studio.classes.cases.said', { class: classTitle(step, chosen), score: numberWords(score) })}</span>
        {differs(one) && isMarked(step, one) && <span className={`${BADGE} gap-1 border border-[color:var(--info-solid,var(--border-control))] bg-sunken`} data-look-at-it=""><TriangleAlert aria-hidden="true" className="size-3.5" />{t('studio.classes.cases.wrong')}</span>}
      </span>
    )
  }
}

function Running({ measurement: { state, runtime, area, cases } }: { measurement: StudioClassMeasurement }) {
  const { t } = useTranslation()
  return (
    <p dir="auto" className="rounded-md bg-fill-selected px-3 py-2 text-label-sm wrap-anywhere" data-measuring={state}>
      {t(state === 'waiting' ? 'studio.classes.measure.waiting' : 'studio.classes.measure.running', { runtime, area, count: cases, number: formatNumber(cases) })} {t('studio.judges.measure.leave')}
    </p>
  )
}

function Measured({ measurement: { state, message, none, model, costUsd, startedAt, endedAt, startedBy, runtime, area } }: { measurement: StudioClassMeasurement }) {
  const { t } = useTranslation()
  const by = t('studio.judges.measure.by', { name: nameOr(t, startedBy), runtime, area, time: formatDateTime(endedAt ?? startedAt) })
  if (state === 'stopped') return <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-measured="stopped">{t('studio.judges.measure.wasStopped')} {by}</p>
  if (state === 'failed') return <Notice><p dir="auto" className="wrap-anywhere" data-measured="failed"><span className="font-medium">{t('studio.judges.measure.failed')}</span> {message}</p></Notice>
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-measured="done">
      {none > 0 && <p data-without-result={none}>{t('studio.classes.measure.none', { count: none, number: formatNumber(none) })}</p>}
      <p dir="auto" className="text-secondary wrap-anywhere">{by} {model && t('studio.judges.measure.model', { model })} {costUsd !== null && t('studio.judges.measure.cost', { cost: dollars(costUsd) })}</p>
    </div>
  )
}
