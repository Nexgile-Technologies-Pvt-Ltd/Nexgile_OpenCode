/** RUL-3.2: **Show the code** of a rule: closed until it is asked for, because many who know the rule do not read code. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { RequirementSource, RuleCheck } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { useLoaded } from '../../settings/components/use-loaded'
import { useKeptOpen } from '../../shell/kept-place'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { CodeLines } from '../sources/CodeLines'
import { specsProblem } from '../specs-errors'
import { changesRule } from './model'

/** The places in the code among the sources of a rule. */
export const codePlacesOf = (sources: readonly RequirementSource[]) => sources.filter((s) => s.kind === 'code' && s.code !== null)

export function CodePlaces({ sources }: { sources: readonly RequirementSource[] }) {
  const { t } = useTranslation()
  const places = codePlacesOf(sources)
  if (places.length === 0) return <p>{t('specs.ruleChecks.card.noCode')}</p>
  return (
    <ul role="list" className="flex min-w-0 flex-col gap-4">
      {places.map((s) => (
        <li key={s.id} className="flex min-w-0 flex-col gap-1" data-rule-code-place={s.code!.path}>
          <p className="min-w-0 font-medium wrap-anywhere" dir="ltr">{s.code!.path}</p>
          <CodeLines code={s.code!} onStillRight={null} busy={false} />
        </li>
      ))}
    </ul>
  )
}

function ReadCode({ client, orgId, projectId, check }: RuleCodeProps) {
  const { t } = useTranslation()
  const { state, reload, refresh } = useLoaded(`rule-code:${check.id}`, () => client.call('specs.sources.list', { params: { orgId, documentId: check.feature.id }, query: { anchor: check.rule.ref ?? undefined } }))
  useProjectEventsOf(orgId, projectId, (event) => changesRule(event, check.feature.id), refresh)
  if (state.status === 'loading') return <SkeletonRows rows={2} label={t('specs.ruleChecks.card.codeLoading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={reload} />
  return <CodePlaces sources={state.data.items} />
}

export interface RuleCodeProps {
  client: Pick<SpecsClient, 'call'>
  orgId: string
  projectId: string
  check: RuleCheck
}

export function RuleCode({ client, orgId, projectId, check }: RuleCodeProps) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useKeptOpen(`rule-code.${check.rule.ref}`)
  if (check.code === 0 || !check.rule.ref) return null
  return (
    <div className="flex min-w-0 flex-col gap-2 text-label-sm" data-rule-code={open ? 'open' : 'closed'}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <SecondaryButton onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={`${id}-code`} data-rule-code-toggle="">
          {t(open ? 'specs.ruleChecks.card.hideCode' : 'specs.ruleChecks.card.showCode')}
        </SecondaryButton>
        <p className="min-w-0 flex-1 basis-48 text-foreground/70">{t('specs.ruleChecks.card.codeHint')}</p>
      </div>
      <div id={`${id}-code`} hidden={!open} className="min-w-0 rounded-lg border border-border bg-sunken p-3">
        {open && <ReadCode client={client} orgId={orgId} projectId={projectId} check={check} />}
      </div>
    </div>
  )
}
