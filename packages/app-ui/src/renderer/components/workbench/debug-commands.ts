/**
 * Debug keyboard commands while the editor is open (F5, Shift+F5, F9, F10, F11, Shift+F11…),
 * and following the program: a new stop opens its file at the stopped line.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAction } from '@/actions'
import { useReconnectCount } from '@/hooks/useReconnectCount'
import { getActiveEditor } from '@/lib/workbench-bridge'
import { openFileInWorkbench, WORKBENCH_UPDATE_EVENT } from '@/atoms/workbench'
import { showSideView, type WorkbenchState } from './workbench-state'
import { debugStore, useDebugStore } from './debug-store'
import { fileModels } from './file-models'

export interface DebugCommandsOptions {
  /** Debug session key (the focused chat's) */
  debugKey: string
  /** Folder of launch.json configurations */
  root: string | null
  /** File in the active editor tab */
  activeFile: string | null
}

/** Show Run and Debug in the editor's side panel (from outside React's tree, like openFileInWorkbench). */
export function showDebugView(): void {
  window.dispatchEvent(new CustomEvent<(state: WorkbenchState) => WorkbenchState>(WORKBENCH_UPDATE_EVENT, { detail: s => showSideView(s, 'debug') }))
}

/** F5: continue when stopped, else start the chosen configuration (or the active file). */
export function startOrContinue({ debugKey, root, activeFile }: DebugCommandsOptions, noTarget: string): void {
  const state = debugStore.getState(debugKey)
  if (state?.status === 'stopped') {
    void debugStore.command(debugKey, 'continue')
    return
  }
  if (state?.status === 'running' || state?.status === 'starting') return
  showDebugView()
  void start({ debugKey, root, activeFile }, noTarget)
}

async function start({ debugKey, root, activeFile }: DebugCommandsOptions, noTarget: string): Promise<void> {
  const config = await debugStore.launchNow(root, activeFile)
  if (!config) {
    debugStore.appendConsole(debugKey, 'important', `${noTarget}\n`)
    return
  }
  // Run what the editor shows: save the program first if it has unsaved edits.
  if (fileModels.isDirty(config.program)) await fileModels.save(config.program).catch(() => {})
  await debugStore.start(debugKey, config)
}

export function useDebugCommands(options: DebugCommandsOptions): void {
  const { t } = useTranslation()
  const store = useDebugStore()
  const { debugKey } = options
  const reconnects = useReconnectCount()
  const optionsRef = React.useRef(options)
  optionsRef.current = options

  React.useEffect(() => {
    store.ensureListening()
    store.setActiveKey(debugKey)
    // Pick up a session that was started before this window (or view) was shown.
    // Asking is also what makes its next pushes come here, again after a lost connection.
    void window.electronAPI.debug.getState(debugKey).then((state) => {
      const known = store.getState(debugKey)
      if (state && (!known || reconnects > 0)) store.applyState(state)
      // It ran in a runner that is gone
      else if (!state && known && reconnects > 0 && known.status !== 'terminated') store.applyState({ ...known, status: 'terminated', frames: [], threadId: null })
    }).catch(() => {})
  }, [store, debugKey, reconnects])

  useAction('debug.start', () => startOrContinue(optionsRef.current, t('debug.noDebuggableFile')), { enabled: () => true }, [t])
  useAction('debug.stop', () => { void store.stop(debugKey) }, { enabled: () => store.isActive(optionsRef.current.debugKey) }, [debugKey])
  useAction('debug.restart', () => { void store.restart(debugKey) }, { enabled: () => !!store.getState(optionsRef.current.debugKey) }, [debugKey])
  useAction('debug.pause', () => { void store.command(debugKey, 'pause') }, { enabled: () => store.getState(optionsRef.current.debugKey)?.status === 'running' }, [debugKey])
  const isStopped = () => store.getState(optionsRef.current.debugKey)?.status === 'stopped'
  useAction('debug.stepOver', () => { void store.command(debugKey, 'next') }, { enabled: isStopped }, [debugKey])
  useAction('debug.stepInto', () => { void store.command(debugKey, 'stepIn') }, { enabled: isStopped }, [debugKey])
  useAction('debug.stepOut', () => { void store.command(debugKey, 'stepOut') }, { enabled: isStopped }, [debugKey])
  useAction('debug.toggleBreakpoint', () => {
    const editor = getActiveEditor()
    const line = editor?.getCursorLine?.()
    if (editor && line) store.toggleBreakpoint(editor.path, line)
  }, { enabled: () => !!getActiveEditor()?.getCursorLine?.() }, [])

  // A new stop opens the stopped file and shows its line.
  const stopSerial = store.getStopSerial(debugKey)
  React.useEffect(() => {
    if (!stopSerial) return
    const frame = store.getSelectedFrame(debugKey)
    if (!frame?.path) return
    openFileInWorkbench(frame.path)
    store.requestReveal(frame.path, frame.line)
  }, [store, debugKey, stopSerial])
}
