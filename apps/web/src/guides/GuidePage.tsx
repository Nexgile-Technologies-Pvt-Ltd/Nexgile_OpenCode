/**
 * `/guides/:guide` (SRC-2, #896): a guide for a customer's administrator, such as the one for SharePoint. It needs no
 * account: a person sends the address to their IT. The texts are the repository's own (guides.ts), in English only, on
 * the layout of the legal pages. An unknown guide is the not-found page.
 */
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import guides from 'virtual:nexgile-guides'
import { LegalContents } from '../legal/LegalContents'
import { LegalMarkdown } from '../legal/LegalMarkdown'
import { inlineText } from '../legal/markdown'
import '../legal/legal.css'
import NotFoundPage from '../shell/NotFoundPage'
import { usePageHeadingFocus } from '../shell/page-heading'
import type { ShellPageProps } from '../shell/routes'
import { shellTitle } from '../shell/titles'
import { isGuide, type Guide } from './guides'

const TITLE_ID = 'guide-title'

export default function GuidePage({ params }: ShellPageProps) {
  const guide = isGuide(params.guide) ? guides[params.guide] : undefined
  if (!guide) return <NotFoundPage />
  return <GuideText key={params.guide} id={params.guide!} guide={guide} />
}

function GuideText({ id, guide }: { id: string; guide: Guide }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useEffect(() => {
    const previous = window.document.title
    window.document.title = shellTitle(guide.title, t('web.shell.productName'))
    // A link to a section: the page was not there when the browser looked for it
    const section = decodeURIComponent(window.location.hash.slice(1))
    if (section) window.document.getElementById(section)?.scrollIntoView()
    return () => {
      window.document.title = previous
    }
  }, [guide, t])
  const sections = guide.blocks.flatMap(block => block.type === 'heading' && block.level === 2 ? [{ id: block.id, label: inlineText(block.content) }] : [])
  return (
    <div className="legal-page">
      <article aria-labelledby={TITLE_ID} data-legal-document={id} data-guide={id}>
        <header className="legal-header">
          <div className="legal-width">
            <h1 id={TITLE_ID} ref={heading} tabIndex={-1} className="outline-none">{guide.title}</h1>
            <p className="legal-meta text-label text-secondary">{t('web.legal.page.englishOnly')}</p>
          </div>
        </header>
        <div className="legal-width legal-body">
          <LegalContents sections={sections} titleId={TITLE_ID} />
          <div className="min-w-0">
            <LegalMarkdown blocks={guide.blocks} labelledBy={TITLE_ID} />
          </div>
        </div>
      </article>
    </div>
  )
}
