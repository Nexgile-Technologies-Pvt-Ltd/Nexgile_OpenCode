/**
 * "Look at these" (ONE-4, docs/agents/matching.md): two records beside each other, and somebody says whether they are one thing, or two, or that they look later, with a button or with Y, N and
 * S. The records are read from both sources while this is open, so somebody opens it: each look is a question to them, with the rights and within the limits of this person.
 */
import { latinOf } from '@nexgile/ui/letter-key'
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'
import type { MapMatchLooked } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { navigateShell, useShellSearch } from '../../shell/router'
import { useUnsaved } from '../../specs/hooks/useUnsaved'
import { CARD } from '../../studio/layout'
import { useMapText } from '../../studio/ontology/map-text'
import { Problem } from '../../studio/ontology/parts'
import { CHIP } from '../Chips'
import { LookingDesk, type Looking, type Other, type Said } from './looking'
import { keyWords, matchProblem, nameIn, pairWords, whyWords, withCapital } from './match-words'
import type { ListNames } from './MatchParts'
import type { MatchState } from './use-match'

const SAID = ['same', 'other', 'later'] as const
const KEYS: Readonly<Record<string, Said>> = { y: 'same', n: 'other', s: 'later' }
const SHORTCUT: Readonly<Record<Said, string>> = { same: 'Y', other: 'N', later: 'S' }
const LINK = 'min-h-6 rounded-sm font-medium text-accent underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11'

export const saidBy = (event: Pick<KeyboardEvent, 'key' | 'code'>): Said | null => KEYS[latinOf(event) ?? ''] ?? null

/** One side of the pair: of which list it is, and its fields. What the other one does not have is bold and underlined, and is not said by colour alone. */
function Side({ pair, side, names }: { pair: MapMatchLooked; side: 'from' | 'to'; names: ListNames }) {
  const t = useMapText()
  const id = useId()
  return (
    <div role="group" aria-labelledby={id} className="min-w-0 rounded-lg border border-border px-3 py-3 @[36rem]:px-4" data-match-side={side}>
      <p id={id} className="text-label-sm text-secondary wrap-anywhere">{t('companyMap.match.beside.of', { list: names[side], key: keyWords(pair[side]) })}</p>
      {pair.fields.length > 0 && (
        <dl className="mt-1 text-label">
          {pair.fields.map(({ as, is, [side]: parts }) => (
            <div key={as} className="flex min-w-0 flex-wrap gap-x-3 border-b border-border py-1.5 last:border-b-0" data-match-field={as} data-match-is={is}>
              <dt className="w-24 shrink-0 text-secondary">{withCapital(t(`studio.map.match.field.${as}`))}</dt>
              <dd className="min-w-0 flex-1 basis-28 wrap-anywhere">
                {parts === null ? <span className="text-secondary">{t('companyMap.match.beside.missing')}</span> : (
                  <bdi>{parts.map(({ text, differs }, at) => (differs ? <strong key={at} className="font-semibold text-destructive underline decoration-1 underline-offset-4">{text}</strong> : text))}</bdi>
                )}
                {is === 'other' && parts !== null && <span className="sr-only"> ({t('companyMap.match.beside.differs')})</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

/** Answers that wait, because the service did not take them. */
function Unsent({ view: { failure, unsent }, onAgain }: Pick<LookingProps, 'view' | 'onAgain'>) {
  const t = useMapText()
  return failure !== null && unsent > 0 && (
    <div className="flex min-w-0 flex-col gap-2" data-match-unsent={unsent}>
      <p className="text-label-sm font-medium">{t('companyMap.match.beside.unsent', { count: unsent, number: formatNumber(unsent) })}</p>
      <Problem error={failure} problemOf={matchProblem} onRetry={onAgain} />
    </div>
  )
}

export interface LookingProps {
  view: Looking
  names: ListNames
  /** So many more answers until the program learns from them. Null: that is not known. */
  until: number | null
  /** `ago`: so many milliseconds ago they pressed. */
  onSay(said: Said, ago: number): void
  onTakeBack(): void
  onSettle(other: Other, isMine: boolean): void
  onAgain(): void
  onLater(): void
}
/** How long ago they pressed: an event stands in the queue while the page draws. */
const agoOf = ({ timeStamp }: { timeStamp: number }): number => performance.now() - timeStamp

/** What stands in the card while it is open. */
export function LookingAt({ view, names, until, onSay, onTakeBack, onSettle, onAgain, onLater }: LookingProps) {
  const t = useMapText()
  const { pair, last, number, total } = view
  const somebody = (name: string | null | undefined) => name ?? t('studio.map.somebody')
  const both = (of: MapMatchLooked) => ({ from: nameIn(of, 'from'), to: nameIn(of, 'to'), fromList: names.from, toList: names.to })
  const why = pair ? pairWords(t, pair.outcomes, pair.isOneOfSeveral) : ''
  const isLost = view.error !== null || view.why !== null
  return (
    <>
      {view.others.map((other) => (
        <Notice key={other.id} tone="info">
          <div role="group" aria-labelledby={`beside-${other.id}`} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2" data-match-first={other.theirs}>
            <p id={`beside-${other.id}`} className="min-w-0 flex-1 basis-56 wrap-anywhere">{t(`companyMap.match.beside.first.${other.theirs}`, { name: somebody(other.by), ...both(other.pair) })}</p>
            <SecondaryButton onClick={() => onSettle(other, false)} data-match-leave="">{t('companyMap.match.beside.leave')}</SecondaryButton>
            {other.said !== 'later' && other.theirs !== 'gone' && <SecondaryButton onClick={() => onSettle(other, true)} data-match-instead="">{t(`companyMap.match.beside.instead.${other.said}`)}</SecondaryButton>}
          </div>
        </Notice>
      ))}
      <Unsent view={view} onAgain={onAgain} />
      {pair && (
        <>
          {pair.before && <Notice tone="info"><p data-match-again="">{t(`companyMap.match.beside.again.${pair.before.said}`, { name: somebody(pair.before.person?.name), time: formatDateTime(pair.before.at) })}</p></Notice>}
          {pair.result === 'same' && !pair.before && !pair.gone && <p className="text-label-sm" data-match-sure="">{t('companyMap.match.beside.isSure')}</p>}
          <div className="grid min-w-0 grid-cols-2 gap-2 @[36rem]:gap-3" data-match-beside={`${keyWords(pair.from)} ${keyWords(pair.to)}`}>
            {(['from', 'to'] as const).map((side) => <Side key={side} pair={pair} side={side} names={names} />)}
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {pair.gone ? <PrimaryButton onClick={(event) => onSay('later', agoOf(event))} data-match-pass="">{t('companyMap.match.beside.next')}</PrimaryButton> : SAID.map((said) => {
              const Button = said === 'same' ? PrimaryButton : SecondaryButton
              return <Button key={said} className="pointer-coarse:min-h-11" aria-keyshortcuts={SHORTCUT[said]} onClick={(event) => onSay(said, agoOf(event))} data-match-say={said}>{t(`companyMap.match.beside.said.${said}`)}</Button>
            })}
            <p className="min-w-0 flex-1 basis-64 text-label-sm text-secondary wrap-anywhere @[36rem]:text-end" data-match-why-pair="">
              {pair.gone ? t(`companyMap.match.beside.gone.${pair.gone}`, { from: keyWords(pair.from), to: keyWords(pair.to), fromList: names.from, toList: names.to }) : why || t('companyMap.match.beside.noFields')}
            </p>
          </div>
        </>
      )}
      {!pair && view.isReading && <p className="text-label-sm text-secondary" data-match-reading="">{t(total === null ? 'companyMap.match.beside.reading' : 'companyMap.match.beside.readingAgain')}</p>}
      {!pair && view.why !== null && <Notice tone="error"><p data-match-look-why={view.why.reason}>{whyWords(t, view.why)}</p></Notice>}
      {!pair && view.error !== null && <Problem error={view.error} problemOf={matchProblem} />}
      {!pair && isLost && <div><SecondaryButton onClick={onAgain} data-match-look-again="">{t('companyMap.match.beside.tryAgain')}</SecondaryButton></div>}
      {!pair && !isLost && !view.isReading && <p data-match-all="">{t(number > 1 || last ? 'companyMap.match.beside.done' : 'companyMap.match.beside.none')}</p>}
      <p className="sr-only" role="status">{pair && total !== null && !pair.gone ? t('companyMap.match.beside.now', { number: formatNumber(Math.min(number, total)), total: formatNumber(total), ...both(pair), why }) : ''}</p>
      {(last || view.hasLearned || until !== null || view.later > 0) && (
        <div className="flex min-w-0 flex-col gap-1 border-t border-border pt-3 text-label-sm text-secondary">
          {last && (
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-3" data-match-last={last.said}>
              <span className="min-w-0 wrap-anywhere">{t(`companyMap.match.beside.last.${last.said}`, both(last.pair))}</span>{' '}
              <button type="button" className={LINK} onClick={onTakeBack} data-match-take-back="">{t('companyMap.match.beside.takeBack')}</button>
            </p>
          )}
          {view.hasLearned && total !== null && !view.isReading
            ? <p role="status" className="text-foreground" data-match-learned="">{t('companyMap.match.beside.learned', { count: total - number + 1, number: formatNumber(Math.max(0, total - number + 1)) })}</p>
            : until !== null && <p data-match-until={until}>{t('companyMap.match.beside.until', { count: until, number: formatNumber(until) })}</p>}
          {view.later > 0 && (
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-3" data-match-later={view.later}>
              <span>{t('companyMap.match.beside.later', { count: view.later, number: formatNumber(view.later) })}</span>{' '}
              <button type="button" className={LINK} onClick={onLater} data-match-later-now="">{t('companyMap.match.beside.laterNow')}</button>
            </p>
          )}
        </div>
      )}
    </>
  )
}

/** The card, for whoever may decide and for whoever may not, in the same place. */
function Card({ chip, hint, children, isOpen = false, ...of }: { chip: string | null; hint?: ReactNode; children: ReactNode; isOpen?: boolean; section?: React.Ref<HTMLElement>; onKeyDown?(event: KeyboardEvent): void }) {
  const t = useMapText()
  const id = useId()
  return (
    <section ref={of.section} aria-labelledby={id} tabIndex={-1} onKeyDown={of.onKeyDown} className={`${CARD} outline-none focus-visible:ring-2 focus-visible:ring-accent`} data-match-look={isOpen ? 'open' : 'closed'}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <h3 id={id} className="text-label-lg font-semibold">{t('companyMap.match.beside.title')}</h3>
        {chip !== null && <span className={`${CHIP} bg-info-tint text-info tabular-nums`} data-match-count="">{chip}</span>}
        {hint}
      </div>
      {children}
    </section>
  )
}

const LOOK = /([?&])look=1(&|$)/
/** The address with the pairs open, and without. */
const withLook = (search: string): string => (LOOK.test(search) ? search : `${search}${search === '' ? '?' : '&'}look=1`)
const withoutLook = (search: string): string => search.replace(LOOK, (_, before: string, after: string) => (after === '' ? '' : before)).replace(/^&/, '?')

export function LookAtPairs({ state, names }: { state: MatchState; names: ListNames }) {
  const t = useMapText()
  const search = useShellSearch()
  const { match, looks, answered, read } = state
  const on = useRef({ answered, read })
  on.current = { answered, read }
  const [desk, setDesk] = useState(() => ({ of: looks, is: newDesk(looks) }))
  function newDesk(calls: MatchState['looks']): LookingDesk {
    return new LookingDesk(calls, { answered: (now) => on.current.answered(now), refused: () => void on.current.read() })
  }
  if (desk.of !== looks) setDesk({ of: looks, is: newDesk(looks) })
  const view = useSyncExternalStore(desk.is.subscribe, desk.is.getSnapshot, desk.is.getSnapshot)
  const mayDecide = match?.may.decide === true
  // what is not stored yet stays on the page, also when somebody may not decide any more
  const isOpen = LOOK.test(search) && (mayDecide || view.unsent > 0)
  const section = useRef<HTMLElement>(null)
  const begin = useRef<HTMLButtonElement>(null)
  /** Somebody has just pressed the button, so the keys work at once. An address that opens it takes the focus from nobody. */
  const isPressed = useRef<'open' | 'close' | null>(null)
  // closing the pairs loses no answer: those that wait are told in the closed card too. Another page would lose them
  useUnsaved(view.failure !== null && view.unsent > 0, 'companyMap.match.beside.leaving')

  const isReady = match !== null
  useEffect(() => {
    if (!isOpen || !isReady) return
    const { is } = desk
    is.start()
    const onVisible = () => { if (document.visibilityState === 'visible') is.refresh() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { document.removeEventListener('visibilitychange', onVisible); is.close() }
  }, [desk, isOpen, isReady])
  useEffect(() => {
    if (isPressed.current === 'open' && isOpen) section.current?.focus()
    if (isPressed.current === 'close' && !isOpen) (begin.current ?? section.current)?.focus()
    isPressed.current = null
  }, [isOpen])
  // a new match has found the pairs again
  const foundAt = match?.kept?.matchedAt ?? null
  const shownOf = useRef(foundAt)
  useEffect(() => {
    if (shownOf.current !== null && foundAt !== null && shownOf.current !== foundAt) desk.is.refresh()
    shownOf.current = foundAt
  }, [desk, foundAt])

  // an answer that was taken back in the list of what people said: its pair waits again, also where all of them were looked at
  const waits = match?.kept?.numbers?.look ?? 0
  const waited = useRef(waits)
  const isThrough = isOpen && view.pair === null && !view.isReading && view.unsent === 0
  useEffect(() => {
    if (waits > waited.current && isThrough) desk.is.start()
    waited.current = waits
  }, [desk, isThrough, waits])

  const close = useCallback(() => {
    isPressed.current = 'close'
    navigateShell(`${window.location.pathname}${withoutLook(window.location.search)}`, { replace: true })
  }, [])
  if (!match) return null
  const count = match.kept?.numbers?.look ?? match.runs.find(({ state: is }) => is === 'done')?.numbers?.look ?? 0
  const pairs = t('companyMap.match.beside.count', { count, number: formatNumber(count) })
  if (!isOpen) {
    if (count === 0 && !(mayDecide && match.answers) && view.unsent === 0) return null
    return (
      <Card section={section} chip={pairs}>
        <Unsent view={view} onAgain={() => desk.is.again()} />
        <p className="min-w-0 text-label-sm text-secondary wrap-anywhere" data-match-look-words="">
          {count === 0 ? t('companyMap.match.beside.none') : mayDecide ? t('companyMap.match.beside.what', { ...names }) : match.may.keep ? t('companyMap.match.beside.notKept', { label: t('companyMap.match.kept.label') }) : t('companyMap.match.beside.notYours')}
        </p>
        {mayDecide && count > 0 && (
          <div>
            <PrimaryButton ref={begin} onClick={() => { isPressed.current = 'open'; navigateShell(`${window.location.pathname}${withLook(window.location.search)}`) }} data-match-look-at="">{t('companyMap.match.beside.begin')}</PrimaryButton>
          </div>
        )}
      </Card>
    )
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement
    if (event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing || target.closest('input, textarea, select, [contenteditable]')) return
    // a key that is held down decides once
    if (event.repeat) { if (event.key === 'Enter' || event.key === ' ') event.preventDefault(); return }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return }
    const said = saidBy(event)
    if (said === null || !view.pair) return
    event.preventDefault()
    desk.is.decide(said, agoOf(event))
  }
  return (
    <Card
      section={section} isOpen onKeyDown={onKeyDown}
      chip={view.total === null ? null : view.pair ? t('companyMap.match.beside.chip', { number: formatNumber(Math.min(view.number, view.total)), total: formatNumber(view.total) }) : null}
      hint={(
        <span className="ms-auto flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm text-secondary">
          <span className="pointer-coarse:hidden" data-match-keys="">{t('companyMap.match.beside.keys')}</span>
          <button type="button" className={LINK} onClick={close} data-match-close="">{t('companyMap.match.beside.close')}</button>
        </span>
      )}
    >
      <LookingAt
        view={view} names={names} until={match.answers?.until ?? null} onSay={(said, ago) => { desk.is.decide(said, ago) }} onTakeBack={() => desk.is.takeBack()} onSettle={(other, isMine) => desk.is.settle(other, isMine)}
        onAgain={() => desk.is.again()} onLater={() => { desk.is.start(true); section.current?.focus() }}
      />
    </Card>
  )
}
