/** What the check of a package found: folded in, and each entry leads to its step in the workflow that is shown. */
import { useTranslation } from 'react-i18next'
import { isError, type Finding, type Picture } from '@nexgile/agent-picture'
import { SUMMARY } from '../layout'
import { PlaceInCode } from './in-code'

/** `leadsToCode`: the place is a link where the page offers it (`InCode`). Not inside a button. */
export function FindingLine({ finding, leadsToCode = false }: { finding: Finding; leadsToCode?: boolean }) {
  const { t } = useTranslation()
  const { file, line } = finding
  const place = leadsToCode ? <PlaceInCode file={file} line={line} /> : line === undefined ? file : t('studio.canvas.place', { file, line })
  return (
    <>
      <span dir="auto" className="block wrap-anywhere">{finding.message}</span>
      {finding.fix && <span dir="auto" className="block wrap-anywhere text-secondary">{finding.fix}</span>}
      {file && <span dir="ltr" className="block font-mono text-label-sm wrap-anywhere text-secondary">{place}</span>}
    </>
  )
}

interface FindingsProps {
  findings: readonly Finding[]
  picture?: Picture
  onOpen?(key: string): void
}

/** What has to be repaired, and below it what a person should look at. */
export function Findings({ findings, ...props }: FindingsProps) {
  return (
    <>
      <FoldedFindings findings={findings.filter(isError)} {...props} />
      <FoldedFindings findings={findings.filter((finding) => !isError(finding))} areWarnings {...props} />
    </>
  )
}

function FoldedFindings({ findings, areWarnings = false, picture, onOpen }: FindingsProps & { areWarnings?: boolean }) {
  const { t } = useTranslation()
  if (findings.length === 0) return null
  const stepOf = (finding: Finding) => picture?.steps.find((step) => step.findings.includes(finding))
  // Those of the workflow on the page first
  const here = findings.filter((finding) => picture?.findings.includes(finding) || stepOf(finding))
  const sorted = [...here, ...findings.filter((finding) => !here.includes(finding))]
  return (
    <details className="w-full min-w-0 bg-background px-3 py-2 text-start text-label-sm sm:px-4 [[data-no-workflow]_&]:max-w-3xl [[data-no-workflow]_&]:px-0" {...{ [areWarnings ? 'data-package-warnings' : 'data-package-findings']: findings.length }}>
      <summary className={`${SUMMARY} ${areWarnings ? '' : 'text-destructive'}`}>{t(areWarnings ? 'studio.canvas.warnings' : 'studio.canvas.findings', { count: findings.length })}</summary>
      <ul role="list" tabIndex={0} aria-label={t(areWarnings ? 'studio.canvas.warningsList' : 'studio.canvas.findingsList')} className="mt-2 flex max-h-60 min-w-0 flex-col divide-y divide-border overflow-auto rounded-lg border border-border [[data-no-workflow]_&]:max-h-none outline-none focus-visible:ring-2 focus-visible:ring-accent">
        {sorted.map((finding, index) => {
          const step = stepOf(finding)
          return (
            <li key={index} className="min-w-0 px-3 py-2.5">
              {step && onOpen
                ? <button type="button" onClick={() => onOpen(step.key)} className="max-w-full rounded-sm text-start hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset" data-finding-step={step.id}><FindingLine finding={finding} /></button>
                : <FindingLine finding={finding} leadsToCode />}
            </li>
          )
        })}
      </ul>
    </details>
  )
}
