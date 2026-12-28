/** Small pieces of the page about units (ORG-3) and of the places that name one. */
import { useTranslation } from 'react-i18next'
import { Building2 } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioUnitRef } from '@nexgile/platform-client'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { useGap } from '../gaps'
import { unitProblem } from './unit-words'

/** Why something did not work: a sentence in the page, and a lost connection as everywhere else. */
export function Refused({ error, problemOf = unitProblem }: { error: unknown; problemOf?: typeof unitProblem }) {
  const { t } = useTranslation()
  if (error === null) return null
  const problem = problemOf(t, error)
  if (problem.isRefusal) return <Notice><p data-unit-refused={problem.key}>{t(problem.key, problem.values)}</p></Notice>
  return problem.silent ? null : <RequestError problem={problem} />
}

/** Whether the page shows units at all: `studio.gaps.org` is on, and other people can be here. */
export function useHasUnits(): boolean {
  const org = useOptionalCurrentOrg()
  return useGap('org', org?.orgId ?? '') && org?.personal === false
}

/** The unit of a project, a Runtime, a text or an entry of the app store. Nothing for what belongs to the whole organisation. */
export function UnitMark({ unit }: { unit: StudioUnitRef | null | undefined }) {
  const { t } = useTranslation()
  const isOn = useHasUnits()
  if (!unit || !isOn) return null
  return (
    <span className="inline-flex max-w-full min-w-0 items-start gap-1 rounded border border-border px-1.5 text-label-sm font-medium" title={t('studio.unit.mark', { name: written(unit.name) })} data-unit-mark={unit.id}>
      <Building2 aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-accent" /><span className="sr-only">{t('studio.unit.markWord')} </span><bdi className="min-w-0 wrap-anywhere">{written(unit.name)}</bdi>
    </span>
  )
}
