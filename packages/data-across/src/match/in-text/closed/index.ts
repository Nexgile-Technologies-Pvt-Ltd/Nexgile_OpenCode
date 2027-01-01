/** Documents and a list of records go into a closed process together, and keys come out. Neither the rows nor the texts stay anywhere. */
import { fileURLToPath } from 'node:url'
import type { ClosedProcess } from '../../closed/index.ts'
import type { AskedNumber, FoundRecord, ListHead, ListRow, TextOfDocument } from '../settle.ts'

/** What the one who starts it gives to `ownProcess` of the agent Runtime, as with `MATCH_PROCESS`. */
export const IN_TEXT_PROCESS = { child: fileURLToPath(new URL('./child.ts', import.meta.url)), atOnce: 1, mostMs: 3 * 60_000, mostMemory: 2.5 * 1024 ** 3 } as const

/** More records than this are found by their number alone, and their source is asked for each. */
export const MOST_IN_LIST = 200_000

/** The rows as they came, in lines that wait for the process. */
export class RowsInText {
  count = 0
  private lines: string[] = []
  add(rows: readonly ListRow[]): void {
    for (const row of rows) this.lines.push(JSON.stringify(row))
    this.count += rows.length
  }
  forget(): void {
    this.lines = []
    this.count = 0
  }
  get text(): string {
    return this.lines.join('\n')
  }
}

type Answer<T> = { ok: true; found: T[][] } | { ok: false; why: 'too_much' | 'no_room' | 'broken' }

async function run<T>(own: ClosedProcess, head: ListHead & { rows: number | null }, rows: string, documents: readonly TextOfDocument[], signal?: AbortSignal): Promise<Answer<T>> {
  const given = new TextEncoder().encode([JSON.stringify(head), ...(rows === '' ? [] : [rows]), ...documents.map((document) => JSON.stringify(document))].join('\n'))
  try {
    const answer = await own.run(given, { signal })
    if (!answer.ok) return { ok: false, why: answer.why }
    const found = answer.said.split('\n').filter(Boolean).map((line) => JSON.parse(line) as T[])
    return found.length === documents.length ? { ok: true, found } : { ok: false, why: 'broken' }
  } finally {
    given.fill(0)
  }
}

/** Which records of the list each document is about, in the order of the documents. */
export const recordsInTexts = (own: ClosedProcess, head: ListHead, rows: RowsInText, documents: readonly TextOfDocument[], signal?: AbortSignal): Promise<Answer<FoundRecord>> =>
  run(own, { ...head, rows: rows.count }, rows.text, documents, signal)

/** Only the numbers that each document calls the one of such a thing. Whether there is one, the source says. */
export const numbersInTexts = (own: ClosedProcess, head: ListHead, documents: readonly TextOfDocument[], signal?: AbortSignal): Promise<Answer<AskedNumber>> => run(own, { ...head, rows: null }, '', documents, signal)
