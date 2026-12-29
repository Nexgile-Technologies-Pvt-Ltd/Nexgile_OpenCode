/** The document systems from which a knowledge base can read, by their names (KBS-8, #2001). What the page says about a source is in `document-systems.ts`. Pure. */
import type { Language } from '../i18n/index.ts'

/**
 * As `packages/agent-runtime/src/knowledge-sources/document-system.ts` has them, with two letters for a square and what a document is there.
 * `scripts/__tests__/sources-page.test.ts` holds both against each other.
 */
export const SYSTEMS = {
  sharepoint: { title: 'SharePoint', short: 'SharePoint', letters: 'SP', isOfPages: false, hasRights: true, repeats: '0 * * * *' },
  google_drive: { title: 'Google Drive', short: 'Drive', letters: 'GD', isOfPages: false, hasRights: true, repeats: '0 * * * *' },
  confluence: { title: 'Confluence', short: 'Confluence', letters: 'CF', isOfPages: true, hasRights: true, repeats: '0 2 * * *' },
  confluence_data_center: { title: 'Confluence Data Center', short: 'Confluence', letters: 'CF', isOfPages: true, hasRights: true, repeats: '0 2 * * *' },
  notion: { title: 'Notion', short: 'Notion', letters: 'NO', isOfPages: true, hasRights: false, repeats: '0 2 * * *' },
} as const
export type SystemName = keyof typeof SYSTEMS
const isSystemName = (name: string): name is SystemName => Object.hasOwn(SYSTEMS, name)
/** One that this page does not know yet has the name that the Runtime gives it. */
export const systemCalled = (name: string): { title: string; short: string; letters: string; isOfPages: boolean; hasRights: boolean; repeats: string } =>
  isSystemName(name) ? SYSTEMS[name] : { title: name, short: name, letters: name.slice(0, 2).toUpperCase(), isOfPages: false, hasRights: true, repeats: '0 2 * * *' }

/** `SharePoint, Google Drive or Confluence` */
export const oneOf = (language: Language, names: readonly string[]): string => new Intl.ListFormat(language === 'en' ? 'en-GB' : 'de-DE', { type: 'disjunction' }).format(names)

/** The system from which a document comes: its name begins with it, such as `google_drive:1a2B`. Null: from none. */
export function systemOfDocument(name: string): SystemName | null {
  const [before = ''] = name.split(':', 1)
  return before !== name && isSystemName(before) ? before : null
}
