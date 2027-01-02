/**
 * BIG-3: the bar above the list after **Accept all without a flag**: how far it is, what the pages hold, what could not be made and why, and
 * **Undo** for a day. It is read out when something is over, not at every page, and the keyboard stays where it is.
 */
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, Info, TriangleAlert, Undo2 } from 'lucide-react'
import type { PageTake, PageTakePage } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK } from '../components/specs-styles'
import { flagWords, madePath, STAYS_KEYS, takenWords, takeProblem } from './model'
import type { PagePlace } from './parts'
import type { ManyPages } from './use-take'

/** Pages that are named, before the others are only counted. */
const NAMED = 20
/** "for one day" as long as it is nearly one. */
const NEARLY_A_DAY_MS = 23 * 3_600_000

type T = (key: string, values?: Record<string, unknown>) => string
const n = (count: number) => ({ count, n: formatNumber(count) })

/** Why this one was not made. */
function problemWords(page: PageTakePage, t: T): string {
  const { code, details } = page.problem!
  const { key, values } = takeProblem({ code, details }, page.isChange)
  return t(key, values)
}

function Named({ title, pages, place, words, what, children }: { title: string; pages: readonly PageTakePage[]; place: PagePlace; words(page: PageTakePage): string; what: string; children?: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  if (pages.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-1.5 border-t border-border pt-2.5" data-take-named={what} data-count={pages.length}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p id={id} className="min-w-0 text-label-sm font-medium wrap-anywhere">{title}</p>
        {children}
      </div>
      <ul aria-labelledby={id} className="flex min-w-0 flex-col gap-1.5">
        {pages.slice(0, NAMED).map((page) => {
          const href = madePath(place.orgSlug, place.projectKey, page)
          return (
            <li key={`${page.messageId}.${page.proposalId}`} className="min-w-0 text-label-sm wrap-anywhere pointer-coarse:py-3">
              {href ? <ShellLink href={href} className={`${SPECS_LINK} text-accent pointer-coarse:py-3`}><span dir="auto">{page.title}</span></ShellLink> : <span className="font-medium" dir="auto">{page.title}</span>}: {words(page)}
            </li>
          )
        })}
        {pages.length > NAMED && <li className="text-label-sm text-foreground/70">{t('specs.takeOver.all.moreNamed', n(pages.length - NAMED))}</li>}
      </ul>
    </div>
  )
}

/** What the pages hold, in the words of the picture: criteria, designs, files. */
function holdsWords({ holds }: PageTake, t: T): string {
  return [
    ...(holds.criteria > 0 ? [t('specs.takeOver.criteria', n(holds.criteria))] : []),
    ...(holds.designs > 0 ? [t('specs.takeOver.all.designs', n(holds.designs))] : []),
    ...(holds.files > 0 ? [t('specs.takeOver.all.files', n(holds.files))] : []),
  ].join(', ')
}

/** `mayTake`: false for who may only read by now: what was pressed before is still told, without a button. */
export function TakeBar({ many, place, mayTake = true }: { many: ManyPages; place: PagePlace; mayTake?: boolean }) {
  const { t } = useTranslation()
  const { take, busy, problem } = many
  const box = useRef<HTMLDivElement>(null)
  const state = take?.state ?? null
  // the button that was pressed is gone when its work is over: the keyboard goes on at the bar
  const before = useRef(state)
  useEffect(() => {
    if (before.current !== state && state !== null && before.current !== null && isFocusLost()) (box.current?.querySelector<HTMLElement>('button') ?? box.current?.querySelector<HTMLElement>('[data-take-words]'))?.focus()
    before.current = state
  }, [state])
  if (take === null) return problem ? <SpecsProblemNotice problem={problem} /> : <div role="status" className="contents" />
  const { counts, pages } = take
  const of = (is: PageTakePage['state']) => pages.filter((p) => p.state === is)
  const there = counts.taken + counts.stays
  const all = pages.length
  const isGood = (take.state === 'done' && counts.taken > 0) || take.state === 'undone'
  const words =
    take.state === 'working' ? t('specs.takeOver.all.working', n(all))
    : take.state === 'undoing' ? t('specs.takeOver.all.undoing', n(all - counts.flagged - counts.failed))
    : take.state === 'undone' ? (counts.back > 0 ? t('specs.takeOver.all.undone', n(counts.back)) : t('specs.takeOver.all.nothingBack'))
    : there > 0 ? takenWords(pages, t)
    : t('specs.takeOver.all.nothing')
  const isAtWork = take.state === 'working' || take.state === 'undoing'
  const done = take.state === 'working' ? all - counts.waiting : counts.back + counts.stays
  const total = take.state === 'working' ? all : all - counts.flagged - counts.failed
  const Icon = isAtWork ? Info : isGood ? CircleCheck : TriangleAlert
  const until = mayTake ? take.undoUntil : null
  return (
    <div ref={box} className={`@container flex min-w-0 flex-col gap-2.5 rounded-lg border px-4 py-3 ${isGood ? 'border-accent/40 bg-accent/10' : 'border-border bg-raised'}`} data-take-bar={take.state} data-take={take.id}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-60 items-start gap-2.5">
          <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${isGood ? 'text-accent' : 'text-muted-foreground'}`} />
          <p className="min-w-0 text-label-sm wrap-anywhere">
            <strong role="status" tabIndex={-1} className="font-semibold outline-none" data-take-words="">{words}</strong>{' '}
            {isAtWork && <span data-take-far={done}>{t('specs.takeOver.all.far', { n: formatNumber(done), of: formatNumber(total), count: total })} {t('specs.takeOver.all.goOn')}</span>}
            {take.state === 'done' && <span data-take-holds="">{holdsWords(take, t)}</span>}
          </p>
        </div>
        {until !== null && (
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm">
            <SecondaryButton className="min-h-8 gap-1.5 px-2.5 py-1 text-label-sm pointer-coarse:min-h-11" disabled={busy !== null} onClick={() => void many.undo()} data-take-undo="">
              <Undo2 aria-hidden="true" className="size-3.5" />
              {t(busy === 'undo' ? 'specs.takeOver.all.undoingNow' : 'specs.takeOver.all.undo')}
            </SecondaryButton>
            <span className="text-foreground/70" data-take-until={until}>{Date.parse(until) - serverNow() > NEARLY_A_DAY_MS ? t('specs.takeOver.all.forADay') : t('specs.takeOver.all.until', { time: formatDateTime(until) })}</span>
          </div>
        )}
      </div>
      {isAtWork && (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-border" role="progressbar" aria-label={words} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
          <div className="h-full rounded-full bg-accent transition-[width] motion-reduce:transition-none" style={{ width: `${total === 0 ? 0 : Math.round((done / total) * 100)}%` }} />
        </div>
      )}
      {problem && <SpecsProblemNotice problem={problem} />}
      {!isAtWork && (
        <>
          <Named what="failed" title={t('specs.takeOver.all.failed', n(counts.failed))} pages={of('failed')} place={place} words={(p) => problemWords(p, t)}>
            {take.state === 'done' && mayTake && (
              <SecondaryButton className="min-h-8 px-2.5 py-1 text-label-sm pointer-coarse:min-h-11" disabled={busy !== null} onClick={() => void many.again()} data-take-again="">
                {t(busy === 'again' ? 'specs.takeOver.all.tryingAgain' : 'specs.takeOver.all.tryAgain')}
              </SecondaryButton>
            )}
          </Named>
          <Named what="flagged" title={t('specs.takeOver.all.flagged', n(counts.flagged))} pages={of('flagged')} place={place} words={(p) => flagWords({ ...p.flag!, reason: 'said', anchor: null }, t)} />
          <Named what="stays" title={t('specs.takeOver.all.stay', n(counts.stays))} pages={of('stays')} place={place} words={(p) => p.stays.map((why) => t(STAYS_KEYS[why])).join(' ')} />
        </>
      )}
    </div>
  )
}
