/** The way of a project from its procedure to its release, as the five steps in its header. Each step leads to the view where it is done. */
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import { STUDIO_STEPS, type StudioProgress } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { studioProjectPath, type ProjectView } from '../paths'
import { VIEWS } from '../project/views'
import { nextStep, STEP_VIEWS } from './progress'
import './steps.css'

/** `progress` is null while it is read, or when it could not be: the steps lead on all the same. */
export function StepBar({ orgSlug, projectId, view, progress }: { orgSlug: string; projectId: string; view: ProjectView; progress: StudioProgress | null }) {
  const { t } = useTranslation()
  const next = progress && nextStep(progress)
  return (
    <nav aria-label={t('studio.progress.steps')} className="studio-steps">
      <ol>
        {STUDIO_STEPS.map((step, index) => {
          const isDone = progress?.done.includes(step) === true
          const name = STEP_VIEWS[step]
          return (
            <li key={step} data-way-step={step} data-done={isDone} data-next={step === next || undefined}>
              <ShellLink href={studioProjectPath(orgSlug, projectId, name)} aria-current={name === view ? 'page' : undefined} data-project-view={name}>
                <span aria-hidden="true">{isDone ? <Check strokeWidth={2.5} /> : formatNumber(index + 1)}</span>
                <b>{t(VIEWS[name].label)}</b>
                {isDone && <span className="sr-only">{t('studio.progress.isDone')}</span>}
              </ShellLink>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

/** The same in one line, for a list. What it says stands in words beside it. */
export function StepLine({ progress: { done } }: { progress: StudioProgress }) {
  return <span aria-hidden="true" className="studio-step-line">{STUDIO_STEPS.map((step) => <i key={step} data-done={done.includes(step)} />)}</span>
}
