/** "The company map knows this word already" (CMP-6), while somebody writes a note or a term about it. It stops nobody: a word can mean something else here. */
import { useTranslation } from 'react-i18next'
import { COMPANY_NOTE_LIMITS } from '@nexgile/platform-client'
import { useAnswer } from '../../cloud/use-answer'
import { useSettled } from '../../settings/components/use-settled'
import { EntryLink } from './OnMap'
import type { NotesClient } from './words'

/** One letter is no word yet. In Japanese and Chinese two signs are one. */
const SHORTEST = 2

export function KnownWord({ client, orgId, orgSlug, word, className = '' }: { client: NotesClient; orgId: string; orgSlug: string; word: string; className?: string }) {
  const { t } = useTranslation()
  const asked = useSettled(word.normalize('NFC').replace(/\s+/gu, ' ').trim(), 300)
  const isAsked = asked.length >= SHORTEST && asked.length <= COMPANY_NOTE_LIMITS.wordChars
  const { value, isOther } = useAnswer(isAsked ? `${orgId} ${asked}` : null, (signal) => client.call('companyMapNotes.known', { params: { orgId }, query: { word: asked } }, { signal }))
  const entry = isAsked && !isOther ? (value?.entry ?? null) : null
  return (
    <div role="status" className={`min-w-0 empty:sr-only ${className}`} data-known-word={entry ? `${entry.kind}/${entry.id}` : undefined}>
      {entry && (
        <p className="rounded-md bg-info-tint px-3 py-2 text-label-sm wrap-anywhere">
          {t(entry.counts ? 'companyMap.onMap.known' : 'companyMap.onMap.knownDraft')} <EntryLink orgSlug={orgSlug} entry={`${entry.kind}/${entry.id}`}>{entry.title}</EntryLink>{entry.text !== null && <>: <q dir="auto">{entry.text}</q></>}
        </p>
      )}
    </div>
  )
}
