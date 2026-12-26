/** The written procedures of a chat with the assistant: the ones that wait for the next message, and the ones that a message took. */
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { CircleAlert, FileText, X } from 'lucide-react'
import type { StudioChatDocument, StudioDocumentReading } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { nameProps } from '../../shell/display'
import { ProgressBar } from '../../specs/rule-checks/ProgressBar'
import { FOCUS, Reading } from '../changes/parts'
import type { Attached } from './attached'

/** How long a document is, and what of it nobody can read. */
export function documentWords(t: TFunction, { pages, scanned, chars }: Pick<StudioChatDocument, 'pages' | 'scanned' | 'chars'>): string {
  const long = pages === null ? t('studio.assistant.documents.chars', { count: chars, number: formatNumber(chars) }) : t('studio.assistant.documents.pages', { count: pages, number: formatNumber(pages) })
  return scanned > 0 ? `${long}. ${t('studio.assistant.documents.scanned', { count: scanned, number: formatNumber(scanned) })}` : long
}

export function AttachedDocuments({ documents, isLocked, onRemove }: { documents: readonly Attached[]; isLocked: boolean; onRemove(key: string): void }) {
  const { t } = useTranslation()
  if (documents.length === 0) return null
  return (
    <ul role="list" aria-label={t('studio.assistant.documents.list')} className="flex max-h-56 min-w-0 flex-col gap-1.5 overflow-y-auto" data-assistant-documents={documents.length}>
      {documents.map(({ key, name, state, document, problem }) => {
        const Icon = state === 'failed' ? CircleAlert : FileText
        return (
          <li key={key} className={`flex min-w-0 items-start gap-2 rounded-md border bg-raised px-2 py-1.5 text-label-sm ${state === 'failed' ? 'border-destructive/40' : 'border-border'}`} data-assistant-document={state}>
            <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${state === 'failed' ? 'text-destructive' : 'text-secondary'}`} />
            <div className="min-w-0 flex-1">
              {name !== '' && <p className="font-medium wrap-anywhere"><bdi>{name}</bdi></p>}
              {problem
                ? <p role="alert" className="text-destructive">{t(problem.key, problem.values)}</p>
                : document ? <p role="status" className="text-secondary">{documentWords(t, document)}</p>
                : <Reading text={t('studio.assistant.documents.reading')} />}
            </div>
            <button type="button" disabled={isLocked} onClick={() => onRemove(key)} aria-label={name === '' ? t('studio.assistant.documents.removeNotice') : t('studio.assistant.documents.remove', { name: nameProps(name).children })} className={`-me-1 inline-flex size-6 shrink-0 items-center justify-center rounded-md hover:bg-fill-hover disabled:opacity-50 ${FOCUS}`} data-document-remove="">
              <X aria-hidden="true" className="size-4" />
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** The documents of a message that was sent. */
export function GivenDocuments({ documents }: { documents: readonly StudioChatDocument[] }) {
  const { t } = useTranslation()
  if (documents.length === 0) return null
  return (
    <ul role="list" aria-label={t('studio.assistant.documents.given')} className="flex min-w-0 flex-col gap-1" data-given-documents={documents.length}>
      {documents.map((document) => (
        <li key={document.id} className="flex min-w-0 items-start gap-1.5 text-label-sm">
          <FileText aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-secondary" />
          <span className="min-w-0 wrap-anywhere"><bdi className="font-medium">{document.name}</bdi> <span className="text-secondary">{documentWords(t, document)}</span></span>
        </li>
      ))}
    </ul>
  )
}

/** How far the documents are read, or what was found in them. */
export function ReadingLine({ reading: { done, of, rules }, isWriting }: { reading: StudioDocumentReading; isWriting: boolean }) {
  const { t } = useTranslation()
  const count = { done: formatNumber(done), of: formatNumber(of) }
  if (rules !== null) return <p className="text-label-sm text-secondary" data-reading="done">{rules === 0 ? t('studio.assistant.documents.foundNone') : t('studio.assistant.documents.found', { count: rules, number: formatNumber(rules) })}</p>
  if (!isWriting) return <p className="text-label-sm text-secondary" data-reading="stopped">{t('studio.assistant.documents.stopped', count)}</p>
  return (
    <div className="flex min-w-0 flex-col gap-1" data-reading="now">
      <p className="text-label-sm">{t('studio.assistant.documents.progress', count)}</p>
      <div className="max-w-80"><ProgressBar label={t('studio.assistant.documents.live')} text={t('studio.assistant.documents.progress', count)} done={done} of={Math.max(1, of)} /></div>
    </div>
  )
}
