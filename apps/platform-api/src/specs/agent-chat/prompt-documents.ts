/**
 * Which of a project's documents the prompt of a question names, when it has more than {@link PROMPT_DOCUMENTS_MAX} (QAL). The first
 * ones by the alphabet would be design documents and the features from A to D: no product document, no specs, and features whose
 * parent is missing.
 *
 * BIG-1: a project holds 1,000 features and as many designs. Its list is a short one, {@link PROMPT_DOCUMENTS_SHORT}: each question
 * pays for it, and nobody finds a feature by reading 200 of 1,000. What it needs to know is what the product is made of, how much is
 * below each part, and how to ask for that (`list_spec_documents` with `under`).
 *
 * Each group gets its share in turn, and what one does not need goes to the others:
 *
 * - the project's own documents: product and steering first, then the designs, the last changed first;
 * - the features, from the top of their tree down, so the parent of each one named is named too;
 * - the documents of the specs, the last changed spec first;
 * - skills only where there is room left: they have a list of their own in the prompt.
 *
 * What is left out is counted, and the prompt says so and how to find it. Pure.
 */
import type { AgentChatPromptDocumentsLeft } from '@nexgile/shared/specs/agent-chat-prompt'
import { arrangeFeatures, type ArrangedFeature, type TreeFeatureRow } from '../feature-tree.ts'

/** A project with so many documents or fewer has each of them named (the context document first). */
export const PROMPT_DOCUMENTS_MAX = 200
/** Of a larger one so many are. */
export const PROMPT_DOCUMENTS_SHORT = 60

export interface PromptDocumentRow extends TreeFeatureRow {
  kind: string
  specId: string | null
  /** When something last changed in the spec; null for a document of the project. */
  specUpdatedAt: Date | null
}

const PROJECT_FIRST = ['product', 'steering']
const lastFirst = (a: Date, b: Date) => b.getTime() - a.getTime()
const isOwn = (r: PromptDocumentRow) => r.specId === null && r.kind !== 'feature' && r.kind !== 'skill'

export interface PromptDocumentsChosen<T> {
  /** The rows the prompt names, in the order they came. */
  chosen: T[]
  /** How many of each group it does not. */
  left: AgentChatPromptDocumentsLeft | null
  /** BIG-1: for each feature it names, how many below it, on every level, it does not. */
  more: ReadonlyMap<string, number>
}

export function promptDocumentsChosen<T extends PromptDocumentRow>(rows: readonly T[], contextId: string | null): PromptDocumentsChosen<T> {
  if (rows.length <= PROMPT_DOCUMENTS_MAX) return { chosen: [...rows], left: null, more: new Map() }
  const others = rows.filter((r) => r.id !== contextId)
  const rank = (r: T) => (PROJECT_FIRST.includes(r.kind) ? 0 : 1)
  const features = others.filter((r) => r.kind === 'feature')
  const byId = new Map(features.map((r) => [r.id, r]))
  const tree = arrangeFeatures(rows.filter((r) => r.kind === 'feature'))
  const groups: T[][] = [
    others.filter(isOwn).sort((a, b) => rank(a) - rank(b) || lastFirst(a.updatedAt, b.updatedAt)),
    // the sort is stable: within a level the order of the tree stays
    [...tree].sort((a, b) => a.level - b.level).flatMap((f) => byId.get(f.id) ?? []),
    others.filter((r) => r.specId !== null).sort((a, b) => lastFirst(a.specUpdatedAt ?? a.updatedAt, b.specUpdatedAt ?? b.updatedAt) || (a.specId! < b.specId! ? -1 : a.specId! > b.specId! ? 1 : 0)),
  ]
  const named = new Set<string>()
  let room = PROMPT_DOCUMENTS_SHORT - (rows.length - others.length)
  for (let at = 0; room > 0 && groups.some((g) => at < g.length); at++) {
    for (const group of groups) {
      if (room <= 0 || at >= group.length) continue
      named.add(group[at]!.id)
      room--
    }
  }
  for (const skill of others.filter((r) => r.kind === 'skill' && r.specId === null)) {
    if (room <= 0) break
    named.add(skill.id)
    room--
  }
  const chosen = rows.filter((r) => r.id === contextId || named.has(r.id))
  const missing = others.filter((r) => !named.has(r.id) && r.kind !== 'skill')
  const left = { features: missing.filter((r) => r.kind === 'feature').length, project: missing.filter(isOwn).length, specs: missing.filter((r) => r.specId !== null).length }
  return { chosen, left: left.features + left.project + left.specs > 0 ? left : null, more: notNamedBelow(tree, new Set(chosen.map((r) => r.id))) }
}

/** `tree`: depth first, so what is below a feature comes right after it. */
function notNamedBelow(tree: readonly ArrangedFeature[], named: ReadonlySet<string>): Map<string, number> {
  const more = new Map<string, number>()
  const parents = new Map(tree.map((f) => [f.id, f.treeParentId]))
  for (const f of tree) {
    if (named.has(f.id)) continue
    for (let at = parents.get(f.id) ?? null; at !== null; at = parents.get(at) ?? null) if (named.has(at)) more.set(at, (more.get(at) ?? 0) + 1)
  }
  return more
}
