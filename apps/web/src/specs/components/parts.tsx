/**
 * Small pieces the Specs pages share (SPC-16): the shell's link, an error with
 * Retry, skeleton rows that hold the list's place while it loads (no layout shift), and the role words.
 */
import { LoadingRows } from '../../shell/LoadingState'
import { useTranslation } from 'react-i18next'
import type { SpecsRole } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { OrConnectAi } from '../agent/missing-ai'
import { useAnsweredAgain, useComesBack } from '../hooks/use-comes-back'
import type { SpecsProblem } from '../specs-errors'

export { ShellLink } from '../../shell/ShellLink'

export const ROLE_KEYS: Record<SpecsRole, string> = {
  owner: 'specs.members.role.owner',
  admin: 'specs.members.role.admin',
  editor: 'specs.members.role.editor',
  commenter: 'specs.members.role.commenter',
  viewer: 'specs.members.role.viewer',
}

/**
 * An error's sentence, with Retry when `onRetry` is given. A 401 (`silent`) shows nothing. `comesBack` is for what a page cannot do without:
 * it reads that again by itself while the server is out of reach (`use-comes-back.ts`). Any other reading that found no server is done
 * again once there is one; `sends`: Retry is no reading but sends a form, which nobody does without a press.
 */
export function SpecsProblemNotice({ problem, onRetry, comesBack, retrying = false, sends = false }: { problem: SpecsProblem | null; onRetry?: () => void; comesBack?: () => Promise<unknown>; retrying?: boolean; sends?: boolean }) {
  const { t } = useTranslation()
  useComesBack(problem, comesBack)
  useAnsweredAgain(problem, comesBack || sends ? undefined : onRetry)
  if (!problem || problem.silent) return null
  return (
    <div className="flex flex-col items-start gap-2" data-specs-problem={problem.key}>
      <OrConnectAi problem={problem}>{onRetry ? <Notice>{t(problem.key, problem.values)}</Notice> : <RequestError problem={problem} />}</OrConnectAi>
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
  return <LoadingRows rows={rows} label={label ?? t('specs.project.loading')} data-specs-skeleton="" />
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
