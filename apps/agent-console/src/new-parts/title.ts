/** The words of the parts in the language of the reader. They are in `@nexgile/agent-spec/parts` and not among the texts of the Console, and only the pages that show them load them. */
import { AREA_PARTS, type AreaPart, isAreaPart, type PartWords } from '@nexgile/agent-spec/parts'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

/** Null: a part of a newer Runtime, which this Console does not know yet. */
export const partOf = (name: string): AreaPart | null => (isAreaPart(name) ? AREA_PARTS[name] : null)
export const wordsIn = ({ language }: Pick<Texts, 'language'>, words: PartWords): string => words[language]
/** `Chat`. One of a newer Runtime stands there as the settings file writes it. */
export function titleOf(texts: Pick<Texts, 'language'>, name: string): string {
  const part = partOf(name)
  return part ? wordsIn(texts, part.title) : visible(name)
}
