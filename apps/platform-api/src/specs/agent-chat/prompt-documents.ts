/**
 * Which of a project's documents the prompt of a question names, when it has more than fit (QAL). A project has up to 1,000
 * documents and the prompt names {@link PROMPT_DOCUMENTS_MAX}. The first ones by the alphabet would be design documents and
 * the features from A to D: no product document, no specs, and features whose parent is missing.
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
import { arrangeFeatures, type TreeFeatureRow } from '../feature-tree.ts'

/** Documents the prompt names at most (the context document first). */
export const PROMPT_DOCUMENTS_MAX = 200

export interface PromptDocumentRow extends TreeFeatureRow {
  kind: string
  specId: string | null
  /** When something last changed in the spec; null for a document of the project. */
  specUpdatedAt: Date | null
}

const PROJECT_FIRST = ['product', 'steering']
const lastFirst = (a: Date, b: Date) => b.getTime() - a.getTime()
const isOwn = (r: PromptDocumentRow) => r.specId === null && r.kind !== 'feature' && r.kind !== 'skill'

/** The rows the prompt names, in the order they came, and how many of each group it does not. */
export function promptDocumentsChosen<T extends PromptDocumentRow>(rows: readonly T[], contextId: string | null, max: number = PROMPT_DOCUMENTS_MAX): { chosen: T[]; left: AgentChatPromptDocumentsLeft | null } {
  if (rows.length <= max) return { chosen: [...rows], left: null }
  const others = rows.filter((r) => r.id !== contextId)
  const rank = (r: T) => (PROJECT_FIRST.includes(r.kind) ? 0 : 1)
  const features = others.filter((r) => r.kind === 'feature')
  const byId = new Map(features.map((r) => [r.id, r]))
  const groups: T[][] = [
    others.filter(isOwn).sort((a, b) => rank(a) - rank(b) || lastFirst(a.updatedAt, b.updatedAt)),
    // the sort is stable: within a level the order of the tree stays
    arrangeFeatures(features).sort((a, b) => a.level - b.level).map((f) => byId.get(f.id)!),
    others.filter((r) => r.specId !== null).sort((a, b) => lastFirst(a.specUpdatedAt ?? a.updatedAt, b.specUpdatedAt ?? b.updatedAt) || (a.specId! < b.specId! ? -1 : a.specId! > b.specId! ? 1 : 0)),
  ]
  const named = new Set<string>()
  let room = max - (rows.length - others.length)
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
  return { chosen, left: left.features + left.project + left.specs > 0 ? left : null }
}
