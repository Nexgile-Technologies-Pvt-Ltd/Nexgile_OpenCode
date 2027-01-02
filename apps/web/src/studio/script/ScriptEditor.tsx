/**
 * The file of a script beside the canvas (SBX-2): the same editor as in the view of the code, with hints for the input of the step and what
 * the check finds while somebody types. What was typed is one change when the person leaves the text, and one step for undo.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { textOf } from '../code/code-store'
import type { EditorHandle } from '../code/Editor'
import { FoundInFile, OneFile } from '../code/OneFile'
import { useCheck } from '../code/use-check'
import { useHints } from '../code/use-hints'
import type { Editing } from '../edit/use-editing'

/** What the page around the text can ask of it. */
export interface ScriptText {
  /** Puts what was typed into the package. False: it cannot be done, and the page says why. */
  keep(): boolean
  /** The text as it stands there now, also what is not in the package yet. */
  now(): string
  /** Goes to a line and into the text. */
  goTo(line: number): void
}

export interface ScriptEditorProps {
  editing: Editing
  /** `scripts/days-late.py` */
  file: string
  /** What the person knows it by. */
  title: string
  /** Hears whether the text is another one than before, for what is shown beside it. */
  onTyped?(text: string): void
}

/** Use it with the file as its `key`. */
export const ScriptEditor = forwardRef<ScriptText, ScriptEditorProps>(function ScriptEditor({ editing, file, title, onTyped }, ref) {
  const { t } = useTranslation()
  const { files, isLocked } = editing
  const kept = textOf(files, file) ?? ''
  /** What was typed and is not in the package yet, and the text that it was typed into. */
  const [typed, setTyped] = useState<{ from: string; text: string } | null>(null)
  const waiting = useRef(typed)
  const text = typed?.text ?? kept
  const editor = useRef<EditorHandle>(null)
  const said = useRef(onTyped)
  said.current = onTyped

  const page = useRef({ editing, kept, title })
  page.current = { editing, kept, title }
  const hold = useCallback((next: { from: string; text: string } | null) => {
    waiting.current = next
    setTyped(next)
    page.current.editing.store.writing(next !== null)
  }, [])
  const onText = useCallback((next: string) => {
    // What is in the package now, and not what the page has drawn: it can be behind
    const from = waiting.current?.from ?? textOf(page.current.editing.store.files, file) ?? ''
    hold(next === from ? null : { from, text: next })
    said.current?.(next)
  }, [file, hold])
  const keep = useCallback((): boolean => {
    editor.current?.flush()
    const mine = waiting.current
    if (mine === null) return true
    const { editing: { write }, title: name } = page.current
    if (!write(file, mine.from, mine.text, t('studio.script.did', { title: name }))) return false
    hold(null)
    return true
  }, [file, hold, t])
  useImperativeHandle(ref, () => ({
    keep,
    now: () => {
      editor.current?.flush()
      return waiting.current?.text ?? page.current.kept
    },
    goTo(line) {
      editor.current?.goTo(line)
      editor.current?.focus()
    },
  }), [keep])
  // Another step was opened, or another view
  useLayoutEffect(() => () => {
    keep()
    page.current.editing.store.writing(false)
  }, [keep])
  // The tab may be gone a moment after it is out of sight
  useEffect(() => {
    const save = () => {
      if (waiting.current === null) return
      keep()
      page.current.editing.store.keepNow()
    }
    window.addEventListener('beforeunload', save)
    window.addEventListener('pagehide', save)
    document.addEventListener('visibilitychange', save)
    return () => {
      window.removeEventListener('beforeunload', save)
      window.removeEventListener('pagehide', save)
      document.removeEventListener('visibilitychange', save)
    }
  }, [keep])

  const now = useMemo(() => (typed === null ? files : new Map(files).set(file, new TextEncoder().encode(typed.text))), [files, file, typed])
  const { checked } = useCheck(now, editing.findings)
  const findings = useMemo(() => ({ text: textOf(checked.files, file) ?? '', found: checked.findings.filter((one) => one.file === file) }), [checked, file])
  const hints = useHints(files, file, editing.groupsOn, editing.systems)
  const goTo = (line: number) => {
    editor.current?.goTo(line)
    editor.current?.focus()
  }

  return (
    <div className="flex min-w-0 flex-col gap-2" data-script-text={typed === null ? 'kept' : 'typed'}>
      <div
        className="flex h-72 min-w-0 flex-col overflow-hidden rounded-md border border-[color:var(--border-control)] focus-within:outline-2 focus-within:-outline-offset-1 focus-within:outline-focus min-[50rem]:h-80"
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) keep() }}
      >
        <OneFile ref={editor} file={file} text={text} isLocked={isLocked} findings={findings} hints={hints} onText={onText} />
      </div>
      <FoundInFile findings={findings.found} onLine={goTo} />
    </div>
  )
})
