/** What a text holds that has the form of personal data, or of a key (EVA-1): found as the checks of the content find it, whatever the area hides. */
import { JUDGE_PERSONAL, type JudgePersonal } from '@nexgile/agent-spec/schema'
import { findInText, sameValueKey } from '../content-checks/find.ts'
import { signsIn } from '../content-checks/signs.ts'

const KINDS: ReadonlySet<string> = new Set(JUDGE_PERSONAL)
const isKind = (kind: string): kind is JudgePersonal => KINDS.has(kind)

/** Each kind with how many values of it there are. A sign stands for a value that the area hides, and the value is there all the same. */
export function personalIn(text: string): ReadonlyMap<JudgePersonal, number> {
  const found = new Map<JudgePersonal, Set<string>>()
  const add = (kind: string, value: string): void => void (isKind(kind) && (found.get(kind) ?? found.set(kind, new Set()).get(kind)!).add(value))
  for (const hit of findInText(text, new Set(JUDGE_PERSONAL))) add(hit.kind, sameValueKey(hit))
  for (const { kind, sign } of signsIn(text)) add(kind, sign)
  return new Map([...found].map(([kind, values]) => [kind, values.size]))
}
