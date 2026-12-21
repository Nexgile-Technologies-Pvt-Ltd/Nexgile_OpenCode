/**
 * Small pieces the Specs pages share (SPC-16): a link that moves within the shell without a reload, an error with
 * Retry, skeleton rows that hold the list's place while it loads (no layout shift), and the role words.
 */
import type { AnchorHTMLAttributes, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecsRole } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { navigateShell } from '../../shell/router'
import type { SpecsProblem } from '../specs-errors'

export const ROLE_KEYS: Record<SpecsRole, string> = {
  owner: 'specs.members.role.owner',
  admin: 'specs.members.role.admin',
  editor: 'specs.members.role.editor',
  commenter: 'specs.members.role.commenter',
  viewer: 'specs.members.role.viewer',
}

/** A same-origin link of the shell: a plain click moves without a reload; Ctrl, Cmd, Shift or a middle click open a tab. */
export function ShellLink({ href, onClick, children, className = '', ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      className={`rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${className}`}
      onClick={(event) => {
        onClick?.(event)
        if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
        event.preventDefault()
        navigateShell(href)
      }}
      {...rest}
    >
      {children}
    </a>
  )
}

/** An error's sentence, with Retry when `onRetry` is given. A 401 (`silent`) shows nothing. */
export function SpecsProblemNotice({ problem, onRetry, retrying = false }: { problem: SpecsProblem | null; onRetry?: () => void; retrying?: boolean }) {
  const { t } = useTranslation()
  if (!problem || problem.silent) return null
  return (
    <div className="flex flex-col items-start gap-2" data-specs-problem={problem.key}>
      {onRetry ? <Notice>{t(problem.key, problem.values)}</Notice> : <RequestError problem={problem} />}
      {onRetry && (
        <SecondaryButton onClick={onRetry} disabled={retrying} aria-disabled={retrying}>
          {retrying ? t('specs.project.retrying') : t('specs.project.retry')}
        </SecondaryButton>
      )}
    </div>
  )
}

/** Grey rows in the list's place while it loads; read out once as "Loading…". */
export function SkeletonRows({ rows = 3, label }: { rows?: number; label?: string }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-2" data-specs-skeleton="">
      <p role="status" className="sr-only">{label ?? t('specs.project.loading')}</p>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} aria-hidden="true" className="h-14 animate-pulse rounded-md border border-border bg-foreground/[0.04]" />
      ))}
    </div>
  )
}

export function RoleBadge({ role }: { role: SpecsRole }) {
  const { t } = useTranslation()
  return (
    <span className="inline-flex w-fit shrink-0 items-center rounded-full border border-border px-2 py-0.5 text-label-sm" data-role={role}>
      {t(ROLE_KEYS[role])}
    </span>
  )
}

/** The project key, as a monospaced badge. */
export function KeyBadge({ projectKey }: { projectKey: string }) {
  return <span className="inline-flex shrink-0 items-center rounded bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-label-sm" data-project-key={projectKey}>{projectKey}</span>
}
