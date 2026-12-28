/** What the keys do in the text, as buttons: a tablet and a phone have no Ctrl, and nobody can rest a finger on a word. */
import { CircleHelp, Lightbulb, Redo2, Undo2, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { FOCUS } from '../changes/parts'
import { notNow } from '../not-now'
import type { EditorCommand, EditorPlace } from './Editor'

export function EditorTools({ place, mayEdit, onPress, isNarrow = false }: { place: EditorPlace; mayEdit: boolean; onPress(command: EditorCommand): void; /** There is no room for words: each button has its picture alone, with its name for whoever rests on it or hears it. */ isNarrow?: boolean }) {
  const { t } = useTranslation()
  const tool = (name: EditorCommand, Icon: LucideIcon, label: string, { disabled = false, withWords = false } = {}) => (
    <button
      type="button" {...notNow(disabled, () => onPress(name))} aria-label={withWords ? undefined : label} title={withWords ? undefined : label}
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
      {tool('about', CircleHelp, t('studio.code.hints.about'), { withWords: !isNarrow })}
    </span>
  )
}
