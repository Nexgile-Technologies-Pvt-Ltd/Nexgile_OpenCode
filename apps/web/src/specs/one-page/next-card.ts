/**
 * DPH-7: what the page of a feature offers next (docs/specs/features.md#one-page-for-each-feature), without React. Its requirements lead to
 * the work items, with a design before them where somebody wants one, and the first item that can be built leads to Cowork.
 *
 * Null: nothing comes next, or it is not for this person. A change of a feature that is built has a page of its own with its own next step.
 */
import type { FeatureDesign, FeatureNext } from '@nexgile/platform-client'

export interface NextRights {
  /** `document.edit` */
  edits: boolean
  /** `workItem.write` */
  makesItems: boolean
  /** With `edits`: they see the whole project, which joining two pages needs. */
  seesAll: boolean
  /** The agent may suggest changes here (`useAgentDrafts`). */
  agentDrafts: boolean
  /** This person had the agent write the design, or bring it up to date, since the page is open. */
  askedDesign?: boolean
}

export type NextCard =
  /** The requirements stand on a page of the same name. `joins`: this person can make one page of the two, as long as nothing of it is built. */
  | { kind: 'pair'; pair: NonNullable<FeatureNext['pair']>; joins: boolean }
  /** Requirements, and no work item yet. `asks`: the agent makes them; else a person writes the first one. `designFirst`: nobody wrote how it works inside. */
  | { kind: 'items'; asks: boolean; designFirst: boolean; hasDesign: boolean }
  | { kind: 'build'; item: FeatureNext['items'][number] }
  /** DGN-3: the agent writes how it works inside, or what it wrote waits there. `beforeItems`: the work items come after that. */
  | { kind: 'design'; state: 'running' | 'suggested'; design: NonNullable<FeatureDesign['design']>; suggestions: number; beforeItems: boolean }

export function nextCard(next: FeatureNext, design: Pick<FeatureDesign, 'state' | 'design' | 'suggestions'> | null, rights: NextRights): NextCard | null {
  if (next.pair) return { kind: 'pair', pair: next.pair, joins: next.isDraft && rights.edits && rights.seesAll }
  const waits = (beforeItems: boolean): NextCard | null =>
    design?.design && (design.state === 'running' || design.state === 'suggested') ? { kind: 'design', state: design.state, design: design.design, suggestions: design.suggestions, beforeItems } : null
  if (next.isDraft && next.requirements > 0 && next.counts.items === 0 && next.work === 'not_built' && rights.makesItems) {
    // what the agent writes of the design now, or what waits in it, comes first
    if (design?.state === 'running' || design?.state === 'suggested') return waits(true)
    return { kind: 'items', asks: rights.agentDrafts, designFirst: rights.edits && rights.agentDrafts && (design?.state === 'none' || design?.state === 'empty'), hasDesign: design?.state === 'up_to_date' || design?.state === 'behind' }
  }
  // whoever pressed "Bring it up to date" reads that the agent began
  if (design?.state === 'running' && rights.askedDesign) return waits(false)
  const item = next.items.find((i) => i.key === next.toBuild)
  return item && rights.makesItems ? { kind: 'build', item } : null
}

/** Closed for what it says: the next item is a new card. */
export const nextCardKey = (documentId: string, card: NextCard | null): string =>
  `feature-next ${documentId} ${card === null ? '' : card.kind === 'build' ? card.item.key : card.kind === 'pair' ? card.pair.specId : card.kind === 'design' ? `design-${card.state}` : card.kind}`
