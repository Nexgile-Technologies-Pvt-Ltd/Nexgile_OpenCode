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
      <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-label-sm">
        {LEGAL_LINKS.map((link) => (
          <li key={link.document}>
            <a
              href={link.href}
              aria-current={link.document === current ? 'page' : undefined}
              className={`underline-offset-4 hover:underline ${link.document === current ? 'font-medium text-foreground' : 'text-foreground/70'}`}
            >
              {t(link.labelKey)}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
