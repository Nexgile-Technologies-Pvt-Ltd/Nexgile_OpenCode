/**
 * Small pieces the feedback pages share (SAG-05 step 6): the Inbox and Themes links under the project's tabs, a
 * labelled select, a status badge, and the sentence of a refused call with Retry.
 */
import type { ReactNode, SelectHTMLAttributes } from 'react'
import { useTranslation } from 'react-i18next'
import type { FeedbackStatus, ThemeStatus } from '@nexgile/platform-client'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { feedbackPath, themesPath } from '../paths'
import { STATUS_KEYS, THEME_STATUS_KEYS, type FeedbackProblem } from './model'

export const SELECT = 'h-8 rounded-md border border-border bg-background px-2 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60'
export const TEXTAREA = 'rounded-md border bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** Inbox and Themes, the two lists of the Feedback tab. */
export function FeedbackNav({ orgSlug, projectKey, current }: { orgSlug: string; projectKey: string; current: 'inbox' | 'themes' | null }) {
  const { t } = useTranslation()
  const links = [
    { id: 'inbox' as const, label: t('specs.feedback.nav.inbox'), href: feedbackPath(orgSlug, projectKey) },
    { id: 'themes' as const, label: t('specs.feedback.nav.themes'), href: themesPath(orgSlug, projectKey) },
  ]
  return (
    <nav aria-label={t('specs.feedback.nav.label')} data-feedback-nav="">
      <ul className="flex gap-1">
        {links.map((link) => (
          <li key={link.id}>
            <ShellLink
              href={link.href}
              aria-current={link.id === current ? 'page' : undefined}
              data-feedback-nav-link={link.id}
              className={`block rounded-md px-3 py-1 text-label-sm no-underline ${link.id === current ? 'bg-foreground/[0.06] font-medium text-foreground' : 'text-foreground/70 hover:bg-foreground/[0.04] hover:text-foreground'}`}
            >
              {link.label}
            </ShellLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** A select with its own visible label. */
export function LabelledSelect({ id, label, children, className = '', ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      <select id={id} className={`${SELECT} ${className}`} {...rest}>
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
  if (!problem || problem.silent) return null
  return (
    <div className="flex flex-col items-start gap-2" data-feedback-problem={problem.key}>
      <Notice>{t(problem.key, problem.values)}</Notice>
      {onRetry && problem.retryable && (
        <SecondaryButton onClick={onRetry} disabled={busy}>
          {t('specs.project.retry')}
        </SecondaryButton>
      )}
    </div>
  )
}
