/**
 * The lines of "Waits for you" (SHL-3): on each a chip that says what it is, its name, why it waits, the face of who waits, one verb
 * that leads to the place where it is done, and **Not today**.
 */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectWait } from '@nexgile/platform-client'
import { initialsOf } from '../../initials'
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { plainClick } from '../agent/chat/answer-changes'
import { KindChip } from '../components/KindChip'
import { ShellLink } from '../components/parts'
import { SPECS_LINK } from '../components/specs-styles'
import type { HomePlace } from './home-model'
import { ACTION_KEYS, chipOf, faceOf, reviewWalksFrom, waitDetails, waitHref, waitTitle, type ChipTone } from './waits'

const TONES: Readonly<Record<ChipTone, string>> = {
  urgent: 'bg-destructive-tint text-destructive',
  approve: 'bg-success-tint text-success',
  differs: 'bg-kind-differs-tint text-kind-differs',
  proposed: 'bg-info-tint text-info',
  plain: 'bg-foreground/[0.06] text-secondary',
}

function Chip({ wait }: { wait: ProjectWait }) {
  const { t } = useTranslation()
  const chip = chipOf(wait)
  if ('finding' in chip) return <KindChip kind={chip.finding} />
  // The clear border is the chip's edge in a contrast theme of the system, which draws no background
  return <span className={`inline-flex w-fit shrink-0 items-center rounded-md border border-transparent px-1.5 py-0.5 text-label-sm font-medium whitespace-nowrap ${TONES[chip.tone]}`} data-wait-chip={chip.tone}>{t(chip.key)}</span>
}

const QUIET = 'min-h-8 shrink-0 rounded-md px-2 text-label-sm text-muted-foreground hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 max-sm:min-h-11 pointer-coarse:min-h-11'

export interface WaitRowsProps {
  waits: readonly ProjectWait[]
  place: HomePlace
  label?: string
  labelledBy?: string
  now: number
  locale: string
  /** The first line is the one to begin with: its button is filled. */
  isFirstFilled?: boolean
  busy: ReadonlySet<string>
  /** What stands beside the verb: the words of the button that puts a line off, or brings it back. */
  put: 'off' | 'back'
  onPut(wait: ProjectWait): void
  /** The person goes to the place of the line in this tab. */
  onOpen(wait: ProjectWait): void
}

export function WaitRows({ waits, place, label, labelledBy, now, locale, isFirstFilled = false, busy, put, onPut, onOpen }: WaitRowsProps) {
  const { t } = useTranslation()
  const id = useId()
  const walks = put === 'off' ? reviewWalksFrom(waits, place) : null
  return (
    <ul aria-label={label} aria-labelledby={labelledBy} className="flex min-w-0 flex-col divide-y divide-border">
      {waits.map((wait, at) => {
        const title = waitTitle(wait, t)
        const verb = t(ACTION_KEYS[wait.action])
        const isBusy = busy.has(wait.id)
        // one document can wait for two things
        const why = `${id}-kind-${wait.id} ${id}-why-${wait.id}`
        const putWords = t(put === 'off' ? 'specs.project.waits.notToday' : 'specs.project.waits.bringBack')
        return (
          <li key={wait.id} className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-1.5 py-3 @xl:grid-cols-[6.75rem_minmax(0,1fr)_auto] @xl:items-center" data-wait={wait.id} data-wait-kind={wait.kind} data-wait-weight={wait.weight}>
            <span id={`${id}-kind-${wait.id}`} className="contents"><Chip wait={wait} /></span>
            <div className="flex min-w-0 flex-col gap-0.5">
              {/* who presses what it is about comes to the same place; the keyboard has the button alone */}
              <ShellLink href={waitHref(wait, place)} tabIndex={-1} aria-describedby={why} className="min-w-0 text-left text-label font-semibold wrap-anywhere underline-offset-4 hover:underline" onClick={(event) => plainClick(event) && onOpen(wait)} data-wait-title="">
                <span {...nameProps(title, 300)} />
              </ShellLink>
              <Details id={`${id}-why-${wait.id}`} wait={wait} now={now} locale={locale} />
              {walks?.has(wait.id) && (
                <ShellLink href={walks.get(wait.id)!} aria-label={t('specs.project.waits.of', { action: t('specs.project.waits.walkFindings'), name: title })} className={`${SPECS_LINK} w-fit text-label-sm text-accent max-sm:inline-flex max-sm:min-h-11 max-sm:items-center pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center`} data-wait-walk="">
                  {t('specs.project.waits.walkFindings')}
                </ShellLink>
              )}
            </div>
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
              <Face name={faceOf(wait)} />
              <button type="button" className={QUIET} onClick={() => onPut(wait)} disabled={isBusy} aria-label={t('specs.project.waits.of', { action: putWords, name: title })} aria-describedby={why} data-wait-put={put}>
                {isBusy ? t('specs.project.waits.putting') : putWords}
              </button>
              <ShellLink
                href={waitHref(wait, place)}
                className={`${isFirstFilled && at === 0 ? PRIMARY_BUTTON_CLASS : SECONDARY_BUTTON_CLASS} min-h-8 min-w-20 !px-3 !py-1 text-label-sm no-underline max-sm:min-h-11 pointer-coarse:min-h-11`}
                aria-label={t('specs.project.waits.of', { action: verb, name: title })}
                aria-describedby={why}
                onClick={(event) => plainClick(event) && onOpen(wait)}
                data-wait-go={wait.action}
              >
                {verb}
              </ShellLink>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function Details({ id, wait, now, locale }: { id: string; wait: ProjectWait; now: number; locale: string }) {
  const { t } = useTranslation()
  const parts: ReactNode[] = waitDetails(wait, t, now, locale).flatMap(({ text, late }, i) => [
    ...(i > 0 ? [' · '] : []),
    <span key={i} className={late ? 'font-medium text-destructive' : undefined} data-wait-late={late ? '' : undefined}>{text}</span>,
  ])
  return <span id={id} dir="auto" className="min-w-0 text-label-sm text-foreground/70 wrap-anywhere" data-wait-detail="">{parts}</span>
}

/** The line names the person already, so the letters are only for the eye. */
function Face({ name }: { name: string | null }) {
  if (name === null) return null
  return <span aria-hidden="true" title={name} className="hidden size-7 shrink-0 items-center justify-center rounded-full bg-accent-tint text-caption font-semibold text-accent @xl:inline-flex" data-wait-face="">{initialsOf(name)}</span>
}
