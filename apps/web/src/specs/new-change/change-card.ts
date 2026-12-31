/**
 * HLP-2: the card of a new change, without React: what the agent proposes, what the person may change on it, and the sentence that says
 * both. The page **New change** and the agent's panel show it.
 */
import type { AgentChatNewChange, AgentChatProposal, ApplyAgentChatProposalBody, SpecStarterTemplate } from '@nexgile/platform-client'
import type { SpecFlow } from '@nexgile/spec-model/flows'
import type { ChangeKind } from '@nexgile/spec-model/new-change'
import type { SpecType } from '@nexgile/spec-model/types'

export type ChangeProposal = Extract<AgentChatProposal, { kind: 'document' }> & { change: AgentChatNewChange }
export type AgreedChange = NonNullable<ApplyAgentChatProposalBody['change']>

export const isChange = (proposal: AgentChatProposal): proposal is ChangeProposal => proposal.kind === 'document' && proposal.change !== undefined

/** The page that the agent would change, a spec's or a feature's; else it would make one. */
export const isThere = ({ change }: ChangeProposal): boolean => change.existing !== null || change.page !== undefined
/** DPH-7: the page of a feature: it says what the feature does, so it has a name and nothing else to choose. */
export const isFeaturePage = (card: ChangeProposal): boolean => card.documentType === 'feature'

/** The kind as people know it; design first is a feature for them. */
export const kindOfCard = ({ specType, flow }: Pick<ChangeProposal, 'specType' | 'flow'>): ChangeKind => (specType === 'bugfix' ? 'bug' : flow === 'quick' ? 'small' : 'feature')

export function typeOfKind(kind: ChangeKind): { type: SpecType; flow: SpecFlow | null } {
  if (kind === 'bug') return { type: 'bugfix', flow: null }
  return { type: 'feature', flow: kind === 'small' ? 'quick' : 'requirements-first' }
}

/** What the person may change on the card. */
export interface CardValues {
  title: string
  kind: ChangeKind
  /** Names from the top; empty: in no folder. */
  folder: readonly string[]
  template: SpecStarterTemplate | null
}

/** DPH-7: a change of a feature stands under that feature, and a feature in the tree of features: neither goes into a folder. */
export const standsUnderFeature = (card: ChangeProposal): boolean => isFeaturePage(card) || card.feature !== undefined

export const valuesOf = (card: ChangeProposal, folder: readonly string[] | null = null): CardValues => ({ title: card.title, kind: kindOfCard(card), folder: standsUnderFeature(card) ? [] : (folder ?? card.folder ?? []), template: card.change.template })

/** Literal, so that the check of the strings sees them. */
const SENTENCE: Record<ChangeKind, { own: string; inFolder: string }> = {
  feature: { own: 'specs.newChange.card.feature', inFolder: 'specs.newChange.card.featureIn' },
  small: { own: 'specs.newChange.card.small', inFolder: 'specs.newChange.card.smallIn' },
  bug: { own: 'specs.newChange.card.bug', inFolder: 'specs.newChange.card.bugIn' },
}

/** What the agent would do, in one sentence, with what the person changed. */
export function cardSentence(card: ChangeProposal, t: (key: string, values?: Record<string, unknown>) => string, { title, kind, folder }: CardValues = valuesOf(card)): string {
  if (card.change.page) return t('specs.newChange.card.featureThere', { name: card.title })
  if (card.change.existing) return t('specs.newChange.card.there', { name: card.title })
  if (isFeaturePage(card)) return t('specs.newChange.card.newFeature', { name: title.trim() || card.title })
  return t(folder.length > 0 ? SENTENCE[kind].inFolder : SENTENCE[kind].own, { name: title.trim() || card.title, folder: folder.join(' / ') })
}

/** What goes with the press; undefined: the card as the agent wrote it. */
export function agreedOf(card: ChangeProposal, values: CardValues): AgreedChange | undefined {
  const before = valuesOf(card)
  const title = values.title.trim()
  const template = values.kind === 'bug' ? null : values.template
  if (title === before.title && values.kind === before.kind && template === before.template && samePath(values.folder, before.folder)) return undefined
  if (isFeaturePage(card)) return { title, specType: 'feature', flow: null, folder: null, template: null }
  const { type, flow } = values.kind === before.kind ? { type: card.specType ?? 'feature', flow: card.flow } : typeOfKind(values.kind)
  return { title, specType: type, flow, folder: values.folder.length > 0 ? [...values.folder] : null, template }
}

export const samePath = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((name, index) => name === b[index])
