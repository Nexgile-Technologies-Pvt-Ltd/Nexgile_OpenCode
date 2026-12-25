/**
 * What the check found in the files as they stand in the editor (STU-6), below the text: how many things there are, what is wrong in the
 * line of the cursor, and the whole list when it is open. A screen reader hears the first two as soon as they stay the same for a moment.
 */
import { memo, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, CircleCheck, TriangleAlert } from 'lucide-react'
import type { Finding } from '@nexgile/agent-spec/check'
import { FindingLine } from '../canvas/Findings'
import { FOCUS, LINK } from '../changes/parts'
import type { Checked } from './use-check'
import { useSteady } from './use-steady'

/** Nobody reads more, and most of them come from a few mistakes. */
const MOST_LISTED = 200
const SAID_AFTER_MS = 700
/** A check that is ready sooner needs no words. */
const LATE_AFTER_MS = 1_000

export interface FindingsPanelProps {
  checked: Checked
  /** The answer for what stands in the editor now is not there yet. */
  isChecking: boolean
  /** The file and the line of the cursor. */
  path: string | null
  line: number
  onOpen(file: string, line?: number): void
  onAgain(): void
}

/** Those of the open file first, each file in the order of its lines. */
function ordered(findings: readonly Finding[], path: string | null): Finding[] {
  return [...findings.filter(({ file }) => file === path), ...findings.filter(({ file }) => file !== path)]
}

export const FindingsPanel = memo(function FindingsPanel({ checked, isChecking, path, line, onOpen, onAgain }: FindingsPanelProps) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setIsOpen] = useState(false)
  const { findings, errors, warnings, isStopped } = checked
  const counts = [
    ...(errors > 0 ? [t('studio.code.findings.errors', { count: errors })] : []),
    ...(warnings > 0 ? [t('studio.code.findings.warnings', { count: warnings })] : []),
  ]
  const summary = counts.length === 0 ? t('studio.code.findings.none') : counts.join(' · ')
  const here = findings.filter((finding) => finding.file === path && (finding.line ?? 1) === line)
  const hereWords = here.map(({ message, fix }) => `${message} ${fix}`).join(' ')
  const saidOfLine = useSteady(hereWords && t('studio.code.findings.inLine', { line, words: hereWords }), SAID_AFTER_MS)
  const saidOfAll = useSteady(summary, SAID_AFTER_MS)
  const isLate = useSteady(isChecking, LATE_AFTER_MS) && isChecking
  const hasAny = findings.length > 0
  const shown = isOpen && hasAny ? ordered(findings, path).slice(0, MOST_LISTED) : []
  return (
    <section aria-label={t('studio.code.findings.title')} className="min-w-0 border-t border-border bg-background text-label-sm" data-code-findings={`${errors} ${warnings}`} data-check-state={isStopped ? 'stopped' : isChecking ? 'checking' : 'ready'}>
      <div className="flex min-h-9 min-w-0 flex-wrap items-center gap-x-4 px-3 py-1 sm:px-4">
        {hasAny ? (
          <button type="button" aria-expanded={isOpen} aria-controls={isOpen ? `${id}-list` : undefined} onClick={() => setIsOpen(!isOpen)} className={`-mx-1.5 flex items-center gap-1.5 rounded-md px-1.5 py-1 font-medium hover:bg-fill-hover ${FOCUS}`} data-toggle-findings="">
            <ChevronRight aria-hidden="true" className={`size-3.5 shrink-0 ${isOpen ? 'rotate-90' : 'rtl:rotate-180'}`} />
            <TriangleAlert aria-hidden="true" className={`size-4 shrink-0 ${errors > 0 ? 'text-destructive' : 'text-info'}`} />
            {summary}
          </button>
        ) : <p className="flex items-center gap-1.5 text-secondary"><CircleCheck aria-hidden="true" className="size-4 shrink-0" />{summary}</p>}
        {isLate && !isStopped && <p className="text-secondary" data-checking="">{t('studio.code.findings.checking')}</p>}
        {here.length > 0 && <p dir="auto" aria-hidden="true" title={hereWords} className="min-w-0 flex-1 basis-48 truncate text-secondary" data-line-finding="">{hereWords}</p>}
      </div>
      <p role="status" className="sr-only" data-said-of-all="">{saidOfAll}</p>
      <p role="status" className="sr-only" data-said-of-line="">{saidOfLine}</p>
      {isStopped && (
        <div role="alert" className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-3 py-2 sm:px-4" data-check-stopped="">
          <p className="min-w-0 flex-1 basis-60">{t('studio.code.findings.stopped')}</p>
          <button type="button" onClick={onAgain} className={`${LINK} rounded-sm ${FOCUS}`}>{t('studio.code.findings.again')}</button>
        </div>
      )}
      {shown.length > 0 && (
        <ul id={`${id}-list`} role="list" tabIndex={0} aria-label={t('studio.code.findings.title')} className={`flex max-h-56 min-w-0 flex-col overflow-auto border-t border-border py-1 ${FOCUS} focus-visible:ring-inset`} data-findings-list="">
          {shown.map((finding, index) => (
            <li key={index} className="min-w-0">
              {finding.file === ''
                ? <div className="px-3 py-1.5 sm:px-4"><FindingLine finding={finding} /></div>
                : (
                    <button type="button" onClick={() => onOpen(finding.file, finding.line)} aria-current={here.includes(finding) ? 'true' : undefined} className={`flex w-full min-w-0 items-start gap-2 px-3 py-1.5 text-start hover:bg-fill-hover aria-[current]:bg-fill-selected sm:px-4 ${FOCUS} focus-visible:ring-inset`} data-finding={finding.code}>
                      <span className={`mt-1.5 size-2 shrink-0 ${finding.severity === 'error' ? 'rounded-full bg-destructive' : 'rotate-45 border-2 border-info-solid'}`}><span className="sr-only">{t(finding.severity === 'error' ? 'studio.code.findings.isError' : 'studio.code.findings.isWarning')}</span></span>
                      <span className="min-w-0 flex-1"><FindingLine finding={finding} /></span>
                    </button>
                  )}
            </li>
          ))}
          {errors + warnings > shown.length && <li className="px-3 py-1.5 text-secondary sm:px-4">{t('studio.code.findings.more', { count: errors + warnings - shown.length })}</li>}
        </ul>
      )}
    </section>
  )
})
