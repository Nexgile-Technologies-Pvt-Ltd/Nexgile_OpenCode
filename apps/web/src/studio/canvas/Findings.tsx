/** What the check of a package found: folded in, and each entry leads to its step in the workflow that is shown. */
import { useTranslation } from 'react-i18next'
import type { Finding, Picture } from './picture'

export function FindingLine({ finding }: { finding: Finding }) {
  const { t } = useTranslation()
  return (
    <>
      <span dir="auto" className="block wrap-anywhere">{finding.message}</span>
      {finding.file && <span dir="ltr" className="block font-mono text-label-sm wrap-anywhere text-secondary">{finding.line === undefined ? finding.file : t('studio.canvas.place', { file: finding.file, line: finding.line })}</span>}
    </>
  )
}

export function Findings({ findings, picture, onOpen }: { findings: readonly Finding[]; picture?: Picture; onOpen?(key: string): void }) {
  const { t } = useTranslation()
  if (findings.length === 0) return null
  const stepOf = (finding: Finding) => picture?.steps.find((step) => step.findings.includes(finding))
  // Those of the workflow on the page first
  const here = findings.filter((finding) => picture?.findings.includes(finding) || stepOf(finding))
  const sorted = [...here, ...findings.filter((finding) => !here.includes(finding))]
  return (
    <details className="min-w-0 border-b border-border bg-background px-3 py-2 text-start text-label-sm sm:px-4" data-package-findings={findings.length}>
      <summary className="w-fit cursor-pointer rounded-sm font-medium text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('studio.canvas.findings', { count: findings.length })}</summary>
      <ul role="list" tabIndex={0} aria-label={t('studio.canvas.findingsList')} className="mt-2 flex max-h-60 min-w-0 flex-col gap-2 overflow-auto rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent">
        {sorted.map((finding, index) => {
          const step = stepOf(finding)
          return (
            <li key={index} className="min-w-0">
              {step && onOpen
                ? <button type="button" onClick={() => onOpen(step.key)} className="max-w-full rounded-sm text-start hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset" data-finding-step={step.id}><FindingLine finding={finding} /></button>
                : <FindingLine finding={finding} />}
            </li>
          )
        })}
      </ul>
    </details>
  )
}
