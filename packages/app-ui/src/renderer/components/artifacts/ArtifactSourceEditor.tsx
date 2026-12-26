/**
 * The source editor for an artifact (ART-39): Monaco with the source's syntax highlighting.
 * Loaded lazily, with the rest of Monaco, only when the person edits.
 */
import * as React from 'react'
import { monaco, monacoThemeName } from '@/components/workbench/monaco'
import { sourceEditorLanguage } from './artifact-edit-model'

export interface ArtifactSourceEditorProps {
  /** The text it starts from; a new value only takes effect when the editor is mounted again */
  initial: string
  type: string
  language?: string
  isDark: boolean
  label: string
  /** Read once when it mounts */
  autoFocus?: boolean
  onChange: (text: string) => void
}

export default function ArtifactSourceEditor({ initial, type, language, isDark, label, autoFocus, onChange }: ArtifactSourceEditorProps) {
  const containerRef = React.useRef<HTMLDivElement>(null)
  const editorRef = React.useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const onChangeRef = React.useRef(onChange)
  onChangeRef.current = onChange

  React.useEffect(() => {
    const element = containerRef.current
    if (!element) return
    const known = monaco.languages.getLanguages().map(l => l.id)
    const model = monaco.editor.createModel(initial, sourceEditorLanguage(type, language, known))
    const editor = monaco.editor.create(element, {
      model,
      theme: monacoThemeName(isDark),
      automaticLayout: true,
      minimap: { enabled: false },
      wordWrap: 'on',
      fontSize: 13,
      scrollBeyondLastLine: false,
      ariaLabel: label,
      tabSize: 2,
    })
    editorRef.current = editor
    const sub = editor.onDidChangeModelContent(() => onChangeRef.current(model.getValue()))
    if (autoFocus) editor.focus()
    return () => {
      sub.dispose()
      editor.dispose()
      model.dispose()
      editorRef.current = null
    }
    // The editor is made once per mount: `initial` is where it starts
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  React.useEffect(() => {
    monaco.editor.setTheme(monacoThemeName(isDark))
  }, [isDark])

  return <div ref={containerRef} className="h-full min-h-[240px] w-full" data-testid="artifact-source-editor" />
}
