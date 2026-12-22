/**
 * The Checks tab of the side panel (SPC-08 step 5): the findings of the open document grouped by the check that found
 * them (the grammar, the EARS linter, the analysis, the bugfix sections, placeholders, front matter, credentials),
 * each with its severity, code, words and line; choosing one selects its text in the editor. Findings in the spec's
 * other documents are listed with their file. Where the two EARS linters disagree on a criterion both findings show,
 * each with its code (FND-06 decides which is the reference). On a spec's documents the tab ends with the
 * traceability (`TraceabilityPanel.tsx`): "12 of 14 criteria covered" and the criteria no task names.
 *
 * When the checks are unavailable the tab says so with Retry, and lists nothing (old findings would point at the
 * wrong lines). The desktop's panels (`EarsCheck`, `RequirementsAnalysis`, `BugfixCheck`) are not imported: their
 * lists are ported here, with their strings under `specs.productDocs.checks.*` where the desktop has none.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { SPEC_DOC_FILE_NAMES } from '@nexgile/spec-model/types'
import { SPEC_CHECK_SOURCES, type SpecCheckSeverity, type SpecCheckSource } from '@nexgile/spec-model/checks'
import type { SpecDocumentContext } from '../editor/registries'
import { findingsAt, type CheckAt } from './CheckDecorations'
import { checksStore, useSpecChecksView, type ChecksView, type ShownFinding } from './store'
import { TraceabilityPanel } from './TraceabilityPanel'

export const SOURCE_KEYS: Record<SpecCheckSource, string> = {
  grammar: 'specs.productDocs.checks.source.grammar',
  ears: 'specs.productDocs.checks.source.ears',
  analysis: 'specs.productDocs.checks.source.analysis',
  bugfix: 'specs.productDocs.checks.source.bugfix',
  migration: 'specs.productDocs.checks.source.migration',
  placeholder: 'specs.productDocs.checks.source.placeholder',
  frontMatter: 'specs.productDocs.checks.source.frontMatter',
  secret: 'specs.productDocs.checks.source.secret',
  contract: 'specs.contracts.checks.source',
}

export const SEVERITY_KEYS: Record<SpecCheckSeverity, string> = {
  error: 'specs.productDocs.checks.severity.error',
  warning: 'specs.productDocs.checks.severity.warning',
  info: 'specs.productDocs.checks.severity.info',
}

export interface ChecksGroup {
  source: SpecCheckSource
  findings: ShownFinding[]
}

/** The groups the tab lists, in the order of `SPEC_CHECK_SOURCES`; the server's credential findings join `secret`. */
export function checksGroups(view: ChecksView): ChecksGroup[] {
  if (view.status === 'unavailable') return []
  const all = [...view.findings, ...view.server.findings]
  return SPEC_CHECK_SOURCES.map((source) => ({ source, findings: all.filter((f) => f.source === source) })).filter((group) => group.findings.length > 0)
}

function fileName({ file, document }: ShownFinding): string {
  // DSI-1: an API contract by its own file name
  if (document) return document
  return file in SPEC_DOC_FILE_NAMES ? SPEC_DOC_FILE_NAMES[file as keyof typeof SPEC_DOC_FILE_NAMES] : `${file}.md`
}

export function ChecksPanel({ ctx }: { ctx: Pick<SpecDocumentContext, 'documentId'> }) {
  const { t } = useTranslation()
  const view = useSpecChecksView(ctx.documentId)
  const groups = checksGroups(view)
  const count = groups.reduce((sum, group) => sum + group.findings.length, 0)
  return (
    <div className="flex flex-col gap-3" data-checks-panel="" data-checks-status={view.status}>
      {view.status === 'unavailable' ? (
        <div role="alert" className="flex flex-col items-start gap-2" data-checks-unavailable={view.failure ?? ''}>
          <p className="text-label-sm">{t('specs.productDocs.checks.unavailable')}</p>
          <button type="button" className="rounded border border-border px-2 py-1 text-label-sm hover:bg-foreground/[0.06]" onClick={() => checksStore.retry(ctx.documentId)} data-checks-retry="">
            {t('specs.productDocs.checks.retry')}
          </button>
        </div>
      ) : (
        <p className="text-label-sm text-foreground/70" role="status" data-checks-count={view.status === 'ready' ? count : ''}>
          {view.status === 'ready' ? (count === 0 ? t('specs.productDocs.checks.none') : t('specs.productDocs.checks.count', { count })) : t('specs.productDocs.checks.running')}
        </p>
      )}
      {groups.map((group) => (
        <section key={group.source} aria-labelledby={`checks-group-${group.source}`} data-checks-group={group.source}>
          <h3 id={`checks-group-${group.source}`} className="mb-1 text-label-sm font-medium">
            {t(SOURCE_KEYS[group.source])} <span className="text-foreground/70">({group.findings.length})</span>
          </h3>
          <ul className="flex flex-col gap-1">
            {group.findings.map((finding) => (
              <li key={finding.id} data-check-code={finding.code} data-check-line={finding.line} data-check-file={finding.file}>
                <FindingRow finding={finding} own={finding.file === view.kind} onGo={() => checksStore.reveal(ctx.documentId, finding.id)} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {view.omitted > 0 && view.status !== 'unavailable' && <p className="text-label-sm text-foreground/70" data-checks-omitted={view.omitted}>{t('specs.productDocs.checks.omitted', { count: view.omitted })}</p>}
      {view.server.status === 'unavailable' && view.status !== 'unavailable' && <p className="text-label-sm text-foreground/70" data-checks-server="unavailable">{t('specs.productDocs.checks.serverUnavailable')}</p>}
      {view.status !== 'unavailable' && view.traceability && (
        <TraceabilityPanel trace={view.traceability} findings={view.findings} openKind={view.kind} onGo={(id) => checksStore.reveal(ctx.documentId, id)} />
      )}
    </div>
  )
}

function FindingRow({ finding, own, onGo }: { finding: ShownFinding; own: boolean; onGo: () => void }) {
  const { t } = useTranslation()
  const where = own ? t('specs.productDocs.checks.line', { line: finding.line }) : t('specs.productDocs.checks.lineIn', { file: fileName(finding), line: finding.line })
  const body = (
    <>
      <span className={`spec-check-badge spec-check-badge-${finding.severity}`}>{t(SEVERITY_KEYS[finding.severity])}</span>{' '}
      <code className="font-mono">{finding.code}</code>{' '}
      <span>{finding.text}</span> <span className="text-foreground/70">{where}</span>
      {finding.suggestion && <span className="block text-foreground/70">{finding.suggestion}</span>}
    </>
  )
  if (!own) return <div className="px-1 py-0.5 text-label-sm">{body}</div>
  return (
    <button type="button" className="w-full rounded px-1 py-0.5 text-left text-label-sm hover:bg-foreground/[0.06]" onClick={onGo}>
      {body}
    </button>
  )
}

/**
 * The findings at the caret, under the editor: what an underline's tooltip says, for a keyboard. Read again when the
 * selection or the underlines change; said politely when the findings at the caret change.
 */
export function CheckAtCaret({ editor }: { editor: Editor | null }) {
  const { t } = useTranslation()
  const [here, setHere] = useState<CheckAt[]>([])
  useEffect(() => {
    if (!editor) return
    let last = ''
    const read = () => {
      if (editor.isDestroyed) return
      const next = findingsAt(editor.state, editor.state.selection.from)
      const key = next.map((f) => `${f.id}:${f.text}`).join('\n')
      if (key === last) return
      last = key
      setHere(next)
    }
    read()
    editor.on('transaction', read)
    return () => {
      editor.off('transaction', read)
    }
  }, [editor])
  return (
    <div aria-live="polite" className="min-h-0 text-label-sm" data-check-at-caret={here.length}>
      {here.map((f) => (
        <p key={f.id}>
          <span className={`spec-check-badge spec-check-badge-${f.severity}`}>{t(SEVERITY_KEYS[f.severity])}</span> <code className="font-mono">{f.code}</code> {f.text}
        </p>
      ))}
    </div>
  )
}
