/**
 * BIG-2: all pages of an answer, of a chat or of a long run: what a person should look at first, with why, then the others that wait, and
 * beside them what is in the project already. One press takes a page over with its text.
 */
import { useEffect, useRef, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, CircleCheck, FileText } from 'lucide-react'
import type { PagesToTake, PageToTake, PageWithChanges } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { shortText } from '../../short-text'
import { PRIMARY_BUTTON_CLASS, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { useKeptMost } from '../../shell/kept-place'
import { KindChip } from '../components/KindChip'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK, SPECS_PANEL } from '../components/specs-styles'
import { askPath, ownDocPath, recoveryPath, suggestionHref, takeOverPath } from '../paths'
import { changeWords, flagWords, groupsOf, isForOnePress, madePath, mayReadPage, maySend, pageKey, typeWords, waits, writtenWords, type PagesOf } from './model'
import { useKeptWords, wordsOf } from './kept-words'
import { PageFacts, SaidLine, SentLine, SentWords, WhoMay, type PagePlace } from './parts'
import { TakeBar } from './TakeBar'
import type { Pages } from './use-pages'
import type { SendPages } from './use-send'
import { isAtWork, type ManyPages } from './use-take'

/** Rows that are drawn at once: a product has hundreds of pages. */
export const ROWS = 100

const ROW_BUTTON = 'min-h-8 px-2.5 py-1 text-label-sm whitespace-nowrap pointer-coarse:min-h-11'

/** What stands under the title of a page that waits. */
function whyOf(page: PageToTake, t: (key: string, values?: Record<string, unknown>) => string): string {
  if (page.flag) return flagWords(page.flag, t)
  if (page.state === 'writing') return t('specs.takeOver.writing')
  if (page.state === 'not_yours') return page.of?.name ? t('specs.takeOver.notYours', { name: page.of.name }) : t('specs.takeOver.notYoursGone')
  if (page.change) return changeWords(page, t)!
  return page.under ? t('specs.takeOver.under', { type: typeWords(page, t), parent: page.under }) : typeWords(page, t)
}

interface RowProps {
  page: PageToTake
  of: PagesOf
  place: PagePlace
  mayTake: boolean
  isChanged: boolean
  pages: Pages
  sending: SendPages
  onTake(page: PageToTake): void
}

function WaitingRow({ page, of, place, mayTake, isChanged, pages, sending, onTake }: RowProps) {
  const { t } = useTranslation()
  const key = pageKey(page)
  const isBusy = pages.busy.has(key)
  const problem = pages.problems.get(key) ?? (sending.problem?.key === key ? sending.problem.problem : null)
  const canRead = mayReadPage(page)
  const read = canRead ? takeOverPath(place.orgSlug, place.projectKey, of, page) : madePath(place.orgSlug, place.projectKey, page)
  const canTake = mayTake && waits(page)
  return (
    <li className={`grid min-w-0 grid-cols-1 gap-x-3 gap-y-2 py-3.5 @xl:items-center ${page.flag ? '@xl:grid-cols-[6.75rem_minmax(0,1fr)_auto_auto]' : '@xl:grid-cols-[minmax(0,1fr)_auto_auto]'}`} data-page-to-take={key} data-page-state={page.state} data-page-flags={page.flags}>
      {page.flag && <div className="flex"><KindChip kind={page.flag.kind} /></div>}
      <div className="flex min-w-0 flex-col gap-0.5">
        <h4 className="text-label-sm font-semibold wrap-anywhere"><span dir="auto">{page.title}</span></h4>
        <p className="text-label-sm wrap-anywhere text-foreground/70" dir="auto" data-page-why="">{whyOf(page, t)}</p>
        {page.change && page.flag && <p className="text-label-sm text-foreground/70" data-page-is-change="">{changeWords(page, t)}</p>}
        {page.state === 'text_waits' && <p className="text-label-sm wrap-anywhere text-foreground/70" data-page-text-waits="">{t(page.change ? 'specs.takeOver.change.textWaits' : 'specs.takeOver.textWaits')}</p>}
        {page.checking > 0 && <p className="text-label-sm wrap-anywhere text-foreground/70" data-page-checking={page.checking}>{t('specs.takeOver.checking', { count: page.checking, n: formatNumber(page.checking) })}</p>}
        {page.isLookedAt && <p className="text-label-sm wrap-anywhere text-foreground/70" data-page-looked-at="">{t('specs.takeOver.lookedAt')}</p>}
        {page.oneByOne && waits(page) && <p className="text-label-sm wrap-anywhere text-foreground/70" data-page-alone="">{t('specs.takeOver.oneByOne')}</p>}
        <SentWords page={page} isBusy={sending.busy.has(key)} onTakeBack={mayTake && maySend(page) ? (p) => void sending.takeBack(p) : null} />
        {isChanged && <p className="text-label-sm font-medium" data-page-changed="">{t('specs.takeOver.changed')}</p>}
      </div>
      <div className="flex min-w-0 flex-wrap gap-x-3 text-label-sm text-foreground/70 empty:hidden @xl:flex-col @xl:items-end @xl:text-end @xl:empty:flex">
        {(page.criteria > 0 || (page.flag && !page.change)) && <PageFacts page={page} />}
        {page.flags > 0 && <span>{t('specs.takeOver.flags', { count: page.flags, n: formatNumber(page.flags) })}</span>}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2 @xl:flex-nowrap">
        {read && (
          <ShellLink href={read} className={`${page.flags > 0 && canTake ? PRIMARY_BUTTON_CLASS : SECONDARY_BUTTON_CLASS} ${ROW_BUTTON}`} aria-label={t(page.flags > 0 && canTake ? 'specs.takeOver.decideOf' : 'specs.takeOver.readOf', { title: page.title })} data-page-read="">
            {t(page.flags > 0 && canTake ? 'specs.takeOver.decide' : 'specs.takeOver.read')}
          </ShellLink>
        )}
        {canTake && (
          <SecondaryButton className={ROW_BUTTON} disabled={isBusy} onClick={() => onTake(page)} aria-label={isBusy ? undefined : t(page.flags > 0 ? 'specs.takeOver.acceptFlagOf' : 'specs.takeOver.acceptOf', { title: page.title, count: page.flags })} data-page-take="">
            {t(isBusy ? 'specs.takeOver.accepting' : page.flags > 0 ? 'specs.takeOver.acceptFlag' : 'specs.takeOver.accept', { count: page.flags })}
          </SecondaryButton>
        )}
      </div>
      {problem && <div className="min-w-0 @xl:col-span-full"><SpecsProblemNotice problem={problem} /></div>}
    </li>
  )
}

/** WLK-2: a page that was there before the run: what it suggested waits on the page itself, where each change is accepted or refused. */
function ThereRow({ page, place }: { page: PageWithChanges; place: PagePlace }) {
  const { t } = useTranslation()
  return (
    <li className="grid min-w-0 grid-cols-1 gap-x-3 gap-y-2 py-3.5 @xl:grid-cols-[minmax(0,1fr)_auto] @xl:items-center" data-page-there={page.documentId} data-waiting={page.waiting}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <h4 className="text-label-sm font-semibold wrap-anywhere"><span dir="auto">{page.title}</span></h4>
        <p className="text-label-sm wrap-anywhere text-foreground/70">{t('specs.takeOver.there.waiting', { count: page.waiting, n: formatNumber(page.waiting) })}</p>
      </div>
      <div className="flex min-w-0">
        <ShellLink href={suggestionHref(ownDocPath(place.orgSlug, place.projectKey, { kind: page.documentType, name: page.name }), page.suggestionId)} className={`${PRIMARY_BUTTON_CLASS} ${ROW_BUTTON}`} aria-label={t('specs.takeOver.there.reviewOf', { title: page.title })} data-page-there-review="">
          {t('specs.takeOver.there.review')}
        </ShellLink>
      </div>
    </li>
  )
}

/** `act`: a button beside the title. `note`: what it does. */
function Panel({ id, title, count, act, note, children, className = '' }: { id: string; title: string; count: number; act?: ReactNode; note?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} @container flex min-w-0 flex-col px-4 pt-3 pb-1 sm:px-5 ${className}`} data-take-over-panel={id} data-count={count}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border pb-2">
        <h3 id={id} className="text-label font-semibold">{title}</h3>
        {act}
      </div>
      {note}
      {children}
    </section>
  )
}

/** More rows on a press, so that a list of a thousand is there at once. */
function useRows(name: string, total: number): { shown: number; more: ReactNode } {
  const { t } = useTranslation()
  const [rows, setRows] = useKeptMost(`take-over-${name}`, ROWS)
  const rest = total - rows
  // the keyboard goes on at the first of the new ones, not behind them
  const goOn = useRef<{ list: Element | null; at: number } | null>(null)
  useEffect(() => {
    const { list = null, at = 0 } = goOn.current ?? {}
    goOn.current = null
    list?.children[at]?.querySelector<HTMLElement>('a[href], button')?.focus()
  }, [rows])
  const more = (button: Element) => {
    goOn.current = { list: button.closest('ul'), at: rows }
    setRows(rows + ROWS)
  }
  return {
    shown: rows,
    more: rest > 0 && (
      <li className="py-3"><SecondaryButton className={ROW_BUTTON} onClick={(e) => more(e.currentTarget)} data-take-over-more={rest}>{t('specs.takeOver.more', { count: Math.min(rest, ROWS), n: formatNumber(Math.min(rest, ROWS)) })}</SecondaryButton></li>
    ),
  }
}

/** The keyboard goes on at the page that took the place of the one that went, or at the heading when it was the last. */
function useNextRow(keys: readonly string[], box: RefObject<HTMLElement | null>): (key: string) => void {
  const left = useRef<number | null>(null)
  const order = keys.join(' ')
  useEffect(() => {
    const at = left.current
    if (at === null || !isFocusLost()) return
    left.current = null
    const buttons = box.current?.querySelectorAll<HTMLElement>('[data-page-take]')
    ;(buttons?.[Math.min(at, buttons.length - 1)] ?? box.current?.querySelector<HTMLElement>('[data-take-over-title]'))?.focus()
  }, [order, box])
  return (key) => {
    left.current = keys.indexOf(key)
  }
}

interface ListProps {
  list: PagesToTake
  of: PagesOf
  place: PagePlace
  owner: string
  pages: Pages
  many: ManyPages
  sending: SendPages
  /** Opens **Send to somebody** for these. */
  onAsk(pages: readonly PageToTake[]): void
  /** WLK-1: how it goes on once all of them are in the project. */
  next?: ReactNode
}

export function PagesList({ list, of, place, owner, pages, many, sending, onAsk, next = null }: ListProps) {
  const { t } = useTranslation()
  useKeptWords()
  const box = useRef<HTMLDivElement>(null)
  const { flagged, clean, others, taken, gone } = groupsOf(list.items)
  const waiting = [...flagged, ...clean]
  const leave = useNextRow(waiting.map(pageKey), box)
  const all = list.items.length + list.more
  const there = list.there ?? []
  const [cleanRows, takenRows, flaggedRows] = [useRows('clean', clean.length), useRows('taken', taken.length), useRows('flagged', flagged.length)]
  const n = (count: number) => ({ count, n: formatNumber(count) })
  const row = (page: PageToTake) => (
    <WaitingRow
      key={pageKey(page)} page={page} of={of} place={place} mayTake={list.mayTake} pages={pages} sending={sending} isChanged={wordsOf(owner, pageKey(page)) !== null}
      onTake={(p) => {
        leave(pageKey(p))
        void pages.take(p)
      }}
    />
  )
  const isSent = 'sent' in of
  const from = isSent ? askPath(place.orgSlug, place.projectKey) : 'run' in of ? recoveryPath(place.orgSlug, place.projectKey, of.run) : askPath(place.orgSlug, place.projectKey, of.chat)
  const back = <ShellLink href={from} className={`${SPECS_LINK} text-accent`}>{isSent ? t('specs.takeOver.toAgent') : 'run' in of ? t('specs.takeOver.fromRun') : list.title ? t('specs.takeOver.fromChat', { title: shortText(list.title, 60) }) : t('specs.takeOver.fromAnyChat')}</ShellLink>
  if (all === 0 && there.length === 0)
    return (
      <ProjectEmpty icon={FileText} data-take-over-none="">
        <p className="text-label-sm text-muted-foreground">{t(isSent ? 'specs.takeOver.send.noneHere' : 'specs.takeOver.none')}</p>
        <p className="text-label-sm">{back}</p>
      </ProjectEmpty>
    )
  const first = waiting[0]
  const isChanged = (p: PageToTake) => wordsOf(owner, pageKey(p)) !== null
  const atOnce = list.mayTake ? clean.filter((p) => isForOnePress(p, isChanged(p))) : []
  const together = list.mayTake ? flagged.filter((p) => isForOnePress(p, isChanged(p), { withFlags: true })) : []
  const isBusy = many.busy === 'begin' || isAtWork(many.take)
  const firstRead = waiting.find(mayReadPage)
  const toSend = list.mayTake ? list.items.filter(maySend) : []
  return (
    <div ref={box} className="@container flex min-w-0 flex-col gap-4" data-take-over-list={list.items.length}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 tabIndex={-1} className="text-2xl font-semibold tracking-tight outline-none" data-take-over-title="">{all === 0 ? t('specs.takeOver.there.title', n(there.length)) : writtenWords(list.items, list.more, t)}</h2>
          <p className="max-w-3xl text-label-sm wrap-anywhere text-foreground/70" data-take-over-sum="">
            {first ? [...(clean.length > 0 ? [t('specs.takeOver.withoutFlag', n(clean.length))] : []), ...(flagged.length > 0 ? [t('specs.takeOver.needYou', n(flagged.length))] : [])].join(' ') : all === 0 ? '' : others.length === 0 ? t('specs.takeOver.allTaken') : t('specs.takeOver.noneWaits')} {isSent ? t('specs.takeOver.send.whatHere') : back}
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {all > 0 && waiting.length === 0 && others.length === 0 && next}
          {firstRead && <ShellLink href={takeOverPath(place.orgSlug, place.projectKey, of, firstRead)} className={SECONDARY_BUTTON_CLASS} data-take-over-read="">{t('specs.takeOver.readAll')}</ShellLink>}
          {toSend.length > 0 && <SecondaryButton onClick={() => onAsk(toSend)} data-take-over-send={toSend.length}>{t('specs.takeOver.send.button')}</SecondaryButton>}
          {atOnce.length > 0 && !isAtWork(many.take) && (
            <PrimaryButton className="gap-1.5" disabled={isBusy} aria-describedby="take-over-means" onClick={() => void many.begin(atOnce)} data-take-over-all-clean={atOnce.length}>
              <Check aria-hidden="true" className="size-4" />
              {many.busy === 'begin' ? t('specs.takeOver.accepting') : t('specs.takeOver.all.accept', n(atOnce.length))}
            </PrimaryButton>
          )}
        </div>
      </div>
      {atOnce.length > 0 && <p id="take-over-means" className="max-w-3xl text-label-sm wrap-anywhere text-foreground/70" data-take-over-means="">{t('specs.takeOver.all.means')}</p>}
      <TakeBar many={many} place={place} mayTake={list.mayTake} />
      <SaidLine said={pages.said} place={place} />
      <SentLine said={sending.said} />
      <WhoMay pages={list} />
      <div className="grid min-w-0 grid-cols-1 gap-4 @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          {flagged.length > 0 && (
            <Panel
              id="take-over-flagged" title={t('specs.takeOver.waitForYou', n(flagged.length))} count={flagged.length}
              act={together.length > 1 && !isAtWork(many.take) && (
                <SecondaryButton className={ROW_BUTTON} disabled={isBusy} aria-describedby="take-over-flags-mean" onClick={() => void many.begin(together, { withFlags: true })} data-take-over-all-flagged={together.length}>
                  {many.busy === 'begin' ? t('specs.takeOver.accepting') : t('specs.takeOver.all.acceptFlagged', n(together.length))}
                </SecondaryButton>
              )}
              note={together.length > 1 && !isAtWork(many.take) && <p id="take-over-flags-mean" className="pt-2 text-label-sm wrap-anywhere text-foreground/70" data-take-over-flags-mean="">{t('specs.takeOver.all.flaggedMeans')}</p>}
            >
              <ul className="divide-y divide-border">{flagged.slice(0, flaggedRows.shown).map(row)}{flaggedRows.more}</ul>
            </Panel>
          )}
          {there.length > 0 && (
            <Panel
              id="take-over-there" title={t('specs.takeOver.there.title', n(there.length))} count={there.length}
              note={<p className="pt-2 text-label-sm wrap-anywhere text-foreground/70">{t('specs.takeOver.there.means')}</p>}
            >
              <ul className="divide-y divide-border">{there.map((page) => <ThereRow key={page.documentId} page={page} place={place} />)}</ul>
            </Panel>
          )}
          {(clean.length > 0 || (waiting.length === 0 && there.length === 0)) && (
            <Panel id="take-over-clean" title={clean.length > 0 ? t('specs.takeOver.noFlag', n(clean.length)) : t('specs.takeOver.waitForYou', n(0))} count={clean.length}>
              {clean.length > 0 ? <ul className="divide-y divide-border">{clean.slice(0, cleanRows.shown).map(row)}{cleanRows.more}</ul> : <p className="py-3 text-label-sm text-foreground/70">{t('specs.takeOver.nothingWaits')}</p>}
            </Panel>
          )}
          {others.length > 0 && (
            <Panel id="take-over-others" title={t('specs.takeOver.notYet', n(others.length))} count={others.length}>
              <ul className="divide-y divide-border">{others.map(row)}</ul>
            </Panel>
          )}
        </div>
        <Panel id="take-over-taken" title={t('specs.takeOver.taken', n(taken.length))} count={taken.length} className="self-start">
          {taken.length === 0 ? (
            <p className="py-3 text-label-sm text-foreground/70">{t('specs.takeOver.nothingTaken')}</p>
          ) : (
            <ul className="divide-y divide-border">
              {taken.slice(0, takenRows.shown).map((page) => {
                const href = madePath(place.orgSlug, place.projectKey, page)
                return (
                  <li key={pageKey(page)} className="flex min-w-0 items-start gap-2 py-2.5 text-label-sm pointer-coarse:py-3.5" data-page-taken={pageKey(page)}>
                    <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" />
                    <span className="min-w-0 flex-1 wrap-anywhere" dir="auto">{href ? <ShellLink href={href} className="underline-offset-2 hover:underline pointer-coarse:py-3.5">{page.title}</ShellLink> : page.title}</span>
                    <span className="shrink-0 text-foreground/70"><PageFacts page={page} /></span>
                  </li>
                )
              })}
              {takenRows.more}
            </ul>
          )}
          {gone.length > 0 && <p className="border-t border-border py-2.5 text-label-sm text-foreground/70" data-take-over-gone={gone.length}>{t('specs.takeOver.gone', n(gone.length))}</p>}
        </Panel>
      </div>
      {list.more > 0 && <p className="text-label-sm text-foreground/70" data-take-over-rest={list.more}>{t('specs.takeOver.rest', n(list.more))}</p>}
    </div>
  )
}
