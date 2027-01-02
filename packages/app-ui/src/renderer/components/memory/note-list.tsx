/** A long list of notes (WIS-7): a search from twenty notes on, and a hundred notes at a time. */
import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'
import { useMoreLines } from '@nexgile/ui/page-search'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const SEARCH_FROM = 20
const AT_A_TIME = 100
const folded = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

/** The names of the rows: two notes with the same words have the same id, and the second one is named as the look names it. */
export function rowKeys(entries: readonly { id: string }[]): string[] {
  const seen = new Map<string, number>()
  return entries.map(({ id }) => {
    const count = (seen.get(id) ?? 0) + 1
    seen.set(id, count)
    return count === 1 ? id : `${id}#${count}`
  })
}

/**
 * The note that somebody is changing, in a newer reading of the list. Its id is made of its words, so one that somebody
 * else changed has another: it is the unknown one at the same place, as long as it still has some of its words. null: it
 * is gone. A wrong "gone" costs nothing (the words become a note of their own), a wrong note would be written over.
 */
export function noteInNewer<T extends { id: string }>(before: readonly T[], after: readonly T[], id: string, textOf: (note: T) => string): T | null {
  const same = after.find(note => note.id === id)
  if (same) return same
  const known = new Set(before.map(note => note.id))
  const at = before.findIndex(note => note.id === id)
  // Behind the nearest note above it that is still there
  let above = at - 1
  while (above >= 0 && !after.some(note => note.id === before[above]!.id)) above -= 1
  const there = after[above < 0 ? 0 : after.findIndex(note => note.id === before[above]!.id) + 1]
  return there && at >= 0 && !known.has(there.id) && hasWordsOf(textOf(before[at]!), textOf(there)) ? there : null
}

/** A third of the words of the shorter one stand in the other too. */
function hasWordsOf(a: string, b: string): boolean {
  const [fewer, more] = [a, b].map(text => new Set(folded(text).match(/[\p{L}\p{N}]+/gu) ?? [])).sort((x, y) => x.size - y.size) as [Set<string>, Set<string>]
  return [...fewer].filter(word => more.has(word)).length * 3 >= fewer.size
}

/** `isOn` false: the whole list, as before. It is true also while nobody knows yet: a thousand rows for a moment take a second. */
export function useNoteList<T>(entries: readonly T[], textOf: (entry: T) => string, isOn: boolean): { shown: readonly T[]; search: ReactNode; more: ReactNode } {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [most, setMost] = useMoreLines(AT_A_TIME)
  const words = folded(query).split(/\s+/).filter(Boolean)
  const hasSearch = isOn && entries.length > SEARCH_FROM
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `words` is made of the query, and `textOf` says the same each time
  const found = useMemo(() => (hasSearch && words.length > 0 ? entries.filter(entry => { const text = folded(textOf(entry)); return words.every(word => text.includes(word)) }) : entries), [entries, query, hasSearch])
  const shown = isOn ? found.slice(0, most) : entries
  return {
    shown,
    search: hasSearch && (
      <div role="search" className="border-b border-separator px-3.5 py-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-tertiary" aria-hidden="true" />
          <Input type="search" className="pl-8" value={query} aria-label={t('memoryTidy.search')} placeholder={t('memoryTidy.search')} onChange={(event) => { setQuery(event.target.value); setMost(AT_A_TIME) }} />
        </div>
        <p role="status" className={query.trim() ? 'mt-1.5 text-label-sm text-tertiary' : 'sr-only'}>{query.trim() ? t('memoryTidy.found', { count: found.length }) : ''}</p>
      </div>
    ),
    more: found.length > shown.length && (
      <div className="border-t border-separator px-3.5 py-2.5">
        <Button variant="secondary" size="md" onClick={() => setMost(before => before + AT_A_TIME)}>{t('memoryTidy.more', { count: Math.min(AT_A_TIME, found.length - shown.length) })}</Button>
      </div>
    ),
  }
}
