/**
 * The links to the legal pages (OPS-14): their labels (`web.legal.links.*`) in the order the pages are listed, for the row
 * of links at the bottom of the sign-in and sign-up pages and of each legal page (`LegalLinks.tsx`), the acceptance
 * screen and the Help menu's "Terms and privacy" item (`web.legal.links.menu`, `shell/help-links.ts`).
 */
import { LEGAL_DOCUMENTS, legalDocumentPath, type LegalDocument } from '@nexgile/platform-client'

/** Each page's link label. Written out, so that the i18n lints see every key. */
export const LEGAL_LINK_LABELS = {
  terms: 'web.legal.links.terms',
  'acceptable-use': 'web.legal.links.acceptableUse',
  privacy: 'web.legal.links.privacy',
  subprocessors: 'web.legal.links.subprocessors',
  cookies: 'web.legal.links.cookies',
  dpa: 'web.legal.links.dpa',
  notices: 'web.legal.links.notices',
} as const satisfies Record<LegalDocument, `web.legal.links.${string}`>

export interface LegalLink {
  document: LegalDocument
  href: string
  labelKey: (typeof LEGAL_LINK_LABELS)[LegalDocument]
}

/** Every legal page, in order. */
export const LEGAL_LINKS: readonly LegalLink[] = LEGAL_DOCUMENTS.map((document) => ({ document, href: legalDocumentPath(document), labelKey: LEGAL_LINK_LABELS[document] }))

/** Where the Help menu's "Terms and privacy" goes. */
export const LEGAL_MENU_HREF = legalDocumentPath('terms')
