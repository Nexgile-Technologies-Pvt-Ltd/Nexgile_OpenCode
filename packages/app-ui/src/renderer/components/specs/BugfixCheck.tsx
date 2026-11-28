/**
 * BugfixCheck — completeness of a bug spec's bugfix.md (E5-5, KR-71).
 *
 * Shown under bugfix.md on the spec page: one row per required section
 * (Current, Expected and Unchanged Behaviour, Root Cause), each marked as
 * written or still missing, plus the warnings (no steps to reproduce, no EARS
 * criterion for the expected behaviour). Updates live with the file.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, CircleDashed } from 'lucide-react'
import { Info_Section } from '@/components/info'
import { BUGFIX_SECTIONS, parseBugfixMd, validateBugfixMd } from '@nexgile/shared/specs/bugfix'

export function BugfixCheck({ markdown }: { markdown: string }) {
  const { t } = useTranslation()
  const { issues, steps } = React.useMemo(() => {
    const doc = parseBugfixMd(markdown)
    return { issues: validateBugfixMd(doc), steps: doc.reproductionSteps.length }
  }, [markdown])
  const errors = issues.filter(i => i.severity === 'error')
  const warnings = issues.filter(i => i.severity === 'warning')
  const done = BUGFIX_SECTIONS.length - new Set(errors.map(i => i.section)).size

  return (
    <div data-testid="bugfix-check">
      <Info_Section
        title={t('specs.bugfixCheck.title')}
        description={t('specs.bugfixCheck.summary', { done, total: BUGFIX_SECTIONS.length })}
      >
        <ul className="divide-y divide-separator">
          {BUGFIX_SECTIONS.map(section => {
            const problem = errors.find(i => i.section === section.id)
            return (
              <li key={section.id} className="flex items-start gap-3 px-4 py-2.5 text-sm" data-bugfix-section={section.id} data-complete={problem ? 'false' : 'true'}>
                {problem
                  ? <CircleDashed className="mt-0.5 size-4 shrink-0 text-tertiary" aria-hidden />
                  : <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />}
                <div className="min-w-0 space-y-0.5">
                  <div className="font-medium">{t(`specs.bugfixCheck.section.${section.id}`)}</div>
                  <div className="text-secondary">
                    {problem
                      ? t('specs.bugfixCheck.missing')
                      : section.id === 'current' && steps > 0
                        ? t('specs.bugfixCheck.steps', { n: steps })
                        : t('specs.bugfixCheck.written')}
                  </div>
                </div>
              </li>
            )
          })}
          {warnings.map(w => (
            <li key={`w-${w.section}`} className="px-4 py-2.5 text-sm text-warning" data-bugfix-warning={w.section}>
              {w.message}
            </li>
          ))}
        </ul>
      </Info_Section>
    </div>
  )
}
