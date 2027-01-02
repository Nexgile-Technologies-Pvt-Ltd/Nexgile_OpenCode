/**
 * "Waits for you" on a project's home (SHL-3): one list of everything that needs the person, the heaviest first, five lines at most.
 * **Show all** opens the whole list (`WaitsPage.tsx`); the agent goes through the lines one after the other when it is asked. When
 * nothing waits it says so in one line, with the last two things the person worked on; who has not worked on any reads what will stand here.
 */
import { useId, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Sparkles } from 'lucide-react'
import type { ProjectWaits } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useOnlyReadWords } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK, SPECS_LINK_ACTION, SPECS_PANEL } from '../components/specs-styles'
import { useKeptRoom } from '../components/kept-room'
import type { SpecsProblem } from '../specs-errors'
import { waitsPath } from '../paths'
import type { HomePlace } from './home-model'
import type { RecentEntry } from './recent'
import { useFocusAfterRow, type PutOffs } from './use-waits'
import { WaitRows, type WaitRowsProps } from './WaitRows'
import { KIND_KEYS, waitTitle, walkKey } from './waits'

/** How many of the last things stand under "Nothing waits for you". */
const LAST_SHOWN = 2
/** A link that stands alone is as high as a thumb on a phone. */
const THUMB = 'max-sm:inline-flex max-sm:min-h-11 max-sm:items-center pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center'

export interface WaitsForYouProps {
  /** Null while they are read for the first time. */
  waits: ProjectWaits | null
  /** Why they could not be read, or not again. */
  problem: SpecsProblem | null
  onRetry(): void
  place: HomePlace
  /** What the person opened last in this browser, the newest first. */
  recents: readonly RecentEntry[]
  puts: PutOffs
  now: number
  locale: string
  onOpen: WaitRowsProps['onOpen']
  /** DFT-6: in how many places code and documents say different things, whomever they wait for, with the way to their list. */
  inDocuments?: ReactNode
  /** Opens the agent with the question ready; null for who may not ask it. */
  onWalk: ((shown: number, from: Element | null) => void) | null
}

export function WaitsForYou({ waits, problem, onRetry, place, recents, puts, now, locale, onOpen, onWalk, inDocuments }: WaitsForYouProps) {
  const { t } = useTranslation()
  const onlyRead = useOnlyReadWords()
  const id = useId()
  const box = useRef<HTMLElement>(null)
  const shown = waits?.items.filter((wait) => !puts.gone.has(wait.id)) ?? []
  const total = waits ? waits.total - (waits.items.length - shown.length) : 0
  const leave = useFocusAfterRow(shown.map((wait) => wait.id), box, '[data-waits-undo]')
  const { orgSlug, projectKey } = place
  const isRead = waits !== null
  useKeptRoom(box, `waits:${orgSlug}/${projectKey}`, !isRead && !problem)
  const last = recents.slice(0, LAST_SHOWN)
  return (
    <section ref={box} aria-labelledby={`${id}-heading`} aria-busy={!isRead && !problem} className={`${SPECS_PANEL} @container flex min-w-0 flex-col p-4 sm:px-5`} data-waits={isRead ? total : ''}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-2 pb-2">
        <h2 id={`${id}-heading`} tabIndex={-1} className="text-label-lg font-semibold">{t('specs.project.waits.heading')}</h2>
        {isRead && (total > shown.length || waits.putOff > 0) && (
          <span className="flex min-w-0 flex-wrap gap-x-4 gap-y-2 text-label-sm">
            {waits.putOff > 0 && <ShellLink href={waitsPath(orgSlug, projectKey, 'put_off')} className={`${SPECS_LINK} ${THUMB} text-muted-foreground hover:text-foreground`} data-waits-put-off={waits.putOff}>{t('specs.project.waits.putOff', { count: waits.putOff })}</ShellLink>}
            {total > shown.length && <ShellLink href={waitsPath(orgSlug, projectKey)} className={`${SPECS_LINK} ${THUMB} font-medium text-accent`} data-waits-all="">{t('specs.project.waits.showAll', { n: formatNumber(total, { locale }) })}</ShellLink>}
          </span>
        )}
      </div>
      {!isRead && !problem && <SkeletonRows rows={5} label={t('specs.project.waits.loading')} />}
      {!isRead && problem && <SpecsProblemNotice problem={problem} onRetry={onRetry} />}
      {shown.length > 0 && (
        <div className="border-t border-border">
          <WaitRows
            waits={shown}
            place={place}
            labelledBy={`${id}-heading`}
            now={now}
            locale={locale}
            isFirstFilled
            busy={puts.busy}
            put="off"
            onPut={(wait) => {
              leave(wait.id)
              puts.putOff(wait)
            }}
            onOpen={onOpen}
          />
        </div>
      )}
      {isRead && total === 0 && waits.missing.length === 0 && (
        <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-waits-none="">
          <p>{onlyRead ?? t(waits.putOff > 0 ? 'specs.project.waits.noneToday' : last.length > 0 ? 'specs.project.waits.none' : 'specs.project.waits.noneYet')}</p>
          {last.length > 0 && (
            <p className="min-w-0 text-foreground/70 wrap-anywhere">
              {t('specs.project.waits.last')}{' '}
              {last.map((entry, i) => (
                <span key={entry.id}>
                  {i > 0 && ', '}
                  <ShellLink href={entry.href} className={`${SPECS_LINK} text-accent`} data-waits-last=""><span {...nameProps(entry.label, 300)} /></ShellLink>
                </span>
              ))}
            </p>
          )}
        </div>
      )}
      {isRead && waits.missing.length > 0 && (
        <p role="status" className="min-w-0 border-t border-border py-3 text-label-sm wrap-anywhere" data-waits-missing={waits.missing.join(' ')}>
          {t('specs.project.waits.missing', { kinds: formatList(waits.missing.map((kind) => t(KIND_KEYS[kind])), { locale }) })}{' '}
          <button type="button" onClick={onRetry} className={`${SPECS_LINK_ACTION} text-accent max-sm:min-h-11 pointer-coarse:min-h-11`}>{t('specs.project.waits.tryAgain')}</button>
        </p>
      )}
      <div role="status" className="min-w-0 text-label-sm empty:hidden" data-waits-said="">
        {puts.last && (
          <p className="min-w-0 border-t border-border py-3 wrap-anywhere">
            {t('specs.project.waits.comesBack', { name: waitTitle(puts.last, t) })}{' '}
            <button type="button" onClick={() => puts.last && puts.takeBack(puts.last)} disabled={puts.busy.has(puts.last.id)} className={`${SPECS_LINK_ACTION} font-medium text-accent max-sm:min-h-11 pointer-coarse:min-h-11`} data-waits-undo="">{t('specs.project.waits.undo')}</button>
          </p>
        )}
      </div>
      {puts.problem && <div className="py-2"><SpecsProblemNotice problem={puts.problem} /></div>}
      {isRead && problem && <div className="py-2"><SpecsProblemNotice problem={problem} onRetry={onRetry} /></div>}
      {isRead && inDocuments}
      {shown.length > 0 && onWalk && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border pt-3">
          <span className="text-label-sm text-foreground/70">{t('specs.project.waits.notSure')}</span>
          <SecondaryButton className="min-h-8 gap-2 !px-3 !py-1 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11" onClick={(event) => onWalk(shown.length, event.currentTarget)} data-waits-walk={shown.length}>
            <Sparkles aria-hidden="true" className="size-4 shrink-0" />
            {t(walkKey(shown.length))}
          </SecondaryButton>
        </div>
      )}
    </section>
  )
}
