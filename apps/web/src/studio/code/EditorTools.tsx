/** What the keys do in the text, as buttons: a tablet and a phone have no Ctrl, and nobody can rest a finger on a word. */
import { startOf } from '@nexgile/agent-spec/cut'
import { useState } from 'react'
import { CircleHelp, Lightbulb, Redo2, Undo2, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { FOCUS } from '../changes/parts'
import { notNow } from '../not-now'
import type { EditorCommand, EditorLine, EditorPlace } from './Editor'

/** Nobody wants to hear all of a long line. */
const LONGEST = 120
const DID = {
  undo: { words: 'studio.code.undo.did', empty: 'studio.code.undo.didEmpty' },
  redo: { words: 'studio.code.redo.did', empty: 'studio.code.redo.didEmpty' },
} as const

export function EditorTools({ place, mayEdit, onPress, isNarrow = false }: { place: EditorPlace; mayEdit: boolean; onPress(command: EditorCommand): EditorLine | undefined; /** There is no room for words: each button has its picture alone, with its name for whoever rests on it or hears it. */ isNarrow?: boolean }) {
  const { t } = useTranslation()
  /** What Undo or Redo did. Whoever sees the text sees it there, and hears it otherwise. */
  const [said, setSaid] = useState('')
  const press = (name: EditorCommand) => {
    const line = onPress(name)
    if (!line || (name !== 'undo' && name !== 'redo')) return
    const text = startOf(line.text.trim(), LONGEST)
    setSaid(t(DID[name][text === '' ? 'empty' : 'words'], { line: line.number, text }))
  }
  const tool = (name: EditorCommand, Icon: LucideIcon, label: string, { disabled = false, withWords = false } = {}) => (
    <button
      type="button" {...notNow(disabled, () => press(name))} aria-label={withWords ? undefined : label} title={withWords ? undefined : label}
      // The text keeps the focus, and on a phone the letters to type with
      onMouseDown={(event) => event.preventDefault()}
      className={`inline-flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-md px-1.5 font-medium text-foreground hover:bg-fill-hover aria-disabled:opacity-50 ${FOCUS}`} data-code-tool={name}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />{withWords && label}
    </button>
  )
  return (
    <span role="group" aria-label={t('studio.code.tools')} className="-ms-1.5 flex flex-wrap items-center gap-1">
      {mayEdit && tool('undo', Undo2, t('studio.code.undo'), { disabled: !place.canUndo })}
      {mayEdit && tool('redo', Redo2, t('studio.code.redo'), { disabled: !place.canRedo })}
      {mayEdit && tool('fits', Lightbulb, t('studio.code.hints.list'), { withWords: !isNarrow })}
      <span role="status" className="sr-only" data-code-tool-said="">{said}</span>
      {tool('about', CircleHelp, t('studio.code.hints.about'), { withWords: !isNarrow })}
    </span>
  )
}
