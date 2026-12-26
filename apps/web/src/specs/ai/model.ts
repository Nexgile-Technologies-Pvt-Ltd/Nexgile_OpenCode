/** What **AI behaviour** says about the open document (DSI-7), without React. */
import type { AiTestSetSummary } from '@nexgile/platform-client'
import { AI_PARTS, AI_WORDS, aiBehaviorOf, aiTargetsOf, testSetKey, type AiPart, type AiTarget } from '@nexgile/spec-model/ai-behavior'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'

export interface PartState {
  part: AiPart
  /** As the document names it. */
  name: string
  /** Null: nothing is said yet. */
  text: string | null
}
export interface TargetState extends AiTarget {
  /** The test set it names: `there` with its id, `missing` from the project, or `unknown` while the project's are not known. Null: it names none. */
  set: { name: string; is: 'there'; id: string } | { name: string; is: 'missing' | 'unknown' } | null
}
export interface AiBehaviorState {
  hasSection: boolean
  parts: PartState[]
  open: number
  targets: TargetState[]
}

export function aiBehaviorState(markdown: string, language: SpecLanguage, sets: readonly Pick<AiTestSetSummary, 'id' | 'name'>[] | null): AiBehaviorState {
  const section = aiBehaviorOf(markdown)
  const parts = AI_PARTS.map((part) => ({ part, name: AI_WORDS[language].parts[part][0], text: section?.parts[part]?.text || null }))
  const byName = new Map(sets?.map((s) => [testSetKey(s.name), s]))
  const targets = aiTargetsOf(markdown, { language, testSets: sets?.map((s) => s.name) }).map((target): TargetState => {
    const name = target.testSet
    if (name === null) return { ...target, set: null }
    const found = byName.get(testSetKey(name))
    return { ...target, set: found ? { name: found.name, is: 'there', id: found.id } : { name, is: sets === null ? 'unknown' : 'missing' } }
  })
  return { hasSection: section !== null, parts, open: parts.filter((p) => p.text === null).length, targets }
}
