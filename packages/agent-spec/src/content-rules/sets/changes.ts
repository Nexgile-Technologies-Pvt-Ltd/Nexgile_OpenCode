/** What is different between two versions of the rules with the sets in them, for whoever has to approve one. */
import { changesOfRules, type RulesChange } from '../changes.ts'
import { type SetInUse, withSets, type WrittenRules } from './in-use.ts'
import { LAW_SET_IDS } from './law-set.ts'

const wordsOf = ({ words = '' }: { words?: string | undefined } = {}): string => words.trim()

/**
 * First the sets themselves: one that is switched on or off, an answer, a lawyer. Then everything that holds differently, whether a set or somebody
 * asked for it. `what` of an answer is `gdpr/special`, and so it is of the number and of the day in it.
 */
export function changesOfWritten(before: WrittenRules, after: WrittenRules): RulesChange[] {
  const lines: RulesChange[] = []
  for (const id of LAW_SET_IDS) {
    const [old, now] = [before.sets?.[id], after.sets?.[id]]
    const isOn = (set: SetInUse | undefined) => (set ? 'on' : null)
    if (!old !== !now) lines.push({ part: 'set', what: id, before: isOn(old), after: isOn(now) })
    else if (old && now && old.edition !== now.edition) lines.push({ part: 'set_edition', what: id, before: String(old.edition), after: String(now.edition) })
    for (const rule of new Set([...Object.keys(old?.answers ?? {}), ...Object.keys(now?.answers ?? {})])) {
      const [said, says] = [old?.answers?.[rule], now?.answers?.[rule]]
      const isReworded = wordsOf(said) !== wordsOf(says)
      if (said?.says !== says?.says || isReworded) lines.push({ part: 'set_answer', what: `${id}/${rule}`, before: said?.says ?? null, after: says?.says ?? null, ...(said && says && isReworded && { fields: ['words'] }) })
      // the number itself, and the day itself: whoever approves reads them
      const both = (part: 'set_value' | 'set_day', one: string | undefined, other: string | undefined) => { if (one !== other) lines.push({ part, what: `${id}/${rule}`, before: one ?? null, after: other ?? null }) }
      both('set_value', said?.value?.toString(), says?.value?.toString())
      both('set_day', said?.on, says?.on)
    }
    const [was, is] = [old?.lawyer, now?.lawyer].map((lawyer) => (lawyer ? `${lawyer.name}, ${lawyer.on}` : null))
    if (was !== is) lines.push({ part: 'set_lawyer', what: id, before: was!, after: is! })
  }
  return [...lines, ...changesOfRules(withSets(before), withSets(after))]
}

export const isSameWritten = (a: WrittenRules, b: WrittenRules): boolean => changesOfWritten(a, b).length === 0
