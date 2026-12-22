/**
 * EarsCheck — EARS form of a spec's requirements (E5-3, KR-69).
 *
 * Shown under requirements.md on the spec page: how many acceptance criteria
 * are in EARS form, which ones are not (with the fix), and the EARS templates
 * with a copy button each, for writing new criteria by hand.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Info_Section } from '@/components/info'
import { earsPatterns, lintEarsRequirements, parseRequirementsMd } from '@nexgile/shared/specs/ears'

export function EarsCheck({ markdown }: { markdown: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = React.useState<string | null>(null)
  const { total, ears, issues, language } = React.useMemo(() => {
    const parsed = parseRequirementsMd(markdown)
    const criteria = parsed.requirements.flatMap(r => r.criteria)
    return {
      total: criteria.length,
      ears: criteria.filter(c => c.ears).length,
      issues: lintEarsRequirements(parsed),
      // the templates below are those of the document's language (LNG-3)
      language: parsed.language ?? 'en',
    }
  }, [markdown])

  const copy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(id)
      setTimeout(() => setCopied(c => (c === id ? null : c)), 1500)
    } catch {
      toast.error(t('specs.ears.copyFailed'))
    }
  }

  return (
    <div className="space-y-4" data-testid="ears-check">
      <Info_Section
        title={t('specs.ears.title')}
        description={total === 0 ? t('specs.ears.noCriteria') : t('specs.ears.summary', { ears: ears, total })}
      >
        {issues.length === 0 ? (
          <p className="px-4 py-3 text-sm text-secondary" data-ears-status="ok">
            {total === 0 ? t('specs.ears.noCriteriaHint') : t('specs.ears.allGood')}
          </p>
        ) : (
          <ul className="divide-y divide-separator" data-ears-status="issues">
            {issues.map(issue => (
              <li key={`${issue.criterionId}-${issue.line}`} className="flex gap-3 px-4 py-2.5 text-sm" data-ears-issue={issue.criterionId}>
                <span className={issue.severity === 'error' ? 'shrink-0 font-medium text-destructive' : 'shrink-0 font-medium text-warning'}>
                  {issue.criterionId}
                </span>
                <span className="text-secondary">{issue.message}</span>
              </li>
            ))}
          </ul>
        )}
      </Info_Section>

      <Info_Section title={t('specs.ears.templates')} description={t('specs.ears.templatesDescription')}>
        <ul className="divide-y divide-separator">
          {earsPatterns(language).map(pattern => (
            <li key={pattern.id} className="flex items-start gap-3 px-4 py-2.5" data-ears-pattern={pattern.id}>
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="text-sm font-medium">{t(`specs.ears.pattern.${pattern.id}`)}</div>
                <code className="block break-words text-xs text-secondary">{pattern.template}</code>
                <div className="text-xs text-tertiary">{pattern.example}</div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t('specs.ears.copyTemplate', { pattern: t(`specs.ears.pattern.${pattern.id}`) })}
                onClick={() => void copy(pattern.id, pattern.template)}
              >
                {copied === pattern.id ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
              </Button>
            </li>
          ))}
        </ul>
      </Info_Section>
    </div>
  )
}
