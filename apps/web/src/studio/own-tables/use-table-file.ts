/** The file with tables that somebody has chosen (DAT-6): it is read beside the page, again with each thing that they say about it, and forgotten when the dialog closes. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { FilesWorker, WorkerStopped, type WorkerLike } from '../code/files-worker'
import { THE_FILE, type HowMeant, type SeenColumn, type SeenSheet, type SheetToWrite, type TableFileAnswer, type TableFileQuestion, type WhyNoTables } from './table-file'

export const TABLE_KINDS = ['.xlsx', '.xlsm', '.csv', '.tsv', '.txt', '.json', '.jsonl', '.ndjson'] as const
export const MOST_TABLE_BYTES = 20 * 1024 * 1024
/** 200,000 rows take a few seconds, also on a slow computer. What takes longer unpacks far more than it is. */
const LIMIT_MS = 60_000
/** Vite finds the program of a worker by this very form. */
const startWorker = () => new Worker(new URL('./table-file-worker.ts', import.meta.url), { type: 'module', name: 'studio-tables' }) as unknown as WorkerLike<TableFileQuestion, TableFileAnswer>

export type WhyNoTableFile = WhyNoTables | 'kind' | 'too_large' | 'empty' | 'gone' | 'not_loaded'
export function whyNoTableFile({ name, size }: Pick<File, 'name' | 'size'>): WhyNoTableFile | null {
  if (!TABLE_KINDS.some((kind) => name.toLowerCase().endsWith(kind))) return 'kind'
  return size === 0 ? 'empty' : size > MOST_TABLE_BYTES ? 'too_large' : null
}

interface Open { name: string; files: PackageFiles }
export type ColumnsOfSheets = ReadonlyMap<number, { sheet: string | null; columns: readonly SeenColumn[] }>
const NONE: ColumnsOfSheets = new Map()

export interface TableFile {
  name: string | null
  refused: { name: string; why: WhyNoTableFile } | null
  /** Null: it is being read for the first time. While it is read again, the page shows what it knew. */
  seen: { sheets: readonly SeenSheet[]; more: number } | null
  /** Each sheet as it was read first: how somebody means it changes nothing about its columns. */
  columns: ColumnsOfSheets
  isReading: boolean
  take(file: File): Promise<void>
  write(sheets: readonly SheetToWrite[]): Promise<string[][] | null>
}

/** `howFor`: how each sheet is meant, by its number, once its columns are known. It stays the same function while nothing changes. */
export function useTableFile(zone: string, howFor: (name: string, columns: ColumnsOfSheets) => Readonly<Record<number, HowMeant>>, start = startWorker): TableFile {
  const [file, setFile] = useState<Open | null>(null)
  const [refused, setRefused] = useState<TableFile['refused']>(null)
  const [read, setRead] = useState<{ of: Open; how: string; sheets: readonly SeenSheet[]; more: number } | null>(null)
  const [known, setKnown] = useState<{ of: Open; columns: ColumnsOfSheets } | null>(null)
  const worker = useRef<FilesWorker<TableFileQuestion, TableFileAnswer> | null>(null)
  const ask = useCallback((files: PackageFiles, question: TableFileQuestion) => (worker.current ??= new FilesWorker(start, LIMIT_MS)).run(files, question), [start])
  useEffect(() => () => {
    worker.current?.close()
    worker.current = null
  }, [])

  const columns = known?.of === file ? known!.columns : NONE
  const how = useMemo(() => JSON.stringify(file ? howFor(file.name, columns) : {}), [file, howFor, columns])
  useEffect(() => {
    if (!file) return
    let isOver = false
    const refuse = (why: WhyNoTableFile) => {
      if (isOver) return
      setRefused({ name: file.name, why })
      setFile(null)
    }
    ask(file.files, { do: 'look', name: file.name, zone, how: JSON.parse(how) as Record<number, HowMeant> }).then((answer) => {
      if (isOver || answer === null) return
      if (answer.do !== 'look') return refuse(answer.do === 'failed' ? answer.why : 'damaged')
      setRead({ of: file, how, sheets: answer.sheets, more: answer.more })
      setKnown((now) => ({
        of: file,
        columns: new Map([...answer.sheets.flatMap((one) => (one.ok ? [[one.at, { sheet: one.sheet, columns: one.table.columns }] as const] : [])), ...(now?.of === file ? now.columns : [])]),
      }))
    }, (error: unknown) => refuse(error instanceof WorkerStopped && error.isMissing ? 'not_loaded' : 'too_much'))
    return () => { isOver = true }
  }, [file, how, zone, ask])

  const take = useCallback(async (chosen: File) => {
    const why = whyNoTableFile(chosen)
    setRefused(why && { name: chosen.name, why })
    if (why) return setFile(null)
    try {
      setFile({ name: chosen.name, files: new Map([[THE_FILE, new Uint8Array(await chosen.arrayBuffer())]]) })
    } catch {
      setFile(null)
      setRefused({ name: chosen.name, why: 'gone' })
    }
  }, [])
  const write = useCallback(async (sheets: readonly SheetToWrite[]) => {
    if (!file) return null
    const answer = await ask(file.files, { do: 'write', name: file.name, zone, sheets })
    return answer?.do === 'write' ? answer.texts : null
  }, [file, zone, ask])
  const seen = read !== null && read.of === file ? read : null
  return { name: file?.name ?? null, refused, seen, columns, isReading: file !== null && seen?.how !== how, take, write }
}
