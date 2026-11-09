/**
 * One Monaco editor instance for an editor group. It swaps between the shared file models
 * as the group's active tab changes, keeping each tab's cursor and scroll position.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useTheme } from '@/hooks/useTheme'
import { clearActiveEditor, setActiveEditor, type ActiveEditorInfo } from '@/lib/workbench-bridge'
import { monaco, monacoThemeName } from './monaco'
import { fileModels, useFileModelsVersion } from './file-models'

const viewStates = new Map<string, monaco.editor.ICodeEditorViewState | null>()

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
    return () => clearActiveEditor(info)
  }, [isActiveGroup, path, entry?.status, entry?.languageId])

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
