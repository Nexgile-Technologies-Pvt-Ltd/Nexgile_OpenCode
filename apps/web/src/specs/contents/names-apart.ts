/**
 * A list as narrow as the tree cuts long names off at their end, so a page and "<its name> on one page" look the same there. When a name
 * begins with the whole of another name in the same list, what it has more is what tells the two apart: it is always shown, and the name is cut
 * off before it.
 */

/** What is shown whole: longer ends leave nothing of the name itself. */
const LONGEST_END = 20

/** For each name that goes on where another one ends: its end, with the space before it. */
export function endsApart(names: Iterable<string>): ReadonlyMap<string, string> {
  const all = new Set(names)
  const ends = new Map<string, string>()
  for (const name of all) {
    // the longest other name first: it is the one that looks most like this one
    for (let at = name.lastIndexOf(' '); at > 0 && name.length - at <= LONGEST_END; at = name.lastIndexOf(' ', at - 1)) {
      if (!all.has(name.slice(0, at))) continue
      ends.set(name, name.slice(at))
      break
    }
  }
  return ends
}
