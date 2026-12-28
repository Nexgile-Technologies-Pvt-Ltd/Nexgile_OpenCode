/**
 * Two people changed the same (STU-6): what the other person wrote stands above the text, and the person says which of both it is, place by
 * place. Nothing is saved before all of them are decided (`code-store.ts`).
 */
import { forwardRef, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Undecided } from '@nexgile/agent-spec/merge'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { FOCUS, LINK } from '../changes/parts'
import type { CodeSnapshot } from './code-store'

const PANEL = 'flex min-w-0 flex-col gap-2 border-b border-border bg-fill-selected px-3 py-2 text-label-sm outline-none sm:px-4'
const TEXT = `max-h-40 min-w-0 overflow-auto rounded-md border border-border bg-background px-3 py-2 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere ${FOCUS}`

/** How many things are still to decide in a file. */
export const countOf = (toDecide: CodeSnapshot['toDecide'], path: string): number => {
  const about = toDecide.get(path)
  return about === undefined ? 0 : about.kind === 'file' ? 1 : about.places.length
}

/** Above everything: how much is to decide, and where. */
export function ToDecideNote({ toDecide, onOpen, comparePath }: { toDecide: CodeSnapshot['toDecide']; onOpen(path: string): void; comparePath: string | null }) {
  const { t } = useTranslation()
  const files = [...toDecide.keys()].sort()
  const count = files.reduce((sum, path) => sum + countOf(toDecide, path), 0)
  return (
    <div className="flex min-w-0 flex-col gap-2 border-b border-border px-3 py-2 text-label-sm sm:px-4" data-to-decide={count}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
        <p className="min-w-0 flex-1 basis-72 font-medium">{t('studio.code.decide.about', { count })}</p>
        {comparePath !== null && <ShellLink href={comparePath} className={LINK}>{t('studio.code.compare')}</ShellLink>}
      </div>
      <ul role="list" className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
        {files.map((path) => (
          <li key={path} className="min-w-0">
            <button type="button" onClick={() => onOpen(path)} className={`max-w-full rounded-sm text-start font-mono text-accent underline-offset-2 wrap-anywhere hover:underline ${FOCUS}`} data-decide-file={path}>{t('studio.code.decide.file', { file: path, count: countOf(toDecide, path) })}</button>
          </li>
        ))}
      </ul>
    </div>
  )
}

interface DecidePlacesProps {
  places: readonly Undecided[]
  text: string
  onShow(line: number): void
  onDecide(index: number, takeTheirs: boolean): void
}

/** One place after the other, in the file that is open. */
export const DecidePlaces = forwardRef<HTMLElement, DecidePlacesProps>(function DecidePlaces({ places, text, onShow, onDecide }, ref) {
  const { t } = useTranslation()
  const id = useId()
  const [chosen, setChosen] = useState(0)
  const index = Math.min(chosen, places.length - 1)
  const { from, to, theirs } = places[index]!
  const line = text.slice(0, from).split('\n').length
  // Where it stands in the text, when it is a different one, and not at each letter that is written above it
  useEffect(() => {
    onShow(line)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, places.length])
  const go = (by: 1 | -1) => setChosen((index + by + places.length) % places.length)
  return (
    <section ref={ref} tabIndex={-1} aria-labelledby={`${id}-title`} className={PANEL} data-decide-places={places.length} data-decide-line={line}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
        <h3 id={`${id}-title`} aria-live="polite" className="min-w-0 flex-1 basis-56 font-medium">{t('studio.code.decide.place', { number: formatNumber(index + 1), all: formatNumber(places.length), line: formatNumber(line) })}</h3>
        {places.length > 1 && (
          <div className="flex gap-3">
            <button type="button" onClick={() => go(-1)} className={`${LINK} rounded-sm ${FOCUS}`} data-previous-place="">{t('studio.code.decide.previous')}</button>
            <button type="button" onClick={() => go(1)} className={`${LINK} rounded-sm ${FOCUS}`} data-next-place="">{t('studio.code.decide.next')}</button>
          </div>
        )}
      </div>
      {theirs === ''
        ? <p>{t('studio.code.decide.theyDeleted')}</p>
        : (
            <>
              <p id={`${id}-theirs`}>{t('studio.code.decide.theirs')}</p>
              {/* It scrolls, so that the keyboard has to get into it */}
              <pre dir="ltr" tabIndex={0} role="group" aria-labelledby={`${id}-theirs`} className={TEXT} data-their-text="">{theirs}</pre>
            </>
          )}
      <p className="text-secondary">{t(from === to ? 'studio.code.decide.iDeleted' : 'studio.code.decide.mine')}</p>
      <div className="flex flex-wrap gap-2">
        <SecondaryButton onClick={() => onDecide(index, false)} data-keep-mine="">{t('studio.code.decide.keepMine')}</SecondaryButton>
        <SecondaryButton onClick={() => onDecide(index, true)} data-take-theirs="">{t('studio.code.decide.takeTheirs')}</SecondaryButton>
      </div>
    </section>
  )
})

/** One of both deleted the file. */
export const DecideFile = forwardRef<HTMLElement, { deleted: 'they' | 'i' | null; onDecide(takeTheirs: boolean): void }>(function DecideFile({ deleted, onDecide }, ref) {
  const { t } = useTranslation()
  const name = deleted ?? 'nobody'
  return (
    <section ref={ref} tabIndex={-1} className={PANEL} aria-label={t('studio.code.decide.wholeFile')} data-decide-whole={name}>
      <p className="font-medium">{t(deleted === 'they' ? 'studio.code.decide.fileTheyDeleted' : deleted === 'i' ? 'studio.code.decide.fileIDeleted' : 'studio.code.decide.fileBoth')}</p>
      <div className="flex flex-wrap gap-2">
        <SecondaryButton onClick={() => onDecide(false)} data-keep-mine="">{t(deleted === 'i' ? 'studio.code.decide.deleteFile' : 'studio.code.decide.keepFile')}</SecondaryButton>
        <SecondaryButton onClick={() => onDecide(true)} data-take-theirs="">{t(deleted === 'they' ? 'studio.code.decide.deleteFile' : 'studio.code.decide.takeFile')}</SecondaryButton>
      </div>
    </section>
  )
})
