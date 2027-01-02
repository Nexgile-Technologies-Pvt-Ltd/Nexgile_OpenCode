/**
 * ACC-3: blocks of the project's home. What waits for the person, what agents do and where to go on are in files of their own
 * (`WaitsForYou.tsx`, `AgentsAtWork.tsx`, `GoOn.tsx`).
 *
 * - **Ask the agent**: a question box (Enter sends, Shift+Enter starts a new line) that starts a new chat with the
 *   project's agent and opens the drawer on it, and up to six prompt chips for what the project needs next, from
 *   `GET …/spec-projects/:projectId/home` (each only for people with the right to act on it). A chip puts its prompt in
 *   the drawer's box and sends nothing (`home-model.ts`).
 * - **Rules of the features** (RUL-2): how many were read in the code, concluded, and confirmed by a person.
 *
 * The views take their data as props (unit tests render them with `react-dom/server`); `useProjectHome` reads the
 * route, again when the page asks (the project's events, the minute's refresh, the person coming back to the tab).
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { emptyAtOnce, writtenSince } from '@nexgile/ui/after-sending'
import { AGENT_CHAT_LIMITS, type ProjectHome, type ProjectHomePrompt } from '@nexgile/platform-client'
import { browserTimeZone, formatNumber } from '../../format'
import { PrimaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { countsWords } from '../feature-rules/certainty'
import { featuresPath, requirementsWithoutSourcePath } from '../paths'
import type { HomeAskOutcome } from './ask-from-home'
import {
  knownPrompts,
  promptHref,
  PROMPT_WORDS,
  type HomePlace,
} from './home-model'
import { nextQuestion } from './use-agents-at-work'

export type HomeSnapshot =
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  /** `asked`: the place of its question among those of this tab (`use-agents-at-work.ts`). */
  | { status: 'ready'; home: ProjectHome; error: unknown | null; asked: number }

/** The route's answer for the person, read again with `refresh` (a failed refresh keeps the last answer and says so). */
export function useProjectHome(orgId: string, projectId: string, client: SpecsClient): { snapshot: HomeSnapshot; refresh(): Promise<void> } {
  const [snapshot, setSnapshot] = useState<HomeSnapshot>({ status: 'loading' })
  const generation = useRef(0)
  const refresh = useCallback(async () => {
    const gen = ++generation.current
    const asked = nextQuestion()
    try {
      const home = await client.call('specs.projects.home', { params: { orgId, projectId }, query: { tz: browserTimeZone() ?? 'UTC' } })
      if (gen === generation.current) setSnapshot({ status: 'ready', home, error: null, asked })
    } catch (error) {
      if (gen !== generation.current) return
      setSnapshot(before => (before.status === 'ready' ? { ...before, error } : { status: 'error', error }))
    }
  }, [client, orgId, projectId])
  useEffect(() => {
    // an answer that comes after the page left (or the project changed) is not shown
    const answers = generation
    void refresh()
    return () => {
      answers.current++
    }
  }, [refresh])
  return { snapshot, refresh }
}

export interface HomeAskProps {
  place: HomePlace
  /** The chips that apply (null while the home is read: none shown yet). */
  prompts: readonly string[] | null
  /** `from`: the question box, where the focus goes back when the drawer closes. */
  onAsk(text: string, from: Element | null): Promise<HomeAskOutcome>
  /** `from`: the chip (a click does not focus a button in every browser). */
  onPrompt(prompt: ProjectHomePrompt, from: Element | null): void
}

/** The question box and the prompt chips. */
export function HomeAsk({ place, prompts, onAsk, onPrompt }: HomeAskProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [text, setText] = useState('')
  const [asking, setAsking] = useState(false)
  const boxId = useId()
  const box = useRef<HTMLTextAreaElement>(null)
  const hintId = useId()
  const chips = knownPrompts(prompts ?? [])
  const chars = [...text].length
  const tooLong = chars > AGENT_CHAT_LIMITS.messageChars

  // a second Enter before the first question went (key repeat, a double press) asks nothing more
  const inFlight = useRef(false)
  const ask = async () => {
    if (inFlight.current || !text.trim()) return
    inFlight.current = true
    setAsking(true)
    try {
      const outcome = await onAsk(text, box.current)
      // sent, or in the drawer's box now: the home's box is free for the next question
      if (outcome === 'sent' || outcome === 'filled') emptyAtOnce(() => setText(now => writtenSince(text, now)))
    } finally {
      inFlight.current = false
      setAsking(false)
    }
  }
  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    void ask()
  }
  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends; Shift+Enter is a new line; Enter that ends an input method's composition is the composition's
    if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    void ask()
  }

  return (
    <section aria-labelledby={`${boxId}-heading`} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 sm:p-5`} data-home-ask="">
      <h2 id={`${boxId}-heading`} className="text-label-lg font-semibold">{t('specs.project.ask.title')}</h2>
      <form onSubmit={onSubmit} className="grid min-w-0 grid-cols-1 gap-x-3 gap-y-1.5 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div className="contents">
          <label htmlFor={boxId} className="sr-only">{t('specs.project.ask.label')}</label>
          <textarea
            ref={box}
            id={boxId}
            value={text}
            onChange={event => setText(event.target.value)}
            onKeyDown={onKeyDown}
            enterKeyHint="send"
            rows={2}
            placeholder={t('specs.project.ask.placeholder')}
            aria-describedby={hintId}
            className="min-h-[3.5rem] w-full min-w-0 resize-y rounded-md border border-border bg-background px-3 py-2 text-label focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-home-question=""
          />
          <p id={hintId} className={`text-label-sm sm:col-span-2 ${tooLong ? 'text-destructive' : 'text-foreground/65'}`} data-home-question-hint="">
            {tooLong ? t('specs.project.ask.tooLong', { chars: formatNumber(chars, { locale }), max: formatNumber(AGENT_CHAT_LIMITS.messageChars, { locale }) }) : t('specs.project.ask.hint')}
          </p>
        </div>
        <PrimaryButton type="submit" disabled={asking || !text.trim()} className="min-h-10 sm:col-start-2 sm:row-start-1 sm:min-w-20 sm:self-center" data-home-send="">
          {t('specs.project.ask.send')}
        </PrimaryButton>
      </form>
      {chips.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label={t('specs.project.prompts.label')} data-home-prompts="">
          {chips.map((prompt) => {
            const href = promptHref(prompt, place)
            const words = t(PROMPT_WORDS[prompt].label)
            const chip = 'inline-flex min-h-8 max-w-full items-center rounded-full border border-border px-3 py-1 text-left text-label-sm font-medium hover:bg-foreground/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
            return (
              <li key={prompt} className="min-w-0 max-w-full">
                {href
                  ? <ShellLink href={href} className={`${chip} no-underline`} data-home-prompt={prompt}>{words}</ShellLink>
                  : <button type="button" onClick={event => onPrompt(prompt, event.currentTarget)} className={chip} data-home-prompt={prompt}>{words}</button>}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function BlockHeading({ id, children, count }: { id: string; children: ReactNode; count?: number }) {
  return (
    <h2 id={id} className="flex items-center gap-2 text-label-lg font-semibold">
      {children}
      {count !== undefined && count > 0 && <span className="rounded-full bg-accent/15 px-2 text-label-sm font-medium" data-count="">{formatNumber(count)}</span>}
    </h2>
  )
}

/** RUL-2: how far the rules of the project's features can be relied on, with the way to them; nothing while nobody said anything of them. */
export function RuleCountsView({ rules, place }: { rules: ProjectHome['rules']; place: HomePlace }) {
  const { t } = useTranslation()
  const id = useId()
  if (!rules) return null
  const counts = countsWords(rules.counts, rules.withoutCode)
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4 sm:p-5`} data-home-rules={rules.features}>
      <BlockHeading id={id}>{t('specs.project.rules.title')}</BlockHeading>
      <p className="min-w-0 break-words text-label-sm">
        <span data-home-rules-counts="">{t(counts.key, counts.values)}</span>. <span className="text-foreground/70">{t('specs.project.rules.detail', { count: rules.features })}</span>
      </p>
      <p className="text-label-sm">
        <ShellLink href={featuresPath(place.orgSlug, place.projectKey)} className="font-medium text-accent hover:text-foreground" data-home-rules-link="">{t('specs.project.rules.open')}</ShellLink>
      </p>
    </section>
  )
}

/**
 * TRC-7: how many of the requirements of the project's changes say where they come from, with the way to those that do not; nothing
 * without requirements. What the features say is counted beside it, in thousands, so the sentence names which ones these are (#2527). `mayOpen` is false for a guest and for somebody with a role on a part of the project: that page is not theirs
 * (`areas/places.ts`), so they read the number without a link to it.
 */
export function SourceCountsView({ sources, place, mayOpen = true }: { sources: ProjectHome['sources']; place: HomePlace; mayOpen?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  if (!sources || sources.requirements === 0) return null
  const missing = sources.requirements - sources.withSource
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4 sm:p-5`} data-home-sources={`${sources.withSource}/${sources.requirements}`}>
      <BlockHeading id={id}>{t('specs.project.sources.title')}</BlockHeading>
      <p className="min-w-0 break-words text-label-sm">{t('specs.project.sources.counts', { count: sources.requirements, withSource: sources.withSource })}</p>
      {missing > 0 && mayOpen && (
        <p className="text-label-sm">
          <ShellLink href={requirementsWithoutSourcePath(place.orgSlug, place.projectKey)} className="font-medium text-accent hover:text-foreground" data-home-sources-link="">{t('specs.project.sources.open', { count: missing })}</ShellLink>
        </p>
      )}
    </section>
  )
}

