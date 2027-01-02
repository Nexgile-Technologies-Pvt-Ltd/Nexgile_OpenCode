/**
 * What the check of a package found: folded in, and each entry leads to its step in the workflow that is shown. What only waits for the approval of a person is no mistake of whoever
 * works here. It has a line of its own with the way to the step Rules.
 */
import { useTranslation } from 'react-i18next'
import { WAITS_FOR_A_PERSON } from '@nexgile/agent-spec/check'
import { isError, type Finding, type Picture } from '@nexgile/agent-picture'
import { formatNumber } from '../../format'
import { SUMMARY } from '../layout'
import { PlaceInCode, ToRules } from './in-code'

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

const LIST = 'mt-2 flex max-h-60 min-w-0 flex-col divide-y divide-border overflow-auto rounded-lg border border-border [[data-no-workflow]_&]:max-h-none outline-none focus-visible:ring-2 focus-visible:ring-accent'
/** Beside each other while they are folded in, where there is room: each line of its own takes a quarter of the picture away on a laptop. The one that is open has the whole width. */
const BESIDE = 'flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2 bg-background px-3 py-2 sm:px-4 [[data-no-workflow]_&]:flex-col [[data-no-workflow]_&]:max-w-3xl [[data-no-workflow]_&]:px-0'
const PLACE = 'min-w-0 text-start text-label-sm [[data-no-workflow]_&]:w-full [[data-no-workflow]_&]:flex-none'

/** What has to be repaired, below it what waits for the approval of its owner, and then what a person should look at. */
export function Findings({ findings, ...props }: FindingsProps) {
  const errors = findings.filter(isError)
  const waits = ({ code }: Finding): boolean => code !== undefined && WAITS_FOR_A_PERSON.has(code)
  if (findings.length === 0) return null
  return (
    <div className={BESIDE}>
      <FoldedFindings findings={errors.filter((finding) => !waits(finding))} {...props} />
      <Waiting findings={errors.filter(waits)} />
      <FoldedFindings findings={findings.filter((finding) => !isError(finding))} areWarnings {...props} />
    </div>
  )
}

function Waiting({ findings }: { findings: readonly Finding[] }) {
  const { t } = useTranslation()
  if (findings.length === 0) return null
  return (
    <div className={`${PLACE} flex flex-[3] basis-96 flex-wrap items-start gap-x-4 gap-y-1 has-[details[open]]:basis-full`} data-package-waiting={findings.length}>
      <details className="min-w-0 flex-1 basis-60">
        <summary className={SUMMARY}>{t('studio.canvas.waiting', { count: findings.length, number: formatNumber(findings.length) })}</summary>
        <ul role="list" tabIndex={0} aria-label={t('studio.canvas.waitingList')} className={LIST}>
          {findings.map(({ message, file, line }) => (
            <li key={message} className="min-w-0 px-3 py-2.5">
              <span dir="auto" className="block wrap-anywhere">{message}</span>
              {file && <span dir="ltr" className="block font-mono wrap-anywhere text-secondary"><PlaceInCode file={file} line={line} /></span>}
            </li>
          ))}
        </ul>
      </details>
      <ToRules />
    </div>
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
    <details className={`${PLACE} flex-1 basis-64 open:basis-full`} {...{ [areWarnings ? 'data-package-warnings' : 'data-package-findings']: findings.length }}>
      <summary className={`${SUMMARY} ${areWarnings ? '' : 'text-destructive'}`}>{t(areWarnings ? 'studio.canvas.warnings' : 'studio.canvas.findings', { count: findings.length })}</summary>
      <ul role="list" tabIndex={0} aria-label={t(areWarnings ? 'studio.canvas.warningsList' : 'studio.canvas.findingsList')} className={LIST}>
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
