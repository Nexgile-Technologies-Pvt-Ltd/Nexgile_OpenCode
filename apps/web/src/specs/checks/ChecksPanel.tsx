/**
 * The Checks tab of the side panel (SPC-08 step 5): the findings of the open document grouped by the check that found
 * them (the grammar, the EARS linter, the analysis, the bugfix sections, placeholders, front matter, credentials),
 * each with its severity, code, words and line; choosing one selects its text in the editor. Findings in the spec's
 * other documents are listed with their file. Where the two EARS linters disagree on a criterion both findings show,
 * each with its code (FND-06 decides which is the reference). On a spec's documents the tab ends with the
 * traceability (`TraceabilityPanel.tsx`): "12 of 14 criteria covered" and the criteria no task names.
 *
 * DSI-4: a word the project's terms say not to use has **Replace** for people who may suggest: the agreed word becomes a
 * suggestion in its place, which someone accepts or rejects like any other.
 *
 * SCP-5: a vague word that the catalogue of quality targets has questions for has **Set a target**, which opens them
 * (`quality/QualityTargetsHost.tsx`); quality targets without a proof are a group of their own.
 *
 * TRC-7: a requirement without a source has **Add source** for people who may edit the document, where the project wants
 * a source for every requirement.
 *
 * #2547: a place that says one of two things which its source can mean has a button for each, for people who may say of a source that it is still
 * right. Nothing is written in the page: the source keeps the answer.
 *
 * LNG-3: a requirements document or a bug report has its language above the findings (`DocumentLanguage.tsx`).
 *
 * When the checks are unavailable the tab says so with Retry, and lists nothing (old findings would point at the
 * wrong lines). The desktop's panels (`EarsCheck`, `RequirementsAnalysis`, `BugfixCheck`) are not imported: their
 * lists are ported here, with their strings under `specs.productDocs.checks.*` where the desktop has none.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { sourceValueKey } from '@nexgile/spec-model/source-readings'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { SPEC_CHECK_SOURCES, type SpecCheckSeverity, type SpecCheckSource } from '@nexgile/spec-model/checks'
import type { SpecDocumentContext } from '../editor/registries'
import { useDocumentNames } from '../hooks/useDocumentNames'
import { isDocumentKind } from '../paths'
import type { DocumentName } from '../phase'
import type { SpecsProblem } from '../specs-errors'
import { suggestionErrorKey } from '../suggestions/errors'
import { TOPIC_KEYS } from '../quality/labels'
import { openQualityTargets, qualityTargetsVisible } from '../quality/open-state'
import { formatNumber } from '../../format'
import { platform } from '../../shell/platform'
import { sayOfCopied, saySourceMeans, settlesOthers, type SourceValueOfTwo } from '../sources/means'
import { sourceProblem } from '../sources/model'
import { mayConfirmSources, mayEditSources } from '../sources/rights'
import { MeansButtons } from '../sources/SourceTwoWays'
import { sourcesStoreFor, useSourcesSnapshot } from '../sources/store'
import { startAddingSource } from '../sources/useRequirementSources'
import { findingsAt, saidOnce, type CheckAt } from './CheckDecorations'
import { checksStore, choicesOf, useSpecChecksView, type ChecksView, type ShownFinding } from './store'
import { DocumentLanguage } from './DocumentLanguage'
import { TraceabilityPanel } from './TraceabilityPanel'

export const SOURCE_KEYS: Record<SpecCheckSource, string> = {
  grammar: 'specs.productDocs.checks.source.grammar',
  ears: 'specs.productDocs.checks.source.ears',
  analysis: 'specs.productDocs.checks.source.analysis',
  variants: 'specs.productDocs.checks.source.variants',
  bugfix: 'specs.productDocs.checks.source.bugfix',
  migration: 'specs.productDocs.checks.source.migration',
  placeholder: 'specs.productDocs.checks.source.placeholder',
  values: 'specs.productDocs.checks.source.values',
  terms: 'specs.productDocs.checks.source.terms',
  sources: 'specs.productDocs.checks.source.sources',
  quality: 'specs.productDocs.checks.source.quality',
  ai: 'specs.productDocs.checks.source.ai',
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

function fileName({ file, document }: ShownFinding, documentName: DocumentName): string {
  // DSI-1: an API contract by its own file name
  if (document) return document
  return isDocumentKind(file) ? documentName(file) : `${file}.md`
}

export function ChecksPanel({ ctx }: { ctx: Pick<SpecDocumentContext, 'documentId'> & Partial<Pick<SpecDocumentContext, 'orgId' | 'kind' | 'name' | 'shared' | 'allowed' | 'locked' | 'mode' | 'editor'>> }) {
  const { t } = useTranslation()
  const view = useSpecChecksView(ctx.documentId)
  const groups = checksGroups(view)
  const maySuggest = ctx.allowed?.includes('document.suggest') === true
  const { orgId, kind, mode, editor, allowed } = ctx
  const maySetTargets = orgId !== undefined && kind !== undefined && mode !== undefined && qualityTargetsVisible({ orgId, kind, mode, editor: editor ?? null, allowed: allowed ?? [], shared: ctx.shared, name: ctx.name })
  const addSource = orgId !== undefined && kind !== undefined && editor && mayEditSources({ allowed: allowed ?? [], locked: ctx.locked === true })
    ? (anchor: string) => startAddingSource(editor, sourcesStoreFor(platform, orgId, ctx.documentId), kind, anchor)
    : null
  const mayMean = orgId !== undefined && mayConfirmSources({ allowed: allowed ?? [], shared: ctx.shared })
  const [said, setSaid] = useState<{ text: string; isFocused: boolean } | null>(null)
  const saidAt = useRef<HTMLParagraphElement>(null)
  // the finding goes once it is answered, and the keyboard would be nowhere
  useEffect(() => {
    if (said?.isFocused) saidAt.current?.focus()
  }, [said])
  const replace = async (finding: ShownFinding, text: string) => {
    await checksStore.replace(ctx.documentId, finding.id, text)
    const { copiedFrom = [], readings, values } = finding
    const which = readings?.indexOf(text)
    if (mayMean && (which === 0 || which === 1)) void sayOfCopied(platform, sourcesStoreFor(platform, orgId, ctx.documentId), copiedFrom, String(values?.found ?? ''), which)
  }
  // a long document's result lists the first 1,000: the number is of all there are
  const count = groups.reduce((sum, group) => sum + group.findings.length, 0) + view.omitted
  return (
    <div className="flex flex-col gap-3 [overflow-wrap:anywhere]" data-checks-panel="" data-checks-status={view.status}>
      {view.status === 'unavailable' ? (
        <div role="alert" className="flex flex-col items-start gap-2" data-checks-unavailable={view.failure ?? ''}>
          <p className="text-label-sm">{t('specs.productDocs.checks.unavailable')}</p>
          <button type="button" className="rounded border border-border px-2 py-1 text-label-sm hover:bg-foreground/[0.06]" onClick={() => checksStore.retry(ctx.documentId)} data-checks-retry="">
            {t('specs.productDocs.checks.retry')}
          </button>
        </div>
      ) : (
        <p className="text-label-sm text-foreground/70" role="status" data-checks-count={view.status === 'ready' ? count : ''}>
          {view.status === 'ready' ? (count === 0 ? t('specs.productDocs.checks.none') : t('specs.productDocs.checks.count', { count, number: formatNumber(count) })) : t('specs.productDocs.checks.running')}
        </p>
      )}
      {view.status !== 'unavailable' && <DocumentLanguage ctx={ctx} view={view} />}
      <div role="status">
        {said && <p ref={saidAt} tabIndex={-1} className="rounded-sm text-label-sm outline-none focus:ring-2 focus:ring-accent" data-check-meant="">{said.text}</p>}
      </div>
      {groups.map((group) => (
        <section key={group.source} aria-labelledby={`checks-group-${group.source}`} data-checks-group={group.source}>
          <h3 id={`checks-group-${group.source}`} className="mb-1 text-label-sm font-medium">
            {t(SOURCE_KEYS[group.source])} <span className="text-foreground/70">({formatNumber(group.findings.length)})</span>
          </h3>
          <ul className="flex flex-col gap-1">
            {group.findings.map((finding) => (
              <li key={finding.id} data-check-code={finding.code} data-check-line={finding.line} data-check-file={finding.file}>
                <FindingRow finding={finding} own={finding.file === view.kind} onGo={() => checksStore.reveal(ctx.documentId, finding.id)} />
                {finding.file === view.kind && choicesOf(finding).length > 0 && finding.underlined && (maySuggest || finding.suggested) && (
                  <ReplaceFinding
                    // another word at this place in the list starts fresh
                    key={`${finding.text}:${finding.line}:${finding.column}`}
                    finding={finding}
                    onReplace={(text) => replace(finding, text)}
                  />
                )}
                {finding.file === view.kind && finding.readings && finding.sourceId !== undefined && mayMean && (
                  <SourceMeans
                    key={`${finding.sourceId}:${finding.values?.key}`}
                    orgId={orgId!}
                    documentId={ctx.documentId}
                    sourceId={finding.sourceId}
                    valueKey={String(finding.values?.key ?? '')}
                    readings={finding.readings}
                    onSaid={(written, reading, isFocused, isForOthers) => setSaid({ text: t(isForOthers ? 'specs.sources.twoWays.meantAll' : 'specs.sources.twoWays.meant', { written, reading }), isFocused })}
                  />
                )}
                {finding.file === view.kind && finding.anchor !== undefined && addSource && (
                  <div className="px-1 pb-1">
                    <button
                      type="button"
                      className="rounded border border-border px-2 py-0.5 text-label-sm hover:bg-foreground/[0.06]"
                      aria-label={t('specs.sources.without.addTo', { place: t('specs.sources.place.requirement', { id: finding.values?.id ?? finding.anchor }) })}
                      onClick={() => addSource(finding.anchor!)}
                      data-check-add-source={finding.anchor}
                    >
                      {t('specs.sources.add.action')}
                    </button>
                  </div>
                )}
                {finding.file === view.kind && finding.qualityTopic !== undefined && maySetTargets && (
                  <div className="px-1 pb-1">
                    <button
                      type="button"
                      className="rounded border border-border px-2 py-0.5 text-label-sm hover:bg-foreground/[0.06]"
                      onClick={() => openQualityTargets(ctx.documentId, finding.qualityTopic)}
                      data-check-set-target={finding.qualityTopic}
                    >
                      {t('specs.quality.checks.setTarget', { topic: t(TOPIC_KEYS[finding.qualityTopic]) })}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {view.omitted > 0 && view.status !== 'unavailable' && <p className="text-label-sm text-foreground/70" data-checks-omitted={view.omitted}>{t('specs.productDocs.checks.omitted', { count: view.omitted, number: formatNumber(view.omitted) })}</p>}
      {view.server.status === 'unavailable' && view.status !== 'unavailable' && <p className="text-label-sm text-foreground/70" data-checks-server="unavailable">{t('specs.productDocs.checks.serverUnavailable')}</p>}
      {view.status !== 'unavailable' && view.traceability && (
        <TraceabilityPanel trace={view.traceability} findings={view.findings} openKind={view.kind} onGo={(id) => checksStore.reveal(ctx.documentId, id)} />
      )}
    </div>
  )
}

function FindingRow({ finding, own, onGo }: { finding: ShownFinding; own: boolean; onGo: () => void }) {
  const { t } = useTranslation()
  const documentName = useDocumentNames()
  const where = own ? t('specs.productDocs.checks.line', { line: finding.line }) : t('specs.productDocs.checks.lineIn', { file: fileName(finding, documentName), line: finding.line })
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

/** **Replace** under a finding that names the word to write instead, a button for each thing that its words can mean, or that one is already proposed. */
function ReplaceFinding({ finding, onReplace }: { finding: ShownFinding; onReplace: (text: string) => Promise<void> }) {
  const { t } = useTranslation()
  const [state, setState] = useState<{ busy: string | null; error: string | null }>({ busy: null, error: null })
  const { readings } = finding
  if (finding.suggested) {
    return (
      <p className="px-1 text-label-sm text-foreground/70" role="status" data-check-replaced="">
        {t('specs.terms.checks.replaced', { term: finding.proposed || choicesOf(finding).join(' / ') })}
      </p>
    )
  }
  const press = async (text: string) => {
    if (state.busy !== null) return
    setState({ busy: text, error: null })
    try {
      await onReplace(text)
      setState({ busy: null, error: null })
    } catch (error) {
      setState({ busy: null, error: suggestionErrorKey(error) })
    }
  }
  return (
    <div className="flex flex-col items-start gap-1 px-1 pb-1">
      <div className="flex flex-wrap gap-1" {...(readings ? { role: 'group', 'aria-label': t('specs.productDocs.checks.twoWays.choose') } : {})}>
        {choicesOf(finding).map((text) => (
          <button
            key={text}
            type="button"
            className="rounded border border-border px-2 py-0.5 text-label-sm hover:bg-foreground/[0.06]"
            aria-disabled={state.busy !== null || undefined}
            aria-label={t('specs.terms.checks.replaceNamed', { found: finding.values?.found ?? '', term: text })}
            onClick={() => void press(text)}
            data-check-replace={text}
          >
            {state.busy === text ? t('specs.terms.checks.replacing') : readings ? text : t('specs.terms.checks.replace')}
          </button>
        ))}
      </div>
      {state.error && <p role="alert" className="text-label-sm text-destructive" data-check-replace-error={state.error}>{t(state.error)}</p>}
    </div>
  )
}

/** #2547: which of two its source means, for a place that says one of them. */
function SourceMeans({ orgId, documentId, sourceId, valueKey, readings, onSaid }: { orgId: string; documentId: string; sourceId: string; valueKey: string; readings: readonly [string, string]; onSaid(written: string, reading: string, isFocused: boolean, isForOthers: boolean): void }) {
  const { t } = useTranslation()
  const box = useRef<HTMLDivElement>(null)
  const store = sourcesStoreFor(platform, orgId, documentId)
  const { active } = useSourcesSnapshot(store)
  const source = active.find(({ id }) => id === sourceId)
  const value = source?.twoWays?.values.find((one) => sourceValueKey(one) === valueKey)
  const [state, setState] = useState<{ isBusy: boolean; problem: SpecsProblem | null }>({ isBusy: false, problem: null })
  if (!source || !value) return null
  const say = async (of: SourceValueOfTwo, which: 0 | 1) => {
    const isForOthers = settlesOthers(active, source, of)
    setState({ isBusy: true, problem: null })
    try {
      await saySourceMeans(platform, store, source, of, which)
      setState({ isBusy: false, problem: null })
      onSaid(of.written, readings[which], box.current?.contains(document.activeElement) === true || isFocusLost(), isForOthers)
    } catch (error) {
      setState({ isBusy: false, problem: sourceProblem(error) })
    }
  }
  return (
    <div ref={box} className="flex flex-col items-start gap-1 px-1 pb-1" data-check-source-means={sourceId}>
      <MeansButtons value={value} readings={readings} busy={state.isBusy} onMeans={(which) => void say(value, which)} />
      {state.problem && <p role="alert" className="text-label-sm text-destructive" data-check-means-error={state.problem.key}>{t(state.problem.key, state.problem.values)}</p>}
    </div>
  )
}

/**
 * The findings at the caret, under the editor: what an underline's tooltip says, for a keyboard. Read again when the
 * selection or the underlines change; said politely when the findings at the caret change. Without the code of the check,
 * which stands in the list of the checks.
 */
export function CheckAtCaret({ editor }: { editor: Editor | null }) {
  const { t } = useTranslation()
  const [here, setHere] = useState<CheckAt[]>([])
  const box = useRef<HTMLDivElement>(null)
  /** The most room that the lines took: gone, they leave it, or a page scrolled to its end moves down under the pointer (QAL-1). */
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    if (here.length > 0 && box.current) setRoom(Math.max(room, box.current.offsetHeight))
  }, [here, room])
  useEffect(() => {
    if (!editor) return
    let last = ''
    const read = () => {
      if (editor.isDestroyed) return
      const next = saidOnce(findingsAt(editor.state, editor.state.selection.from))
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
    <div ref={box} aria-live="polite" className="text-label-sm" style={{ minHeight: room }} data-check-at-caret={here.length}>
      {here.map((f) => (
        <p key={f.id}>
          <span className={`spec-check-badge spec-check-badge-${f.severity}`}>{t(SEVERITY_KEYS[f.severity])}</span> {f.text}
        </p>
      ))}
    </div>
  )
}
