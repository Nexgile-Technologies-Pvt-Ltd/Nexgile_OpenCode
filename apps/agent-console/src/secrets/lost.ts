/** Whether something was done whose answer got lost, by what the Runtime said of the secret before and says now. */
import type { OneSecret } from './words.ts'

export type Doing = 'put' | 'test' | 'drop' | 'end' | 'take'
type Now = Pick<OneSecret, 'hasValue' | 'next' | 'oldUntil' | 'value'>

export function wasDone(what: Doing, before: Now, now: Now): boolean {
  const isAnother = now.next?.id !== before.next?.id
  // the value that holds is another one since then
  const isRenewed = now.value?.at !== before.value?.at
  switch (what) {
    case 'put': return before.hasValue ? now.next !== null && isAnother : now.hasValue
    case 'test': return now.next != null && !isAnother && now.next.tested !== null && now.next.tested.at !== before.next?.tested?.at
    case 'drop': return isAnother && !isRenewed
    case 'end': return now.oldUntil === null
    case 'take': return isAnother && isRenewed
  }
}
