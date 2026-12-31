/** KNW-1: what became of files that somebody added, said to people who listen. */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeFile } from '@nexgile/platform-client'
import { arrivals, isLocked, reasonWords, statusWords, stillReading, stillWorking } from './model'
import { readingNoteKeys } from './ReadingNotes'

/** Says of each of these files when it was read, with what reading it left out. */
export function useArrivals(files: readonly KnowledgeFile[], onNews: (words: string) => void): void {
  const { t } = useTranslation()
  const before = useRef<{ working: ReadonlySet<string>; reading: ReadonlySet<string> }>({ working: new Set(), reading: new Set() })
  useEffect(() => {
    const done = arrivals(before.current.working, files, (f) => stillWorking([f]))
    const read = arrivals(before.current.reading, files, stillReading)
    before.current = { working: done.waiting, reading: read.waiting }
    const wordsOf = (f: KnowledgeFile) =>
      [t('specs.knowledge.announce.status', { name: f.name, status: t(statusWords(f.status).key) }), ...(isLocked(f) ? [t(reasonWords(f)!.key)] : []), ...(f.readingReport ?? []).map((n) => t(readingNoteKeys(n.code).said, { total: n.count }))].join(' ')
    const said = [...done.arrived.map(wordsOf), ...read.arrived.map((f) => t('specs.knowledge.announce.scansRead', { name: f.name }))]
    if (said.length > 0) onNews(said.join(' '))
  }, [files, onNews, t])
}
