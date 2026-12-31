/**
 * The example files of a page (FIL-3), by the expression that names the file in the package: `${input.order}`. What was read is kept, and what
 * was not yet read is asked for as soon as the page needs it. A file stays on the computer, and is forgotten when the page goes: the form of
 * the step is drawn anew when a phone is turned or a window gets narrow, and finds the example again (`KeptExamples`).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { OnlyRows, RowsRead } from '@nexgile/agent-spec/data-step'
import type { ProposedTable } from '@nexgile/agent-spec/example-table'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { Examples as RowsOfExamples } from '@nexgile/agent-spec/forms'
import type { FileTable } from '@nexgile/agent-spec/schema'
import { FilesWorker, type WorkerLike } from '../code/files-worker'
import { EXAMPLE, EXAMPLE_KINDS, MOST_EXAMPLE_BYTES, type ExampleAnswer, type ExampleQuestion, type Look, type WhyNot } from './example-file'

/** The largest example takes less, also on a slow computer. */
const LIMIT_MS = 60_000
/** Vite finds the program of a worker by this very form. */
const startWorker = () => new Worker(new URL('./example-worker.ts', import.meta.url), { type: 'module', name: 'studio-example' }) as unknown as WorkerLike<ExampleQuestion, ExampleAnswer>

/** While somebody types, each step on the way is a question of its own. A page needs far fewer at once. */
const MOST_ANSWERS = 100

export type WhyNoExample = WhyNot | 'kind' | 'too_large' | 'empty' | 'gone'
export type Looked = { is: 'reading' } | { is: 'there'; look: Look } | { is: 'failed'; why: WhyNoExample }

export class ExampleFile {
  private readonly answers = new Map<string, ExampleAnswer | { do: 'failed'; why: WhyNoExample }>()
  /** What the page asked for last and does not have. Of the older ones nobody knows whether they are still needed: who does asks again. */
  private wanted: { key: string; question: ExampleQuestion } | null = null
  /** Which rows of a table were asked for last. */
  private readonly lastOnly = new Map<string, OnlyRows | undefined>()
  private isBusy = false
  private readonly worker: FilesWorker<ExampleQuestion, ExampleAnswer>

  constructor(readonly name: string, readonly files: PackageFiles, private readonly onRead: () => void, start: () => WorkerLike<ExampleQuestion, ExampleAnswer>) {
    this.worker = new FilesWorker(start, LIMIT_MS)
  }

  /** The sheets of the file, and what stands in one of them. */
  look(sheet: string | number, header?: number): Looked {
    const answer = this.answerTo({ do: 'look', name: this.name, sheet, ...(header !== undefined && { header }) })
    return answer === undefined ? { is: 'reading' } : answer.do === 'look' ? { is: 'there', look: answer.look } : { is: 'failed', why: answer.do === 'failed' ? answer.why : 'damaged' }
  }

  /** The rows that a run would take, or the first ones of very many. Undefined: they are on their way. */
  readonly rows = (table: FileTable, timeZone: string, only?: OnlyRows): RowsRead | undefined => {
    const answer = this.answerTo({ do: 'rows', name: this.name, table, timeZone, ...(only && { only }) })
    this.lastOnly.set(JSON.stringify({ table, timeZone }), only)
    // that the file cannot be read stands beside its name already
    return answer?.do === 'rows' ? answer.read : answer && { ok: false, code: 'wrong_value', message: 'The rows of the example cannot be read.' }
  }

  /** How many rows such a table gives, with the condition that was asked last, as soon as they were read. */
  countOf(table: FileTable, timeZone: string): number | null {
    const only = this.lastOnly.get(JSON.stringify({ table, timeZone }))
    const answer = this.answers.get(JSON.stringify({ do: 'rows', name: this.name, table, timeZone, ...(only && { only }) }))
    return answer?.do === 'rows' && answer.read.ok ? answer.count : null
  }

  close(): void {
    this.worker.close()
  }

  private answerTo(question: ExampleQuestion): ExampleAnswer | { do: 'failed'; why: WhyNoExample } | undefined {
    const key = JSON.stringify(question)
    const answer = this.answers.get(key)
    if (answer === undefined) {
      this.wanted = { key, question }
      void this.read()
      return undefined
    }
    // the oldest one is that which nobody has asked for the longest
    this.answers.delete(key)
    this.answers.set(key, answer)
    return answer
  }

  private async read(): Promise<void> {
    if (this.isBusy) return
    this.isBusy = true
    // the page is drawing: first it says all that it wants
    await Promise.resolve()
    while (this.wanted) {
      const { key, question } = this.wanted
      this.wanted = null
      const answer = await this.worker.run(this.files, question).catch(() => ({ do: 'failed', why: 'damaged' }) as const)
      // closed
      if (answer === null) return
      this.answers.set(key, answer)
      if (this.answers.size > MOST_ANSWERS) this.answers.delete(this.answers.keys().next().value!)
      this.onRead()
    }
    this.isBusy = false
  }
}

export interface Examples {
  /** A new one whenever something was read. */
  files: ReadonlyMap<string, ExampleFile>
  /** What could not be taken as an example, and why. */
  refused: { name: string; why: WhyNoExample } | null
  /** Under this expression, in the place of the one before. */
  take(expression: string, file: File): Promise<void>
  /** The example of one expression is the one of another one too, unless that one has its own. */
  alsoFor(expression: string, from: string): void
  drop(expression: string): void
}

/** As the calculation of the results asks for them. */
export const rowsOfExamples = (files: Examples['files']): RowsOfExamples => new Map([...files].map(([expression, { rows }]) => [expression, rows]))

/** Why a file is no example, before anybody reads it. */
export function whyNoExample({ name, size }: Pick<File, 'name' | 'size'>): WhyNoExample | null {
  if (!EXAMPLE_KINDS.some((kind) => name.toLowerCase().endsWith(kind))) return 'kind'
  return size === 0 ? 'empty' : size > MOST_EXAMPLE_BYTES ? 'too_large' : null
}

/** The examples of the form that was open last, for as long as its page is there. */
export interface KeptExamples {
  current: { of: string; files: ReadonlyMap<string, Pick<ExampleFile, 'name' | 'files'>> } | null
}

/** The examples of the form with this name. */
export function useExamples(of: string, kept: KeptExamples, start = startWorker): Examples {
  const [files, setFiles] = useState<ReadonlyMap<string, ExampleFile>>(new Map())
  const [refused, setRefused] = useState<Examples['refused']>(null)
  const put = useCallback((change: (files: Map<string, ExampleFile>) => void) => setFiles((now) => {
    const next = new Map(now)
    change(next)
    return next
  }), [])
  // Before the next one, which puts away what is there now
  useEffect(() => {
    const before = kept.current?.of === of ? [...kept.current.files].map(([expression, one]) => [expression, new ExampleFile(one.name, one.files, () => put(() => {}), start)] as const) : []
    if (before.length > 0) put((next) => { for (const [expression, example] of before) next.set(expression, example) })
  }, [of, kept, put, start])
  const open = useRef<ReadonlySet<ExampleFile>>(new Set())
  useEffect(() => {
    const now = new Set(files.values())
    for (const one of open.current) if (!now.has(one)) one.close()
    open.current = now
    kept.current = { of, files }
  }, [files, of, kept])
  useEffect(() => () => { for (const one of open.current) one.close() }, [])

  const take = useCallback(async (expression: string, file: File) => {
    const why = whyNoExample(file)
    setRefused(why && { name: file.name, why })
    if (why) return
    let bytes
    try {
      bytes = new Uint8Array(await file.arrayBuffer())
    } catch {
      return setRefused({ name: file.name, why: 'gone' })
    }
    const example = new ExampleFile(file.name, new Map([[EXAMPLE, bytes]]), () => put(() => {}), start)
    put((next) => next.set(expression, example))
  }, [put, start])
  const alsoFor = useCallback((expression: string, from: string) => put((next) => {
    const example = next.get(from)
    if (example && !next.has(expression)) next.set(expression, example)
    if (from === '') next.delete(from)
  }), [put])
  const drop = useCallback((expression: string) => {
    setRefused(null)
    put((next) => next.delete(expression))
  }, [put])
  return { files, refused, take, alsoFor, drop }
}
