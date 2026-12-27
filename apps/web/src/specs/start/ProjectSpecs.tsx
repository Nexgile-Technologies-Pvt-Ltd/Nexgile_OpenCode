/** Below the question: the specs of the chosen project, the newest work first, and how far each of them is. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText } from 'lucide-react'
import type { Spec, SpecProjectListItem } from '@nexgile/platform-client'
import { flowPhases, isGatedFlow } from '@nexgile/spec-model/flows'
import { formatRelative } from '../../format'
import { nameProps } from '../../shell/display'
import { ShellLink } from '../components/parts'
import { useProjectSpecs, type SpecsClient } from '../hooks/useSpecsProject'
import { projectPath, specPath } from '../paths'
import { phaseOf, workflowState, type PhaseFilter } from '../phase'

const SHOWN = 4

const PHASE_WORDS: Record<PhaseFilter, string> = {
  requirements: 'specs.start.specs.requirements',
  bugfix: 'specs.start.specs.bugfix',
  design: 'specs.start.specs.design',
  tasks: 'specs.start.specs.tasks',
  allApproved: 'specs.start.specs.approved',
  noGates: 'specs.start.specs.noGates',
}

/** How many of its approvals a spec has, of how many. */
export function approvalsOf(spec: Pick<Spec, 'workflow'>): { given: number; all: number } {
  const { flow } = workflowState(spec)
  if (!isGatedFlow(flow)) return { given: 0, all: 0 }
  const phases = flowPhases(flow)
  const at = phases.findIndex(phase => phase === phaseOf(spec))
  return { given: at < 0 ? phases.length : at, all: phases.length }
}

export function ProjectSpecs({ client, orgId, orgSlug, project }: { client: SpecsClient; orgId: string; orgSlug: string; project: Pick<SpecProjectListItem, 'id' | 'key' | 'name'> }) {
  const { t } = useTranslation()
  const id = useId()
  const { snapshot } = useProjectSpecs(orgId, project.id, client)
  if (snapshot.items.length === 0) return null
  const specs = [...snapshot.items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, SHOWN)
  return (
    <section aria-labelledby={id} className="start-panel" data-start-specs="">
      <h2 id={id}>{t('specs.start.specs.title', { project: project.name })}</h2>
      <ul className="spec-rows">
        {specs.map((spec) => {
          const { given, all } = approvalsOf(spec)
          return (
            <li key={spec.id} data-start-spec={spec.slug}>
              <span aria-hidden="true"><FileText className="size-5" /></span>
              <p>
                <ShellLink href={specPath(orgSlug, project.key, spec.slug)}><span {...nameProps(spec.title, 120)} /></ShellLink>
                <small>{t('specs.start.specs.changed', { when: formatRelative(spec.updatedAt) })}</small>
              </p>
              <p>
                {t(PHASE_WORDS[phaseOf(spec)])}
                {all > 0 && <span aria-hidden="true" className="spec-bars">{Array.from({ length: all }, (_, at) => <i key={at} data-done={at < given || undefined} />)}</span>}
              </p>
            </li>
          )
        })}
      </ul>
      <p className="spec-rows-more"><ShellLink href={projectPath(orgSlug, project.key)} className="font-medium text-accent underline underline-offset-2">{t('specs.start.specs.all')}</ShellLink></p>
    </section>
  )
}
