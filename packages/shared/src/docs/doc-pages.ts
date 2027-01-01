/**
 * The address of a page of the docs by its name, without the list of all features and their summaries (`doc-links.ts`): the
 * web app's first load knows one page, and the list is 3 KB there.
 */

import { getNexgileDocsUrl } from '../nexgile-services.ts'

/** Bundled page opened by the Help menu. */
export const DOCS_INDEX_PAGE = 'index'

/** The install guide: supported systems, installing, updates, removing the app and its data (DSK-09). */
export const INSTALLING_PAGE = 'installing'

/** How to report a problem, with Export Logs and the support and security contacts (DSK-09, Help > Get Help). */
export const GET_HELP_PAGE = 'get-help'

/** URL of the docs home page. */
export function getDocsIndexUrl(): string {
  return getDocPageUrl(DOCS_INDEX_PAGE)
}

/** URL of one docs page by its name (`installing`, `get-help`); the desktop app opens the bundled page in-app. */
export function getDocPageUrl(page: string): string {
  return `${getNexgileDocsUrl()}/${page}`
}
