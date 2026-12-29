/** KNW-1: the files that somebody just added, followed until each was read, with what became of them said to people who listen. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_FILES_PER_REQUEST, type KnowledgeFile, type PlatformClient } from '@nexgile/platform-client'
import { arrivals, isLocked, KNOWLEDGE_POLL_MS, KNOWLEDGE_SCANS_POLL_MS, reasonWords, rereadEach, statusWords, stillReading, stillWorking } from './model'
import { readingNoteKeys } from './ReadingNotes'
import { isBeingWrittenDown } from './recordings-model'

export interface AddedFiles {
  files: readonly KnowledgeFile[]
  /** Those of them that are a new version of a file that was there under the same name. */
  updated: ReadonlySet<string>
  /** These were added now; those of the last time are forgotten. */
  set(files: readonly KnowledgeFile[]): void
  /** One of them is this now. */
  put(file: KnowledgeFile): void
  drop(fileIds: readonly string[]): void
}

export function useAddedFiles(client: Pick<PlatformClient, 'call'>, orgId: string): AddedFiles {
  const [files, setFiles] = useState<readonly KnowledgeFile[]>([])
  const [updated, setUpdated] = useState<ReadonlySet<string>>(new Set())
  const now = useRef(files)
  now.current = files
  const set = useCallback((these: readonly KnowledgeFile[]) => {
    setFiles(these)
    // asked now: a file that is new gets later versions too, such as with the names of the people in a recording
    setUpdated(new Set(these.filter((f) => f.currentVersion > 1).map((f) => f.id)))
  }, [])
  const put = useCallback((file: KnowledgeFile) => setFiles((had) => (had.some((f) => f.id === file.id) ? had.map((f) => (f.id === file.id ? file : f)) : had)), [])
  const drop = useCallback((fileIds: readonly string[]) => setFiles((had) => (had.some((f) => fileIds.includes(f.id)) ? had.filter((f) => !fileIds.includes(f.id)) : had)), [])
  const waiting = files.filter((f) => stillWorking([f]))
  // DRD-14: a meeting takes long: while nothing else is on its way, it is asked for less often
  const wait = waiting.length === 0 ? null : waiting.every(isBeingWrittenDown) ? KNOWLEDGE_SCANS_POLL_MS : KNOWLEDGE_POLL_MS
  useEffect(() => {
    if (wait === null) return
    let isRunning = false
    const timer = setInterval(async () => {
      if (isRunning) return
      isRunning = true
      const wanted = now.current.filter((f) => stillWorking([f])).slice(0, KNOWLEDGE_FILES_PER_REQUEST)
      const { changed, gone } = await rereadEach(wanted, async (fileId) => (await client.call('specs.knowledge.get', { params: { orgId, fileId } })).file)
      const byId = new Map(changed.map((f) => [f.id, f]))
      setFiles((had) => had.filter((f) => !gone.includes(f.id)).map((f) => byId.get(f.id) ?? f))
      isRunning = false
    }, wait)
    return () => clearInterval(timer)
  }, [client, orgId, wait])
  return { files, updated, set, put, drop }
}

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
