/**
 * `/legal/:document` (OPS-14): the terms of service, acceptable use policy, privacy notice, subprocessors, cookie notice,
 * data processing agreement and notices, without signing in. The texts are `src/legal/*.md`, read and checked by the
 * build (build/legal-documents.ts). Each page says the date of its version, that it is in English only, and, until
 * counsel signs the version off, "Draft, not yet reviewed". The notices page also shows LICENSE, NOTICE and TRADEMARK as
 * the build wrote them, and links the third-party list; the subprocessors page ends with the sign-up of the email list of
 * its changes (SubprocessorListForm). An unknown document is the not-found page.
 */
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import legal from 'virtual:nexgile-legal-documents'
import { isAcceptedDocument, isLegalDocument } from '@nexgile/platform-client'
import { Notice, PageColumn } from '../pages/page-parts'
import NotFoundPage from '../shell/NotFoundPage'
import { usePageHeadingFocus } from '../shell/page-heading'
import type { ShellPageProps } from '../shell/routes'
import { formatLegalDate } from './dates'
import type { LegalPageData, NoticeText } from './documents'
import { LegalLinks } from './LegalLinks'
import { LegalMarkdown } from './LegalMarkdown'
import { SubprocessorListForm } from './SubprocessorListForm'

const TITLE_ID = 'legal-title'

export default function LegalPage({ params }: ShellPageProps) {
  const document = params.document
  const page = isLegalDocument(document) ? legal.pages[document] : undefined
  if (!page) return <NotFoundPage />
  return <LegalDocumentPage key={page.document} page={page} />
}

function LegalDocumentPage({ page }: { page: LegalPageData }) {
  const { t, i18n } = useTranslation()
  const heading = usePageHeadingFocus()
  useEffect(() => {
    const previous = window.document.title
    window.document.title = `${page.title} · ${t('web.shell.productName')}`
    // A link to a section (`/legal/terms#liability`): the page was not there when the browser looked for it
    const id = decodeURIComponent(window.location.hash.slice(1))
    if (id) window.document.getElementById(id)?.scrollIntoView()
    return () => {
      window.document.title = previous
    }
  }, [page, t])
  return (
    <PageColumn wide className="pb-16">
      <article aria-labelledby={TITLE_ID} className="flex flex-col gap-4" data-legal-document={page.document}>
        <header className="flex flex-col gap-2">
          <h1 id={TITLE_ID} ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{page.title}</h1>
          <p className="text-label-sm text-foreground/70">
            {t(isAcceptedDocument(page.document) ? 'web.legal.page.effective' : 'web.legal.page.lastChanged', { date: formatLegalDate(page.version, i18n.language) })}
            {' · '}
            {t('web.legal.page.englishOnly')}
          </p>
          {page.draft && <Notice tone="info">{t('web.legal.page.draft')}</Notice>}
        </header>
        <LegalMarkdown blocks={page.blocks} labelledBy={TITLE_ID} />
        {page.document === 'notices' && <NoticeFiles notices={legal.notices} />}
        {page.document === 'subprocessors' && <SubprocessorListForm />}
      </article>
      <footer className="mt-8 border-t border-border pt-4">
        <LegalLinks current={page.document} />
      </footer>
    </PageColumn>
  )
}

/** LICENSE, NOTICE and TRADEMARK as the build wrote them, each with its file, and the link to the third-party list. */
function NoticeFiles({ notices }: { notices: NoticeText[] }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-4" data-notice-files="">
      {notices.map((notice) => {
        const id = `notice-${notice.file.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase()}`
        return (
          <section key={notice.file} aria-labelledby={id} className="flex flex-col gap-2">
            <h2 id={id} className="mt-4 text-label-lg font-semibold">{notice.file.slice(1)}</h2>
            <pre tabIndex={0} className="max-h-96 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-foreground/[0.03] p-3 font-mono text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
              {notice.text}
            </pre>
            <a href={notice.file} className="text-label-sm text-accent underline underline-offset-4">{t('web.legal.notices.open', { file: notice.file.slice(1) })}</a>
          </section>
        )
      })}
      <section aria-labelledby="notice-third-party" className="flex flex-col gap-2">
        <h2 id="notice-third-party" className="mt-4 text-label-lg font-semibold">THIRD_PARTY_LICENSES.txt</h2>
        <p>{t('web.legal.notices.thirdParty')}</p>
        <a href="/THIRD_PARTY_LICENSES.txt" className="text-label-sm text-accent underline underline-offset-4" data-third-party-list="">
          {t('web.legal.notices.open', { file: 'THIRD_PARTY_LICENSES.txt' })}
        </a>
      </section>
    </div>
  )
}
