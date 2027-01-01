/** BIG-1: what the pages of a large project read, for the test and the script that measure them. */
import type { ROUTES } from '@nexgile/platform-client'

/**
 * What the pages of a project ask for when they open, each with the milliseconds that 95 of 100 answers stay under: about four
 * times what they take on a machine of a developer. There every one of them is there in under a second.
 */
export const LARGE_PRODUCT_PAGES = {
  features: { 'specs.features.tree': 400 },
  'a feature': { 'specs.document.get': 400, 'specs.features.connected': 400, 'specs.sources.list': 400, 'specs.featureRules.list': 400, 'specs.comments.listThreads': 400 },
  requirements: { 'specs.contents.get': 400, 'specs.contents.tree': 1_000 },
  design: { 'specs.designMap.get': 1_000, 'specs.designDocs.list': 400, 'specs.featureDesigns.list': 500 },
  home: { 'specs.projects.home': 2_000, 'specs.projects.waits': 700, 'specs.projects.menuCounts': 400 },
  // 48,000 criteria on the pages of the features, where each has one page (`specs.full_depth`)
  'what the tests of the home count': { 'specs.projects.stage': 1_300 },
  // 62,000 rules: every criterion is one
  rules: { 'specs.ruleChecks.areas': 3_500 },
  // the state of each of them, for five numbers
  reasons: { 'specs.ruleReasons.get': 400 },
  'what can go': { 'specs.room.mayGo': 400 },
} satisfies Record<string, Partial<Record<keyof typeof ROUTES, number>>>
export const LARGE_PRODUCT_SEARCH_MS = 800
/** Words of many features, of one, with a mistake in them, and of none. */
export const LARGE_PRODUCT_SEARCHES = ['returns', 'answer seconds', 'entries in pages', 'keep each entry for 90 days', 'BR-731', 'retrun', 'nowhere to be found']

/** The address of a route for a feature of the project, and of the list of its tests. */
export const largeProductPath = (path: string, orgId: string, projectId: string, featureId: string): string => path.replace(':orgId', orgId).replace(':projectId', projectId).replace(':documentId', featureId).replace(':stage', 'tests')
