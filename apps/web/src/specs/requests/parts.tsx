/** What the pages of requests between projects share (SGN-5): the badge of a state, what to look at, and one request at a time. */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectRequestState, ProjectRequestWarning, SpecProjectDetail } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../components/parts'
import { projectRequestsPath } from '../paths'
import { requestProblem, STATE_KEYS, WARNING_KEYS, type RequestProblem } from './model'

const TONES: Readonly<Record<ProjectRequestState, { mark: string; tone: string }>> = {
  sent: { mark: '…', tone: 'border-info/50 bg-info-tint' },
  accepted: { mark: '●', tone: 'border-accent/50 bg-accent/10' },
  refused: { mark: '✕', tone: 'border-destructive/50 bg-destructive/10' },
  done: { mark: '✓', tone: 'border-border bg-foreground/[0.04]' },
  withdrawn: { mark: '⊘', tone: 'border-border bg-foreground/[0.04]' },
}

/** Where a request stands, never by colour alone. */
export function RequestState({ state }: { state: ProjectRequestState }) {
  const { t } = useTranslation()
  return (
    <span className={`inline-flex w-fit shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-label-sm ${TONES[state].tone}`} data-request-state={state}>
      <span aria-hidden="true">{TONES[state].mark}</span>
      {t(STATE_KEYS[state])}
    </span>
  )
}

export function RequestWarnings({ warnings }: { warnings: readonly ProjectRequestWarning[] }) {
  const { t } = useTranslation()
  if (warnings.length === 0) return null
  return (
    <ul className="flex min-w-0 flex-col gap-0.5 text-label-sm" data-request-warnings={warnings.join(' ')}>
      {warnings.map(w => (
        <li key={w} className="flex min-w-0 items-baseline gap-1.5 font-medium">
          <span aria-hidden="true" className="inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-destructive text-label-sm text-destructive">!</span>
          <span className="min-w-0 wrap-anywhere">{t(WARNING_KEYS[w])}</span>
        </li>
      ))}
    </ul>
  )
}

/** The way to the project's requests, beside the views of its work items. */
export function ProjectRequestsLink({ org, project }: { org: CurrentOrg; project: Pick<SpecProjectDetail, 'key'> }) {
  const { t } = useTranslation()
  if (!useFlag('specs.project_requests', org.orgId)) return null
  return <ShellLink href={projectRequestsPath(org.slug, project.key)} className="text-label-sm underline underline-offset-2" data-project-requests-link="">{t('specs.projectRequests.title')}</ShellLink>
}

/** One request at a time in a dialog; a refusal stays there, and a dialog that closed says nothing more. */
export function useRun(): { busy: boolean; problem: RequestProblem | null; run(action: () => Promise<void>): void } {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<RequestProblem | null>(null)
  const running = useRef(false)
  return {
    busy,
    problem,
    run: action => {
      if (running.current) return
      running.current = true
      setBusy(true)
      setProblem(null)
      action()
        .catch(error => {
          setProblem(requestProblem(error))
          setBusy(false)
        })
        .finally(() => {
          running.current = false
        })
    },
  }
}
