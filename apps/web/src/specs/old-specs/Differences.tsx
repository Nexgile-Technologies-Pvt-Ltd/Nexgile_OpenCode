/**
 * OLD-4: the differences between the code and the old handbooks, of one kind and state, the most money first: both sides beside each other,
 * and for people who edit the documents a box at each one, to say of several together who is right. What was said can be taken back.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { OLD_SPEC_DIFFERENCE_LIMITS, OLD_SPEC_DIFFERENCE_STATES, type OldSpecDecided, type OldSpecDifference, type OldSpecDifferenceKind, type OldSpecDifferenceState, type OldSpecOutcome } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatDate, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK, SPECS_PANEL } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useSendOf } from '../hooks/use-send'
import { POINT_STATE_KEYS } from '../open-points/model'
import { openPointPath, testBugPath } from '../paths'
import { DecideDialog } from './DecideDialog'
import { ANSWER_KEYS, bugNumber, countsOf, DIFFERENCE_STATE_KEYS, differencesProblem, KIND_KEYS, mayChoose, nameOfDifference, placesOfTwins } from './differences-model'
import { DifferencesFilter, type DifferencesFilterState } from './DifferencesFilter'
import type { DifferencesHref } from './KindBars'
import { TwoSides } from './TwoSides'
import type { Place } from './parts'
import type { DifferenceNumbers, PlanParams, useDifferences } from './useDifferences'

const LIMIT = OLD_SPEC_DIFFERENCE_LIMITS.atOnce
/** From so many on, a list has something to find one with. */
const FILTER_FROM = 6
export const differenceRowId = (id: string) => `old-difference-${id}`

/** What was said of a difference, by whom and when, and what came of it. */
export function Said({ difference: d, at }: { difference: Pick<OldSpecDifference, 'state' | 'decision' | 'point' | 'outdated'>; at: Place }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { decision, point, outdated } = d
  const nameOf = (person: { name: string | null } | null) => person?.name ?? t('specs.members.unnamed')
  const date = decision && formatDate(decision.at, { locale })
  if (!decision && !point && !outdated) return null
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm wrap-anywhere" data-old-difference-said={decision?.outcome ?? (point ? 'point' : 'outdated')}>
      {decision?.outcome === 'expert' && (
        <p>
          {t('specs.oldSpecs.difference.expertAsked', { name: nameOf(decision.expert), date: date! })}
          {decision.answer !== null && <> <span data-old-difference-answer={decision.answer}>{t(ANSWER_KEYS[decision.answer])}</span></>}
        </p>
      )}
      {decision && decision.outcome !== 'expert' && <p>{t(decision.outcome === 'code' ? 'specs.oldSpecs.difference.codeRight' : 'specs.oldSpecs.difference.handbookRight', { name: nameOf(decision.by), date: date! })}</p>}
      {decision?.reason && <p className="whitespace-pre-wrap text-foreground/70" dir="auto" data-old-difference-reason="">{decision.reason}</p>}
      {outdated && (
        <p data-old-difference-outdated={outdated.number}>
          {t('specs.oldSpecs.difference.outdated', { name: outdated.byName ?? t('specs.members.unnamed'), date: formatDate(outdated.at, { locale }) })} <ShellLink href={openPointPath(at.orgSlug, at.projectKey, outdated.number)} className={SPECS_LINK}>{`OP-${outdated.number}`}</ShellLink>
        </p>
      )}
      {(decision?.bug || point) && (
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          {decision?.bug && <ShellLink href={testBugPath(at.orgSlug, at.projectKey, bugNumber(decision.bug.key))} className={SPECS_LINK} data-old-difference-bug={decision.bug.key}>{decision.bug.key}</ShellLink>}
          {point && <span><ShellLink href={openPointPath(at.orgSlug, at.projectKey, point.number)} className={SPECS_LINK} data-old-difference-point={point.number}>{`OP-${point.number}`}</ShellLink> <span className="text-foreground/70">{t(POINT_STATE_KEYS[point.status])}</span></span>}
        </p>
      )}
    </div>
  )
}

export interface DifferenceRowProps {
  difference: OldSpecDifference
  /** Where it stands, when another one of the list has the same name. */
  place?: string | null
  at: Place
  /** Null: the reader decides nothing. */
  chosen: boolean | null
  busy: boolean
  onChoose(chosen: boolean): void
}

export function DifferenceRow({ difference: d, place = null, at, chosen, busy, onChoose }: DifferenceRowProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const title = nameOfDifference(d, t)
  const name = place === null ? title : t('specs.oldSpecs.difference.named', { name: title, place })
  // what was decided can be taken back, also where one side is another one by now
  const isFree = d.state !== 'open' || mayChoose(d)
  return (
    <li id={differenceRowId(d.id)} tabIndex={-1} className="flex min-w-0 flex-col gap-3 px-4 py-4 outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset" data-old-difference={d.id} data-old-difference-state={d.state} data-old-difference-of={d.kind} aria-labelledby={`${id}-name`}>
      <div className="flex min-w-0 items-start gap-3">
        {chosen !== null && (
          <label className="-m-2.5 inline-flex shrink-0 p-2.5">
            <input id={`${id}-box`} type="checkbox" className="size-5" checked={chosen} disabled={busy || !isFree} onChange={(event) => onChoose(event.target.checked)} aria-label={t('specs.oldSpecs.difference.choose', { name })} data-old-difference-choose="" />
          </label>
        )}
        <h4 id={`${id}-name`} className="min-w-0 flex-1 text-label font-semibold wrap-anywhere" dir="auto">
          {/* a press on the question chooses it too: the box alone is small */}
          {chosen === null ? title : <label htmlFor={`${id}-box`} className={busy || !isFree ? undefined : 'cursor-pointer'}>{title}</label>}
          {place !== null && <span className="block text-label-sm font-normal text-foreground/70" data-old-difference-twin="">{place}</span>}
        </h4>
        {d.amount !== null && d.amount > 0 && <span className="shrink-0 text-label-sm text-foreground/70" data-old-difference-amount={d.amount}>{t('specs.oldSpecs.difference.amount', { amount: formatNumber(d.amount, { locale: i18n.language || 'en' }) })}</span>}
      </div>
      <TwoSides difference={d} at={at} />
      <Said difference={d} at={at} />
    </li>
  )
}

interface DifferencesProps {
  client: Pick<SpecsClient, 'call'>
  params: PlanParams
  at: Place
  kind: OldSpecDifferenceKind | null
  state: OldSpecDifferenceState
  numbers: DifferenceNumbers
  read: Pick<ReturnType<typeof useDifferences>, 'list' | 'problem' | 'isReading' | 'load'>
  hrefOf: DifferencesHref
  filter: DifferencesFilterState
  /** The switch of the comparisons is on, and the person may decide. */
  mayDecide: boolean
  onChanged(): void
}

export function Differences({ client, params, at, kind, state, numbers, read, hrefOf, filter, mayDecide, onChanged }: DifferencesProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const locale = i18n.language || 'en'
  const n = (count: number) => ({ count, number: formatNumber(count, { locale }) })
  const { list, problem, isReading, load } = read
  const counts = countsOf(numbers.kinds, kind)
  const isFiltered = filter.words !== null || filter.document !== null
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  // with what was chosen when it opened: the list goes on without a difference that somebody else decides, and the answer names it
  const [dialog, setDialog] = useState<{ outcome: OldSpecOutcome; chosen: readonly string[] } | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const shows = `${kind} ${state}`
  const [of, setOf] = useState(shows)
  if (of !== shows) {
    // another list: nothing of the one before is chosen or said there
    setOf(shows)
    setChosen(new Set())
    setSaid(null)
  }
  const heading = useRef<HTMLHeadingElement>(null)
  const { busy, problem: refused, send } = useSendOf(differencesProblem, () => void load(null))
  const items = list?.items ?? []
  const places = placesOfTwins(items, t)
  const free = items.filter((d) => state !== 'open' || mayChoose(d))
  // what the list does not have any more is not chosen
  const marked = free.filter((d) => chosen.has(d.id)).map((d) => d.id)
  const isAll = marked.length > 0 && marked.length === Math.min(free.length, LIMIT)
  /** Whether the list was read again since a decision took rows away with their boxes. */
  const isDecided = useRef(false)
  useEffect(() => {
    if (!list || !isDecided.current) return
    isDecided.current = false
    if (isFocusLost()) heading.current?.focus({ preventScroll: true })
  }, [list])

  const after = (words: string) => {
    setSaid(words)
    setChosen(new Set())
    isDecided.current = true
    void load(null)
    onChanged()
  }
  const onDecided = (outcome: OldSpecOutcome, answer: OldSpecDecided, expert: string | null) => {
    setDialog(null)
    const count = n(answer.decided.length)
    const words = answer.decided.length === 0 ? [] : [outcome === 'expert' ? t('specs.oldSpecs.difference.done.asked', { ...count, name: expert ?? t('specs.members.unnamed') }) : t(outcome === 'code' ? 'specs.oldSpecs.difference.done.code' : 'specs.oldSpecs.difference.done.handbook', count)]
    if (answer.others.length > 0) words.push(t('specs.oldSpecs.difference.done.others', n(answer.others.length)))
    after(words.join(' '))
  }
  const takeBack = () =>
    void send(async () => {
      setSaid(null)
      const { decided } = await client.call('specs.oldSpecs.decide', { params, body: { outcome: 'open', differences: marked } })
      after(t('specs.oldSpecs.difference.done.back', n(decided.length)))
    })
  const open = (outcome: OldSpecOutcome) => {
    setSaid(null)
    setDialog({ outcome, chosen: marked })
  }
  const outcomes = state === 'decided' ? [] : ([['code', 'specs.oldSpecs.difference.decide.code'], ['handbook', 'specs.oldSpecs.difference.decide.handbook'], ['expert', 'specs.oldSpecs.difference.decide.expert']] as const)
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} min-w-0`} data-old-differences={`${kind ?? 'all'} ${state}`}>
      <div className="flex min-w-0 flex-col gap-3 px-4 py-3">
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h3 ref={heading} id={id} tabIndex={-1} className="min-w-0 text-label-lg font-semibold wrap-anywhere outline-none">{t(kind ? KIND_KEYS[kind] : 'specs.oldSpecs.difference.all')}</h3>
          {kind && <ShellLink href={hrefOf(null, state)} className={`${SPECS_LINK} text-label-sm`} data-old-differences-all="">{t('specs.oldSpecs.difference.allKinds')}</ShellLink>}
        </div>
        <ul role="list" className="flex min-w-0 flex-wrap gap-2" aria-label={t('specs.oldSpecs.difference.state.label')}>
          {OLD_SPEC_DIFFERENCE_STATES.map((s) => (
            <li key={s} className="max-w-full">
              <ShellLink href={filter.hrefOf(s)} aria-current={s === state ? 'true' : undefined} className={`inline-flex min-h-11 max-w-full items-center rounded-full border px-3 py-1 text-label-sm no-underline wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${s === state ? 'border-accent bg-accent-tint font-medium' : 'border-border hover:bg-foreground/5'}`} data-old-differences-state={`${s} ${counts[s]}`}>
                {t('specs.oldSpecs.verdict.count', { verdict: t(DIFFERENCE_STATE_KEYS[s]), number: formatNumber(counts[s], { locale }) })}
              </ShellLink>
            </li>
          ))}
        </ul>
        {(counts[state] >= FILTER_FROM || isFiltered) && <DifferencesFilter filter={filter} documents={numbers.documents} found={isFiltered ? (list?.found ?? null) : null} />}
        <p role="status" data-press-result="" className="rounded-md bg-accent/10 px-3 py-2 text-label-sm wrap-anywhere empty:hidden" data-old-differences-said="">{said ?? ''}</p>
        <SpecsProblemNotice problem={refused ?? problem} onRetry={refused ? undefined : () => void load(null)} />
      </div>
      {!list && !problem && <div className="border-t border-border p-4"><SkeletonRows rows={4} label={t('specs.oldSpecs.loading')} /></div>}
      {list && items.length === 0 && <p className="border-t border-border px-4 py-3 text-label-sm text-foreground/70" data-old-differences-none="">{t(isFiltered ? 'specs.oldSpecs.difference.none.found' : state === 'open' ? 'specs.oldSpecs.difference.none.open' : state === 'asked' ? 'specs.oldSpecs.difference.none.asked' : 'specs.oldSpecs.difference.none.decided')}</p>}
      {list && items.length > 0 && mayDecide && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-border bg-raised px-4 py-2 md:sticky md:top-0 md:z-10" data-old-differences-bar={marked.length}>
          <label className="flex min-h-11 min-w-0 items-center gap-3 text-label-sm">
            <input type="checkbox" className="size-5 shrink-0" checked={isAll} disabled={busy || free.length === 0} onChange={() => setChosen(isAll ? new Set() : new Set(free.slice(0, LIMIT).map((d) => d.id)))} data-old-differences-choose-all="" />
            <span className="min-w-0">{marked.length > 0 ? t('specs.oldSpecs.difference.chosen', n(marked.length)) : t('specs.oldSpecs.difference.chooseAll')}</span>
          </label>
          <div className="flex min-w-0 flex-wrap gap-2" role="group" aria-label={t('specs.oldSpecs.difference.decide.label')}>
            {outcomes.map(([outcome, key]) => <SecondaryButton key={outcome} className="min-h-11" disabled={busy || marked.length === 0} onClick={() => open(outcome)} data-old-difference-decide={outcome}>{t(key)}</SecondaryButton>)}
            {state !== 'open' && <SecondaryButton className="min-h-11" disabled={busy || marked.length === 0} onClick={takeBack} data-old-difference-take-back="">{t(busy ? 'specs.oldSpecs.difference.decide.backBusy' : 'specs.oldSpecs.difference.decide.back')}</SecondaryButton>}
          </div>
        </div>
      )}
      {list && items.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border border-t border-border">
          {items.map((d) => (
            <DifferenceRow
              key={d.id}
              difference={d}
              place={places.get(d.id) ?? null}
              at={at}
              chosen={mayDecide ? marked.includes(d.id) : null}
              busy={busy || (marked.length >= LIMIT && !chosen.has(d.id))}
              onChoose={(on) => {
                const next = new Set(marked)
                if (on) next.add(d.id)
                else next.delete(d.id)
                setChosen(next)
              }}
            />
          ))}
        </ul>
      )}
      {list?.next && (
        <div className="border-t border-border px-4 py-3">
          <SecondaryButton aria-disabled={isReading} onClick={() => !isReading && void load(list.next)} data-old-differences-more="">{t(isReading ? 'specs.codeSort.list.loadingMore' : 'specs.oldSpecs.more')}</SecondaryButton>
        </div>
      )}
      {dialog && (
        <DecideDialog
          client={client}
          params={params}
          outcome={dialog.outcome}
          chosen={dialog.chosen}
          onLeaveOut={(ids) => {
            const left = dialog.chosen.filter((one) => !ids.includes(one))
            setDialog({ ...dialog, chosen: left })
            setChosen(new Set(left))
          }}
          onClose={() => setDialog(null)}
          onStale={() => void load(null)}
          onDecided={(answer, expert) => onDecided(dialog.outcome, answer, expert)}
        />
      )}
    </section>
  )
}
