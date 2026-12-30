/**
 * TIM-4: the card of one piece of work on its own page, while it waits in line for a free workspace: a workspace in Cowork, a draft, a run, a test, a walk.
 * It shows once the line knows this work as the person's own, or at once where the page knows the place (`at`); until then, and for the work of
 * somebody else, the page's own words stay (`children`).
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkspacePlace, WorkspaceWorkRef } from '@nexgile/platform-client'
import { LineCard, PlaceLive } from './LineCard'
import { useWorkspaceLine } from './line-store'
import { waitsAt, waitsOf, type WaitingOf } from './line-words'
import { isSameWork, stopWork } from './stop-work'
import { WhoIsBusyDialog, type LinePlace } from './WhoIsBusy'

export interface WorkInLineProps {
  place: LinePlace
  work: WorkspaceWorkRef
  of?: Extract<WaitingOf, 'request' | 'work' | 'workspace'>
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

export function WorkInLine({ place, work, of = 'work', at, onOut, onChanged, canStop = true, outLabel, note, children }: WorkInLineProps) {
  const { t, i18n } = useTranslation()
  const { line, load, isOff } = useWorkspaceLine(place.client, place.orgId, place.projectId, 'now')
  const [isAsking, setAsking] = useState(false)
  const [hasFailed, setFailed] = useState(false)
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
  return (
    <>
      {waits ? (
        <LineCard of={of} waits={waits} locale={i18n.language} {...(isOff ? {} : { onWho: () => setAsking(true) })} {...(canStop ? { onOut: out, ...(label ? { outLabel: label } : {}) } : {})}>
          {note && <p className="min-w-0 wrap-anywhere text-foreground/80" data-line-note="">{note}</p>}
          {hasFailed && <p role="alert" className="wrap-anywhere text-destructive">{t('cloud.line.outFailed')}</p>}
        </LineCard>
      ) : (
        children
      )}
      <PlaceLive waits={waits} />
      {isAsking && <WhoIsBusyDialog place={place} onClose={() => setAsking(false)} {...(onChanged ? { onStopped: onChanged } : {})} />}
    </>
  )
}
