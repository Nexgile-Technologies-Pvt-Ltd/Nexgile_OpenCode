/** One page of the web: how it is fetched, and what a person reads there. For the connection `web` (CNX-10) and for a knowledge base that has a website as its source (KBS-6). */
export { type FetchedPage, fetchPage, holdAddress, MOST_PAGE_BYTES, PAGE_REFUSALS, PAGE_WITHIN_MS, type PageAccess, pageAddress, PageFailure, type PageRefusal, textOfPage } from './fetch.ts'
export { dateOf, type PageLink, readWebPage, type WebPage } from './html.ts'
