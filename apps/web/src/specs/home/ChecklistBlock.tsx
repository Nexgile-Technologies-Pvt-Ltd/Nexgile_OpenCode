/**
 * ACC-4: the project home's **Get started** checklist, at the top of the home while one of its five steps is open
 * (`checklist.ts`). Its heading opens and collapses the steps; **Hide checklist** hides it for this person in this
 * project and browser, and **Show checklist** (in its place) brings it back. Steps are checked by the
 * server from the project's state; the home reads them again with its lists, so a note added in another tab checks
 * the first step without a reload.
 *
 * The views take their data as props (unit tests render them with `react-dom/server`); `useChecklistState` keeps how
 * the person left the block, and follows another tab of theirs that changes it.
 */
import { SpecsIcon } from '../components/SpecsIcon'
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectChecklistItem } from '@nexgile/platform-client'
import { ArrowRight, ListChecks } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import {
  checklistApplies,
  checklistKey,
  doneCount,
  readChecklistState,
  STEP_WORDS,
  stepTarget,
  writeChecklistState,
  type ChecklistScope,
  type ChecklistState,
  type StepRights,
} from './checklist'
import type { HomePlace } from './home-model'

/**
 * How the person left the checklist in this project (`open` until they chose otherwise, and while the person is not
 * known yet). A change in another tab of the same browser is followed (the `storage` event).
 */
export function useChecklistState(scope: ChecklistScope | null): [ChecklistState, (next: ChecklistState) => void] {
  const userId = scope?.userId ?? null
  const orgId = scope?.orgId ?? null
  const projectId = scope?.projectId ?? null
  const key = userId && orgId && projectId ? checklistKey({ userId, orgId, projectId }) : null
  const read = useCallback(() => (userId && orgId && projectId ? readChecklistState({ userId, orgId, projectId }) : 'open'), [userId, orgId, projectId])
  const [state, setState] = useState<ChecklistState>(read)
  useEffect(() => {
    setState(read())
    if (!key) return
    const onStorage = (event: StorageEvent) => {
      // null: the whole storage was cleared
      if (event.key === key || event.key === null) setState(read())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [key, read])
  const set = useCallback((next: ChecklistState) => {
    setState(next)
    if (userId && orgId && projectId) writeChecklistState({ userId, orgId, projectId }, next)
  }, [userId, orgId, projectId])
  return [state, set]
}

function StepMark({ done }: { done: boolean }) {
  return done
    ? (
        <svg aria-hidden="true" viewBox="0 0 16 16" className="mt-0.5 size-4 shrink-0 text-accent" fill="none" stroke="currentColor" strokeWidth="1.5">
          <circle cx="8" cy="8" r="6.5" fill="currentColor" fillOpacity="0.15" />
          <path d="m5 8.2 2 2 4-4.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    : (
        <svg aria-hidden="true" viewBox="0 0 16 16" className="mt-0.5 size-4 shrink-0 text-foreground/50" fill="none" stroke="currentColor" strokeWidth="1.5">
          <circle cx="8" cy="8" r="6.5" />
        </svg>
      )
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className={`size-4 shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="m6 4 4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export interface ChecklistBlockProps {
  /** The answer's steps (null while the home is read: nothing shown yet). */
  items: readonly ProjectChecklistItem[] | null
  place: HomePlace
  rights: StepRights
  state: ChecklistState
  onState(next: ChecklistState): void
  /** HLP-4: how much of the connected code is read, under the step that connects it. */
  codeRead?: ReactNode
  /** **Write the first feature**: the home opens **New spec**. */
  onNewSpec(): void
  /** Takes the focus when it shows (after **Show checklist**). */
  focusOnShow?: boolean
  /** The person asked for it: it shows with every step done too (SHL-1). */
  evenDone?: boolean
}

const LINK = '-mx-2 inline-flex min-h-8 max-w-[calc(100%+1rem)] items-center gap-1.5 self-start rounded-lg px-2 py-1.5 text-start text-label-sm leading-5 font-medium text-accent transition-colors hover:bg-accent-tint focus-visible:bg-accent-tint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** The checklist, or nothing when it does not apply or the person hid it. */
export function ChecklistBlock({ items, place, rights, state, codeRead, onState, onNewSpec, focusOnShow = false, evenDone = false }: ChecklistBlockProps) {
  const { t } = useTranslation()
  const id = useId()
  const toggle = useRef<HTMLButtonElement>(null)
  const open = state === 'open'
  const shown = (checklistApplies(items) || (evenDone && !!items?.length)) && state !== 'hidden'
  useEffect(() => {
    if (shown && focusOnShow) toggle.current?.focus()
  }, [shown, focusOnShow])
  if (!shown || !items) return null
  const done = doneCount(items)
  return (
    <section aria-labelledby={`${id}-heading`} className={`${SPECS_PANEL} @container flex min-w-0 flex-col gap-4 p-4 sm:p-5`} data-home-checklist="" data-checklist-state={state} data-checklist-done={done}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id={`${id}-heading`} className="min-w-0 text-lg font-semibold tracking-tight">
          <button
            ref={toggle}
            type="button"
            aria-expanded={open}
            aria-controls={`${id}-steps`}
            onClick={() => onState(open ? 'collapsed' : 'open')}
            className="inline-flex min-h-9 max-w-full items-center gap-2.5 rounded-lg text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-checklist-toggle=""
          >
            <SpecsIcon><ListChecks className="size-4" /></SpecsIcon>
            <span className="min-w-0 break-words">{t('specs.project.checklist.title')}</span>
            <Chevron open={open} />
          </button>
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <span className="rounded-full bg-sunken px-2.5 py-1 text-label-sm font-medium text-muted-foreground" data-checklist-progress="">{t('specs.project.checklist.progress', { done, total: items.length })}</span>
          <button
            type="button"
            onClick={() => onState('hidden')}
            className="min-h-8 rounded-md px-2 text-label-sm font-medium text-foreground/70 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-checklist-hide=""
          >
            {t('specs.project.checklist.hide')}
          </button>
        </div>
      </div>
      <div
        className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/10"
        role="progressbar"
        aria-label={t('specs.project.checklist.title')}
        aria-valuemin={0}
        aria-valuemax={items.length}
        aria-valuenow={done}
        aria-valuetext={t('specs.project.checklist.progress', { done, total: items.length })}
      >
        <div className="h-full rounded-full bg-accent" style={{ width: `${Math.round((done / items.length) * 100)}%` }} />
      </div>
      <ol id={`${id}-steps`} hidden={!open} className="grid min-w-0 gap-2.5 @xl:grid-cols-2 @min-[60rem]:grid-cols-5" data-checklist-steps="">
        {items.map((item) => {
          const words = STEP_WORDS[item.step]
          const target = item.done ? null : stepTarget(item.step, place, rights)
          return (
            <li key={item.step} className="flex min-w-0 items-start gap-2.5 rounded-lg border border-border bg-sunken p-3 data-[done=true]:bg-background" data-checklist-step={item.step} data-done={item.done ? 'true' : 'false'}>
              <StepMark done={item.done} />
              <div className="flex h-full min-w-0 flex-col gap-1">
                <span className={`min-w-0 break-words text-label ${item.done ? 'text-foreground/65' : 'font-medium'}`}>
                  <span className="sr-only">{t(item.done ? 'specs.project.checklist.stepDone' : 'specs.project.checklist.stepOpen')}: </span>
                  {t(words.title)}
                </span>
                {!item.done && <span className="min-w-0 break-words text-label-sm text-foreground/70">{t(words.detail)}</span>}
                {item.done && item.step === 'repository' && codeRead}
                {!item.done && target === 'new_spec' && (
                  <button type="button" onClick={onNewSpec} className={`${LINK} mt-auto`} data-checklist-action={item.step}>
                    <span className="min-w-0 wrap-anywhere">{t(words.action)}</span>
                    <ArrowRight aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />
                  </button>
                )}
                {!item.done && target !== null && target !== 'new_spec' && (
                  <ShellLink href={target} className={`${LINK} mt-auto`} data-checklist-action={item.step}>
                    <span className="min-w-0 wrap-anywhere">{t(words.action)}</span>
                    <ArrowRight aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />
                  </ShellLink>
                )}
                {!item.done && target === null && item.step === 'repository' && (
                  <span className="min-w-0 break-words text-label-sm text-foreground/70" data-checklist-no-action={item.step}>{t('specs.project.checklist.repositoryAdmin')}</span>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/**
 * **Show checklist**, in the block's place (so the focus stays where the person was after **Hide checklist**, and the
 * page does not scroll), at the left: the second click of a double click on **Hide checklist** (at the right) lands on
 * nothing. Only while the person hid a checklist that still has an open step.
 */
export function ShowChecklistButton({ items, state, onShow, focusOnMount = false }: { items: readonly ProjectChecklistItem[] | null; state: ChecklistState; onShow(): void; focusOnMount?: boolean }) {
  const { t } = useTranslation()
  const button = useRef<HTMLButtonElement>(null)
  const shown = state === 'hidden' && checklistApplies(items)
  useEffect(() => {
    if (shown && focusOnMount) button.current?.focus()
  }, [shown, focusOnMount])
  if (!shown) return null
  return (
    <div className="flex justify-start" data-checklist-hidden="">
      <SecondaryButton ref={button} onClick={onShow} data-checklist-show="">
        {t('specs.project.checklist.show')}
      </SecondaryButton>
    </div>
  )
}
