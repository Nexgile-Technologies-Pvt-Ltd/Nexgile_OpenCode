/**
 * The checks of an open API contract (DSI-1), kept up to date while people type, in the Checks tab of SPC-08: a moment
 * after the last change (anyone's) the text goes to the contract worker with the contracts it refers to, and each
 * problem is underlined and listed at its line (`checks/store.ts`, `CheckDecorations.ts`). A large file waits a little
 * longer: twice as long as its last run took. The server's credential check (ART-23), which the browser cannot run, is
 * read at most every 30 s.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import type { SpecCheckFinding } from '@nexgile/spec-model/checks'
import { contractNotChecked } from '@nexgile/spec-model/contracts/findings'
import { contractPath } from '@nexgile/spec-model/contracts/files'
import { checkDecorationsKey, checkRange, clearCheckMarks, setCheckMarks, type CheckMark } from '../checks/CheckDecorations'
import { CHECKS_DEBOUNCE_MS, CHECKS_REFRESH_MS, findingText, type ChecksEditor } from '../checks/runner'
import { checksStore, type ShownFinding } from '../checks/store'
import type { Translate } from '../editor/nodes/SpecTaskItemView'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { runWithReferences, TooManyReferences, type ContractLibrary } from './references'
import { lineStarts, rangeOfLine, settledText } from './text'
import { ContractWorkFailed, type ContractClient } from './worker-client'

/** The longest wait after the last change, however large the file. */
const DEBOUNCE_MAX_MS = 4000

export interface ContractTarget {
  orgId: string
  specId: string
  documentId: string
  /** The spec's slug and the contract's file name: its path among the project's contracts. */
  specSlug: string
  name: string
}

export interface ContractChecksDeps {
  client: ContractClient
  library: ContractLibrary
  /** The API, for the server's credential check; null in tests that need none. */
  api: SpecsClient | null
  t: Translate
  report: (error: unknown) => void
  now?: () => number
  debounceMs?: number
}

/** Starts the checks of `target` in `editor`; the function returned stops them and takes the underlines away. */
export function startContractChecks(editor: ChecksEditor, target: ContractTarget, deps: ContractChecksDeps): () => void {
  const { client, library, api, t } = deps
  const now = deps.now ?? (() => Date.now())
  const debounceMs = deps.debounceMs ?? CHECKS_DEBOUNCE_MS
  const id = target.documentId
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let round = 0
  let took = 0
  let others: Array<readonly [string, string]> = []
  let serverAt = Number.NEGATIVE_INFINITY
  let serverLoading = false

  checksStore.update(id, { kind: 'contract' })

  const shown = (findings: readonly SpecCheckFinding[], prefix: string, underlined: boolean): ShownFinding[] =>
    findings.map((finding, index) => ({ ...finding, id: `${prefix}${index}`, text: findingText(finding, t), underlined }))

  const loadServer = () => {
    if (!api || serverLoading || now() - serverAt < CHECKS_REFRESH_MS) return
    serverAt = now()
    serverLoading = true
    api.call('specs.checks.get', { params: { orgId: target.orgId, specId: target.specId } }).then(
      (result) => {
        serverLoading = false
        if (stopped) return
        const secrets = result.findings.filter((f) => f.source === 'secret' && f.file === 'contract' && f.document === target.name)
        checksStore.update(id, { server: { status: 'ready', findings: shown(secrets, 'server-', false) } })
      },
      () => {
        serverLoading = false
        if (!stopped) checksStore.update(id, { server: { status: 'unavailable', findings: checksStore.get(id).server.findings } })
      },
    )
  }

  const show = (findings: readonly SpecCheckFinding[], omitted: number, doc: ProseMirrorNode) => {
    const settled = settledText(doc)
    const starts = lineStarts(settled.text)
    const listed = shown(findings, 'f-', true)
    const marks = listed.map((f): CheckMark => ({ id: f.id, ...rangeOfLine(settled, starts, f.line, f.column, f.length), severity: f.severity, code: f.code, text: f.text }))
    const drawn = new Set(marks.filter((m) => m.from < m.to).map((m) => m.id))
    editor.view.dispatch(setCheckMarks(editor.state.tr, marks.filter((m) => drawn.has(m.id)), doc))
    checksStore.update(id, {
      status: 'ready',
      failure: null,
      findings: listed.map((f) => (drawn.has(f.id) ? f : { ...f, underlined: false })),
      omitted,
      durationMs: Math.round(took),
    })
  }

  const run = async () => {
    timer = null
    if (stopped || editor.isDestroyed) return
    const mine = ++round
    const doc: ProseMirrorNode = editor.state.doc
    const { text } = settledText(doc)
    if (checksStore.get(id).status !== 'ready') checksStore.update(id, { status: 'running' })
    const started = now()
    try {
      const done = await runWithReferences(client, library, { task: 'check', name: target.name, path: contractPath(target.specSlug, target.name), text, others }, `check:${id}`)
      if (!done || stopped || mine !== round || editor.isDestroyed) return
      took = now() - started
      others = [...done.others]
      show(done.result.findings, done.result.omitted, doc)
    } catch (error) {
      if (stopped || mine !== round || editor.isDestroyed) return
      took = now() - started
      others = []
      // too much to read, or too long: said in the list, as the server says it; the file may be right
      if (error instanceof TooManyReferences || (error instanceof ContractWorkFailed && error.reason === 'timeout')) {
        show([contractNotChecked(target.name)], 0, doc)
        return
      }
      editor.view.dispatch(clearCheckMarks(editor.state.tr))
      checksStore.update(id, { status: 'unavailable', failure: error instanceof ContractWorkFailed ? error.reason : 'broken', findings: [], omitted: 0 })
      deps.report(error)
      return
    }
    loadServer()
  }

  const schedule = () => {
    if (stopped) return
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => void run(), Math.max(debounceMs, Math.min(DEBOUNCE_MAX_MS, took * 2)))
  }

  const detach = checksStore.attach(id, {
    retry: () => {
      serverAt = Number.NEGATIVE_INFINITY
      library.forget()
      checksStore.update(id, { status: 'running', failure: null })
      if (timer !== null) clearTimeout(timer)
      void run()
    },
    reveal: (finding) => {
      if (stopped || editor.isDestroyed) return
      const { state } = editor
      let range = checkRange(state, finding)
      if (!range) {
        const listed = [...checksStore.get(id).findings, ...checksStore.get(id).server.findings].find((f) => f.id === finding)
        if (!listed) return
        const settled = settledText(state.doc)
        range = rangeOfLine(settled, lineStarts(settled.text), listed.line, listed.column, listed.length)
      }
      revealRange(editor, range)
    },
  })

  editor.on('update', schedule)
  // the first run at once: the file is there, nobody types yet
  void run()

  return () => {
    stopped = true
    if (timer !== null) clearTimeout(timer)
    editor.off('update', schedule)
    detach()
    if (!editor.isDestroyed && checkDecorationsKey.getState(editor.state)) editor.view.dispatch(clearCheckMarks(editor.state.tr))
  }
}

/** Selects a range and brings it into sight. */
export function revealRange(editor: ChecksEditor, range: { from: number; to: number }): void {
  const { state } = editor
  const size = state.doc.content.size
  const from = Math.max(0, Math.min(range.from, size))
  const to = Math.max(from, Math.min(range.to, size))
  editor.view.dispatch(state.tr.setSelection(TextSelection.between(state.doc.resolve(from), state.doc.resolve(to))).scrollIntoView())
  editor.view.focus()
}
