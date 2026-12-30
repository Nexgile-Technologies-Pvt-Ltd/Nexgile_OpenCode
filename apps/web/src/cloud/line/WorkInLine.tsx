/**
 * TIM-4: the card of one piece of work on its own page, while it waits in line for a free workspace: a workspace in Cowork, a draft, a run, a test, a walk.
 * It shows once the line knows this work as the person's own, or at once where the page knows the place (`at`); until then, and for the work of
 * somebody else, the page's own words stay (`children`).
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkspacePlace, WorkspaceWorkRef } from '@nexgile/platform-client'
import { useSetFlag } from '../../shell/flags'
import { LineCard, PlaceLive } from './LineCard'
import { useWorkspaceLine, type LineOften } from './line-store'
import { waitsAt, waitsOf, type WaitingOf } from './line-words'
import { isSameWork, stopWork } from './stop-work'
import { WhoIsBusyDialog, type LinePlace } from './WhoIsBusy'

export interface WorkInLineProps {
  place: LinePlace
  work: WorkspaceWorkRef
  of?: Extract<WaitingOf, 'request' | 'work' | 'workspace'>
  /** How often the line is read: `seldom` for work that goes on already, and only now and then has to wait once more. */
  often?: LineOften
  /** The place, where the page's own answer has it. */
  at?: WorkspacePlace
  /** The page's own way to stop this work; without it the route of its kind is called. It throws when that did not work. */
  onOut?: () => Promise<unknown>
  /** The work was taken out, or something else of the person was stopped in the list: the page reads again. */
  onChanged?: () => void
  /** False: the person may see this work and not stop it. */
  canStop?: boolean
  outLabel?: string
  /** One more sentence on the card. */
  note?: string
  children?: ReactNode
}

export interface LineOfWork {
  /** In the place of the page's own words; null while it does not wait, or nobody knows yet. */
  card: ReactNode
  /** What is read out, and the open list: always on the page. */
  live: ReactNode
}

/** For a page that puts the card somewhere of its own, or leaves out its own button while the card has one. Null: nothing can wait here now. */
export function useWorkInLine(o: Omit<WorkInLineProps, 'children'> | null): LineOfWork {
  const { t, i18n } = useTranslation()
  const isOn = useSetFlag('specs.full_depth', o?.place.orgId ?? null)
  const { line, load, isOff } = useWorkspaceLine(o?.place.client ?? null, o?.place.orgId ?? '', o?.place.projectId ?? null, o && isOn ? (o.often ?? 'now') : null)
  const [isAsking, setAsking] = useState(false)
  const [hasFailed, setFailed] = useState(false)
  if (!o) return { card: null, live: null }
  const { place, work, of = 'work', at, onOut, onChanged, canStop = true, outLabel, note } = o
  const entry = line?.mine.find((w) => w.work && isSameWork(w.work, work)) ?? null
  const waits = line && entry ? waitsOf(line, entry) : at ? { ...waitsAt(at), running: line?.running ?? null, max: line?.max ?? null } : null
  const out = async () => {
    setFailed(false)
    try {
      await (onOut ? onOut() : stopWork(place.client, place.orgId, work))
    } catch {
      // it began or ended meanwhile, or the platform is not reached: the page shows what is so now, and why the press did nothing
      setFailed(true)
    }
    onChanged?.()
    await load()
  }
  const label = outLabel ?? (work.type === 'recovery' ? t('cloud.line.pauseRun') : undefined)
  return {
    card: waits && (
      <LineCard of={of} waits={waits} locale={i18n.language} {...(isOff || !isOn ? {} : { onWho: () => setAsking(true) })} {...(canStop ? { onOut: out, ...(label ? { outLabel: label } : {}) } : {})}>
        {note && <p className="min-w-0 wrap-anywhere text-foreground/80" data-line-note="">{note}</p>}
        {hasFailed && <p role="alert" className="wrap-anywhere text-destructive">{t('cloud.line.outFailed')}</p>}
      </LineCard>
    ),
    live: (isOn || waits) && (
      <>
        <PlaceLive waits={waits} />
        {isAsking && <WhoIsBusyDialog place={place} onClose={() => setAsking(false)} {...(onChanged ? { onStopped: onChanged } : {})} />}
      </>
    ),
  }
}

export function WorkInLine({ children, ...o }: WorkInLineProps) {
  const { card, live } = useWorkInLine(o)
  return (
    <>
      {card ?? children}
      {live}
    </>
  )
}
