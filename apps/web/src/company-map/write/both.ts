/**
 * Two people change one entry at the same time (CMP-4). Whoever saves later has the form with what the entry said before: what only the other one changed is brought into it, and what both
 * changed stays as this person wrote it, and is named, with what the other one wrote.
 */
type Content = Readonly<Record<string, unknown>>

export interface Both {
  content: Record<string, unknown>
  /** The fields that only somebody else changed. */
  theirs: string[]
  /** The fields that both changed, with what the other one wrote when it is one value. */
  both: Array<{ name: string; wrote: string | null }>
}

const isGroup = (value: unknown): value is Content => typeof value === 'object' && value !== null && !Array.isArray(value)
const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
/** The columns of an object each stand by themselves. Every other field is one answer: two halves of a condition or of a limit would say what nobody wrote. */
const EACH_BY_ITSELF = 'fields'

/** `before`: what the entry said when this person began. `now`: what it says since somebody else saved. `mine`: what stands in the form. */
export function bothOf(before: Content, now: Content, mine: Content): Both {
  const content: Record<string, unknown> = {}
  const theirs: string[] = []
  const both: Both['both'] = []
  const take = (name: string, value: unknown) => { if (value !== undefined) content[name] = value }
  for (const name of new Set([...Object.keys(mine), ...Object.keys(now)])) {
    const [was, is, my] = [before[name], now[name], mine[name]]
    if (isSame(was, is) || isSame(is, my)) take(name, my)
    else if (isSame(was, my)) {
      take(name, is)
      theirs.push(name)
    } else if (name === EACH_BY_ITSELF && isGroup(is) && isGroup(my)) {
      const columns = bothOf(isGroup(was) ? was : {}, is, my)
      take(name, columns.content)
      if (columns.both.length > 0) both.push({ name, wrote: null })
      else theirs.push(name)
    } else {
      take(name, my)
      both.push({ name, wrote: typeof is === 'string' || typeof is === 'number' ? String(is) : null })
    }
  }
  return { content, theirs, both }
}
