/** DPH-7: the words of a feature and its second page (docs/specs/features.md#one-page-for-each-feature), without React. */
import type { FeaturePair, PairReason, PairUse } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import type { T } from '../product-docs/facts'
import type { Refused, RefusedMeanwhile } from './pairs-run'

const REASON_KEYS: Readonly<Record<PairReason['reason'], string>> = {
  building: 'specs.onePage.pairs.reason.building',
  agent: 'specs.onePage.pairs.reason.agent',
  suggestions: 'specs.onePage.pairs.reason.suggestions',
  rule_changes: 'specs.onePage.pairs.reason.ruleChanges',
  tasks: 'specs.onePage.pairs.reason.tasks',
  page_approved: 'specs.onePage.pairs.reason.pageApproved',
  two_designs: 'specs.onePage.pairs.reason.twoDesigns',
  signed: 'specs.onePage.pairs.reason.signed',
  access: 'specs.onePage.pairs.reason.access',
  used: 'specs.onePage.pairs.reason.used',
}

const USE_KEYS: Readonly<Record<PairUse, string>> = {
  release: 'specs.onePage.pairs.use.release',
  publication: 'specs.onePage.pairs.use.publication',
  priorities: 'specs.onePage.pairs.use.priorities',
  goals: 'specs.onePage.pairs.use.goals',
  shared: 'specs.onePage.pairs.use.shared',
  tracker: 'specs.onePage.pairs.use.tracker',
  request: 'specs.onePage.pairs.use.request',
  feedback: 'specs.onePage.pairs.use.feedback',
  move: 'specs.onePage.pairs.use.move',
  contract: 'specs.onePage.pairs.use.contract',
  api: 'specs.onePage.pairs.use.api',
  examples: 'specs.onePage.pairs.use.examples',
  rehearsal: 'specs.onePage.pairs.use.rehearsal',
  retirement: 'specs.onePage.pairs.use.retirement',
  summary: 'specs.onePage.pairs.use.summary',
}

const MEANWHILE_KEYS: Readonly<Record<RefusedMeanwhile, string>> = {
  not_a_pair: 'specs.onePage.pairs.meanwhile.notAPair',
  being_written: 'specs.onePage.pairs.meanwhile.beingWritten',
  taking_back: 'specs.onePage.pairs.meanwhile.takingBack',
  too_late: 'specs.onePage.pairs.meanwhile.tooLate',
  slug_taken: 'specs.onePage.pairs.meanwhile.slugTaken',
}

/** Why two pages cannot be joined now, and what to do about it. */
export function reasonWords(t: T, { reason, count = 1, uses = [] }: PairReason): string {
  return t(REASON_KEYS[reason], { count, formatted: formatNumber(count), things: formatList(uses.map((use) => t(USE_KEYS[use]))) })
}

export const refusedWords = (t: T, why: Refused): string[] => ('reasons' in why ? why.reasons.map((reason) => reasonWords(t, reason)) : [t(MEANWHILE_KEYS[why.meanwhile])])

/** "5 requirements, 2 comments and 1 work item": what goes along. */
export function alongWords(t: T, { requirements, comments, items, tests }: FeaturePair['counts']): string {
  const said = [
    ['specs.onePage.pairs.along.requirements', requirements],
    ['specs.onePage.pairs.along.comments', comments],
    ['specs.onePage.pairs.along.items', items],
    ['specs.onePage.pairs.along.tests', tests],
  ] as const
  const there = said.filter(([, count]) => count > 0)
  return there.length === 0 ? t('specs.onePage.pairs.along.nothing') : formatList(there.map(([key, count]) => t(key, { count, formatted: formatNumber(count) })))
}
