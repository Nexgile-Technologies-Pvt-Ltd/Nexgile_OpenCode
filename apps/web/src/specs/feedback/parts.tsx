/**
 * Small pieces the feedback pages share (SAG-05 step 6): the Inbox and Themes links under the project's tabs, a
 * labelled select, a status badge, and the sentence of a refused call with Retry.
 */
import type { ReactNode, SelectHTMLAttributes } from 'react'
import { useTranslation } from 'react-i18next'
import type { FeedbackStatus, ThemeStatus } from '@nexgile/platform-client'
import { Inbox, Layers3, MessageCircleQuestion } from 'lucide-react'
import { RequestError } from '../../notifications/RequestError'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { OrConnectAi } from '../agent/missing-ai'
import { SPECS_FIELD } from '../components/specs-styles'
import { SpecsSubNav } from '../components/SpecsSubNav'
import { useAnsweredAgain } from '../hooks/use-comes-back'
import { useNewScreens } from '../hooks/useNewScreens'
import { feedbackPath, themesPath } from '../paths'
import { ALL_FEEDBACK, STATUS_KEYS, THEME_STATUS_KEYS, type FeedbackProblem } from './model'

export const SELECT = 'h-8 rounded-md border border-border bg-background px-2 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60'
export const TEXTAREA = 'rounded-md border bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** Inbox and Themes, the two lists of the Feedback tab. On the new screens (FDB-2) they stand behind the page that asks what should happen. */
export function FeedbackNav({ orgSlug, projectKey, current }: { orgSlug: string; projectKey: string; current: 'inbox' | 'themes' | null }) {
  const { t } = useTranslation()
  const newScreens = useNewScreens()
  const links = [
    ...(newScreens ? [{ id: 'desk', label: t('specs.feedback.desk.nav'), href: feedbackPath(orgSlug, projectKey), icon: MessageCircleQuestion }] : []),
    { id: 'inbox', label: t(newScreens ? 'specs.feedback.desk.menu.allFeedback' : 'specs.feedback.nav.inbox'), href: feedbackPath(orgSlug, projectKey, newScreens ? ALL_FEEDBACK : ''), icon: Inbox },
    { id: 'themes', label: t(newScreens ? 'specs.feedback.desk.menu.allThemes' : 'specs.feedback.nav.themes'), href: themesPath(orgSlug, projectKey), icon: Layers3 },
  ]
  return <SpecsSubNav name="feedback" label={t('specs.feedback.nav.label')} current={current} links={links} />
}

/** A select with its own visible label. `inPanel`: a field of a page's panel, as wide as its place, not one of a list's filters. */
export function LabelledSelect({ id, label, children, className = '', inPanel = false, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { id: string; label: string; children: ReactNode; inPanel?: boolean }) {
  return (
    <div className={inPanel ? 'flex min-w-0 flex-1 basis-40 flex-col gap-1.5' : 'flex flex-col gap-1'}>
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      <select id={id} className={`${inPanel ? `${SPECS_FIELD} disabled:opacity-60` : SELECT} ${className}`} {...rest}>
        {children}
      </select>
    </div>
  )
}

export function StatusBadge({ status }: { status: FeedbackStatus }) {
  const { t } = useTranslation()
  const tone = status === 'new' ? 'border-accent/50 bg-accent/10' : status === 'declined' || status === 'duplicate' ? 'border-border text-foreground/70' : 'border-border bg-foreground/[0.04]'
  return <span className={`inline-flex w-fit shrink-0 items-center rounded-full border px-2 py-0.5 text-label-sm ${tone}`} data-feedback-status={status}>{t(STATUS_KEYS[status])}</span>
}

export function ThemeStatusBadge({ status }: { status: ThemeStatus }) {
  const { t } = useTranslation()
  return <span className="inline-flex w-fit shrink-0 items-center rounded-full border border-border px-2 py-0.5 text-label-sm" data-theme-status={status}>{t(THEME_STATUS_KEYS[status])}</span>
}

/** A refused call's sentence, with Retry when trying again may work. Nothing for a 401 (the session's). */
export function FeedbackProblemNotice({ problem, onRetry, busy = false }: { problem: FeedbackProblem | null; onRetry?: () => void; busy?: boolean }) {
  const { t } = useTranslation()
  useAnsweredAgain(problem, onRetry)
  if (!problem || problem.silent) return null
  return (
    <div className="flex flex-col items-start gap-2" data-feedback-problem={problem.key}>
      <OrConnectAi problem={problem}>{onRetry && problem.retryable ? <Notice>{t(problem.key, problem.values)}</Notice> : <RequestError problem={problem} />}</OrConnectAi>
      {onRetry && problem.retryable && (
        <SecondaryButton onClick={onRetry} disabled={busy}>
          {t('specs.project.retry')}
        </SecondaryButton>
      )}
    </div>
  )
}
