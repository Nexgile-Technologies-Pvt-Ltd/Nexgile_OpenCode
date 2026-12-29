/**
 * The file of a script beside the canvas (SBX-2): the same editor as in the view of the code, with hints for the input of the step and what
 * the check finds while somebody types. What was typed is one change when the person leaves the text, and one step for undo.
 *
 * The editor comes along only for whoever opens a script. Until it is there, the page shows the text.
 */
import { forwardRef, lazy, Suspense, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Finding } from '@nexgile/agent-spec/check'
import type { Undecided } from '@nexgile/agent-spec/merge'
import { FOCUS, LINK, Reading } from '../changes/parts'
import { textOf } from '../code/code-store'
import type { EditorCommand, EditorHandle, EditorPlace } from '../code/Editor'
import { EditorTools } from '../code/EditorTools'
import { keepTabMoves, tabMoves } from '../code/tab-moves'
import { useCheck } from '../code/use-check'
import { useHints } from '../code/use-hints'
import type { Editing } from '../edit/use-editing'

const Editor = lazy(() => import('../code/Editor').then(({ Editor: editor }) => ({ default: editor })))

/** What the page around the text can ask of it. */
export interface ScriptText {
  /** Puts what was typed into the package. False: it cannot be done, and the page says why. */
  keep(): boolean
  /** The text as it stands there now, also what is not in the package yet. */
  now(): string
  /** Goes to a line and into the text. */
  goTo(line: number): void
}

const NO_PLACES: readonly Undecided[] = []
const START: EditorPlace = { line: 1, column: 1, canUndo: false, canRedo: false }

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
  const id = useId()
  const { files, isLocked } = editing
  const kept = textOf(files, file) ?? ''
  /** What was typed and is not in the package yet, and the text that it was typed into. */
  const [typed, setTyped] = useState<{ from: string; text: string } | null>(null)
  const waiting = useRef(typed)
  const text = typed?.text ?? kept
  const editor = useRef<EditorHandle>(null)
  const box = useRef<HTMLInputElement>(null)
  const [moves, setMoves] = useState(tabMoves)
  const [place, setPlace] = useState(START)
  const said = useRef(onTyped)
  said.current = onTyped

  const page = useRef({ editing, kept, title })
  page.current = { editing, kept, title }
  const hold = useCallback((next: { from: string; text: string } | null) => {
    waiting.current = next
    setTyped(next)
    page.current.editing.store.writing(next !== null)
  }, [])
  const onText = useCallback((_: string, next: string) => {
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
        className="flex h-72 min-w-0 flex-col overflow-hidden rounded-md border border-[color:var(--border-control)] focus-within:border-accent min-[50rem]:h-80"
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) keep() }}
      >
        <Suspense fallback={<><Reading text={t('studio.script.loading')} /><pre dir="ltr" className="min-h-0 flex-1 overflow-auto p-2 font-mono text-[0.75rem] leading-5">{text}</pre></>}>
          <Editor
            ref={editor} path={file} text={text} places={NO_PLACES} readOnly={isLocked} label={t('studio.code.textOf', { file })} describedBy={`${id}-keys`} findings={findings} hints={hints} tabMovesOn={moves} isNarrow
            onText={onText} onLeave={() => box.current?.focus()} onPlace={setPlace}
          />
        </Suspense>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border bg-navigator px-2 py-1 text-label-sm text-secondary">
          <span className="tabular-nums" data-code-place="">{t('studio.code.place', { line: place.line, column: place.column })}</span>
          <EditorTools place={place} mayEdit={!isLocked} onPress={(command: EditorCommand) => editor.current?.press(command)} isNarrow />
          <label className="flex items-center gap-1.5">
            <input ref={box} type="checkbox" checked={moves} onChange={(event) => { setMoves(event.target.checked); keepTabMoves(event.target.checked) }} className="size-4 accent-[var(--accent-solid)]" data-tab-moves="" />
            {t('studio.code.tabMoves')}
          </label>
          <span id={`${id}-keys`} className="sr-only">{t(isLocked ? 'studio.code.hints.keysToRead' : 'studio.code.hints.keys')} {t('studio.code.escape')}</span>
        </div>
      </div>
      <Found findings={findings.found} onLine={goTo} />
    </div>
  )
})

/** What the check says about the file, each with the way to its line. It is not read out while somebody types: the editor says how many there are at F8. */
function Found({ findings, onLine }: { findings: readonly Finding[]; onLine(line: number): void }) {
  const { t } = useTranslation()
  const id = useId()
  if (findings.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-label-sm" data-script-findings={findings.length}>
      <p id={id} className="font-medium">{t('studio.script.found', { count: findings.length })}</p>
      <ul role="list" aria-labelledby={id} className="flex min-w-0 flex-col gap-1.5">
        {findings.map(({ code, message, fix, line, severity }, index) => (
          <li key={index} className="min-w-0 wrap-anywhere" data-finding={code}>
            <span className={severity === 'error' ? 'text-destructive' : ''}>{message}</span>{fix && <span className="text-secondary"> {fix}</span>}
            {line !== undefined && <> <button type="button" onClick={() => onLine(line)} className={`${LINK} ${FOCUS}`} data-to-line={line}>{t('studio.try.code.toLine', { line })}</button></>}
          </li>
        ))}
      </ul>
    </div>
  )
}
