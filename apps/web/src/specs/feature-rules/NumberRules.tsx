/**
 * RUL-1: **Number the rules** in the Rules tab, while rules of the text have no id: one press suggests one for each of
 * them, as a suggestion in the text that a person accepts. The answer says how many it suggested, or that they wait
 * there already. Shown to everyone who may suggest here, while `specs.rule_evidence` is on.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FeatureRuleView, NumberedRules } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import type { SpecDocumentContext } from '../editor/registries'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** The rules of the text that have no id. */
export const rulesWithoutId = (rules: readonly FeatureRuleView[]): number => rules.filter((r) => r.inText && !r.ref).length

/** The words for a press that failed; the kill switch has its own. */
export function numberProblem(error: unknown): SpecsProblem {
  return codeOf(error) === 'feature_disabled' ? { key: 'specs.rules.number.off' } : specsProblem(error)
}

/** What a press led to, in words. */
export function numberedKey(made: Pick<NumberedRules, 'numbered' | 'waiting'>): { key: string; values?: { count: number } } {
  if (made.numbered > 0) return { key: 'specs.rules.number.done', values: { count: made.numbered } }
  return made.waiting > 0 ? { key: 'specs.rules.number.waiting', values: { count: made.waiting } } : { key: 'specs.rules.number.nothing' }
}

export interface NumberRulesViewProps {
  /** Rules without an id. */
  count: number
  busy: boolean
  made: Pick<NumberedRules, 'numbered' | 'waiting'> | null
  problem: SpecsProblem | null
  onNumber(): void
}

export function NumberRulesView({ count, busy, made, problem, onNumber }: NumberRulesViewProps) {
  const { t } = useTranslation()
  const said = made && numberedKey(made)
  return (
    <div className="flex min-w-0 flex-col items-start gap-2 rounded-md border border-border p-2 text-label-sm" data-rules-unnumbered={count}>
      <p>{t('specs.rules.number.hint', { count })}</p>
      <SecondaryButton onClick={() => !busy && onNumber()} aria-disabled={busy || undefined} data-rules-number="">
        {t(busy ? 'specs.rules.number.busy' : 'specs.rules.number.action')}
      </SecondaryButton>
      <p role="status" data-press-result="" className={said ? '' : 'sr-only'} data-rules-numbered={made?.numbered}>
        {said ? t(said.key, said.values) : ''}
      </p>
      {problem && !problem.silent && <Notice tone="error">{t(problem.key, problem.values)}</Notice>}
    </div>
  )
}

export function NumberRules({ ctx, client, rules }: { ctx: SpecDocumentContext; client: Pick<SpecsClient, 'call'>; rules: readonly FeatureRuleView[] }) {
  const on = useFlag('specs.rule_evidence', ctx.orgId)
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState<NumberedRules | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const count = rulesWithoutId(rules)
  if (!on || count === 0 || !ctx.allowed.includes('document.suggest')) return null
  const number = async () => {
    setBusy(true)
    setMade(null)
    setProblem(null)
    try {
      setMade(await client.call('specs.ruleIds.create', { params: { orgId: ctx.orgId, documentId: ctx.documentId } }))
    } catch (error) {
      setProblem(numberProblem(error))
    } finally {
      setBusy(false)
    }
  }
  return <NumberRulesView count={count} busy={busy} made={made} problem={problem} onNumber={() => void number()} />
}
