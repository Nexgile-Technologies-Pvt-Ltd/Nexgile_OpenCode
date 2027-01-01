/** The workbook with variants that somebody has chosen (STP-2): it is read beside the page, again with each thing that they say about it, and forgotten when the dialog closes. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { FilesWorker, WorkerStopped, type WorkerLike } from '../../code/files-worker'
import { THE_FILE, type HowMeant, type SheetsAnswer, type SheetsQuestion, type TableAsked } from './take-in'

export const SHEET_KINDS = ['.xlsx', '.xlsm', '.csv', '.tsv', '.txt'] as const
export const MOST_SHEET_BYTES = 20 * 1024 * 1024
/** Two hundred sheets take a few seconds, also on a slow computer. What takes longer unpacks far more than it is. */
const LIMIT_MS = 60_000
/** Vite finds the program of a worker by this very form. */
const startWorker = () => new Worker(new URL('./sheets-worker.ts', import.meta.url), { type: 'module', name: 'studio-variants' }) as unknown as WorkerLike<SheetsQuestion, SheetsAnswer>

export type WhyNoSheets = Extract<SheetsAnswer, { ok: false }>['why'] | 'kind' | 'too_large' | 'empty' | 'gone' | 'not_loaded'
export function whyNoSheets({ name, size }: Pick<File, 'name' | 'size'>): WhyNoSheets | null {
  if (!SHEET_KINDS.some((kind) => name.toLowerCase().endsWith(kind))) return 'kind'
  return size === 0 ? 'empty' : size > MOST_SHEET_BYTES ? 'too_large' : null
}

interface Open { name: string; files: PackageFiles }
export interface Sheets {
  name: string | null
  refused: { name: string; why: WhyNoSheets } | null
  /** Null: it is being read for the first time. While it is read again, the page shows what it knew. */
  read: Extract<SheetsAnswer, { ok: true }> | null
  isReading: boolean
  take(file: File): Promise<void>
}

/** `asked` stays the same object as long as nobody changes the table. `how` is null until somebody says something else than what was guessed. */
export function useSheets(asked: TableAsked, how: HowMeant | null, start = startWorker): Sheets {
  const [file, setFile] = useState<Open | null>(null)
  const [refused, setRefused] = useState<Sheets['refused']>(null)
  const [last, setLast] = useState<{ of: Open; asked: TableAsked; how: HowMeant | null; answer: Extract<SheetsAnswer, { ok: true }> } | null>(null)
  const worker = useRef<FilesWorker<SheetsQuestion, SheetsAnswer> | null>(null)
  useEffect(() => () => {
    worker.current?.close()
    worker.current = null
  }, [])

  useEffect(() => {
    if (!file) return
    let isOver = false
    const refuse = (why: WhyNoSheets) => {
      if (isOver) return
      setRefused({ name: file.name, why })
      setFile(null)
    }
    const reader = (worker.current ??= new FilesWorker(start, LIMIT_MS))
    reader.run(file.files, { name: file.name, asked, how }).then((answer) => {
      if (isOver || answer === null) return
      if (!answer.ok) return refuse(answer.why)
      setLast({ of: file, asked, how, answer })
    }, (error: unknown) => refuse(error instanceof WorkerStopped && error.isMissing ? 'not_loaded' : 'too_much'))
    return () => { isOver = true }
  }, [file, asked, how, start])

  const take = useCallback(async (chosen: File) => {
    const why = whyNoSheets(chosen)
    setRefused(why && { name: chosen.name, why })
    if (why) return setFile(null)
    try {
      setFile({ name: chosen.name, files: new Map([[THE_FILE, new Uint8Array(await chosen.arrayBuffer())]]) })
    } catch {
      setFile(null)
      setRefused({ name: chosen.name, why: 'gone' })
    }
  }, [])
  const now = last !== null && last.of === file ? last : null
  return { name: file?.name ?? null, refused, read: now?.answer ?? null, isReading: file !== null && (now === null || now.asked !== asked || now.how !== how), take }
}
