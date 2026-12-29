/**
 * The language of what people and the agent wrote, for the `lang` of its element: the pages are in English, and a
 * German document in them is read out in German, its spelling checked and its long words broken as German ones.
 */
import type { Editor } from '@tiptap/core'
import { useEffect, useState } from 'react'
import { DETECT_MAX_CHARS, detectLanguage, type TextLanguage } from '@nexgile/spec-model/text-language'

/** The language of `text`, or undefined where it does not say: its element is then in the page's. */
export const langOf = (text: string): TextLanguage | undefined => detectLanguage(text) ?? undefined

const langOfDocument = ({ state: { doc } }: Editor) => langOf(doc.textBetween(0, Math.min(doc.content.size, DETECT_MAX_CHARS), '\n', ' '))

/** How long after a change the language is told again: not for each key. */
export const LANG_AFTER_MS = 1_000

/** The language of the document in `editor`, told again when its text changed. For the element around it. */
export function useDocumentLang(editor: Editor | null): TextLanguage | undefined {
  const [lang, setLang] = useState<TextLanguage>()
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = () => {
      timer = undefined
      if (!editor.isDestroyed) setLang(langOfDocument(editor))
    }
    const onUpdate = () => {
      timer ??= setTimeout(read, LANG_AFTER_MS)
    }
    read()
    editor.on('update', onUpdate)
    return () => {
      clearTimeout(timer)
      editor.off('update', onUpdate)
    }
  }, [editor])
  return lang
}
