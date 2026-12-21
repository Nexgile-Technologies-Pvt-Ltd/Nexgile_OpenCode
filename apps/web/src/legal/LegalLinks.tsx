/**
 * A row of links to the legal pages (OPS-14): at the bottom of the sign-in and sign-up pages (`AuthFooter`) and of each
 * legal page, where the page shown is marked `aria-current`. Plain links: the pages need no session.
 */
import { useTranslation } from 'react-i18next'
import type { LegalDocument } from '@nexgile/platform-client'
import { LEGAL_LINKS } from './links'

export function LegalLinks({ current, className = '' }: { current?: LegalDocument; className?: string }) {
  const { t } = useTranslation()
  return (
    <nav aria-label={t('web.legal.links.label')} className={className} data-legal-links="">
      <ul className="flex flex-wrap justify-center gap-x-2 gap-y-1 text-label-sm">
        {LEGAL_LINKS.map((link) => (
          <li key={link.document}>
            <a
              href={link.href}
              aria-current={link.document === current ? 'page' : undefined}
              className={`inline-flex min-h-8 items-center rounded-md px-2 text-center font-medium focus-visible:outline-offset-2 ${link.document === current ? 'bg-accent-tint text-accent' : 'text-tertiary hover:bg-foreground/5 hover:text-accent'}`}
            >
              {t(link.labelKey)}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
