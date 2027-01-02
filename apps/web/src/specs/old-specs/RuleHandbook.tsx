/**
 * OLD-4 at one rule: what the old handbooks say about it. In the list of a feature's rules a mark says how one differs, and a button opens
 * both sides; on the card of a person who is asked about the rule, what the handbook says stands below the code.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { FeatureRuleView, OldSpecsOfRule } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { useLoaded } from '../../settings/components/use-loaded'
import { useKeptOpen } from '../../shell/kept-place'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { oldSpecsPlanPath } from '../paths'
import { Said } from './Differences'
import { oldSpecsProblem, oldSpecsSearch } from './model'
import type { Place } from './parts'
import { HandbookSide, KindChip, TwoSides } from './TwoSides'
import { KIND_CHIP_KEYS } from './differences-model'

export interface RuleHandbookSource {
  client: Pick<SpecsClient, 'call'>
  orgId: string
  projectId: string
}

const useOfRule = ({ client, orgId, projectId }: RuleHandbookSource, ruleId: string) => useLoaded<OldSpecsOfRule>(`handbook-of-rule:${ruleId}`, () => client.call('specs.oldSpecs.ofRule', { params: { orgId, projectId, ruleId } }))

/** Both sides of every difference, and where a handbook has the rule too. */
export function HandbookOfRule({ said, at, handbookOnly = false }: { said: OldSpecsOfRule; at: Place; /** The words of the rule stand beside it already. */ handbookOnly?: boolean }) {
  const { t } = useTranslation()
  if (!said.looked) return <p data-rule-handbook-none="">{t('specs.oldSpecs.difference.ofRule.none')}</p>
  return (
    <div className="@container flex min-w-0 flex-col gap-3" data-rule-handbook-said={`${said.differences.length} ${said.same.length}`}>
      {said.differences.map(({ planId, difference: d }) => (
        <div key={d.id} className="flex min-w-0 flex-col gap-1.5">
          {handbookOnly ? <HandbookSide handbook={d.handbook} kind={d.kind} at={at} /> : <TwoSides difference={d} at={at} />}
          <Said difference={d} at={at} />
          <p><ShellLink href={`${oldSpecsPlanPath(at.orgSlug, at.projectKey, planId)}${oldSpecsSearch({ show: 'differs', kind: d.kind, state: d.state })}`} aria-description={t(KIND_CHIP_KEYS[d.kind])} className={SPECS_LINK}>{t('specs.oldSpecs.difference.ofRule.all')}</ShellLink></p>
        </div>
      ))}
      {said.same.map((side, i) => <HandbookSide key={i} handbook={side} kind="same" at={at} />)}
    </div>
  )
}

function Loaded({ source, ruleId, at, handbookOnly, isQuiet = false }: { source: RuleHandbookSource; ruleId: string; at: Place; handbookOnly?: boolean; /** Nothing is said while it loads, and where nothing was looked for. */ isQuiet?: boolean }) {
  const { t } = useTranslation()
  const { state, reload } = useOfRule(source, ruleId)
  if (state.status === 'loading') return isQuiet ? null : <SkeletonRows rows={2} label={t('specs.oldSpecs.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={oldSpecsProblem(state.error)} onRetry={reload} />
  return isQuiet && !state.data.looked ? null : <HandbookOfRule said={state.data} at={at} handbookOnly={handbookOnly} />
}

/** In the list of the rules of a feature: how a handbook differs, and a button that opens both sides. */
export function RuleHandbook({ rule, name, source, at }: { rule: Pick<FeatureRuleView, 'id' | 'handbook'>; /** Of the rule, for people who hear the button alone. */ name: string; source: RuleHandbookSource; at: Place }) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useKeptOpen(`handbook.${rule.id}`)
  if (!rule.handbook) return null
  return (
    <div className="flex min-w-0 flex-col gap-2" data-rule-handbook={rule.handbook}>
      <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span>{t('specs.oldSpecs.difference.inHandbook')}</span>
        <KindChip kind={rule.handbook} />
        <SecondaryButton className="h-8 px-3 text-label-sm" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={open ? id : undefined} aria-label={t(open ? 'specs.oldSpecs.difference.ofRule.hideOf' : 'specs.oldSpecs.difference.ofRule.showOf', { rule: name })} data-rule-handbook-toggle="">
          {t(open ? 'specs.oldSpecs.difference.ofRule.hide' : 'specs.oldSpecs.difference.ofRule.show')}
        </SecondaryButton>
      </p>
      {open && <div id={id} className="min-w-0"><Loaded source={source} ruleId={rule.id} at={at} /></div>}
    </div>
  )
}

/** On the card of a person who is asked whether the rule is right. */
export function HandbookOfCheck(props: { source: RuleHandbookSource; ruleId: string; at: Place }) {
  return <Loaded {...props} handbookOnly isQuiet />
}
