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
import NotFoundPage from '../shell/NotFoundPage'
import { usePageHeadingFocus } from '../shell/page-heading'
import type { ShellPageProps } from '../shell/routes'
import { formatLegalDate } from './dates'
import type { LegalPageData, NoticeText } from './documents'
import { LegalLinks } from './LegalLinks'
import { LegalMarkdown } from './LegalMarkdown'
import { SubprocessorListForm } from './SubprocessorListForm'
import { LegalContents } from './LegalContents'
import { LegalIllustration } from './LegalIllustration'
import { inlineText } from './markdown'
import './legal.css'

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
  const date = t(isAcceptedDocument(page.document) ? 'web.legal.page.effective' : 'web.legal.page.lastChanged', { date: formatLegalDate(page.version, i18n.language) })
  const sections = page.blocks.flatMap(block => block.type === 'heading' && block.level === 2
    ? [{ id: block.id, label: inlineText(block.content) }]
    : [])
  if (page.document === 'notices') {
    sections.push(...legal.notices.map(noticeSection), THIRD_PARTY)
  } else if (page.document === 'subprocessors') {
    sections.push({ id: 'subprocessor-updates', label: t('web.legal.subprocessorList.title') })
  }
  return (
    <div className="legal-page">
      <article aria-labelledby={TITLE_ID} data-legal-document={page.document}>
        <header className="legal-header">
          <div className="legal-width">
            <h1 id={TITLE_ID} ref={heading} tabIndex={-1} className="outline-none">{page.title}</h1>
            <div className="legal-meta flex flex-wrap items-center text-label text-secondary">
              <time dateTime={page.version} className="flex items-center gap-2">
                <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                  <rect x="2.5" y="4" width="15" height="13.5" rx="2" />
                  <path d="M6 2v4m8-4v4M3 9h14" />
                </svg>
                {date}
              </time>
              <span className="flex items-center gap-2">
                <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4">
                  <circle cx="10" cy="10" r="8" />
                  <ellipse cx="10" cy="10" rx="3.5" ry="8" />
                  <path d="M2 10h16" />
                </svg>
                {t('web.legal.page.englishOnly')}
              </span>
            </div>
            <LegalIllustration document={page.document} />
          </div>
        </header>
        <div className="legal-width legal-body">
          <LegalContents sections={sections} titleId={TITLE_ID} />
          <div className="min-w-0">
            {page.draft && (
              <div role="status" className="legal-draft flex items-start gap-3 rounded-lg border p-4 text-label">
                <svg aria-hidden="true" className="shrink-0" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                  <circle cx="10" cy="10" r="8" />
                  <path d="M10 9v5m0-8v.3" />
                </svg>
                <p>{t('web.legal.page.draft')}</p>
              </div>
            )}
            <LegalMarkdown blocks={page.blocks} labelledBy={TITLE_ID} />
            {page.document === 'notices' && <NoticeFiles notices={legal.notices} />}
            {page.document === 'subprocessors' && <SubprocessorListForm />}
          </div>
        </div>
      </article>
      <footer className="legal-width border-t border-border py-8">
        <LegalLinks current={page.document} />
      </footer>
    </div>
  )
}

const THIRD_PARTY = { id: 'notice-third-party', label: 'THIRD_PARTY_LICENSES.txt' }

function noticeSection(notice: NoticeText) {
  return {
    id: `notice-${notice.file.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase()}`,
    label: notice.file.slice(1),
  }
}

/** LICENSE, NOTICE and TRADEMARK as the build wrote them, each with its file, and the link to the third-party list. */
function NoticeFiles({ notices }: { notices: NoticeText[] }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-4" data-notice-files="">
      {notices.map((notice) => {
        const { id, label } = noticeSection(notice)
        return (
          <section key={notice.file} aria-labelledby={id} className="flex flex-col gap-2">
            <h2 id={id} className="mt-4 text-label-lg font-semibold">{label}</h2>
            <pre tabIndex={0} className="max-h-96 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-foreground/[0.03] p-3 font-mono text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
              {notice.text}
            </pre>
            <a href={notice.file} className="text-label-sm text-accent underline underline-offset-4">{t('web.legal.notices.open', { file: notice.file.slice(1) })}</a>
          </section>
        )
      })}
      <section aria-labelledby={THIRD_PARTY.id} className="flex flex-col gap-2">
        <h2 id={THIRD_PARTY.id} className="mt-4 text-label-lg font-semibold">{THIRD_PARTY.label}</h2>
        <p>{t('web.legal.notices.thirdParty')}</p>
        <a href="/THIRD_PARTY_LICENSES.txt" className="text-label-sm text-accent underline underline-offset-4" data-third-party-list="">
          {t('web.legal.notices.open', { file: 'THIRD_PARTY_LICENSES.txt' })}
        </a>
      </section>
    </div>
  )
}
