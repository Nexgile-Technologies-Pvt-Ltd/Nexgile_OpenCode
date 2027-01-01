/**
 * MAP-4 in the web app, the pure parts: what is said of the design of a feature ("how it works inside") and what a person can do about
 * it, which features are chosen at first when the agent shall write several, and the words for what became of the request.
 */
import { FEATURE_DESIGN_LIMITS, type FeatureDesign, type SpecNotInDesign, type WrittenFeatureDesign } from '@nexgile/platform-client'
import { agentProblem, jobProblem, type AgentProblem } from '../agent/model'
import { detailString } from '../../shell/errors'
import { updateReasonKey } from '../features/model'

export interface Line {
  key: string
  values?: Record<string, string | number>
}

/** A value that a rule of the feature has no more and the design still says: then it is not up to date, whatever its age. */
export const saysOldValue = ({ state, oldValue }: Pick<FeatureDesign, 'state' | 'oldValue'>): NonNullable<FeatureDesign['oldValue']> | null => (state === 'up_to_date' && oldValue ? oldValue : null)

/** The state of a design in one short line, for a list of features. */
export function stateLine(design: Pick<FeatureDesign, 'state' | 'behindCount' | 'suggestions' | 'finishedSpecs' | 'oldValue'>): Line {
  const old = saysOldValue(design)
  if (old) return old.now === null ? { key: 'specs.featureDesigns.state.oldValueGone', values: { rule: old.rule, was: old.was } } : { key: 'specs.featureDesigns.state.oldValue', values: { rule: old.rule, was: old.was, now: old.now } }
  switch (design.state) {
    case 'none':
      return design.finishedSpecs > 0 ? { key: 'specs.featureDesigns.state.noneWithSpecs', values: { count: design.finishedSpecs } } : { key: 'specs.featureDesigns.state.none' }
    case 'empty':
      return { key: 'specs.featureDesigns.state.empty' }
    case 'running':
      return { key: 'specs.featureDesigns.state.running' }
    case 'behind':
      return design.behindCount === 0 ? { key: 'specs.featureDesigns.state.behindPage' } : { key: 'specs.featureDesigns.state.behind', values: { count: design.behindCount } }
    case 'suggested':
      return { key: 'specs.featureDesigns.state.suggested', values: { count: design.suggestions } }
    case 'up_to_date':
      return { key: 'specs.featureDesigns.state.upToDate' }
  }
}

/** Older than which finished spec: the newest by name, the others by their number. While nothing is built, older than the page of the feature. */
export function behindLine(design: Pick<FeatureDesign, 'behind' | 'behindCount' | 'pageChangedAt'>, formatDate: (iso: string) => string): Line | null {
  const [newest] = design.behind
  if (!newest) return design.pageChangedAt ? { key: 'specs.featureDesigns.olderThanPage', values: { date: formatDate(design.pageChangedAt) } } : null
  const values = { title: newest.title, date: formatDate(newest.finishedAt) }
  return design.behindCount > 1 ? { key: 'specs.featureDesigns.olderThanMore', values: { ...values, count: design.behindCount - 1 } } : { key: 'specs.featureDesigns.olderThan', values }
}

/** Why the newest of them is not in the design although a finish updates it; null when nobody tried (it was finished before). */
export function notUpdatedKey(behind: readonly SpecNotInDesign[]): string | null {
  const update = behind.find((spec) => spec.update.state === 'not_updated')?.update
  return update ? updateReasonKey(update.reason) : null
}

/** Whether there is something for the agent to write. */
export const canWrite = (design: Pick<FeatureDesign, 'state'>): boolean => design.state === 'none' || design.state === 'empty' || design.state === 'behind'

/** Chosen at first: what is behind, and what has finished specs but no text. As many as one request takes. */
export function chosenAtFirst(designs: readonly FeatureDesign[]): string[] {
  const wanted = designs.filter((d) => d.state === 'behind' || (canWrite(d) && d.finishedSpecs > 0))
  return wanted.slice(0, FEATURE_DESIGN_LIMITS.chosen).map((d) => d.featureId)
}

/** What became of the designs that were asked for: how many the agent works on, and for the others the reason with the features. */
export interface WrittenSum {
  started: number
  not: Array<{ reason: string; key: string; titles: string[] }>
}
export function writtenSum(items: readonly WrittenFeatureDesign[], titleOf: (featureId: string) => string): WrittenSum {
  const not = new Map<string, WrittenSum['not'][number]>()
  let started = 0
  for (const { featureId, jobId, reason } of items) {
    if (jobId !== null) started++
    else {
      const why = reason ?? 'up_to_date'
      const row = not.get(why) ?? { reason: why, key: refusalKey(why), titles: [] }
      row.titles.push(titleOf(featureId))
      not.set(why, row)
    }
  }
  return { started, not: [...not.values()] }
}

const REFUSALS: Readonly<Record<string, string>> = {
  up_to_date: 'specs.featureDesigns.refused.upToDate',
  nothing_to_write_from: 'specs.featureDesigns.refused.nothingToWriteFrom',
  no_requirements: 'specs.featureDesigns.refused.nothingToWriteFromPage',
}
const refusalKey = (reason: string): string => REFUSALS[reason] ?? jobProblem({ code: reason, reason: null }).key

/** Why the agent did not start at all. */
export function writeProblem(error: unknown): AgentProblem {
  const reason = detailString(error, 'reason')
  return reason && Object.hasOwn(REFUSALS, reason) ? { key: REFUSALS[reason]! } : agentProblem(error)
}
