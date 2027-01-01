/**
 * TIM-4: the card of a request that waits in line for a free workspace: its place, how many are busy, and in about how long it starts by itself.
 * **Who is busy?** opens the list of what runs, **Take it out of the line** ends the request, and **Change** gives a question other words.
 */
import { useEffect, useId, useRef, useState, type ReactNode, type SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Hourglass } from 'lucide-react'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useKeptWhile } from './place-live'
import { placeWords, startWords, titleWords, whyWords, type WaitingOf, type Waits } from './line-words'

const SMALL = 'min-h-7 px-2.5 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11'

/** The words of the request, and what gives it others: null when that worked, otherwise why it did not. */
export interface LineChange {
  text: string
  maxLength: number
  save(text: string): Promise<{ key: string; values?: Record<string, unknown> } | null>
  /** The card went away while somebody wrote, because the work began: what to do with words that nobody saved. */
  keep(text: string): void
}

export interface LineCardProps {
  of: WaitingOf
  /** Null while the line is not read, or may not be. */
  waits: Waits | null
  /** The title in place of the usual one: for several requests. */
  title?: string
  /** The sentences in place of the usual ones. */
  words?: string
  locale: string
  /** More to say, below the sentences. */
  children?: ReactNode
  onWho?: (() => void) | undefined
  /** Takes it out; `outLabel` when that does something else, such as pausing a run. */
  onOut?: (() => Promise<unknown> | void) | undefined
  outLabel?: string
  change?: LineChange | undefined
  /** Something of the same page is under way. */
  busy?: boolean
}

export function LineCard({ of, waits, title, words, locale, children, onWho, onOut, outLabel, change, busy = false }: LineCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const changeButton = useRef<HTMLButtonElement>(null)
  const [isLeaving, setLeaving] = useState(false)
  const [isChanging, setChanging] = useState(false)
  const out = async () => {
    if (isLeaving) return
    setLeaving(true)
    try {
      await onOut?.()
    } finally {
      setLeaving(false)
    }
  }
  const closeChange = () => {
    setChanging(false)
    requestAnimationFrame(() => changeButton.current?.focus())
  }
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-info/50 bg-info-tint px-3 py-2.5 text-label-sm" data-line-card={of} data-line-place={waits?.place ?? ''}>
      <h3 id={`${id}-title`} className="flex min-w-0 items-start gap-2 text-label-sm font-semibold">
        <Hourglass aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0 wrap-anywhere">{title ?? titleWords(of, waits, t, locale)}</span>
      </h3>
      <p className="min-w-0 wrap-anywhere text-foreground/80" data-line-words="">{words ?? `${whyWords(waits, t, locale)} ${startWords(waits, t, locale)}`}</p>
      {children}
      {isChanging && change ? (
        <ChangeForm change={change} onClose={closeChange} />
      ) : (
        (onWho || onOut || change) && (
          <div className="flex min-w-0 flex-wrap gap-2 pt-0.5">
            {onWho && <SecondaryButton className={SMALL} onClick={onWho} aria-haspopup="dialog" data-line-who="">{t('cloud.line.who')}</SecondaryButton>}
            {change && <SecondaryButton ref={changeButton} className={SMALL} disabled={busy || isLeaving} onClick={() => setChanging(true)} data-line-change="">{t('cloud.line.change.open')}</SecondaryButton>}
            {onOut && (
              <SecondaryButton className={SMALL} disabled={busy || isLeaving} aria-busy={isLeaving || undefined} onClick={() => void out()} data-line-out="">
                {isLeaving ? t('cloud.line.outBusy') : (outLabel ?? t('cloud.line.out'))}
              </SecondaryButton>
            )}
          </div>
        )
      )}
    </section>
  )
}

function ChangeForm({ change, onClose }: { change: LineChange; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useState(change.text)
  const [isSaving, setSaving] = useState(false)
  const [problem, setProblem] = useState<{ key: string; values?: Record<string, unknown> } | null>(null)
  const left = useRef<() => void>(() => undefined)
  const isClosed = useRef(false)
  useEffect(() => {
    left.current = () => {
      if (!isClosed.current && text.trim() !== '' && text !== change.text) change.keep(text)
    }
  })
  useEffect(() => () => left.current(), [])
  const close = () => {
    isClosed.current = true
    onClose()
  }
  const isTooLong = text.length > change.maxLength
  const canSave = text.trim() !== '' && !isTooLong && !isSaving
  const save = async (e: SyntheticEvent) => {
    e.preventDefault()
    if (!canSave) return
    if (text === change.text) return close()
    setSaving(true)
    setProblem(null)
    const failed = await change.save(text)
    setSaving(false)
    if (failed) setProblem(failed)
    else close()
  }
  return (
    <form className="flex min-w-0 flex-col gap-1.5 pt-0.5" onSubmit={(e) => void save(e)} data-line-change-form="">
      <label htmlFor={`${id}-text`} className="font-medium">{t('cloud.line.change.label')}</label>
      <textarea
        id={`${id}-text`}
        // the person pressed Change to write here
        autoFocus
        rows={Math.min(8, Math.max(2, change.text.split('\n').length))}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || isSaving) return
          e.preventDefault()
          e.stopPropagation()
          close()
        }}
        dir="auto"
        aria-invalid={isTooLong || undefined}
        aria-describedby={problem || isTooLong ? `${id}-problem` : undefined}
        className="max-h-60 min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 py-1.5 text-label-sm text-foreground max-sm:text-body"
      />
      {(problem || isTooLong) && (
        <p id={`${id}-problem`} role="alert" className="wrap-anywhere text-destructive">
          {isTooLong ? t('cloud.line.change.tooLong', { max: change.maxLength }) : t(problem!.key, problem!.values)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" className={SMALL} disabled={!canSave} aria-busy={isSaving || undefined} data-line-change-save="">{isSaving ? t('cloud.line.change.saving') : t('cloud.line.change.save')}</PrimaryButton>
        <SecondaryButton className={SMALL} disabled={isSaving} onClick={close}>{t('cloud.line.change.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

/** Reads the place out when it changes, and only then: how many wait changes more often. It stands on the page before anything waits, as a live region has to. */
export function PlaceLive({ waits, after }: { waits: Waits | null; /** What is said once it does not wait any more, when it was taken out here. */ after?: string }) {
  const { t, i18n } = useTranslation()
  const words = useKeptWhile(waits?.place ?? null, waits ? placeWords(waits, t, i18n.language) : (after ?? ''))
  return <p className="sr-only" role="status" data-line-live="">{words}</p>
}
