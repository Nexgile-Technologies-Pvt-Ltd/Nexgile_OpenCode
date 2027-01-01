/** What others change while somebody looks at the map is said to whoever does not see it move (GRF-4): together, and not so often that it talks over what they do. */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type GraphEntry, graphKey } from '@nexgile/agent-ontology/graph'
import { nameOf } from './words'

/** Between two sentences. What changes meanwhile is in the next one. */
export const PAUSE_MS = 10_000
/** What comes together is one sentence. */
const TOGETHER_MS = 1_000

/** The titles of what is new, other than before, or not there any more. */
export function changedBetween(before: readonly GraphEntry[], after: readonly GraphEntry[], mine: ReadonlySet<string>): Map<string, string> {
  const was = new Map(before.map((entry) => [graphKey(entry) as string, entry]))
  const changed = new Map<string, string>()
  for (const entry of after) {
    const key = graphKey(entry)
    const old = was.get(key)
    was.delete(key)
    if (old !== entry && !mine.has(key) && JSON.stringify(old) !== JSON.stringify(entry)) changed.set(key, nameOf(entry))
  }
  for (const [key, entry] of was) if (!mine.has(key)) changed.set(key, nameOf(entry))
  return changed
}

/** `own`: what this person has changed themselves. They have heard of it already, and of what they decided a moment ago (`isJustMine`, asked when it would be said, because the change may come before the answer). */
export function useSaidChanges(entries: readonly GraphEntry[], own: ReadonlySet<string>, isJustMine: (key: string) => boolean): string {
  const { t } = useTranslation()
  const [said, setSaid] = useState('')
  const seen = useRef(entries)
  const mine = useRef(new Set<string>())
  const waiting = useRef(new Map<string, string>())
  const last = useRef(-PAUSE_MS)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  for (const key of own) mine.current.add(key)
  useEffect(() => {
    if (seen.current === entries) return
    for (const [key, title] of changedBetween(seen.current, entries, mine.current)) waiting.current.set(key, title)
    seen.current = entries
    for (const key of mine.current) if (!own.has(key)) mine.current.delete(key)
    if (waiting.current.size === 0 || timer.current !== undefined) return
    timer.current = setTimeout(() => {
      const titles = [...waiting.current].filter(([key]) => !isJustMine(key)).map(([, title]) => title)
      waiting.current.clear()
      timer.current = undefined
      if (titles.length === 0) return
      last.current = performance.now()
      setSaid(titles.length === 1 ? t('companyMap.graph.changed', { title: titles[0] }) : t('companyMap.graph.changedMany', { count: titles.length }))
    }, Math.max(TOGETHER_MS, last.current + PAUSE_MS - performance.now()))
  }, [entries, own, isJustMine, t])
  useEffect(() => () => { clearTimeout(timer.current); timer.current = undefined }, [])
  return said
}
