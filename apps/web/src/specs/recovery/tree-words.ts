/**
 * The words of a run along the tree of features (WHL-1). Its work is cut into families of features and not into areas of code, and
 * nobody divides them or puts them together: what the pages of a run said about areas is said about features there. A key that is
 * not here says the same in every run.
 */
import { useTranslation } from 'react-i18next'
import type { RecoveryRun } from '@nexgile/platform-client'

type Translate = (key: string, values?: Record<string, unknown>) => string

export const IN_TREE: Readonly<Record<string, string>> = {
  'specs.recovery.areas.loading': 'specs.recovery.tree.run.loading',
  'specs.recovery.areas.noneShown': 'specs.recovery.tree.run.noneShown',
  'specs.recovery.areas.title': 'specs.recovery.tree.run.title',
  'specs.recovery.areas.titleWithPages': 'specs.recovery.tree.run.titleWithPages',
  'specs.recovery.create.button': 'specs.recovery.tree.run.create',
  'specs.recovery.facts.assumed': 'specs.recovery.tree.run.assumed',
  'specs.recovery.facts.measured': 'specs.recovery.tree.run.measured',
  'specs.recovery.facts.short': 'specs.recovery.tree.run.short',
  'specs.recovery.facts.toReview': 'specs.recovery.tree.run.toReview',
  'specs.recovery.failed.contextFull': 'specs.recovery.failed.pageContextFull',
  'specs.recovery.failed.costLimit': 'specs.recovery.tree.run.costLimit',
  'specs.recovery.leftOut.planFull': 'specs.recovery.tree.run.planFull',
  'specs.recovery.leftOut.planned': 'specs.recovery.tree.run.planned',
  'specs.recovery.map.looking': 'specs.recovery.tree.run.looking',
  'specs.recovery.now.areasOver': 'specs.recovery.tree.run.over',
  'specs.recovery.now.comparing': 'specs.recovery.tree.run.comparing',
  'specs.recovery.now.next': 'specs.recovery.tree.run.next',
  'specs.recovery.now.readsRest': 'specs.recovery.tree.run.readsRest',
  'specs.recovery.now.running': 'specs.recovery.tree.run.running',
  'specs.recovery.now.yours': 'specs.recovery.work.lead.mine',
  'specs.recovery.pages.next': 'specs.recovery.tree.run.nextPage',
  'specs.recovery.pages.planned': 'specs.recovery.tree.run.pagesPlanned',
  'specs.recovery.pages.toReview': 'specs.recovery.tree.run.toReviewWithPages',
  'specs.recovery.pause.budget': 'specs.recovery.tree.run.budget',
  'specs.recovery.progress': 'specs.recovery.tree.run.progress',
  'specs.recovery.progressFailed': 'specs.recovery.tree.run.failed',
  'specs.recovery.progressLabel': 'specs.recovery.tree.run.progressLabel',
  'specs.recovery.runs.areas': 'specs.recovery.tree.run.done',
}

/** The translation function with the words of this run. */
export const runWords = (t: Translate, way: RecoveryRun['way'] | undefined): Translate => (way === 'tree' ? (key, values) => t(IN_TREE[key] ?? key, values) : t)

export function useRunWords(way: RecoveryRun['way'] | undefined): Translate {
  const { t } = useTranslation()
  return runWords(t, way)
}
