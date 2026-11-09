/**
 * Run and Debug in a Monaco editor: breakpoints in the glyph margin (click to toggle, they move
 * with edits) and the line where the program is stopped.
 */

import * as React from 'react'
import { monaco } from './monaco'
import { debugStore, useDebugStore } from './debug-store'
import { fileModels } from './file-models'

const STYLE_ID = 'nexgile-debug-editor-styles'

/** Decoration styles (Monaco decorations take global class names). */
function ensureStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = `
.nexgile-bp-glyph, .nexgile-bp-hint, .nexgile-debug-pointer { display: flex !important; align-items: center; justify-content: center; cursor: pointer; }
.nexgile-bp-glyph::before, .nexgile-bp-hint::before { content: ''; width: 10px; height: 10px; border-radius: 50%; background: #e51400; }
.nexgile-bp-hint::before { opacity: 0.4; }
.nexgile-debug-pointer::after { content: ''; width: 0; height: 0; border-top: 6px solid transparent; border-bottom: 6px solid transparent; border-left: 8px solid #f2b600; margin-left: 2px; }
.nexgile-debug-line { background: rgba(242, 182, 0, 0.22); }
.nexgile-debug-frame-line { background: rgba(80, 160, 90, 0.22); }
`
  document.head.appendChild(style)
}

const GLYPH_TARGETS = new Set([
  monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN,
  monaco.editor.MouseTargetType.GUTTER_LINE_DECORATIONS,
])

/**
 * Breakpoint and stopped-line decorations for the editor showing `path`. Returns the line the
 * program is stopped on in this file (for the view's data attributes), or null.
 */
export function useDebugGutter(
  editorRef: React.RefObject<monaco.editor.IStandaloneCodeEditor | null>,
  /** Changes when the editor instance is recreated */
  editorKey: string,
  path: string,
  ready: boolean,
): number | null {
  const store = useDebugStore()
  const pathRef = React.useRef(path)
  pathRef.current = path
  const breakpointDecorations = React.useRef<monaco.editor.IEditorDecorationsCollection | null>(null)
  const lineDecorations = React.useRef<monaco.editor.IEditorDecorationsCollection | null>(null)
  const hintDecorations = React.useRef<monaco.editor.IEditorDecorationsCollection | null>(null)
  // Decorations belong to a model: draw them again when the editor switches files.
  const [modelSerial, setModelSerial] = React.useState(0)

  // Mouse: click the glyph margin to toggle; hover shows where a breakpoint would go.
  React.useEffect(() => {
    const editor = editorRef.current
    if (!editor) return
    ensureStyles()
    breakpointDecorations.current = editor.createDecorationsCollection()
    lineDecorations.current = editor.createDecorationsCollection()
    hintDecorations.current = editor.createDecorationsCollection()
    const down = editor.onMouseDown((e) => {
      if (!GLYPH_TARGETS.has(e.target.type) || !e.target.position || !e.event.leftButton) return
      debugStore.toggleBreakpoint(pathRef.current, e.target.position.lineNumber)
    })
    const move = editor.onMouseMove((e) => {
      const line = GLYPH_TARGETS.has(e.target.type) ? e.target.position?.lineNumber : undefined
      hintDecorations.current?.set(line && !debugStore.hasBreakpoint(pathRef.current, line)
        ? [{ range: new monaco.Range(line, 1, line, 1), options: { glyphMarginClassName: 'nexgile-bp-hint' } }]
        : [])
    })
    const leave = editor.onMouseLeave(() => hintDecorations.current?.set([]))
    const modelChange = editor.onDidChangeModel(() => setModelSerial(n => n + 1))
    // Edits move breakpoints with their lines (a reload from disk keeps the stored lines).
    const edit = editor.onDidChangeModelContent((e) => {
      if (e.isFlush) return
      const collection = breakpointDecorations.current
      if (!collection) return
      const lines = collection.getRanges().map(range => range.startLineNumber)
      debugStore.setBreakpoints(pathRef.current, lines.map(line => ({ line })))
    })
    return () => {
      down.dispose()
      move.dispose()
      leave.dispose()
      modelChange.dispose()
      edit.dispose()
      breakpointDecorations.current?.clear()
      lineDecorations.current?.clear()
      hintDecorations.current?.clear()
    }
  }, [editorRef, editorKey])

  /** The editor has this file's model (it is set after the file loads) */
  const showsPath = React.useCallback((): boolean => {
    const model = editorRef.current?.getModel()
    return !!model && model === fileModels.get(path)?.model
  }, [editorRef, path])

  const breakpoints = store.getBreakpoints(path)
  const stopped = store.getStoppedLocation()
  const stoppedHere = stopped && stopped.path === path ? stopped : null
  const stoppedLine = stoppedHere?.line ?? null
  const stoppedTop = stoppedHere?.isTopFrame ?? false
  const stopSerial = store.getStopSerial(store.activeKey)

  React.useEffect(() => {
    if (!ready || !showsPath()) return
    breakpointDecorations.current?.set(breakpoints.map(b => ({
      range: new monaco.Range(b.line, 1, b.line, 1),
      options: {
        glyphMarginClassName: 'nexgile-bp-glyph',
        stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
      },
    })))
  }, [ready, breakpoints, path, modelSerial, showsPath])

  React.useEffect(() => {
    if (!ready || !showsPath()) return
    lineDecorations.current?.set(stoppedLine !== null
      ? [{
        range: new monaco.Range(stoppedLine, 1, stoppedLine, 1),
        options: {
          isWholeLine: true,
          className: stoppedTop ? 'nexgile-debug-line' : 'nexgile-debug-frame-line',
          glyphMarginClassName: stoppedTop ? 'nexgile-debug-pointer' : undefined,
          stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        },
      }]
      : [])
    if (stoppedLine !== null) editorRef.current?.revealLineInCenterIfOutsideViewport(stoppedLine)
  }, [ready, stoppedLine, stoppedTop, stopSerial, path, editorRef, editorKey, modelSerial, showsPath])

  return stoppedLine
}
