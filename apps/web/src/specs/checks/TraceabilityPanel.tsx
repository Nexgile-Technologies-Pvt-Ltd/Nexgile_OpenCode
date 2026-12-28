/**
 * Traceability (SPC-08 step 7), a section of the Checks tab on a spec's documents: "12 of 14 criteria covered", the
 * criteria no task names (the `SPEC104` findings; choosing one in the open document selects it), and each covered
 * criterion with the tasks of `tasks.md` that name it and their state. It reads the checks' own run
 * (`runSpecChecks`'s `traceability`), so it follows typing in either document like the findings do; agents read the
 * same answer from `GET .../specs/:specId/traceability`. The criteria of a requirement that is "not now" (SCP-11) are not
 * among them: nothing has to cover them. SPC-10's work items join each task once they exist.
 */
import { useTranslation } from 'react-i18next'
import type { SpecTraceability, SpecTraceCriterion, SpecTraceTask } from '@nexgile/spec-model/traceability'
import { useDocumentNames } from '../hooks/useDocumentNames'
import type { ShownFinding } from './store'

export const TASK_STATE_KEYS: Record<SpecTraceTask['state'], string> = {
  pending: 'specs.productDocs.traceability.state.pending',
  in_progress: 'specs.productDocs.traceability.state.inProgress',
  done: 'specs.productDocs.traceability.state.done',
}

/** The `SPEC104` finding of an uncovered criterion (the same line of the same file), for Go to finding. */
export function uncoveredFinding(criterion: SpecTraceCriterion, findings: readonly ShownFinding[]): ShownFinding | null {
  return findings.find((f) => f.code === 'SPEC104' && f.file === criterion.file && f.line === criterion.line) ?? null
}

export function TraceabilityPanel({ trace, findings, openKind, onGo }: {
  trace: SpecTraceability
  findings: readonly ShownFinding[]
  /** The open document's kind: an uncovered criterion in it can be selected. */
  openKind: string | null
  onGo(findingId: string): void
}) {
  const { t } = useTranslation()
  const documentName = useDocumentNames()
  const criteria = trace.criteria.filter((c) => !c.notNow)
  const total = criteria.length
  const notNow = trace.criteria.length - total
  const uncovered = criteria.filter((c) => c.tasks.length === 0)
  const covered = criteria.filter((c) => c.tasks.length > 0)
  return (
    <section aria-labelledby="checks-traceability" className="flex flex-col gap-2 border-t border-border pt-3" data-traceability="" data-covered={trace.covered} data-total={total}>
      <h3 id="checks-traceability" className="text-label-sm font-medium">{t('specs.productDocs.traceability.title')}</h3>
      <p className="text-label-sm" data-traceability-header="">{t('specs.productDocs.traceability.header', { covered: trace.covered, count: total })}</p>
      {total === 0 && notNow === 0 && <p className="text-label-sm text-foreground/70">{t('specs.productDocs.traceability.noCriteria')}</p>}
      {notNow > 0 && <p className="text-label-sm text-foreground/70" data-traceability-not-now={notNow}>{t('specs.productDocs.traceability.notNow', { count: notNow })}</p>}
      {total > 0 && trace.tasks === 0 && <p className="text-label-sm text-foreground/70" data-traceability-no-tasks="">{t('specs.productDocs.traceability.noTasks')}</p>}
      {trace.tasks > 0 && uncovered.length > 0 && (
        <div>
          <h4 className="mb-1 text-label-sm text-foreground/70">{t('specs.productDocs.traceability.uncovered', { count: uncovered.length })}</h4>
          <ul className="flex flex-col gap-1">
            {uncovered.map((criterion) => {
              const finding = uncoveredFinding(criterion, findings)
              const where = criterion.file === openKind ? t('specs.productDocs.checks.line', { line: criterion.line }) : t('specs.productDocs.checks.lineIn', { file: documentName(criterion.file), line: criterion.line })
              const body = (
                <>
                  <code className="font-mono">SPEC104</code> {t('specs.productDocs.traceability.criterion', { id: criterion.id })} <span className="text-foreground/70">{where}</span>
                </>
              )
              return (
                <li key={`${criterion.file}:${criterion.line}:${criterion.id}`} data-trace-uncovered={criterion.id}>
                  {finding && criterion.file === openKind ? (
                    <button type="button" className="w-full rounded px-1 py-0.5 text-left text-label-sm hover:bg-foreground/[0.06]" onClick={() => onGo(finding.id)}>
                      {body}
                    </button>
                  ) : (
                    <div className="px-1 py-0.5 text-label-sm">{body}</div>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
      {covered.length > 0 && (
        <details>
          <summary className="cursor-pointer text-label-sm text-foreground/70">{t('specs.productDocs.traceability.covered', { count: covered.length })}</summary>
          <ul className="mt-1 flex flex-col gap-1">
            {covered.map((criterion) => (
              <li key={`${criterion.file}:${criterion.line}:${criterion.id}`} className="px-1 text-label-sm" data-trace-covered={criterion.id}>
                <span className="font-medium">{t('specs.productDocs.traceability.criterion', { id: criterion.id })}</span>
                <ul className="ms-3">
                  {criterion.tasks.map((task) => (
                    <li key={`${task.line}:${task.id}`} data-trace-task={task.id} data-trace-task-state={task.state}>
                      {t('specs.productDocs.traceability.task', { id: task.id, title: task.title })} <span className="text-foreground/70">({t(TASK_STATE_KEYS[task.state])})</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
