/**
 * The sentences behind the numbers of one night, small enough that thirty nights fit into one page: a sentence stands once,
 * however many numbers it belongs to. The page reads it in the browser, so nothing here may need a server.
 */
import type { Evidence } from '../count.ts'
import type { NumberId } from '../targets.ts'

/** counts, words, run, page name, line, id, why, where it rests, the words there: places in `words`, -1 for nothing. */
type Row = [0 | 1, number, number, number, number, number, number, number, number]

export interface Packed {
  words: string[]
  rows: Partial<Record<NumberId, Row[]>>
}

export function pack(evidence: Partial<Record<NumberId, readonly Evidence[]>>): Packed {
  const at = new Map<string, number>()
  const words: string[] = []
  const put = (text: string | undefined): number => {
    if (text === undefined || text === '') return -1
    const known = at.get(text)
    if (known !== undefined) return known
    at.set(text, words.length)
    return words.push(text) - 1
  }
  const row = (e: Evidence): Row => [e.counts ? 1 : 0, put(e.words), put(e.run), put(e.pageName), e.line ?? -1, put(e.id), put(e.why), put(e.restsOn?.where), put(e.restsOn?.words)]
  const rows = Object.fromEntries(Object.entries(evidence).map(([id, list]) => [id, list.map(row)]))
  return { words, rows }
}

export function unpack(packed: Packed, id: NumberId): Evidence[] {
  const say = (i: number): string | undefined => (i < 0 ? undefined : packed.words[i])
  return (packed.rows[id] ?? []).map(([counts, words, run, pageName, line, own, why, where, there]) => ({
    counts: counts === 1,
    words: say(words) ?? '',
    run: say(run) ?? '',
    ...(pageName < 0 ? {} : { pageName: say(pageName)! }),
    ...(line < 0 ? {} : { line }),
    ...(own < 0 ? {} : { id: say(own)! }),
    ...(why < 0 ? {} : { why: say(why)! }),
    ...(where < 0 && there < 0 ? {} : { restsOn: { where: say(where) ?? '', words: say(there) ?? '' } }),
  }))
}
