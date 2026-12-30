/**
 * Which rows of a list are new, for a system that gives a row neither a number nor a time. A row is known by a mark of what stands in it.
 *
 * Somebody can also have changed, deleted or sorted rows in the meantime. A row that was changed has another mark too, and tells itself apart by its
 * place: where one mark went and one came, it was changed, and what came beyond that is new.
 */

/** With a mark that no other row has, such as the number of an invoice: the places in `now` whose mark was not there before, or not as often. */
export function marksAdded(before: readonly string[], now: readonly string[]): number[] {
  const left = new Map<string, number>()
  for (const mark of before) left.set(mark, (left.get(mark) ?? 0) + 1)
  return now.flatMap((mark, at) => {
    const count = left.get(mark) ?? 0
    if (count > 0) left.set(mark, count - 1)
    return count > 0 ? [] : [at]
  })
}

/** The places of the new rows in `now`, from 0 and in their order. */
export function rowsAdded(before: readonly string[], now: readonly string[]): number[] {
  // mostly, nothing changed at the beginning and at the end
  let top = 0
  while (top < before.length && top < now.length && before[top] === now[top]) top++
  let end = 0
  while (end < before.length - top && end < now.length - top && before[before.length - 1 - end] === now[now.length - 1 - end]) end++
  const [last, lastNow] = [before.length - end, now.length - end]

  const free = new Map<string, number[]>()
  for (let at = last - 1; at >= top; at--) {
    const same = free.get(before[at]!)
    if (same) same.push(at)
    else free.set(before[at]!, [at])
  }
  /** Where each row was before, or null. */
  const was = now.slice(top, lastNow).map((mark) => free.get(mark)?.pop() ?? null)
  const gone = [...free.values()].flat().sort((a, b) => a - b)
  const known = was.filter((at) => at !== null)
  const isInOrder = known.every((at, index) => index === 0 || known[index - 1]! < at)
  // after a sort, no place says anything: as many rows as went were changed, and the others are new
  if (!isInOrder) return was.flatMap((at, index) => (at === null ? [top + index] : [])).slice(gone.length)

  const added: number[] = []
  let [from, next] = [top, 0]
  for (let index = 0; index < was.length; ) {
    if (was[index] !== null) {
      from = was[index++]! + 1
      continue
    }
    let until = index
    while (until < was.length && was[until] === null) until++
    const to = until < was.length ? was[until]! : last
    while (next < gone.length && gone[next]! < from) next++
    let changed = 0
    while (next < gone.length && gone[next]! < to) [next, changed] = [next + 1, changed + 1]
    for (let at = index + changed; at < until; at++) added.push(top + at)
    index = until
  }
  return added
}
