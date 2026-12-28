/** The programs of a step that ran in a sealed box (SBX-2): how long, what they printed, and their errors with the line of the script. */
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { TryCode } from '@nexgile/agent-spec/studio-link'
import { activeLanguage, formatBytes, formatNumber, numberFormat } from '../../format'
import { LINK } from '../changes/parts'
import { tookWords } from './words'

/** Most scripts take a part of a second, and in seconds that would be none. */
const ranWords = (t: TFunction, ms: number): string => (ms < 1000 ? numberFormat(activeLanguage(), { style: 'unit', unit: 'millisecond' }).format(Math.round(ms)) : tookWords(t, ms))
export const megabytes = (bytes: number): string => numberFormat(activeLanguage(), { style: 'unit', unit: 'megabyte' }).format(Math.round(bytes / 1024 / 1024))

/** `onLine` shows a line of the script, where that is beside it. */
export function CodeRuns({ runs, onLine }: { runs: readonly TryCode[]; onLine?(line: number): void }) {
  const { t } = useTranslation()
  if (runs.length === 0) return null
  return (
    <ul role="list" aria-label={t('studio.try.code.label')} className="flex min-w-0 flex-col gap-2">
      {runs.map((run) => <CodeRun key={run.key} run={run} onLine={onLine} />)}
    </ul>
  )
}

function CodeRun({ run: { state, times, limits, output, errors, line, limit, program, files }, onLine }: { run: TryCode; onLine?(line: number): void }) {
  const { t } = useTranslation()
  return (
    <li className="flex min-w-0 flex-col gap-1.5" data-code-run={state} data-code-limit={limit ?? undefined}>
      {state === 'asked' && <p className="text-secondary">{t('studio.try.code.asked')}</p>}
      {times && limits && <p className="text-label-sm text-secondary" data-code-times={times.tookMs}>{t('studio.try.code.ran', { time: ranWords(t, times.tookMs), seconds: formatNumber(limits.seconds), memory: megabytes(limits.memoryBytes) })}</p>}
      {program && <Printed label={t('studio.try.code.program')} part={t('studio.try.value.beginning', { size: formatBytes(program.bytes) })} said={program} name="program" />}
      <Printed label={t('studio.try.code.output')} part={t('studio.try.value.beginning', { size: formatBytes(output.bytes) })} said={output} name="output" />
      <Printed label={t('studio.try.code.errors')} part={t('studio.try.code.end', { size: formatBytes(errors.bytes) })} said={errors} name="errors" />
      {program && files && files.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-label-sm font-medium text-secondary">{t('studio.try.code.files')}</p>
          <ul role="list" aria-label={t('studio.try.code.files')} className="flex min-w-0 flex-col gap-0.5" data-code-files={files.length}>
            {files.map(({ name, bytes }) => <li key={name} className="wrap-anywhere"><bdi>{name}</bdi> <span className="text-secondary">{formatBytes(bytes)}</span></li>)}
          </ul>
        </div>
      )}
      {line !== null && onLine && <button type="button" onClick={() => onLine(line)} className={`${LINK} self-start`} data-to-line={line}>{t('studio.try.code.toLine', { line })}</button>}
    </li>
  )
}

function Printed({ label, part, said: { text, bytes }, name }: { label: string; /** What is said when it is not all. */ part: string; said: TryCode['output']; name: string }) {
  if (bytes === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-1" data-code-printed={name}>
      <p className="text-label-sm font-medium text-secondary">{label}</p>
      {new TextEncoder().encode(text).length < bytes && <p className="text-label-sm text-secondary" data-cut={bytes}>{part}</p>}
      <pre dir="ltr" tabIndex={0} role="group" aria-label={label} className="max-h-60 min-w-0 overflow-auto rounded-md border border-border bg-sunken p-2 font-mono text-[0.75rem] leading-5 whitespace-pre-wrap wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{text}</pre>
    </div>
  )
}
