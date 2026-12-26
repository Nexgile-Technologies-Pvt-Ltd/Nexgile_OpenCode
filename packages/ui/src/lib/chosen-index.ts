/**
 * The entry that the arrow keys went to, in a list that changes while somebody types: the menu of "@" or "/" in a
 * message, or a search field with proposals.
 *
 * `list` says which list it is, usually the words that it was made for. Another list begins at its first entry, and it
 * does so in the same drawing: an index set back in an effect is drawn later, and until then Enter takes the entry of
 * the old index, which is another one of the new list, or none.
 */
import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react'

export function useChosenIndex(list: unknown): [index: number, choose: Dispatch<SetStateAction<number>>] {
  const [chosen, setChosen] = useState({ list, index: 0 })
  // a list that comes back begins at its first entry too
  useEffect(() => setChosen((now) => (Object.is(now.list, list) ? now : { list, index: 0 })), [list])
  const choose = useCallback(
    (next: SetStateAction<number>) =>
      setChosen((now) => {
        const index = Object.is(now.list, list) ? now.index : 0
        return { list, index: typeof next === 'function' ? next(index) : next }
      }),
    [list],
  )
  return [Object.is(chosen.list, list) ? chosen.index : 0, choose]
}
