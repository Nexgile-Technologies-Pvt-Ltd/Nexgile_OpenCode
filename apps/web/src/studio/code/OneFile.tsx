/** One file in a small editor on a page that is about something else, such as the script of a step or the program of a judge: the text, its keys as buttons, and below it what the check says. */
import { forwardRef, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Finding } from '@nexgile/agent-spec/check'
import type { Undecided } from '@nexgile/agent-spec/merge'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { FOCUS, LINK, Reading } from '../changes/parts'
import type { EditorHandle, EditorPlace } from './Editor'
import type { HintsSource } from './editor-hints'
import { EditorTools } from './EditorTools'
import { keepTabMoves, tabMoves } from './tab-moves'

const Editor = lazyPart(() => import('./Editor').then(({ Editor: editor }) => ({ default: editor })))

const NO_PLACES: readonly Undecided[] = []
const START: EditorPlace = { line: 1, column: 1, canUndo: false, canRedo: false }

export interface OneFileProps {
  file: string
  text: string
  isLocked: boolean
  /** What the check found in the text that it read. Null: it has not read this file yet. */
  findings: { text: string; found: readonly Finding[] } | null
  hints: HintsSource
  onText(text: string): void
}

/** The editor comes along only for whoever opens such a page. Until it is there, the page shows the text. */
export const OneFile = forwardRef<EditorHandle, OneFileProps>(function OneFile({ file, text, isLocked, findings, hints, onText }, editor) {
  const { t } = useTranslation()
  const id = useId()
  const box = useRef<HTMLInputElement>(null)
  const own = useRef<EditorHandle | null>(null)
  const [moves, setMoves] = useState(tabMoves)
  const [place, setPlace] = useState(START)
  const hold = useCallback((handle: EditorHandle | null) => {
    own.current = handle
    if (typeof editor === 'function') editor(handle)
    else if (editor) editor.current = handle
  }, [editor])
  // the editor tells what is typed a moment later: whoever reloads or closes the page before that loses no word
  useEffect(() => {
    const keep = () => own.current?.flush()
    for (const end of ['beforeunload', 'pagehide'] as const) window.addEventListener(end, keep)
    return () => { for (const end of ['beforeunload', 'pagehide'] as const) window.removeEventListener(end, keep) }
  }, [])
  return (
    <>
      <Suspense fallback={<><Reading text={t('studio.script.loading')} /><pre dir="ltr" className="min-h-0 flex-1 overflow-auto p-2 font-mono text-[0.75rem] leading-5">{text}</pre></>}>
        <Editor
          ref={hold} path={file} text={text} places={NO_PLACES} readOnly={isLocked} label={t('studio.code.textOf', { file })} describedBy={`${id}-keys`} findings={findings} hints={hints} tabMovesOn={moves} isNarrow
          onText={(_, next) => onText(next)} onLeave={() => box.current?.focus()} onPlace={setPlace}
        />
      </Suspense>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border bg-navigator px-2 py-1 text-label-sm text-secondary">
        <span className="tabular-nums" data-code-place="">{t('studio.code.place', { line: place.line, column: place.column })}</span>
        <EditorTools place={place} mayEdit={!isLocked} onPress={(command) => own.current?.press(command)} isNarrow />
        <label className="flex items-center gap-1.5">
          <input ref={box} type="checkbox" checked={moves} onChange={(event) => { setMoves(event.target.checked); keepTabMoves(event.target.checked) }} className="size-4 accent-[var(--accent-solid)]" data-tab-moves="" />
          {t('studio.code.tabMoves')}
        </label>
        <span id={`${id}-keys`} className="sr-only">{t(isLocked ? 'studio.code.hints.keysToRead' : 'studio.code.hints.keys')} {t('studio.code.escape')}</span>
      </div>
    </>
  )
})

/** What the check says about the file, each with the way to its line. It is not read out while somebody types: the editor says how many there are at F8. */
export function FoundInFile({ findings, onLine }: { findings: readonly Finding[]; onLine(line: number): void }) {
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
