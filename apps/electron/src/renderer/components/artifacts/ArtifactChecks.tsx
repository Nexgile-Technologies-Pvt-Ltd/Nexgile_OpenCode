/**
 * The viewer's Checks tab, as the app draws it (ART-19, #252): what the checks found for the
 * version on show. The page contract lint's findings (kept on the version as `check.lint`), then
 * the render check's problems (ART-20) when it has looked. A panel registered for the tab
 * (`registerArtifactChecksPanel`) takes its place.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, CheckCircle2, ScanLine } from 'lucide-react'
import type { ArtifactVersion } from '@nexgile/core/types'

/** A finding's area ("Themes") and what it says, split at its first colon. */
export function splitFinding(text: string): { area: string | null; detail: string } {
  const match = /^([A-Z][\w ]{1,30}):\s+([\s\S]*)$/.exec(text)
  return match ? { area: match[1]!, detail: match[2]! } : { area: null, detail: text }
}

export function ArtifactChecks({ version }: { version: ArtifactVersion }) {
  const { t } = useTranslation()
  const check = version.check
  if (!check) {
    return (
      <div className="flex flex-col items-center gap-1 text-center" data-testid="artifact-checks-empty">
        <ScanLine className="size-6 text-tertiary" aria-hidden />
        <span className="text-label font-medium text-foreground">{t('artifacts.viewer.noChecksTitle')}</span>
        <span className="text-label-sm text-tertiary">{t('artifacts.viewer.noChecksDescription')}</span>
      </div>
    )
  }
  const lint = check.lint
  const problems = check.problems ?? []
  return (
    <div className="flex flex-col gap-6" data-testid="artifact-checks-results" data-version={version.n}>
      {lint && (
        <section aria-labelledby="artifact-checks-lint" data-testid="artifact-checks-lint" data-count={lint.length}>
          <h3 id="artifact-checks-lint" className="mb-1 text-label font-medium text-foreground">{t('artifacts.checks.contractTitle', { n: version.n })}</h3>
          {lint.length === 0 ? (
            <p className="inline-flex items-center gap-1.5 text-label-sm text-success">
              <CheckCircle2 className="size-3.5" aria-hidden /> {t('artifacts.checks.noFindings')}
            </p>
          ) : (
            <>
              <p className="mb-2 inline-flex items-center gap-1.5 text-label-sm text-warning">
                <AlertTriangle className="size-3.5" aria-hidden /> {t('artifacts.checks.findings', { count: lint.length })}
              </p>
              <ul className="flex flex-col gap-2">
                {lint.map((finding, index) => {
                  const { area, detail } = splitFinding(finding.text)
                  return (
                    <li key={index} data-testid="artifact-check-finding" data-kind={finding.kind} className="rounded-md border border-subtle bg-background px-3 py-2 text-label-sm text-secondary">
                      {area && <span className="mr-1 font-medium text-foreground">{area}</span>}
                      <span className="wrap-anywhere">{detail}</span>
                    </li>
                  )
                })}
              </ul>
            </>
          )}
        </section>
      )}
      {problems.length > 0 && (
        <section aria-labelledby="artifact-checks-render" data-testid="artifact-checks-render">
          <h3 id="artifact-checks-render" className="mb-1 text-label font-medium text-foreground">{t('artifacts.checks.renderTitle')}</h3>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-label-sm text-secondary">
            {problems.map((problem, index) => <li key={index}>{problem}</li>)}
          </ul>
        </section>
      )}
      <p className="text-label-sm text-tertiary">{t('artifacts.checks.checkedAt', { when: new Date(check.checkedAt).toLocaleString() })}</p>
    </div>
  )
}
