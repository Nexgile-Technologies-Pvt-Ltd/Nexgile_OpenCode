/** Everything about one step: beside the picture, and below the step in the list. */
import { forwardRef, useId, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert, X } from 'lucide-react'
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { filesOfStep, isError, isWrong, type PictureStep } from '@nexgile/agent-picture'
import { iconOfStep } from '@nexgile/agent-picture/page'
import { kindAbout, kindWord, rowsOf, type Context } from './facts'
import { SUMMARY } from '../layout'
import { FindingLine } from './Findings'
import { ShowInCode } from './in-code'

export interface StepDetailsProps {
  step: PictureStep
  context: Context
  files: PackageFiles
  /** The file of the workflow. */
  path: string
  onClose(): void
  /** What another view says about the step (`StepMarks`). */
  more?: ReactNode
}

const LABEL = 'text-label-sm font-medium text-secondary'

/** The lines of a step in the file of the workflow, and the whole file of what it uses. */
function InFile({ files, file, at, hasLink = true }: { files: PackageFiles; file: string; at: PictureStep['path']; hasLink?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const lines = useMemo(() => lookAt(files, file)?.linesOf(at), [files, file, at])
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1" data-step-file={file}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
        <h4 id={id} className="text-label-sm font-medium wrap-anywhere">
          {lines ? t('studio.canvas.lines', { file, from: lines.from, to: lines.to }) : t('studio.canvas.noFile', { file })}
        </h4>
        {lines && hasLink && <ShowInCode file={file} line={lines.from} />}
      </div>
      {lines && (
        // A long line scrolls inside, with the keyboard too
        <pre dir="ltr" tabIndex={0} aria-labelledby={id} className="max-h-96 min-w-0 overflow-auto rounded-lg border border-border bg-sunken p-3 font-mono text-[0.75rem] leading-5 outline-none focus-visible:ring-2 focus-visible:ring-accent">
          <code className="grid w-max min-w-full grid-cols-[auto_1fr] gap-x-3">
            {lines.text.split('\n').map((line, index) => (
              <span key={index} className="contents">
                <span aria-hidden="true" className="border-e border-border pe-2 text-end tabular-nums text-secondary select-none">{lines.from + index}</span>
                <span>{`${line}\n`}</span>
              </span>
            ))}
          </code>
        </pre>
      )}
    </section>
  )
}

const WHOLE_FILE: PictureStep['path'] = []

/** What a new step or thing still misses can be a long list. Beside a form, which says it at each field, it is folded. */
export function Repairs({ count, children, ...rest }: { count: number; children: ReactNode; [data: `data-${string}`]: string | number }) {
  const { t } = useTranslation()
  return (
    <details open={count <= 2} className="min-w-0 rounded-md border border-destructive p-3" {...rest}>
      <summary className={`${SUMMARY} text-destructive`}>{t('studio.canvas.toRepairCount', { count })}</summary>
      <ul role="list" className="mt-2 flex min-w-0 flex-col gap-2">{children}</ul>
    </details>
  )
}

/** What has to be repaired at a step, and what a person should look at. */
export function StepFindings({ step, isFolded = false }: { step: PictureStep; isFolded?: boolean }) {
  const { t } = useTranslation()
  const errors = step.findings.filter(isError)
  const repairs = (
    <>
      {step.circle && <li className="wrap-anywhere">{t('studio.canvas.circle', { steps: step.circle.join(', ') })}</li>}
      {errors.map((finding, index) => <li key={index} className="min-w-0"><FindingLine finding={finding} leadsToCode /></li>)}
    </>
  )
  const warnings = step.findings.filter((finding) => !isError(finding))
  return (
    <>
      {isWrong(step) && isFolded && <Repairs count={errors.length + (step.circle ? 1 : 0)} data-step-findings="">{repairs}</Repairs>}
      {isWrong(step) && !isFolded && (
        <div className="flex min-w-0 flex-col gap-2 rounded-md border border-destructive p-3" data-step-findings="">
          <h4 className="flex items-center gap-1.5 text-label-sm font-medium text-destructive"><TriangleAlert aria-hidden="true" className="size-4 shrink-0" />{t('studio.canvas.toRepair')}</h4>
          <ul role="list" className="flex min-w-0 flex-col gap-2">{repairs}</ul>
        </div>
      )}
      {warnings.length > 0 && (
        <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3" data-step-warnings="">
          <h4 className="text-label-sm font-medium">{t('studio.canvas.toLookAt')}</h4>
          <ul role="list" className="flex min-w-0 flex-col gap-2">
            {warnings.map((finding, index) => <li key={index} className="min-w-0"><FindingLine finding={finding} leadsToCode /></li>)}
          </ul>
        </div>
      )}
    </>
  )
}

/** The step in words, and its lines in the files. The form of a step has the link to its lines somewhere else (`hasLink`). */
export function StepInWords({ step, context, files, path, hasLink }: Pick<StepDetailsProps, 'step' | 'context' | 'files' | 'path'> & { hasLink?: boolean }) {
  const { t } = useTranslation()
  const rows = useMemo(() => rowsOf(context, step), [context, step])
  return (
    <>
      <dl className="@container flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border bg-raised text-label-sm [&>div]:grid [&>div]:gap-1 [&>div]:px-3 [&>div]:py-2.5">
        {rows.map(({ label, text }) => (
          <div key={label} className="min-w-0 @[32rem]:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
            <dt className="font-semibold text-secondary wrap-anywhere">{label}</dt>
            {(typeof text === 'string' ? [text] : text).map((line, index) => <dd key={index} dir="auto" className="whitespace-pre-line wrap-anywhere @[32rem]:col-start-2">{line}</dd>)}
          </div>
        ))}
        {step.id && (
          <div className="min-w-0 @[32rem]:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
            <dt className="font-semibold text-secondary wrap-anywhere">{t('studio.canvas.row.id')}</dt>
            <dd dir="ltr" className="font-mono text-label-sm wrap-anywhere">{step.id}</dd>
          </div>
        )}
      </dl>
      <InFile files={files} file={path} at={step.path} hasLink={hasLink} />
      {filesOfStep(step).map((file) => <InFile key={file} files={files} file={file} at={WHOLE_FILE} />)}
    </>
  )
}

/** The reference is its heading, which gets the focus when the page beside the picture opens. */
export const StepDetails = forwardRef<HTMLHeadingElement, StepDetailsProps>(function StepDetails({ step, context, files, path, onClose, more }, heading) {
  const { t } = useTranslation()
  const id = useId()
  const Icon = iconOfStep(step)
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-4 text-label" data-step-details={step.id}>
      <header className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className={`flex items-center gap-1.5 ${LABEL}`}><Icon aria-hidden="true" className="size-4 shrink-0" />{kindWord(t, step)}</p>
          <h3 id={id} ref={heading} tabIndex={-1} dir="auto" className="text-label-lg font-semibold outline-none wrap-anywhere">{step.title || t('studio.canvas.noTitle')}</h3>
        </div>
        <button type="button" onClick={onClose} aria-label={t('studio.canvas.closeDetails', { title: step.title || t('studio.canvas.noTitle') })} className="grid size-8 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-close-details="">
          <X aria-hidden="true" className="size-4" />
        </button>
      </header>
      {more}
      <p className="text-secondary">{kindAbout(t, step)}</p>
      {typeof step.value.description === 'string' && <p dir="auto" className="whitespace-pre-line wrap-anywhere">{step.value.description}</p>}
      <StepFindings step={step} />
      <StepInWords step={step} context={context} files={files} path={path} />
    </section>
  )
})
