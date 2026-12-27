/**
 * Beside the choice of a place: what stands there after an approval, as an example with made-up words, and what becomes of
 * a change that somebody makes there. The two notes on the page are the ones that a published page has.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { MessagesSquare } from 'lucide-react'
import type { PublishTargetInProject } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { serverNow } from '../../server-clock'

/** SharePoint gets a PDF of each document, Confluence a page. */
export const isPdf = (kind: PublishTargetInProject['kind']): boolean => kind === 'sharepoint'

export function PublishedPageExample({ kind, locale }: { kind: PublishTargetInProject['kind']; locale: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [title, note] = isPdf(kind) ? ['specs.publishing.example.pdf', 'specs.publishing.example.pdfs'] : ['specs.publishing.example.page', 'specs.publishing.example.pages']
  return (
    <figure className="published-example" aria-labelledby={id} data-publishing-example={isPdf(kind) ? 'pdf' : 'page'}>
      <figcaption>
        <b id={id}>{t(title)}</b>
        <span>{t('specs.publishing.example.label')}</span>
      </figcaption>
      <div>
        <p>{t('specs.publishing.page.title', { spec: t('specs.publishing.example.spec'), document: t('specs.docFiles.file.phase.requirements') })}</p>
        <p>
          {t('specs.publishing.page.published', { version: 2, date: formatDate(serverNow(), { locale }) })} <u>{t('specs.publishing.page.back')}</u>
        </p>
        <p>{t('specs.publishing.example.firstTitle')}</p>
        <p>{t('specs.publishing.example.first')}</p>
        <p>{t('specs.publishing.example.secondTitle')}</p>
        <p>{t('specs.publishing.example.second')}</p>
      </div>
      <p>{t(note)}</p>
    </figure>
  )
}

export function ChangedThere({ kind }: { kind: PublishTargetInProject['kind'] }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section className="published-changed" aria-labelledby={id} data-publishing-changed="">
      <h3 id={id}>
        <MessagesSquare aria-hidden="true" className="size-4 shrink-0" />
        {t(isPdf(kind) ? 'specs.publishing.changed.pdf' : 'specs.publishing.changed.page')}
      </h3>
      <p>{t(isPdf(kind) ? 'specs.publishing.changed.pdfThen' : 'specs.publishing.changed.pageThen')}</p>
    </section>
  )
}
