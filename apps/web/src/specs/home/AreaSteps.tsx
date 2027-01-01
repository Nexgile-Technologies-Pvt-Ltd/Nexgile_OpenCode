/**
 * RPL-4: **Next steps for each area** on the project's home, for a product that is partly built and partly new: one row
 * for each area Get started asked about, with what happens with it, its folders in the code and a button for its next
 * step (`areas.ts` says what each opens in the agent drawer; nothing is sent), until the step is done or dismissed; the
 * areas nobody decided about yet; and **Change the answers**, which opens Get started on them.
 *
 * **Dismiss** is for the whole project, so it shows to people who may edit its documents. The row stays in its place
 * with **Undo** until the page is left. Undo is at the start of the row and Dismiss at its end, so the second click of a
 * double click lands on nothing.
 */
import { SpecsIcon } from '../components/SpecsIcon'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Split } from 'lucide-react'
import type { ProjectAreas, ProjectAreaStep } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatList } from '../../format'
import { PRIMARY_BUTTON_CLASS, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { statusOf } from '../../shell/errors'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_CONTROL, SPECS_PANEL } from '../components/SpecsScreen'
import { specsProblem } from '../specs-errors'
import { areaHref, areaRowKey, areaRows, areasShown, areaStart, type DismissedRow } from './areas'
import type { HomePlace } from './home-model'

export interface AreaStepsProps {
  /** The home's areas (null while the home is read, or when Get started saved none). */
  areas: ProjectAreas | null
  place: HomePlace
  /** Whether the person may dismiss a step for the project. */
  mayDismiss: boolean
  /** An area's button: opens the agent drawer with its request. */
  onStart(step: ProjectAreaStep, from: Element | null): void
  /** **Change the answers**: opens the agent drawer on Get started. */
  onChange(from: Element | null): void
  /** Dismisses the step for the project, or takes that back; rejects with the platform's error. */
  onDismiss(step: ProjectAreaStep, dismissed: boolean): Promise<void>
  /** Reads the home again (an answer changed meanwhile). */
  onRefresh(): void
}

const TEXT_BUTTON = 'min-h-8 rounded-md px-2 text-label-sm font-medium text-foreground/70 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent aria-disabled:opacity-60'

/** The block, or nothing while there is no area to show. */
export function AreaSteps({ areas, place, mayDismiss, onStart, onChange, onDismiss, onRefresh }: AreaStepsProps) {
  const { t } = useTranslation()
  const id = useId()
  const [dismissed, setDismissed] = useState<DismissedRow[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [changed, setChanged] = useState(false)
  /** The row whose button takes the focus once it shows: the one pressed is gone. */
  const [focus, setFocus] = useState<{ key: string; on: 'undo' | 'start' } | null>(null)
  const list = useRef<HTMLUListElement>(null)
  // after each render: the home that brings the row back can come later than the answer, when an event read it at the same time
  useEffect(() => {
    if (!focus) return
    const row = [...(list.current?.querySelectorAll<HTMLElement>('[data-area-row]') ?? [])].find(r => r.dataset.areaRow === focus.key)
    const button = row?.querySelector<HTMLElement>(focus.on === 'undo' ? '[data-area-undo]' : '[data-area-start]')
    button?.focus()
    // done, or the person went on to something else meanwhile
    const at = document.activeElement
    if (button || (!isFocusLost() && !row?.contains(at))) setFocus(null)
  })

  const rows = areaRows(areas?.steps ?? [], dismissed)
  if (!areasShown(areas) && rows.length === 0) return null

  const change = async (step: ProjectAreaStep, dismiss: boolean, index: number) => {
    if (busy !== null) return
    const key = areaRowKey(step)
    setBusy(key)
    setError(null)
    setChanged(false)
    const forget = () => setDismissed(before => before.filter(d => areaRowKey(d.step) !== key))
    // kept from the start: the row says it is dismissed as soon as the home no longer has the step
    if (dismiss) setDismissed(before => [...before.filter(d => areaRowKey(d.step) !== key), { step, index }])
    try {
      await onDismiss(step, dismiss)
      if (!dismiss) forget()
      setFocus({ key, on: dismiss ? 'undo' : 'start' })
    } catch (failure) {
      const gone = statusOf(failure) === 404
      // an Undo that failed for another reason can be pressed again
      if (dismiss || gone) forget()
      if (gone) {
        // the area was answered again, or Get started is off now: the home says what is true
        setChanged(true)
        onRefresh()
      } else setError(failure)
    } finally {
      setBusy(null)
    }
  }
  const undecided = areas?.undecided ?? []
  return (
    <section aria-labelledby={`${id}-heading`} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`} data-home-areas="">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <SpecsIcon><Split className="size-4" /></SpecsIcon>
          <div className="flex min-w-0 flex-col gap-1">
            <h2 id={`${id}-heading`} className="text-label-lg font-semibold wrap-anywhere">{t('specs.project.areas.title')}</h2>
            <p className="max-w-3xl text-label-sm wrap-anywhere text-muted-foreground">{t('specs.project.areas.detail')}</p>
          </div>
        </div>
        <SecondaryButton className={SPECS_CONTROL} onClick={event => onChange(event.currentTarget)} data-areas-change="">{t('specs.project.areas.change')}</SecondaryButton>
      </div>
      {rows.length > 0 && (
        <ul ref={list} className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
          {rows.map(({ step, dismissed: gone }, index) => {
            const key = areaRowKey(step)
            const words = areaStart(step, place)
            const startLabel = t('specs.project.areas.actionLabel', { action: t(words.action), area: step.name })
            const name = nameProps(step.name, 200)
            const waits = busy !== null
            const press = (dismiss: boolean) => () => void change(step, dismiss, index)
            if (gone) {
              return (
                <li key={key} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 p-3 text-label-sm" data-area-row={key} data-area-dismissed="">
                  <button type="button" onClick={press(false)} aria-disabled={waits || undefined} aria-label={t('specs.project.areas.undoLabel', { area: step.name })} className={`${TEXT_BUTTON} text-accent`} data-area-undo="">{t('specs.project.areas.undo')}</button>
                  <span className="min-w-0 wrap-anywhere text-foreground/70">{t('specs.project.areas.dismissed', { area: step.name })}</span>
                </li>
              )
            }
            const href = areaHref(step, place)
            return (
              <li key={key} className="flex min-w-0 flex-col gap-3 p-3 md:flex-row md:items-center md:justify-between" data-area-row={key} data-area-answer={step.answer}>
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <h3 className="min-w-0 text-label font-medium wrap-anywhere">
                      {href ? <ShellLink href={href} className="underline-offset-2 hover:underline" data-area-folder=""><span {...name} /></ShellLink> : <span {...name} />}
                    </h3>
                    <span className="rounded-full bg-sunken px-2 py-0.5 text-label-sm font-medium text-muted-foreground" data-area-label="">{t(words.label)}</span>
                  </div>
                  <p className="min-w-0 text-label-sm wrap-anywhere text-foreground/70">{t(words.detail)}</p>
                  {step.paths.length > 0 && (
                    <p className="min-w-0 text-label-sm wrap-anywhere text-foreground/70" data-area-paths="">
                      {t('specs.project.areas.code')}{' '}
                      {step.paths.map((path, i) => <span key={path}>{i > 0 && ', '}<code className="font-mono text-[0.95em] wrap-anywhere" dir="ltr">{path}</code></span>)}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2 max-md:self-start">
                  {words.href
                    ? <ShellLink href={words.href} className={`${PRIMARY_BUTTON_CLASS} ${SPECS_CONTROL}`} aria-label={startLabel} data-area-start="">{t(words.action)}</ShellLink>
                    : <PrimaryButton className={SPECS_CONTROL} onClick={event => onStart(step, event.currentTarget)} aria-label={startLabel} data-area-start="">{t(words.action)}</PrimaryButton>}
                  {mayDismiss && (
                    <button type="button" onClick={press(true)} aria-disabled={waits || undefined} aria-label={t('specs.project.areas.dismissLabel', { area: step.name })} className={TEXT_BUTTON} data-area-dismiss="">{t('specs.project.areas.dismiss')}</button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {undecided.length > 0 && (
        <p className="min-w-0 text-label-sm wrap-anywhere text-foreground/70" data-areas-undecided="">
          {t('specs.project.areas.undecided', { areas: formatList(undecided) })}
        </p>
      )}
      <div role="status" data-press-result="" className="empty:hidden text-label-sm text-foreground/70" data-areas-status="">{changed ? t('specs.project.areas.changed') : null}</div>
      {error !== null && <SpecsProblemNotice problem={specsProblem(error)} />}
    </section>
  )
}
