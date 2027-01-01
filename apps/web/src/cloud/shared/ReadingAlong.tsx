/** "Victor Viewer reads along since 10:12", under the last message of a shared chat (SHW-4). */
import { useTranslation } from 'react-i18next'
import { Eye } from 'lucide-react'
import type { SharedChatReader } from '@nexgile/platform-client'
import { readingWords } from './panel-model'

export default function ReadingAlong({ reading }: { reading: readonly SharedChatReader[] }) {
  const { t, i18n } = useTranslation()
  return (
    <p role="status" className="flex min-w-0 items-center gap-2 pt-2 text-label-sm text-secondary" data-share-reading={reading.length}>
      <Eye aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{readingWords(reading, i18n.language || 'en', t)}</span>
    </p>
  )
}
