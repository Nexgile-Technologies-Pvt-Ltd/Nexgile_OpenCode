/**
 * One Monaco editor instance for an editor group. It swaps between the shared file models
 * as the group's active tab changes, keeping each tab's cursor and scroll position.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { usePlatform } from '@nexgile/ui'
import { OpenOutsideButton } from '@/components/files/OpenOutsideButton'
import { OpenThisFileIn } from '@/components/files/OpenInVsCode'
import { Button } from '@/components/ui/button'
import { useTheme } from '@/hooks/useTheme'
import { clearActiveEditor, setActiveEditor, type ActiveEditorInfo } from '@/lib/workbench-bridge'
import { clearActiveFile, EDITOR_REVEAL_EVENT, setActiveFile, takeReveal, type RevealRequest } from '@/lib/editor-status'
import { getEditorSettingsSnapshot, useEditorSettings } from '@/lib/editor-settings'
import { fileErrorText } from '@/lib/file-error'
import { useOptionalActionRegistry } from '@/actions'
import { isReadOnlyWorkbenchPath } from '@/atoms/workbench'
import { useRoleAllows, type HostEditorPlace } from '@/host'
import type { KeybindingEntry } from '@nexgile/shared/keybindings'
import { applySaveTransforms, autoSaveFor, monacoOptionsFor, saveTransformsFor } from '@nexgile/shared/editor-settings'
import { monaco, monacoThemeName, subscribeEditorTheme } from './monaco'
import { startExtensionRuntime } from './extension-runtime'
import { fileModels, useFileModelsVersion } from './file-models'
import { applyEditorKeybindings } from './monaco-keybindings'
import { trackEditorProblems } from './editor-problems'
import { startLanguageFeatures } from './language-features'
import { useDebugGutter } from './debug-editor'
import { SuggestionKeys, SuggestionsHead, useSuggestionsIn } from './SuggestionsBar'
import { useWorkbenchRoot } from './use-workbench-root'

const NO_KEYBINDINGS: KeybindingEntry[] = []
const viewStates = new Map<string, monaco.editor.ICodeEditorViewState | null>()

/** Moves the cursor to a position and scrolls it into view (problems list, Go to line, search results). */
function revealPosition(editor: monaco.editor.IStandaloneCodeEditor, request: RevealRequest): void {
  const position = { lineNumber: Math.max(1, request.line), column: Math.max(1, request.column) }
  if (request.length) {
    // Select the match (a search result)
    const range = new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column + request.length)
    editor.setSelection(range)
    editor.revealRangeInCenterIfOutsideViewport(range)
  } else {
    editor.setPosition(position)
    editor.revealPositionInCenterIfOutsideViewport(position)
  }
  if (!request.preserveFocus) editor.focus()
  // A file opened at a line is revealed while its editor is still getting its size (a new tab,
  // the editor pane opening): scroll there again once the layout settles, unless the cursor moved.
  const placed = editor.getPosition()
  const layoutSub = editor.onDidLayoutChange(() => {
    const current = editor.getPosition()
    if (!placed || !current || !current.equals(placed)) return
    editor.revealPositionInCenterIfOutsideViewport(position)
  })
  setTimeout(() => layoutSub.dispose(), REVEAL_SETTLE_MS)
}

/** How long after opening a file at a line the editor keeps it in view while its size settles. */
const REVEAL_SETTLE_MS = 1500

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
  const { onOpenFileExternal } = usePlatform()
  const containerRef = React.useRef<HTMLDivElement>(null)
  const editorRef = React.useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const pathRef = React.useRef(path)
  const onFocusRef = React.useRef(onFocus)
  onFocusRef.current = onFocus
  useFileModelsVersion()
  const entry = fileModels.get(path)
  const editorSettings = useEditorSettings()
  const editorKeybindings = useOptionalActionRegistry()?.editorKeybindings ?? NO_KEYBINDINGS
  const languageId = entry?.languageId ?? null
  const options = React.useMemo(() => monacoOptionsFor(editorSettings.values, languageId), [editorSettings.values, languageId])

  /**
   * Saves the file. An explicit save (Cmd/Ctrl+S) first formats the document when
   * editor.formatOnSave is on; explicit saves and focus-change auto saves apply the files.* on-save
   * transforms (trim trailing whitespace, final newlines), which "afterDelay" auto saves skip, as
   * in VS Code, so text isn't rewritten under the cursor while typing.
   */
  const save = React.useCallback(async (force = false, reason: 'explicit' | 'auto' | 'autoDelay' = 'explicit') => {
    // Who may only view the workspace has nothing to save: no refusal of a change that nobody made
    if (!mayWriteRef.current) return
    const target = pathRef.current
    const editor = editorRef.current
    const model = fileModels.get(target)?.model
    const values = getEditorSettingsSnapshot().values
    const language = model?.getLanguageId() ?? null
    if (reason === 'explicit' && editor && model && editor.getModel() === model && monacoOptionsFor(values, language).formatOnSave) {
      const format = editor.getAction('editor.action.formatDocument')
      if (format?.isSupported()) {
        try {
          await format.run()
        } catch (error) {
          console.warn('[editor] Format on save failed:', error)
        }
      }
    }
    if (reason !== 'autoDelay' && model && !model.isDisposed()) {
      const current = model.getValue()
      const transformed = applySaveTransforms(current, saveTransformsFor(values, language))
      if (transformed !== current) {
        model.pushEditOperations(editor?.getModel() === model ? editor.getSelections() ?? [] : [], [{ range: model.getFullModelRange(), text: transformed }], () => null)
      }
    }
    const outcome = await fileModels.save(target, { force })
    // One notice per file: the next try replaces it, and a save that goes through takes it away
    const id = `workbench-save:${target}`
    if (outcome.status === 'saved') {
      toast.dismiss(id)
    } else if (outcome.status === 'conflict') {
      toast.warning(t('workbench.notSaved'), {
        id,
        description: t('workbench.saveConflict'),
        action: { label: t('workbench.overwrite'), onClick: () => { void fileModels.save(target, { force: true }) } },
      })
    } else if (outcome.status === 'characters') {
      toast.error(outcome.characters.length > 0
        ? t('workbench.saveCharacters', { charset: outcome.charset, characters: outcome.characters.join(' ') })
        : t('workbench.brokenCharacters'), { id })
    } else if (outcome.status === 'error') {
      toast.error(t('workbench.notSaved'), { id, description: fileErrorText(t, outcome.message, target) })
    }
  }, [t])
  const saveRef = React.useRef(save)
  saveRef.current = save

  // Create the editor once per group.
  React.useEffect(() => {
    if (!containerRef.current) return
    const editor = monaco.editor.create(containerRef.current, {
      ...(monacoOptionsFor(getEditorSettingsSnapshot().values).editor as monaco.editor.IStandaloneEditorConstructionOptions),
      model: null,
      automaticLayout: true,
      fixedOverflowWidgets: true,
      ariaLabel: t('workbench.editorAriaLabel'),
    })
    editorRef.current = editor
    trackEditorProblems()
    startLanguageFeatures()
    // Languages, grammars, themes, commands and language features from extensions (#67)
    void startExtensionRuntime()
    // An editor action with VS Code's id, so a keybindings.json entry (or one imported from VS Code)
    // can rebind Save like any other editor command
    const saveAction = editor.addAction({
      id: 'workbench.action.files.save',
      label: t('workbench.save'),
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
      run: () => { void saveRef.current() },
    })
    const focusSub = editor.onDidFocusEditorWidget(() => onFocusRef.current())
    // files.autoSave "onFocusChange": save when the editor loses focus
    const blurSub = editor.onDidBlurEditorText(() => {
      const current = pathRef.current
      if (autoSaveFor(getEditorSettingsSnapshot().values).mode === 'onFocusChange' && fileModels.isDirty(current)) {
        void saveRef.current(false, 'auto')
      }
    })
    return () => {
      saveAction.dispose()
      blurSub.dispose()
      focusSub.dispose()
      const current = editor.getModel()
      if (current) viewStates.set(`${groupId}:${current.uri.fsPath}`, editor.saveViewState())
      editor.dispose()
      editorRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId])

  // The app's light / dark theme, or the extension color theme chosen on Settings > Extensions (#67)
  const themeName = React.useSyncExternalStore(subscribeEditorTheme, () => monacoThemeName(isDark))
  React.useEffect(() => {
    monaco.editor.setTheme(themeName)
  }, [themeName])

  // Who may only view a cloud workspace cannot type into its files: the runner would refuse the save
  const mayWrite = useRoleAllows('workbench:writeTextFile')
  const mayWriteRef = React.useRef(mayWrite)
  mayWriteRef.current = mayWrite
  // Editor settings (editor-settings.json) apply live, per the file's language
  React.useEffect(() => {
    editorRef.current?.updateOptions({ ...(options.editor as monaco.editor.IEditorOptions), readOnly: !mayWrite || isReadOnlyWorkbenchPath(path) || entry?.readOnly === true })
  }, [options.editor, path, entry?.readOnly, mayWrite])
  const model = entry?.status === 'ready' ? entry.model : null
  React.useEffect(() => {
    if (!model || model.isDisposed()) return
    const { tabSize, insertSpaces, trimAutoWhitespace, detectIndentation } = options.model
    model.updateOptions({ tabSize, insertSpaces, trimAutoWhitespace })
    if (detectIndentation) model.detectIndentation(insertSpaces, tabSize)
  }, [model, options.model])

  // Editor keybindings from keybindings.json (VS Code editor commands, e.g. imported from VS Code)
  React.useEffect(() => {
    applyEditorKeybindings(editorKeybindings)
  }, [editorKeybindings])

  // files.autoSave "afterDelay" (after files.autoSaveDelay ms without edits) and "onWindowChange"
  const autoSave = autoSaveFor(editorSettings.values)
  React.useEffect(() => {
    if (!model || autoSave.mode !== 'afterDelay') return
    let timer: ReturnType<typeof setTimeout> | null = null
    const sub = model.onDidChangeContent(() => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        if (fileModels.isDirty(pathRef.current)) void saveRef.current(false, 'autoDelay')
      }, autoSave.delayMs)
    })
    return () => {
      sub.dispose()
      if (timer) clearTimeout(timer)
    }
  }, [model, autoSave.mode, autoSave.delayMs])
  React.useEffect(() => {
    if (autoSave.mode !== 'onWindowChange') return
    const onBlur = () => {
      if (fileModels.isDirty(pathRef.current)) void saveRef.current(false, 'auto')
    }
    window.addEventListener('blur', onBlur)
    return () => window.removeEventListener('blur', onBlur)
  }, [autoSave.mode])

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
      editor.updateOptions({ readOnly: !mayWriteRef.current || isReadOnlyWorkbenchPath(path) || loaded.readOnly === true })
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
      getLineCount: () => editorRef.current?.getModel()?.getLineCount() ?? 0,
      focus: () => editorRef.current?.focus(),
      getCursorLine: () => editorRef.current?.getPosition()?.lineNumber ?? null,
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
        charset: entry.charset,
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
  }, [isActiveGroup, path, entry?.status, entry?.languageId, entry?.charset])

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

  const { roots } = useWorkbenchRoot()
  // The other editor reads the file from the disk: what is not saved yet goes there first
  const placeHere = async (): Promise<HostEditorPlace | null> => {
    if (fileModels.isDirty(path)) await save()
    if (fileModels.isDirty(path)) return null
    const position = editorRef.current?.getPosition()
    const folder = roots.find(root => path.startsWith(`${root.replace(/\/+$/, '')}/`))
    return { file: path, ...(folder && { folder }), ...(position && { line: position.lineNumber, column: position.column }) }
  }

  const status = entry?.status ?? 'loading'
  const debugLine = useDebugGutter(editorRef, groupId, path, status === 'ready')
  const suggestions = useSuggestionsIn(editorRef, groupId, status === 'ready' && mayWrite && !isReadOnlyWorkbenchPath(path) && entry?.readOnly !== true)
  return (
    <div className="relative flex-1 min-h-0 flex flex-col" data-testid="workbench-code-editor" data-path={path} data-debug-line={debugLine ?? undefined}>
      {entry?.changedOnDisk && (
        <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 text-xs bg-info-tint text-foreground border-b border-separator">
          <span className="min-w-48 flex-1">{t('workbench.changedOnDisk')}</span>
          <button type="button" className="underline" onClick={() => { void fileModels.reload(path) }}>{t('workbench.reloadFromDisk')}</button>
          <button type="button" className="underline" onClick={() => { void save(true) }}>{t('workbench.keepMine')}</button>
        </div>
      )}
      {status === 'ready' && entry?.readOnly && (
        <div role="status" className="px-3 py-1.5 text-xs bg-info-tint text-foreground border-b border-separator">{t('workbench.brokenCharacters')}</div>
      )}
      {suggestions.isShown && languageId && <SuggestionsHead path={path} languageId={languageId} />}
      <div ref={containerRef} className={status === 'ready' ? 'flex-1 min-h-0' : 'hidden'} />
      {status !== 'ready' && (
        <div className="flex-1 min-w-0 flex flex-col items-center justify-center gap-3 p-6 text-sm text-muted-foreground text-center">
          {/* The error names the file's whole path: broken anywhere, so it stays inside a narrow editor */}
          <p className="max-w-full wrap-anywhere">
            {status === 'loading' && t('workbench.loading')}
            {status === 'binary' && t('workbench.binaryFile')}
            {status === 'tooLarge' && t('workbench.fileTooLarge')}
            {status === 'error' && t('workbench.openFailed', { error: fileErrorText(t, entry?.error ?? '', path) })}
          </p>
          {status === 'error' && <Button type="button" variant="secondary" size="md" onClick={() => { void fileModels.open(path) }}>{t('common.retry')}</Button>}
          {(status === 'binary' || status === 'tooLarge') && onOpenFileExternal && (
            <OpenOutsideButton filePath={path} onOpenExternal={onOpenFileExternal} testId="workbench-open-outside" />
          )}
        </div>
      )}
      {suggestions.isShown && languageId && <SuggestionKeys editorRef={editorRef} path={path} languageId={languageId} isVisible={suggestions.isVisible} />}
      {status === 'ready' && <OpenThisFileIn place={placeHere} />}
    </div>
  )
}
