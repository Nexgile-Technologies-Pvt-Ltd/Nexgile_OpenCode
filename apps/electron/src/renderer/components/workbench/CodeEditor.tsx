/**
 * One Monaco editor instance for an editor group. It swaps between the shared file models
 * as the group's active tab changes, keeping each tab's cursor and scroll position.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useTheme } from '@/hooks/useTheme'
import { clearActiveEditor, setActiveEditor, type ActiveEditorInfo } from '@/lib/workbench-bridge'
import { clearActiveFile, EDITOR_REVEAL_EVENT, setActiveFile, takeReveal, type RevealRequest } from '@/lib/editor-status'
import { monaco, monacoThemeName } from './monaco'
import { fileModels, useFileModelsVersion } from './file-models'
import { trackEditorProblems } from './editor-problems'

const viewStates = new Map<string, monaco.editor.ICodeEditorViewState | null>()

/** Moves the cursor to a position and scrolls it into view (problems list, Go to line). */
function revealPosition(editor: monaco.editor.IStandaloneCodeEditor, request: RevealRequest): void {
  const position = { lineNumber: Math.max(1, request.line), column: Math.max(1, request.column) }
  editor.setPosition(position)
  editor.revealPositionInCenterIfOutsideViewport(position)
  editor.focus()
}

interface CodeEditorProps {
  groupId: string
  path: string
  /** The group is the workbench's active group: its editor drives `#code` / `#current` */
  isActiveGroup: boolean
  onFocus: () => void
}

export function CodeEditor({ groupId, path, isActiveGroup, onFocus }: CodeEditorProps) {
  const { t } = useTranslation()
  const { isDark } = useTheme()
  const containerRef = React.useRef<HTMLDivElement>(null)
  const editorRef = React.useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const pathRef = React.useRef(path)
  const onFocusRef = React.useRef(onFocus)
  onFocusRef.current = onFocus
  useFileModelsVersion()
  const entry = fileModels.get(path)

  const save = React.useCallback(async (force = false) => {
    const target = pathRef.current
    const outcome = await fileModels.save(target, { force })
    if (outcome.status === 'conflict') {
      toast.warning(t('workbench.saveConflict'), {
        action: { label: t('workbench.overwrite'), onClick: () => { void fileModels.save(target, { force: true }) } },
      })
    } else if (outcome.status === 'error') {
      toast.error(t('workbench.saveFailed', { error: outcome.message }))
    }
  }, [t])
  const saveRef = React.useRef(save)
  saveRef.current = save

  // Create the editor once per group.
  React.useEffect(() => {
    if (!containerRef.current) return
    const editor = monaco.editor.create(containerRef.current, {
      model: null,
      automaticLayout: true,
      fontSize: 13,
      lineNumbers: 'on',
      folding: true,
      showFoldingControls: 'mouseover',
      minimap: { enabled: true, renderCharacters: false },
      scrollBeyondLastLine: false,
      renderWhitespace: 'selection',
      smoothScrolling: true,
      fixedOverflowWidgets: true,
      ariaLabel: t('workbench.editorAriaLabel'),
    })
    editorRef.current = editor
    trackEditorProblems()
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => { void saveRef.current() })
    const focusSub = editor.onDidFocusEditorWidget(() => onFocusRef.current())
    return () => {
      focusSub.dispose()
      const current = editor.getModel()
      if (current) viewStates.set(`${groupId}:${current.uri.fsPath}`, editor.saveViewState())
      editor.dispose()
      editorRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId])

  React.useEffect(() => {
    monaco.editor.setTheme(monacoThemeName(isDark))
  }, [isDark])

  // Load the file and show its model; remember the previous tab's view state.
  React.useEffect(() => {
    pathRef.current = path
    let cancelled = false
    void fileModels.open(path).then((loaded) => {
      const editor = editorRef.current
      if (cancelled || !editor || !loaded.model) return
      const previous = editor.getModel()
      if (previous === loaded.model) return
      if (previous) viewStates.set(`${groupId}:${previous.uri.fsPath}`, editor.saveViewState())
      editor.setModel(loaded.model)
      const state = viewStates.get(`${groupId}:${path}`)
      if (state) editor.restoreViewState(state)
      const reveal = takeReveal(path)
      if (reveal) revealPosition(editor, reveal)
    })
    return () => {
      cancelled = true
    }
  }, [groupId, path, entry?.status])

  // Publish this editor to `#code` / `#current` / "Add selection to chat" while its group is active.
  React.useEffect(() => {
    if (!isActiveGroup || entry?.status !== 'ready') return
    const info: ActiveEditorInfo = {
      path,
      languageId: entry.languageId,
      getContent: () => editorRef.current?.getModel()?.getValue() ?? '',
      getSelection: () => {
        const editor = editorRef.current
        const model = editor?.getModel()
        const selection = editor?.getSelection()
        if (!editor || !model || !selection || selection.isEmpty()) return null
        // A selection ending at column 1 of the next line covers only the lines above it.
        const endLine = selection.endColumn === 1 && selection.endLineNumber > selection.startLineNumber
          ? selection.endLineNumber - 1
          : selection.endLineNumber
        return { text: model.getValueInRange(selection), startLine: selection.startLineNumber, endLine }
      },
    }
    setActiveEditor(info)

    // The status bar's file, cursor and selection
    const editor = editorRef.current
    const publishCursor = () => {
      const position = editor?.getPosition()
      const model = editor?.getModel()
      const selections = editor?.getSelections() ?? []
      const selected = model ? selections.reduce((sum, range) => sum + model.getValueLengthInRange(range), 0) : 0
      setActiveFile(info, {
        path,
        languageId: entry.languageId,
        line: position?.lineNumber ?? 1,
        column: position?.column ?? 1,
        selected,
      })
    }
    publishCursor()
    const cursorSub = editor?.onDidChangeCursorSelection(publishCursor)
    const modelSub = editor?.onDidChangeModel(publishCursor)
    return () => {
      cursorSub?.dispose()
      modelSub?.dispose()
      clearActiveEditor(info)
      clearActiveFile(info)
    }
  }, [isActiveGroup, path, entry?.status, entry?.languageId])

  // "Go to this position" for the file this editor already shows (the problems list)
  React.useEffect(() => {
    if (!isActiveGroup) return
    const onReveal = (event: Event) => {
      const request = (event as CustomEvent<RevealRequest>).detail
      const editor = editorRef.current
      if (!request || request.path !== path || !editor || !editor.getModel()) return
      takeReveal(path)
      revealPosition(editor, request)
    }
    window.addEventListener(EDITOR_REVEAL_EVENT, onReveal)
    return () => window.removeEventListener(EDITOR_REVEAL_EVENT, onReveal)
  }, [isActiveGroup, path])

  const status = entry?.status ?? 'loading'
  return (
    <div className="relative flex-1 min-h-0 flex flex-col" data-testid="workbench-code-editor" data-path={path}>
      {entry?.changedOnDisk && (
        <div role="status" className="flex items-center gap-2 px-3 py-1.5 text-xs bg-info-tint text-foreground border-b border-separator">
          <span className="flex-1">{t('workbench.changedOnDisk')}</span>
          <button type="button" className="underline" onClick={() => { void fileModels.reload(path) }}>{t('workbench.reloadFromDisk')}</button>
          <button type="button" className="underline" onClick={() => { void save(true) }}>{t('workbench.keepMine')}</button>
        </div>
      )}
      <div ref={containerRef} className={status === 'ready' ? 'flex-1 min-h-0' : 'hidden'} />
      {status !== 'ready' && (
        <div className="flex-1 flex items-center justify-center p-6 text-sm text-muted-foreground text-center">
          {status === 'loading' && t('workbench.loading')}
          {status === 'binary' && t('workbench.binaryFile')}
          {status === 'tooLarge' && t('workbench.fileTooLarge')}
          {status === 'error' && t('workbench.openFailed', { error: entry?.error ?? '' })}
        </div>
      )}
    </div>
  )
}
