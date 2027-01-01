/** Small pieces of the pages about releases (STU-8). */
import { useCallback, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { CARD, SECTION_TITLE } from '../layout'
import { BadgeCheck, Ban, CircleSlash, GitBranch, Hourglass, PenLine, RefreshCcw, TriangleAlert, Undo2, type LucideIcon } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_RELEASE_LIMITS, type StudioRelease, type StudioReleaseState } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import { usePress, type Press, type ProblemOf } from '../meanwhile'
import type { Who } from '../who'
import { releaseProblem } from './problems'
import { nameOr } from './words'

export const FIELD = 'min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label outline-none focus-visible:ring-2 focus-visible:ring-accent aria-[invalid]:border-destructive'
export const LABEL = 'text-label-sm font-medium'
export { SUMMARY } from '../layout'

export function Part({ title, name, heading, children }: { title: string; name: string; heading?: RefObject<HTMLHeadingElement>; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={CARD} data-release-part={name}>
      <h3 id={id} ref={heading} tabIndex={heading && -1} className={SECTION_TITLE}>{title}</h3>
      {children}
    </section>
  )
}

const STATES: Readonly<Record<StudioReleaseState | 'outdated', { icon: LucideIcon; word: string; look: string }>> = {
  asked: { icon: Hourglass, word: 'studio.releases.state.asked', look: 'border-[color:var(--info-solid)]' },
  approved: { icon: PenLine, word: 'studio.releases.state.approved', look: 'border-[color:var(--info-solid)]' },
  published: { icon: BadgeCheck, word: 'studio.releases.state.published', look: 'border-success/40 text-[color:var(--success-text)]' },
  replaced: { icon: RefreshCcw, word: 'studio.releases.state.replaced', look: 'border-border text-secondary' },
  taken_back: { icon: Undo2, word: 'studio.releases.state.takenBack', look: 'border-destructive/40 text-destructive' },
  refused: { icon: Ban, word: 'studio.releases.state.refused', look: 'border-border text-secondary' },
  withdrawn: { icon: CircleSlash, word: 'studio.releases.state.withdrawn', look: 'border-border text-secondary' },
  outdated: { icon: TriangleAlert, word: 'studio.releases.state.outdated', look: 'border-destructive/40 text-destructive' },
}

const MARK = 'inline-flex items-center gap-1 rounded border px-1.5 text-label-sm font-medium'
/** How far a release is, whether it is only for tests, and whether it signs the files of another one once more. */
export function Marks({ release: { state, isOutdated, forTests, againOf, branch } }: { release: StudioRelease }) {
  const { t } = useTranslation()
  const { icon: Icon, word, look } = STATES[isOutdated ? 'outdated' : state]
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className={`${MARK} ${look}`} data-release-state={state} data-outdated={isOutdated || undefined}><Icon aria-hidden="true" className="size-3.5 shrink-0" />{t(word)}</span>
      {branch && <span dir="auto" className={`${MARK} max-w-full border-border wrap-anywhere`} data-release-branch={branch.id}><GitBranch aria-hidden="true" className="size-3.5 shrink-0" /><span className="sr-only">{t('studio.branches.release.from')} </span>{branch.name}</span>}
      {forTests && <span className={`${MARK} border-border`} data-for-tests="">{t('studio.releases.onlyForTests')}</span>}
      {againOf !== undefined && <span className={`${MARK} border-border`} data-signs-again="">{t('studio.releases.again.mark')}</span>}
    </span>
  )
}

/** Who did a step and when, with what they wrote. */
export function Step({ name, words, said }: { name: string; words: string; said: { by: Who | null; at: string; words?: string } }) {
  const { t } = useTranslation()
  return (
    <li className="min-w-0" data-release-step={name}>
      <p dir="auto" className="wrap-anywhere">{t(words, { name: nameOr(t, said.by), time: formatDateTime(said.at) })}</p>
      {said.words && <blockquote dir="auto" className="border-s-2 border-border ps-3 whitespace-pre-line wrap-anywhere">{written(said.words)}</blockquote>}
    </li>
  )
}

/** A refusal as a notice in the page, and a lost connection as everywhere else. */
export function Refused({ error }: { error: unknown }) {
  const { t } = useTranslation()
  if (error === null) return null
  const problem = releaseProblem(t, error)
  if ('text' in problem) return <Notice>{problem.text}</Notice>
  return problem.silent ? null : <RequestError problem={problem} />
}

/** What a person writes in several lines. `isMissing`: they pressed the button without it. Without `isMissing` it may stay empty. */
export function WordsField({ label, hint, value, onChange, isMissing, disabled, name, maxLength = STUDIO_RELEASE_LIMITS.words }: { label: string; hint: string; value: string; onChange(text: string): void; isMissing?: boolean; disabled: boolean; name: string; maxLength?: number }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={LABEL}>{label}</label>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>
      <textarea
        id={id} rows={3} dir="auto" value={value} maxLength={maxLength} disabled={disabled} aria-required={isMissing !== undefined || undefined} aria-invalid={isMissing || undefined} aria-describedby={`${id}-hint${isMissing ? ` ${id}-missing` : ''}`}
        onChange={(event) => onChange(event.target.value)} className={`${FIELD} w-full py-1.5`} data-release-words={name}
      />
      {isMissing && <p id={`${id}-missing`} className="text-label-sm text-destructive" data-words-missing="">{t('studio.releases.wordsMissing')}</p>}
    </div>
  )
}

/** One step at a time, with why the last one was refused. `problemOf` gives the words for whoever has left the page by then. */
export function useStep(onRefused?: () => void, problemOf: ProblemOf = releaseProblem) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const running = useRef(false)
  const press = usePress(problemOf)
  const run = useCallback(async (name: string, step: (press: Press) => Promise<void>) => {
    if (running.current) return
    const now = press()
    running.current = true
    setBusy(name)
    setError(null)
    try {
      await step(now)
    } catch (caught) {
      setError(caught)
      now.failed(caught)
      // somebody else may have been faster: the page shows what is true now, beside why this was refused
      onRefused?.()
    }
    running.current = false
    setBusy(null)
  }, [press, onRefused])
  /** No answer came, and what the page has read after that says that it is done. */
  const isDone = useCallback(() => setError(null), [])
  return { busy, error, run, isDone }
}
