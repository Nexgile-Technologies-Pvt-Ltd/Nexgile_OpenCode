/** How much of a ready skill somebody changed after they took it (BLD-6). */
import { isNoText } from '@nexgile/agent-spec/files'
import { diffLines } from '@nexgile/shared/artifacts/version-diff'
import type { SkillFiles } from '../from/versus.ts'

/** Files with more characters than this count as one place, whatever is different in them. */
const COMPARED = 200_000

/** Places that are not as they came: passages of a text, and files that are new, gone or no texts. */
export function placesChanged(base: SkillFiles, mine: SkillFiles): number {
  let places = 0
  for (const path of new Set([...base.keys(), ...mine.keys()])) {
    const [was, is] = [base.get(path), mine.get(path)]
    if (was === is) continue
    if (was === undefined || is === undefined || isNoText(was) || isNoText(is) || was.length + is.length > COMPARED) {
      places++
      continue
    }
    const before = places
    let isOpen = false
    for (const { kind } of diffLines(was, is)) {
      const isOther = kind === 'added' || kind === 'removed'
      if (isOther && !isOpen) places++
      isOpen = isOther
    }
    // only the end of its last line
    if (places === before) places++
  }
  return places
}
