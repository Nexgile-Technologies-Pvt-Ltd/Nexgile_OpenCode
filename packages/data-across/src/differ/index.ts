/** What several systems say about the same things, held beside each other: how many differ, which ones, and what an answer says about it (ONE-5, #2445; docs/agents/who-counts.md). */
import { fileURLToPath } from 'node:url'
import type { ClosedProcess } from '../match/closed/index.ts'
import { RowsForMatch as WaitingRows } from '../match/closed/lines.ts'
import type { Looked, ToLook } from './look.ts'

export { type Difference, type Differs, type FieldDiffers, type Leads, type Looked, Looking, type PartOfField, type PartToLook, type ToLook } from './look.ts'
export { comparing, type Compare, type Held, heldIn, type Said, type Sort, valueIn } from './same.ts'
export { type Beside, type BesideAnswer, besideOf, lookBeside, MOST_RECORDS, type OtherValue, type RecordDiffers, type ToBeside } from './beside.ts'
export { columnIn, type ColumnsOf, type WholeThing, wholeOf } from './whole.ts'
export { type Counted, type NameOf, sayBeside, sayCounted, type Telling, type UsedField, usedFields } from './tell.ts'
export { WaitingRows }

/** What the one who starts it gives to `ownProcess` of the agent Runtime, which has the walls. This package may not import it. */
export const DIFFER_PROCESS = { child: fileURLToPath(new URL('./closed/child.ts', import.meta.url)), atOnce: 1, mostMs: 2 * 60_000, mostMemory: 2.5 * 1024 ** 3 } as const
/** Records of one part. More are refused before anything is read. */
export const DIFFER_LIMITS = { rows: 200_000, /** In one file. */ listed: 50_000 } as const

export type DifferAnswer = { ok: true; looked: Looked } | { ok: false; why: 'too_much' | 'no_room' | 'broken' }

/** `rows`: of each part in its order. They are forgotten here when it is over, whatever came out. */
export async function differClosed(own: ClosedProcess, of: ToLook, rows: readonly WaitingRows[], signal?: AbortSignal): Promise<DifferAnswer> {
  const head = new TextEncoder().encode(`${JSON.stringify({ of, rows: rows.map(({ count }) => count) })}\n`)
  const given = new Uint8Array(head.length + rows.reduce((sum, { bytes }) => sum + bytes, 0))
  try {
    let at = 0
    for (const piece of [head, ...rows.flatMap(({ pieces }) => pieces)]) { given.set(piece, at); at += piece.length }
    for (const one of rows) one.forget()
    const answer = await own.run(given, { signal })
    return answer.ok ? { ok: true, looked: JSON.parse(answer.said) as Looked } : { ok: false, why: answer.why }
  } finally {
    for (const one of rows) one.forget()
    given.fill(0)
  }
}
