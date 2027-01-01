/**
 * What a new item can be about in the product as it is today (QAL-2): the features beside the specs in the choice Feature, and one of the rules
 * of the feature that was chosen. Both are read while the form is open, and the
 * form says so when one of them could not be read.
 */
import { useCallback, useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { RequirementId, type FeatureRuleView, type FeatureTreeNode } from '@nexgile/platform-client'
import { LoadingStatus } from '../../shell/LoadingState'
import { notRead, type Choices } from '../components/choices'
import { ruleLabel } from '../feature-rules/model'
import { RulesError } from '../feature-rules/RulesError'
import { useQuietRead, type ReadState } from '../feature-rules/useQuietRead'
import { featureOptions } from '../feedback/theme-fields'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { FIELD, Labelled } from '../urgent/parts'

export type ProductFeature = Pick<FeatureTreeNode, 'id' | 'name' | 'title' | 'level'>
export type NumberedRule = Pick<FeatureRuleView, 'text'> & { ref: string }

/** The rules that an item can name: those in the text today, by a number that an item can keep. */
export const numberedRules = (rules: ReadonlyArray<Pick<FeatureRuleView, 'ref' | 'text' | 'inText'>>): NumberedRule[] =>
  rules.flatMap(({ ref, text, inText }) => (inText && ref !== null && RequirementId.safeParse(ref).success ? [{ ref, text }] : []))

/** The features of the project's product. None for who works on a part of it: their items belong to a spec. */
export function useProductFeatures(client: SpecsClient, orgId: string, projectId: string, part: boolean): Pick<Choices<ProductFeature>, 'items' | 'problem' | 'again'> {
  const read = useCallback(async () => (part ? [] : (await client.call('specs.features.tree', { params: { orgId, projectId } })).items), [client, orgId, projectId, part])
  const { state, reload } = useQuietRead<readonly ProductFeature[]>(read, orgId, projectId)
  return { items: state.status === 'ready' ? state.value : null, problem: state.status === 'error' ? notRead('features', state.error) : null, again: () => void reload(false) }
}

/** The choices of Feature that are no specs. */
export function FeatureGroups({ specs, features }: { specs: ReactNode; features: readonly ProductFeature[] }) {
  const { t } = useTranslation()
  if (features.length === 0) return <>{specs}</>
  return (
    <>
      <optgroup label={t('specs.workItems.new.group.specs')}>{specs}</optgroup>
      <optgroup label={t('specs.workItems.new.group.features')}>
        {featureOptions(features).map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
      </optgroup>
    </>
  )
}

export interface RuleChoiceProps {
  rules: ReadState<readonly NumberedRule[]>
  /** The number of the rule; empty for the feature as a whole. */
  value: string
  onChange(ref: string): void
  onRetry(): void
}

export function RuleChoice({ rules, value, onChange, onRetry }: RuleChoiceProps) {
  const { t } = useTranslation()
  const id = useId()
  if (rules.status === 'loading') return <LoadingStatus>{t('specs.rules.loading')}</LoadingStatus>
  if (rules.status === 'error') return <RulesError error={rules.error} onRetry={onRetry} />
  // a feature whose rules have no numbers is chosen as a whole
  if (rules.value.length === 0) return null
  return (
    <Labelled id={id} label={t('specs.workItems.new.rule')} hint={t('specs.workItems.new.ruleHint')}>
      <select id={id} aria-describedby={`${id}-hint`} className={FIELD} value={value} onChange={(event) => onChange(event.target.value)} data-new-item-rule="">
        <option value="">{t('specs.workItems.new.wholeFeature')}</option>
        {rules.value.map((rule) => <option key={rule.ref} value={rule.ref}>{ruleLabel(rule)}</option>)}
      </select>
    </Labelled>
  )
}

/** The rules of the feature that was chosen, read again for each. */
export function RuleOfFeature({ client, orgId, projectId, documentId, value, onChange }: { client: SpecsClient; orgId: string; projectId: string; documentId: string; value: string; onChange(ref: string): void }) {
  const read = useCallback(async () => numberedRules((await client.call('specs.featureRules.list', { params: { orgId, documentId } })).items), [client, orgId, documentId])
  const { state, reload } = useQuietRead<readonly NumberedRule[]>(read, orgId, projectId)
  return <RuleChoice rules={state} value={value} onChange={onChange} onRetry={() => void reload(false)} />
}
