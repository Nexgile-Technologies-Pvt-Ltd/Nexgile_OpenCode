/**
 * RequirementsAnalysis — "Analyze Requirements" on a spec's Requirements tab (E5-4, KR-70).
 *
 * Checks requirements.md for inconsistencies (contradicting criteria, clashing limits, duplicates,
 * differently named systems), ambiguities (vague or untestable wording) and missing edge cases
 * (invalid input, failures, empty states, limits, permissions, concurrency), and lists each
 * finding with its criterion and a suggested fix. "Analyze with agent" hands the report to the
 * spec's agent for a deeper review against the code.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, ScanSearch } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Info_Section } from '@/components/info'
import { cn } from '@/lib/utils'
import { analyzeRequirements, type FindingCategory, type RequirementsAnalysis as Analysis } from '@nexgile/shared/specs/analyze'
import { useRoleAllows } from '@/host'

const CATEGORY_ORDER: FindingCategory[] = ['inconsistency', 'ambiguity', 'missing-edge-case', 'ears', 'structure']

const CATEGORY_KEYS: Record<FindingCategory, string> = {
  inconsistency: 'specs.analyze.category.inconsistency',
  ambiguity: 'specs.analyze.category.ambiguity',
  'missing-edge-case': 'specs.analyze.category.missingEdgeCase',
  ears: 'specs.analyze.category.ears',
  structure: 'specs.analyze.category.structure',
}

export interface RequirementsAnalysisProps {
  markdown: string
  /** Hand the report to the spec's agent (its chat, or a new one) */
  onAnalyzeWithAgent: (analysis: Analysis) => void
  busy?: boolean
}

export function RequirementsAnalysis({ markdown, onAnalyzeWithAgent, busy }: RequirementsAnalysisProps) {
  const { t } = useTranslation()
  const mayAsk = useRoleAllows('sessions:sendMessage')
  const [requested, setRequested] = React.useState(false)
  // Re-run live while the report is open, so it follows edits to requirements.md
  const analysis = React.useMemo(() => (requested ? analyzeRequirements(markdown) : null), [requested, markdown])

  return (
    <div data-testid="requirements-analysis" data-analyzed={analysis ? 'true' : 'false'}>
      <Info_Section
        title={t('specs.analyze.title')}
        description={analysis
          ? t('specs.analyze.summary', {
            requirements: analysis.requirementCount,
            criteria: analysis.criterionCount,
            findings: analysis.findings.length,
          })
          : t('specs.analyze.description')}
        actions={
          <div className="flex items-center gap-1.5">
            <Button type="button" variant="secondary" size="sm" onClick={() => setRequested(true)} disabled={requested}>
              <ScanSearch className="size-3.5" aria-hidden />
              {t('specs.analyze.run')}
            </Button>
            {analysis && mayAsk && (
              <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => onAnalyzeWithAgent(analysis)}>
                <Bot className="size-3.5" aria-hidden />
                {t('specs.analyze.withAgent')}
              </Button>
            )}
          </div>
        }
      >
        {analysis && (analysis.findings.length === 0 ? (
          <p className="px-4 py-3 text-sm text-secondary" data-analysis-status="ok">{t('specs.analyze.noFindings')}</p>
        ) : (
          <div className="divide-y divide-separator" data-analysis-status="findings">
            {CATEGORY_ORDER.filter(category => analysis.counts[category] > 0).map(category => (
              <section key={category} className="px-4 py-3" data-analysis-category={category}>
                <h4 className="mb-1.5 text-sm font-medium">
                  {t(CATEGORY_KEYS[category])} <span className="text-tertiary tabular-nums">({analysis.counts[category]})</span>
                </h4>
                <ul className="space-y-2">
                  {analysis.findings.filter(f => f.category === category).map(finding => (
                    <li key={finding.id} className="flex gap-3 text-sm" data-finding={finding.id} data-criterion={finding.criterionId ?? ''}>
                      <span className={cn('w-10 shrink-0 font-medium tabular-nums', finding.severity === 'error' ? 'text-destructive' : finding.severity === 'warning' ? 'text-info' : 'text-tertiary')}>
                        {finding.criterionId ?? (finding.requirementId ? `R${finding.requirementId}` : '')}
                      </span>
                      <span className="min-w-0 flex-1 space-y-0.5">
                        <span className="block text-secondary">{finding.message}</span>
                        {finding.suggestion && <span className="block text-xs text-tertiary">{finding.suggestion}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ))}
      </Info_Section>
    </div>
  )
}
