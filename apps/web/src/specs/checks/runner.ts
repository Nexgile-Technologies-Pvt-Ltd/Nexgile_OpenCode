/**
 * The checks of the open document (SPC-08 step 5), kept up to date while people type: 400 ms after the last change
 * (anyone's), the document is serialized with SPC-15's serializer and its line map, sent with the spec's other
 * documents to the checks worker, and the findings are placed on their blocks (`placement.ts`), underlined
 * (`CheckDecorations.ts`) and listed (`store.ts`, the Checks tab).
 *
 * - The spec's other documents (a criterion no task covers is found across requirements and tasks) are read from the
 *   API: their text as stored, read again when their revision changes, checked at most every 30 s.
 * - When the worker throws, cannot start or takes longer than 5 s, the underlines go, the tab shows "Checks
 *   unavailable" with Retry, and the failure is reported with ids and the error's name only. Editing never waits.
 * - The server's checks (`specs.checks.get`, or `specs.document.checks` for a product or steering document) are read
 *   at most every 30 s for the one check the browser cannot run: ART-23's credential check (`SPEC_SECRET`).
 * - TST-1.3: the acceptance criteria the run's traceability finds in the open document are placed on their lines too,
 *   for their test counts (`tests/criterion-tests.ts`), in the same transaction as the underlines.
 */
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { TextSelection, type Transaction } from '@tiptap/pm/state'
import { serializeSpecDocWithLines } from '@nexgile/spec-editor/codec'
import type { SpecCheckDocumentKind, SpecCheckFile, SpecCheckFinding, SpecChecksOptions } from '@nexgile/spec-model/checks'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { Translate } from '../editor/nodes/SpecTaskItemView'
import { checkDecorationsKey, checkDecorationsPlugin, checkRange, clearCheckMarks, setCheckMarks, type CheckMark } from './CheckDecorations'
import { placeFindings, placeLines } from './placement'
import { clearCriterionAnchors, criterionTestsKey, setCriterionAnchors, type CriterionAnchor } from '../tests/criterion-tests'
import { checksStore, type ShownFinding } from './store'
import { ChecksFailed, type ChecksClient } from './worker-client'

/** The wait after the last change before the checks run. */
export const CHECKS_DEBOUNCE_MS = 400
/** The spec's other documents and the server's checks are read at most this often. */
export const CHECKS_REFRESH_MS = 30_000

/** The documents the checks read; a system design document is not checked (a skill's front matter is: SSK-1). */
export const CHECKED_KINDS: readonly SpecCheckDocumentKind[] = ['requirements', 'bugfix', 'design', 'tasks', 'steering', 'product', 'skill']
const SPEC_KINDS = new Set<string>(['requirements', 'bugfix', 'design', 'tasks'])

export type ChecksEditor = Pick<Editor, 'state' | 'view' | 'on' | 'off' | 'registerPlugin' | 'unregisterPlugin' | 'isDestroyed'>

export interface ChecksTarget {
  orgId: string
  specId: string | null
  documentId: string
  kind: SpecCheckDocumentKind
}

export interface SpecChecksDeps {
  client: ChecksClient
  /** The API, for the spec's other documents and the server's checks; null in tests that need neither. */
  api: SpecsClient | null
  t: Translate
  report: (error: unknown) => void
  now?: () => number
  debounceMs?: number
  refreshMs?: number
}

/** The words of a finding: its own key when the checks word it, else the linter's sentence. */
export function findingText(finding: SpecCheckFinding, t: Translate): string {
  return finding.messageKey ? t(finding.messageKey, finding.values) : finding.message
}

function shown(findings: readonly SpecCheckFinding[], t: Translate, prefix: string, underlined: (index: number) => boolean): ShownFinding[] {
  return findings.map((finding, index) => ({ ...finding, id: `${prefix}${index}`, text: findingText(finding, t), underlined: underlined(index) }))
}

/** Starts the checks of `target` in `editor`; the function returned stops them and takes the underlines away. */
export function startSpecChecks(editor: ChecksEditor, target: ChecksTarget, deps: SpecChecksDeps): () => void {
  const { client, api, t } = deps
  const now = deps.now ?? (() => Date.now())
  const debounceMs = deps.debounceMs ?? CHECKS_DEBOUNCE_MS
  const refreshMs = deps.refreshMs ?? CHECKS_REFRESH_MS
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let round = 0
  const others = new Map<string, { revision: number; markdown: string; kind: SpecCheckDocumentKind }>()
  let options: Omit<SpecChecksOptions, 'secrets'> = {}
  let othersAt = Number.NEGATIVE_INFINITY
  let othersLoading: Promise<void> | null = null
  let serverAt = Number.NEGATIVE_INFINITY
  let serverLoading = false

  // the page's editors have the plugin from the start (`specPageExtensions`); another editor gets it here
  const ownPlugin = !checkDecorationsKey.getState(editor.state)
  if (ownPlugin) editor.registerPlugin(checkDecorationsPlugin())
  checksStore.update(target.documentId, { kind: target.kind })

  const dispatch = (make: (tr: Transaction) => Transaction) => {
    if (stopped || editor.isDestroyed) return
    editor.view.dispatch(make(editor.state.tr))
  }

  const loadOthers = (): Promise<void> => {
    if (!api || !target.specId || othersLoading || now() - othersAt < refreshMs) return othersLoading ?? Promise.resolve()
    othersAt = now()
    const specId = target.specId
    othersLoading = (async () => {
      try {
        const spec = await api.call('specs.specs.get', { params: { orgId: target.orgId, specId } })
        options = { name: spec.slug, type: spec.type }
        const wanted = spec.documents.filter((d) => SPEC_KINDS.has(d.kind) && d.id !== target.documentId)
        for (const id of [...others.keys()]) if (!wanted.some((d) => d.id === id)) others.delete(id)
        await Promise.all(
          wanted
            .filter((d) => others.get(d.id)?.revision !== d.revision)
            .map(async (d) => {
              const document = await api.call('specs.document.get', { params: { orgId: target.orgId, documentId: d.id } })
              others.set(d.id, { revision: document.revision, markdown: document.markdown, kind: d.kind as SpecCheckDocumentKind })
            }),
        )
      } catch {
        // the open document is still checked; the others are read again in half the usual time
        othersAt = now() - refreshMs / 2
      } finally {
        othersLoading = null
      }
    })()
    return othersLoading
  }

  const loadServer = () => {
    if (!api || serverLoading || now() - serverAt < refreshMs) return
    serverAt = now()
    serverLoading = true
    checksStore.update(target.documentId, { server: { ...checksStore.get(target.documentId).server, status: checksStore.get(target.documentId).server.status === 'ready' ? 'ready' : 'loading' } })
    const call = target.specId
      ? api.call('specs.checks.get', { params: { orgId: target.orgId, specId: target.specId } })
      : api.call('specs.document.checks', { params: { orgId: target.orgId, documentId: target.documentId } })
    call.then(
      (result) => {
        serverLoading = false
        if (stopped) return
        const secrets = result.findings.filter((f) => f.source === 'secret')
        checksStore.update(target.documentId, { server: { status: 'ready', findings: shown(secrets, t, 'server-', () => false) } })
      },
      () => {
        serverLoading = false
        if (stopped) return
        checksStore.update(target.documentId, { server: { status: 'unavailable', findings: checksStore.get(target.documentId).server.findings } })
      },
    )
  }

  // TST-1.3: the criteria's places, for their test counts, on an editor that shows them
  const withCriteria = (tr: Transaction, anchors: readonly CriterionAnchor[] | null, doc: ProseMirrorNode | null): Transaction => {
    if (!criterionTestsKey.getState(editor.state)) return tr
    return anchors && doc ? setCriterionAnchors(tr, anchors, doc) : clearCriterionAnchors(tr)
  }

  const unavailable = (error: unknown) => {
    dispatch((tr) => withCriteria(clearCheckMarks(tr), null, null))
    checksStore.update(target.documentId, { status: 'unavailable', failure: error instanceof ChecksFailed ? error.reason : 'threw', findings: [], omitted: 0, traceability: null })
    deps.report(error)
  }

  const run = async () => {
    timer = null
    if (stopped || editor.isDestroyed) return
    const mine = ++round
    await loadOthers()
    if (stopped || mine !== round || editor.isDestroyed) return
    const doc: ProseMirrorNode = editor.state.doc
    let serialized: { markdown: string; blockLines: number[] }
    try {
      serialized = serializeSpecDocWithLines(doc)
    } catch (error) {
      unavailable(error)
      return
    }
    const files: SpecCheckFile[] = [{ kind: target.kind, markdown: serialized.markdown }]
    for (const other of others.values()) if (other.kind !== target.kind) files.push({ kind: other.kind, markdown: other.markdown })
    if (checksStore.get(target.documentId).status !== 'ready') checksStore.update(target.documentId, { status: 'running' })
    const started = now()
    let result
    try {
      result = await client.run(files, options)
    } catch (error) {
      if (!stopped && mine === round) unavailable(error)
      return
    }
    if (!result || stopped || mine !== round) return
    const own = result.findings.filter((f) => f.file === target.kind)
    const rest = result.findings.filter((f) => f.file !== target.kind)
    const placed = placeFindings(own, { doc, ...serialized })
    const ownShown = shown(placed, t, 'f-', (i) => placed[i]!.from !== null && placed[i]!.to !== null && placed[i]!.from! < placed[i]!.to!)
    const marks: CheckMark[] = ownShown.flatMap((f, i) => (f.underlined ? [{ id: f.id, from: placed[i]!.from!, to: placed[i]!.to!, severity: f.severity, code: f.code, text: f.text }] : []))
    const criteria = (result.traceability?.criteria ?? []).filter((c) => c.file === target.kind)
    const places = placeLines(criteria.map((c) => c.line), { doc, ...serialized })
    const anchors: CriterionAnchor[] = criteria.flatMap((c, i) => (places[i] ? [{ id: c.id, pos: places[i]!.to }] : []))
    dispatch((tr) => withCriteria(setCheckMarks(tr, marks, doc), anchors, doc))
    checksStore.update(target.documentId, {
      status: 'ready',
      failure: null,
      findings: [...ownShown, ...shown(rest, t, 'o-', () => false)],
      omitted: result.omitted,
      traceability: result.traceability ?? null,
      durationMs: Math.round(now() - started),
    })
    loadServer()
  }

  const schedule = () => {
    if (stopped) return
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => void run(), debounceMs)
  }

  const reveal = (id: string) => {
    if (stopped || editor.isDestroyed) return
    const state = editor.state
    let range = checkRange(state, id)
    if (!range) {
      // a finding without an underline (the server's, or a line no block holds): its line in the document as it is now
      const finding = [...checksStore.get(target.documentId).findings, ...checksStore.get(target.documentId).server.findings].find((f) => f.id === id)
      if (!finding || finding.file !== target.kind) return
      const placed = placeFindings([finding], { doc: state.doc, ...serializeSpecDocWithLines(state.doc) })[0]
      if (!placed || placed.from === null || placed.to === null) return
      range = { from: placed.from, to: placed.to }
    }
    const from = Math.max(0, Math.min(range.from, state.doc.content.size))
    const to = Math.max(from, Math.min(range.to, state.doc.content.size))
    editor.view.dispatch(state.tr.setSelection(TextSelection.between(state.doc.resolve(from), state.doc.resolve(to))).scrollIntoView())
    editor.view.focus()
  }

  const detach = checksStore.attach(target.documentId, {
    retry: () => {
      client.restart()
      othersAt = Number.NEGATIVE_INFINITY
      serverAt = Number.NEGATIVE_INFINITY
      checksStore.update(target.documentId, { status: 'running', failure: null })
      if (timer !== null) clearTimeout(timer)
      void run()
    },
    reveal,
  })

  const onUpdate = () => schedule()
  editor.on('update', onUpdate)
  schedule()

  return () => {
    stopped = true
    if (timer !== null) clearTimeout(timer)
    editor.off('update', onUpdate)
    detach()
    if (editor.isDestroyed || !checkDecorationsKey.getState(editor.state)) return
    if (ownPlugin) editor.unregisterPlugin(checkDecorationsKey)
    else editor.view.dispatch(clearCheckMarks(editor.state.tr))
  }
}
