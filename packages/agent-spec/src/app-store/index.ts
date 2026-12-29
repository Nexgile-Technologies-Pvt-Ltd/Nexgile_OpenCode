/**
 * What the app store of Studio is made of (docs/agents/app-store.md): the ready projects that come with Nexgile, what a page says about a
 * project before anybody uses it, and what must not stand in a project that others get.
 */
export { askedWords, findProjects } from './find.ts'
export type { Findable, Found } from './find.ts'
export { INDUSTRIES, INDUSTRY_READY_IDS } from './industries.ts'
export type { Industry, IndustryReadyId } from './industries.ts'
export { filesOfReady, isReadyId, OWN_READY_IDS, READY, READY_IDS, searchWords, summariesOfReady, whatToChange } from './ready.ts'
export type { Ready, ReadyId } from './ready.ts'
export type { ToChange } from './what-to-change.ts'
export { STORE_AREAS, summaryOf } from './summary.ts'
export type { StoreArea, StoreSummary, SummaryNeeds } from './summary.ts'
export { MOST_PRIVATE_PLACES, privatePlaces, withoutApprovals } from './private.ts'
export type { KnownPerson, PrivatePlace, PrivateWhat } from './private.ts'
