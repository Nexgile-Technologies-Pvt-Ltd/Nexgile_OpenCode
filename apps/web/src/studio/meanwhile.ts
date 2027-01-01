/**
 * What a person does while an answer is on its way (docs/agents/code-editor.md, "While an answer is on its way"). They go on: to the next
 * entry, to another view, or into a field. What arrives then does not pull them back and does not take the focus, and what failed is told
 * where they are.
 */
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { isTold } from '../notifications/left-behind'
import { withRequestToasts } from '../notifications/request-toasts'
import { codeOf } from '../shell/errors'
import { navigateShell, wayFromHere } from '../shell/router'
import { matchStudioRoute } from './paths'
import { studioProblem, type StudioProblem } from './studio-errors'

/** Takes the focus to `place`, unless the person uses another field or button by now. */
export type TakeFocus = (place: HTMLElement | null | undefined) => void

/**
 * Called at the press, with the answer called later. `from` had the focus at the press: when it still has it, or went away with its page,
 * nobody uses the focus. The same holds when what surrounds `place` has it: a second press on the button that is locked by then gives the
 * focus to the page around it. Null: nobody pressed anything, so whoever has the focus keeps it.
 */
export function focusLater(from: Element | null = document.activeElement): TakeFocus {
  return (place) => {
    if (!place) return
    const { activeElement: now } = document
    if (isFocusLost() || now === from || now?.contains(place)) place.focus()
  }
}

/**
 * An effect that ends as soon as nobody sees the page any more. While the next view is loaded, React keeps the one before it, hidden and with
 * its other effects. Without a document, as in the tests that only draw a page, there is no layout.
 */
export const useShown = typeof document === 'undefined' ? useEffect : useLayoutEffect

/** Whether the person is still at `place` of the page. The function belongs to the place that it was made at, so an answer can ask it. */
export function useStillAt(place: string): () => boolean {
  const now = useRef<string | null>(null)
  useShown(() => {
    now.current = place
    return () => { now.current = null }
  }, [place])
  return useCallback(() => now.current === place, [place])
}

/** The words for an error of one part of Studio: a sentence, or what can happen everywhere. */
export type ProblemOf = (t: TFunction, error: unknown) => { text: string } | StudioProblem

const addressNow = (): string => `${window.location.pathname}${window.location.search}`
const PAGE_TITLES: Readonly<Record<string, string>> = { runtimes: 'studio.runtimes.title', trial: 'studio.trial.title', hosted: 'studio.hosted.title', hostedState: 'studio.hosted.watch.title', hostedCopies: 'studio.hosted.history.title', hostedMove: 'studio.hosted.leave.title', ways: 'studio.ways.page.title', agents: 'studio.agents.title', agent: 'studio.agents.title', newOutsideAgent: 'studio.registry.newOutside', outsideAgent: 'studio.agents.title', store: 'studio.store.title', ready: 'studio.store.title', storeEntry: 'studio.store.title', given: 'studio.store.title', giving: 'studio.gift.page.title', contentRules: 'studio.contentRules.pageTitle', mailDesign: 'studio.mailDesigns.pageTitle', contentRulesTry: 'studio.contentRules.try.pageTitle', texts: 'studio.texts.title', newText: 'studio.texts.new', text: 'studio.texts.title', skills: 'studio.skills.title', newSkill: 'studio.skills.new', changeSkill: 'studio.skills.title', compareSkill: 'studio.skills.title', skillsAddress: 'studio.skills.title', readySkills: 'studio.skills.title', newerReadySkill: 'studio.skills.title', skillsTogether: 'studio.skills.title', newerSkill: 'studio.skills.title', tableLibrary: 'studio.tableLibrary.title', access: 'studio.access.org.title', group: 'studio.access.groups.title', units: 'studio.unit.title' }
/** "Rules", for an address of a project. */
function nameOfPage(t: TFunction, address: string): string {
  const route = matchStudioRoute(/^\/o\/[^/]+\/studio\/?([^?]*)/.exec(address)?.[1] ?? '')
  return t(route.page === 'project' ? `studio.project.views.${route.view}` : PAGE_TITLES[route.page] ?? 'studio.home.title')
}

/** Nobody answered. What was asked for may have been done: only its page says whether. */
const isUnanswered = (error: unknown): boolean => ['network', 'timeout'].includes(codeOf(error) ?? '')

/** Says on whatever page the person is that something they did before did not work, or that nobody knows. It stays until they close it: nothing else says it. */
export function tellElsewhere(t: TFunction, error: unknown, { what, to, problemOf = () => studioProblem(error) }: { /** What they did it with. */ what?: string; /** Where they did it. */ to: string; problemOf?: ProblemOf }): void {
  // the dialog that asked for it has the same error
  isTold(error)
  const problem = problemOf(t, error)
  if (!('text' in problem) && problem.silent) return
  const isOpen = isUnanswered(error)
  withRequestToasts((toast) => {
    toast.error(t(isOpen ? 'studio.meanwhile.noAnswer' : 'studio.meanwhile.failed', { what: what ?? nameOfPage(t, to) }), {
      className: 'web-request-error',
      closeButton: true,
      duration: Infinity,
      description: isOpen ? t('studio.meanwhile.noAnswerHint') : 'text' in problem ? problem.text : t(problem.key, problem.values),
      action: { label: t('studio.meanwhile.open'), onClick: () => navigateShell(to) },
    })
  })
}

export interface Press {
  /** What had the button is still shown. */
  isThere(): boolean
  focus: TakeFocus
  /** Leads on when the answer is here. Whoever is on another page by then stays there. */
  go: typeof navigateShell
  /** For an error that the page or the form shows by itself. When it is not shown any more, the person reads it where they are. */
  failed(error: unknown): void
  /** The same for what a dialog waits for. The error goes on to the dialog. */
  watch<T>(sent: Promise<T>): Promise<T>
}

/** For a page or a form that sends something. Call what it gives at the press. */
export function usePress(problemOf?: ProblemOf): () => Press {
  const { t } = useTranslation()
  const isThere = useStillAt('')
  return useCallback(() => {
    const to = addressNow()
    const failed = (error: unknown) => {
      if (!isThere()) tellElsewhere(t, error, { to, problemOf })
    }
    return {
      isThere,
      focus: focusLater(),
      go: wayFromHere(),
      failed,
      watch: (sent) => sent.catch((error: unknown) => {
        failed(error)
        throw error
      }),
    }
  }, [t, isThere, problemOf])
}
