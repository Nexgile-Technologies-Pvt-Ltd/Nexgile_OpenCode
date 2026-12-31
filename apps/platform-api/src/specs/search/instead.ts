/**
 * SPC-14: a search that finds nothing because a word is mistyped ("invoise", "worng", "adress") names the search that finds
 * something. The words come from the titles that the person may read: of specs, documents, work items, test cases, open
 * points, themes of feedback, change requests and releases. Nothing outside is asked and nothing is kept.
 */
import type { OrgTx } from '@nexgile/db'
import { baseLetters } from '../../text-search/accents.ts'
import { hasRuns } from '../../text-search/words.ts'

/** Titles read of each kind, the last changed first. */
const TITLES = 2_000
/** A shorter word is near too many others. */
const WORD_CHARS = 4
/** From so many letters on, two of them may be wrong. */
const LONG_WORD_CHARS = 8

const WORD = /[\p{L}\p{M}]+/gu
const plain = (word: string): string => baseLetters(word.normalize('NFC')).toLowerCase()

/** How many letters are missing, added, changed or in each other's place between `a` and `b`; `max + 1` for more than `max`. */
export function lettersApart(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let before: number[] = []
  let last = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      const isSame = a[i - 1] === b[j - 1]
      let cost = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (isSame ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, before[j - 2]! + 1)
      row.push(cost)
    }
    if (Math.min(...row) > max) return max + 1
    before = last
    last = row
  }
  return last[b.length]!
}

/** The words of `titles`: in their base letters, as most of the titles write them, and in how many they stand. */
export function wordsOfTitles(titles: readonly string[]): Map<string, { word: string; count: number }> {
  const out = new Map<string, { word: string; count: number }>()
  for (const title of titles) {
    for (const word of new Set((title.match(WORD) ?? []).map((w) => w.toLowerCase()))) {
      if (word.length < WORD_CHARS) continue
      const key = plain(word)
      const known = out.get(key)
      if (known) known.count += 1
      else out.set(key, { word, count: 1 })
    }
  }
  return out
}

/** The known word that `typed` was probably meant to be: the nearest one, of those the most usual; null when none is near. */
function nearest(typed: string, words: ReadonlyMap<string, { word: string; count: number }>): string | null {
  const max = typed.length >= LONG_WORD_CHARS ? 2 : 1
  let best: { word: string; count: number; apart: number } | null = null
  for (const [key, { word, count }] of words) {
    const apart = lettersApart(typed, key, max)
    if (apart > max || (best && (apart > best.apart || (apart === best.apart && (count < best.count || (count === best.count && word > best.word)))))) continue
    best = { word, count, apart }
  }
  return best?.word ?? null
}

/**
 * The query with each mistyped word as a title has it, its filters and other words as they were; null when no word is mistyped,
 * or when one is that is near no title's. `keepsUnknown`: such a word stays as it was typed, for a search that also finds words that no
 * title has and looks whether the query finds something before it names it.
 */
export function corrected(q: string, words: ReadonlyMap<string, { word: string; count: number }>, { keepsUnknown = false } = {}): string | null {
  let isUnknown = false
  let isChanged = false
  const out = q.replace(/\S+/gu, (part) => {
    // a filter, a key and an excluded word are what they say
    if (/^[a-z]+:\S/i.test(part) || part.startsWith('-') || /\d/.test(part) || hasRuns(part)) return part
    return part.replace(WORD, (word) => {
      const typed = plain(word)
      if (typed.length < WORD_CHARS || words.has(typed)) return word
      // the beginning of a word is one that is still being typed
      if ([...words.keys()].some((known) => known.startsWith(typed))) return word
      const meant = nearest(typed, words)
      if (meant === null) isUnknown = true
      else isChanged = true
      return meant ?? word
    })
  })
  return isChanged && (keepsUnknown || !isUnknown) ? out : null
}

/** The titles of these projects that this person sees; the skills that every project has say nothing about theirs. */
export async function titlesOf(tx: OrgTx, projectIds: readonly string[]): Promise<string[]> {
  const own = `{${projectIds.join(',')}}`
  const rows = await tx.named('specs.search.titles')<{ title: string }>`
    (select title from specs where org_id = ${tx.orgId} and project_id = any(${own}::uuid[]) and deleted_at is null order by updated_at desc limit ${TITLES})
    union all
    (select title from spec_documents where org_id = ${tx.orgId} and project_id = any(${own}::uuid[]) and deleted_at is null and kind not in ('skill', 'knowledge') order by updated_at desc limit ${TITLES})
    union all
    (select title from work_items where org_id = ${tx.orgId} and project_id = any(${own}::uuid[]) order by updated_at desc limit ${TITLES})
    union all
    (select title from test_cases where org_id = ${tx.orgId} and project_id = any(${own}::uuid[]) and deleted_at is null order by updated_at desc limit ${TITLES})
    union all
    (select title from open_points where org_id = ${tx.orgId} and project_id = any(${own}::uuid[]) order by updated_at desc limit ${TITLES})
    union all
    (select title from feedback_themes where org_id = ${tx.orgId} and project_id = any(${own}::uuid[]) order by updated_at desc limit ${TITLES})
    union all
    (select title from change_requests where org_id = ${tx.orgId} and project_id = any(${own}::uuid[]) order by updated_at desc limit ${TITLES})
    union all
    (select name from spec_releases where org_id = ${tx.orgId} and project_id = any(${own}::uuid[]) and deleted_at is null order by updated_at desc limit ${TITLES})`
  return rows.map((r) => r.title)
}
