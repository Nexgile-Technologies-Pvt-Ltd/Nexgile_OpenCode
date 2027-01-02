/** One watch of this person (USE-6): what it waits for, how it is now, what it did at each look, and what can be done with it. */
import { Fragment, useEffect, useId, useRef, useState } from 'react'
import type { NumberWatch, NumberWatchLook } from '@nexgile/platform-client'
import { WholeAmounts } from '@nexgile/ui/whole-amounts'
import { Ask } from '../../cloud/data/kept-parts'
import { NotRead, Pill } from '../../cloud/data/parts'
import { LINK } from '../../cloud/looks'
import { useAnswer } from '../../cloud/use-answer'
import { useStep } from '../../cloud/use-step'
import { formatDateTime, formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { LoadingRows } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { useMapText } from '../../studio/ontology/map-text'
import { entryPath } from '../paths'
import { keptWatch } from './kept'
import type { WatchClient } from './tasks'
import { useFocusAfter } from './use-focus-after'
import { WatchForm } from './WatchForm'
import { becameWords, messageWords, overDays, overWords, ruleWords, stateOf, thenOf, valueWords, watchProblem, whenWords } from './words'

const SMALL = 'min-h-8 px-2.5 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11'

export interface WatchPlace { orgId: string; slug: string; client: WatchClient; /** Nobody else is there who could be told. */ isPersonal: boolean }

export function WatchRow({ place, watch, isNamed, turn = 0, onChanged, onGone, onOld }: {
  place: WatchPlace
  watch: NumberWatch
  /** The name of the number stands there, with the way to it: this is not its page. */
  isNamed: boolean
  /** Counts up with each change of it that was pressed here: it gets the focus, because the button of it may be gone. */
  turn?: number
  onChanged(watch: NumberWatch): void
  onGone(): void
  /** What is shown here is old. `isGone`: it was taken out in another window. */
  onOld(isGone: boolean): void
}) {
  const t = useMapText()
  const { orgId, slug, client } = place
  const id = useId()
  const head = useRef<HTMLParagraphElement>(null)
  const toHead = useFocusAfter(head)
  const [isChanged, setChanged] = useState(() => keptWatch(place.orgId, watch.id, watch.version) !== null)
  const [isLeaving, setLeaving] = useState(false)
  const [isHistory, setHistory] = useState(false)
  const step = useStep()
  useEffect(() => { if (turn > 0) head.current?.focus() }, [turn])
  const { number, paused, last, nextAt } = watch
  const closeForm = () => { setChanged(false); toHead() }
  const say = (act: () => Promise<{ watch: NumberWatch }>) => step.run(async () => {
    try {
      onChanged((await act()).watch)
    } catch (error) {
      const { isOld, gone } = watchProblem(error)
      if (isOld) onOld(gone === true)
      throw error
    }
  })
  const params = { orgId, watchId: watch.id }
  const set = (body: { isPaused: boolean } | { isRight: true }) => say(() => client.call('companyMapWatched.change', { params, body: { ...body, expectedVersion: watch.version } }))
  const value = last && !last.isOld ? valueWords(t, last, watch) : null
  const over = last && overDays(t, last)
  const closed = watch.people.filter(({ mayAsk }) => !mayAsk)
  const mayChange = number.title !== null
  return (
    <li className="flex min-w-0 flex-col gap-2 py-3" data-watch={watch.id} data-watch-state={paused ?? last?.state ?? 'new'}>
      {isNamed && (
        <h3 id={`${id}-number`} className="min-w-0 text-label font-semibold wrap-anywhere">
          {number.title === null ? <span className="text-secondary">{t('companyMap.watched.noName')}</span> : <ShellLink href={entryPath(slug, { kind: 'number', id: number.id })} className="rounded-sm text-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-watch-number=""><span dir="auto">{number.title}</span></ShellLink>}
        </h3>
      )}
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p ref={head} tabIndex={-1} id={`${id}-rule`} className="min-w-0 rounded-sm text-label font-medium outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent" data-watch-rule=""><WholeAmounts>{ruleWords(t, watch.rule, number.unit)}</WholeAmounts></p>
        <Pill said={stateOf(watch)} />
      </div>
      {value !== null && (
        <p className="text-label wrap-anywhere" data-watch-last="">
          <span dir="auto" className="text-title font-semibold tabular-nums"><WholeAmounts>{value}</WholeAmounts></span>{' '}
          <span className="text-label-sm text-secondary">{[over, t('companyMap.watched.lookedAt', { time: formatDateTime(last!.endedAt ?? last!.dueAt) })].filter(Boolean).join(' · ')}</span>
        </p>
      )}
      <dl className="m-0 grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-label-sm">
        {([['over', overWords(t, watch)], ['look', [whenWords(t, watch), ...(nextAt !== null ? [t('companyMap.watched.next', { time: formatDateTime(nextAt) })] : [])].join(' · ')], ['then', thenOf(t, watch)]] as const).map(([part, says]) => (
          <Fragment key={part}><dt className="text-secondary">{t(`companyMap.watched.part.${part}`)}</dt><dd dir="auto" className="m-0 min-w-0 wrap-anywhere" data-watch-says={part}>{says}</dd></Fragment>
        ))}
      </dl>
      <div className="empty:hidden text-label-sm text-secondary">
        {closed.length > 0 && <p className="wrap-anywhere" data-watch-closed="">{t('companyMap.watched.hearLess', { count: closed.length, names: closed.map(({ name }) => name).join(', ') })}</p>}
      </div>
      {paused !== null && paused !== 'person' && (
        <Notice tone="info">
          <div className="flex min-w-0 flex-col items-start gap-2" data-watch-stopped={paused}>
            <p className="wrap-anywhere">{t(`companyMap.watched.stopped.${paused}`)}</p>
            {paused === 'meaning' && mayChange && <SecondaryButton className={SMALL} disabled={step.busy} aria-describedby={`${id}-rule`} onClick={() => set({ isRight: true })} data-watch-right="">{t('companyMap.watched.isRight')}</SecondaryButton>}
          </div>
        </Notice>
      )}
      {last && !last.isOld && last.message !== null && (last.state === 'waiting' || last.state === 'left_out' || last.state === 'failed' || last.state === 'few') && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-watch-message="">{messageWords(t, last.message)}</p>}
      {step.error !== null && <div data-watch-refused="row"><RequestError problem={watchProblem(step.error)} /></div>}
      {isChanged && mayChange ? (
        <div className="rounded-md border border-border p-3">
          <WatchForm key={watch.id} place={place} number={{ ...number, title: number.title! }} before={watch} onSaved={(next) => { closeForm(); onChanged(next) }} onOld={onOld} onCancel={closeForm} />
        </div>
      ) : (
        <div role="group" aria-labelledby={isNamed ? `${id}-number ${id}-rule` : `${id}-rule`} className="flex min-w-0 flex-wrap items-center gap-2">
          {paused === null && <SecondaryButton className={SMALL} disabled={step.busy || last?.state === 'waiting'} onClick={() => say(() => client.call('companyMapWatched.lookNow', { params }))} data-watch-look="">{t('companyMap.watched.lookNow')}</SecondaryButton>}
          {mayChange && <SecondaryButton className={SMALL} disabled={step.busy} onClick={() => { step.clear(); setChanged(true) }} data-watch-change="">{t('companyMap.watched.change')}</SecondaryButton>}
          {paused === null && <SecondaryButton className={SMALL} disabled={step.busy} onClick={() => set({ isPaused: true })} data-watch-pause="">{t('companyMap.watched.pause')}</SecondaryButton>}
          {paused !== null && paused !== 'meaning' && <SecondaryButton className={SMALL} disabled={step.busy} onClick={() => set({ isPaused: false })} data-watch-go-on="">{t('companyMap.watched.goOn')}</SecondaryButton>}
          <SecondaryButton className={SMALL} disabled={step.busy} onClick={() => setLeaving(true)} data-watch-take-out="">{t('companyMap.watched.takeOut')}</SecondaryButton>
        </div>
      )}
      {last !== null && (
        <details className="min-w-0" open={isHistory} onToggle={({ currentTarget }) => setHistory(currentTarget.open)} data-watch-history="">
          <summary aria-describedby={`${id}-rule`} className={`${LINK} w-fit cursor-pointer pointer-coarse:py-2.5`}>{t('companyMap.watched.history')}</summary>
          {isHistory && <Looks place={place} watch={watch} />}
        </details>
      )}
      {isLeaving && (
        <Ask
          name="watch-take-out" title={t('companyMap.watched.takeOutTitle')} button={t('companyMap.watched.takeOut')} problemOf={watchProblem} onClose={() => setLeaving(false)}
          about={watch.tasks.length > 0 ? t('companyMap.watched.takeOutTasks', { count: watch.tasks.length, number: formatNumber(watch.tasks.length) }) : t('companyMap.watched.takeOutAbout')}
          act={async () => { await client.call('companyMapWatched.remove', { params }).catch((error: unknown) => { if (!watchProblem(error).gone) throw error }); setLeaving(false); onGone() }}
        />
      )}
    </li>
  )
}

/** What came of its last looks, the newest first. */
function Looks({ place: { orgId, client }, watch }: { place: WatchPlace; watch: NumberWatch }) {
  const t = useMapText()
  const read = useAnswer(`${watch.id} ${watch.last?.id} ${watch.last?.state} ${watch.version}`, async (signal) => (await client.call('companyMapWatched.one', { params: { orgId, watchId: watch.id } }, { signal })).looks)
  if (read.value === null) return read.error === null ? <LoadingRows label={t('companyMap.loading')} className="py-2" /> : <NotRead error={read.error} reading={read.reading} onRetry={read.again} describe={watchProblem} />
  const withRows = read.value.some(({ rows }) => rows !== null)
  return (
    <div role="region" tabIndex={0} aria-label={t('companyMap.watched.history')} className="mt-2 max-h-80 min-w-0 overflow-auto rounded-md border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
      <table className="w-full text-start text-label-sm">
        <thead className="sticky top-0 bg-sunken text-secondary"><tr>{['time', 'value', ...(withRows ? ['rows'] : []), 'became'].map((name) => <th key={name} scope="col" className="px-3 py-1.5 text-start font-medium">{t(`companyMap.watched.column.${name}`)}</th>)}</tr></thead>
        <tbody>{read.value.map((look) => <LookRow key={look.id} look={look} watch={watch} withRows={withRows} />)}</tbody>
      </table>
    </div>
  )
}
function LookRow({ look, watch, withRows }: { look: NumberWatchLook; watch: NumberWatch; withRows: boolean }) {
  const t = useMapText()
  const over = overDays(t, look)
  return (
    <tr className="border-t border-border align-top" data-look={look.state}>
      <td className="px-3 py-1.5">{formatDateTime(look.dueAt)}{over && <span className="block text-secondary">{over}</span>}</td>
      <td dir="auto" className="px-3 py-1.5 font-medium tabular-nums">{valueWords(t, look, watch) ?? <><span aria-hidden="true">–</span><span className="sr-only">{t('companyMap.watched.notKnown')}</span></>}</td>
      {withRows && <td className="px-3 py-1.5 tabular-nums">{look.rows === null ? '' : formatNumber(look.rows)}</td>}
      <td className="px-3 py-1.5 wrap-anywhere">{look.isOld && <span className="block text-secondary" data-look-old="">{t('companyMap.watched.old')}</span>}{becameWords(t, look)}{look.message !== null && <span dir="auto" className="block text-secondary">{messageWords(t, look.message)}</span>}</td>
    </tr>
  )
}
