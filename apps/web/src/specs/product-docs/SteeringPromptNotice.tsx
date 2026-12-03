/**
 * Above a product or steering document (SPC-08 step 4): "Only the first 16,000 characters reach the agent in a chat"
 * when the document goes into every chat (`always`) or into chats about matching files (`fileMatch`) and its body is
 * longer. The document is read again 500 ms after it changes (its Markdown, as the export writes it).
 */
import { formatNumber } from '../../format'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { serializeSpecDoc } from '@nexgile/spec-editor'
import { STEERING_FILE_MAX_CHARS } from '@nexgile/spec-model/project-docs'
import { Notice } from '../../pages/page-parts'
import { promptSizeOf, type PromptSize } from './prompt-size'

const READ_AFTER_MS = 500

export function SteeringPromptNotice({ editor }: { editor: Editor | null }) {
  const { t, i18n } = useTranslation()
  const [size, setSize] = useState<PromptSize | null>(null)
  useEffect(() => {
    if (!editor) {
      setSize(null)
      return
    }
    let timer: ReturnType<typeof setTimeout> | null = null
    const read = () => {
      timer = null
      if (editor.isDestroyed) return
      try {
        setSize(promptSizeOf(serializeSpecDoc(editor.state.doc)))
      } catch {
        // a document the codec cannot write has no size to report; the status line says what is wrong
        setSize(null)
      }
    }
    const onUpdate = () => {
      if (timer === null) timer = setTimeout(read, READ_AFTER_MS)
    }
    read()
    editor.on('update', onUpdate)
    return () => {
      editor.off('update', onUpdate)
      if (timer !== null) clearTimeout(timer)
    }
  }, [editor])
  if (!size?.cut) return null
  const format = (n: number) => formatNumber(n, { locale: i18n.language || 'en' })
  return (
    <div data-prompt-too-long={size.chars}>
      <Notice tone="info">{t('specs.productDocs.promptTooLong', { max: format(STEERING_FILE_MAX_CHARS), count: format(size.chars) })}</Notice>
    </div>
  )
}
