/**
 * HLP-2: the files that go with the words: dropped or chosen, a recording too. They become files of the project's Knowledge, where
 * recordings are written down, and the agent gets them once they are read. The upload is the one of the page Knowledge
 * (`useKnowledgeUpload`); here they are followed until each is read.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { KnowledgeFile } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { reasonWords } from '../knowledge/model'
import { useKnowledgeUpload, type Unsent } from '../knowledge/useKnowledgeUpload'
import type { PickedFile } from '../knowledge/upload'
import { statusOf } from '../../shell/errors'
import type { SpecsProblem } from '../specs-errors'
import { READ_POLL_MS } from '../start/documents'
import type { KeptFile } from './new-change'

/** `gone`: deleted meanwhile, or not for this person any more. */
export type FileState = 'reading' | 'ready' | 'unreadable' | 'gone'
export interface ChangeFile extends KeptFile {
  state: FileState
  /** Why it could not be read, where that is one sentence: a file that waits for a decision, such as one with personal data, has none. */
  why?: ReturnType<typeof reasonWords>
}

export const stateOf = ({ status }: Pick<KnowledgeFile, 'status'>): FileState => (status === 'ready' ? 'ready' : status === 'uploading' || status === 'processing' ? 'reading' : 'unreadable')
const seenAs = (file: KnowledgeFile): Pick<ChangeFile, 'state' | 'why'> => ({ state: stateOf(file), why: reasonWords(file) })

export interface ChangeFiles {
  files: readonly ChangeFile[]
  /** One of them is on its way or not read yet. */
  isReading: boolean
  /** Of the pick that is being sent; null: none is. */
  percent: number | null
  problems: readonly SpecsProblem[]
  unsent: Unsent | null
  /** The organisation takes recordings of meetings. */
  takesRecordings: boolean
  choose(): void
  pick(files: PickedFile[]): void
  remove(id: string): void
  clear(): void
  /** The hidden field of the browser's window, and the question about recordings. */
  parts: ReactNode
}

export function useChangeFiles({ client, orgId, projectId, before, locale, onSay }: { client: SpecsClient; orgId: string; projectId: string; before: readonly KeptFile[]; locale: string; onSay(words: string): void }): ChangeFiles {
  const [files, setFiles] = useState<readonly ChangeFile[]>(() => before.map((file) => ({ ...file, state: 'reading' })))
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const upload = useKnowledgeUpload({
    client, scope: { orgId, projectId }, folderId: null, locale, onSay, onProblem: setProblem,
    onAdded: (added) => setFiles((now) => [...now.filter((one) => !added.some((file) => file.id === one.id)), ...added.map((file) => ({ id: file.id, name: file.name, ...seenAs(file) }))]),
  })
  const waiting = files.filter((file) => file.state === 'reading')
  const latest = useRef(waiting)
  latest.current = waiting
  const isWaiting = waiting.length > 0
  useEffect(() => {
    if (!isWaiting) return
    let isHere = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = async () => {
      const seen = await Promise.all(latest.current.map(async ({ id }) => {
        try {
          return { id, ...seenAs((await client.call('specs.knowledge.get', { params: { orgId, fileId: id } })).file) }
        } catch (error) {
          // one that does not answer is asked again: only its state is not known
          return { id, state: statusOf(error) === 404 ? 'gone' as const : 'reading' as const }
        }
      }))
      if (!isHere) return
      setFiles((now) => now.map((file) => ({ ...file, ...seen.find((one) => one.id === file.id) })))
      timer = setTimeout(() => void look(), READ_POLL_MS)
    }
    void look()
    return () => {
      isHere = false
      clearTimeout(timer)
    }
  }, [client, orgId, isWaiting])
  return {
    files,
    isReading: isWaiting || upload.progress !== null,
    percent: upload.progress?.percent ?? null,
    problems: [...(problem ? [problem] : []), ...upload.leftOut.problems],
    unsent: upload.unsent,
    takesRecordings: upload.recordingsOn,
    choose: upload.choose,
    pick: upload.pick,
    remove: (id) => setFiles((now) => now.filter((file) => file.id !== id)),
    clear: () => setFiles([]),
    parts: <>{upload.field}{upload.dialog}</>,
  }
}
