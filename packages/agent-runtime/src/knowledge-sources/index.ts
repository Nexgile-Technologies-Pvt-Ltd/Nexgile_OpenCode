/** Sources that keep the documents of a knowledge base up to date by themselves (KBS-6). docs/agents/knowledge-bases.md */
export { isPattern, pageAddress } from './addresses.ts'
export { madeBySource, sourceIn } from './finish.ts'
export { SourceKeeper, type SourceKeeperParts } from './keeper.ts'
export { PAGE_GROUPS, type PageGroup } from './settle.ts'
export { DEEPEST, MOST_PAGES, MOST_PATTERNS, MOST_STARTS, USUAL_WEBSITE, type WebsiteSettings } from './settings.ts'
export type { SiteSignIn } from './site.ts'
export { PAGE_WHYS, READING_WHYS, whyOfPage, whyOfReading } from './words.ts'
export { type GivenWebsite, KnowledgeSources, MOST_SOURCES, type Report, type SourcesParts, type SourceView, USUAL_REPEAT } from './sources.ts'
