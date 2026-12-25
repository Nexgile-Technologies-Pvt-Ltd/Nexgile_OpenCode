/** Asks the worker about a decision table whenever the table or the cases are different (STU-9). The newest question wins. */
import { useEffect, useRef, useState } from 'react'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { FilesWorker, WorkerStopped, type WorkerLike } from '../code/files-worker'
import { answerTable, type TableAnswer, type TableQuestion } from './checking'

/** The largest table takes less, also on a slow computer. */
const LIMIT_MS = 20_000
const NO_FILES: PackageFiles = new Map()

// Vite finds the program of a worker by this very form
const start = () => new FilesWorker<TableQuestion, TableAnswer>(() => new Worker(new URL('./table-worker.ts', import.meta.url), { type: 'module', name: 'studio-table' }) as unknown as WorkerLike<TableQuestion, TableAnswer>, LIMIT_MS)

export interface Answered {
  /** What the answer is about. While the person types, it is not yet what stands in the table. */
  question: TableQuestion
  answer: TableAnswer
}

/** `question` has to be the same object as long as nothing in it is different. Null asks nothing, and the last answer stays. */
export function useTableAnswer(question: TableQuestion | null): Answered | null {
  const worker = useRef<ReturnType<typeof start> | null>(null)
  const [answered, setAnswered] = useState<Answered | null>(null)
  useEffect(() => {
    worker.current = start()
    return () => {
      worker.current?.close()
      worker.current = null
    }
  }, [])
  useEffect(() => {
    if (!question) return
    let isOld = false
    worker.current!.run(NO_FILES, question).then(
      (answer) => { if (answer && !isOld) setAnswered({ question, answer }) },
      // a browser that starts no worker: the page does it itself
      (error: unknown) => { if (!isOld && error instanceof WorkerStopped) setAnswered({ question, answer: answerTable(question) }) },
    )
    return () => { isOld = true }
  }, [question])
  return answered
}
