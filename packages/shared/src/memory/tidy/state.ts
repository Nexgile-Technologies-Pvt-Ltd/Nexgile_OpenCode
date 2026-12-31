/**
 * What the look through the notes keeps of itself (WIS-7): what it found, what a person said to it, what was changed (so that it can be taken back) and when a
 * note was last used. One file for each memory: beside the threads of a workstream, where no file tool of an agent writes in a workspace, and beside the
 * settings for the account memory.
 */

import { mkdirSync } from 'fs'
import { dirname } from 'path'
import { z } from 'zod'
import { atomicWriteFileSync } from '../../utils/files.ts'
import { readFileOrEmpty } from '../store.ts'
import { TIDY_ANSWERS, TIDY_KINDS, TIDY_LIMITS } from './types.ts'

const personSchema = z.object({ id: z.string().max(100).optional(), name: z.string().max(300) })
export type TidyPerson = z.infer<typeof personSchema>

const evidenceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('packages'), file: z.string(), has: z.array(z.string()), lacks: z.array(z.string()) }),
  z.object({ kind: z.literal('missing'), what: z.enum(['file', 'command', 'link', 'setting']), name: z.string(), at: z.string().optional() }),
  z.object({ kind: z.literal('until'), day: z.string() }),
  z.object({ kind: z.literal('words'), text: z.string() }),
  z.object({ kind: z.literal('model'), text: z.string() }),
])
const findingSchema = z.object({
  id: z.string(),
  kind: z.enum(TIDY_KINDS),
  notes: z.array(z.string()).min(1),
  evidence: evidenceSchema.optional(),
  differ: z.tuple([z.string(), z.string()]).optional(),
  text: z.string().optional(),
})

/** `many`: how many notes stood there with these very words, so that nothing goes twice when the program ended in between. */
const pieceSchema = z.object({ raw: z.string(), at: z.number().int(), many: z.number().int().optional() })
const changeSchema = z.object({
  id: z.string(),
  /** When somebody said yes. */
  at: z.string(),
  by: personSchema.optional(),
  answer: z.enum(TIDY_ANSWERS),
  kind: z.enum(TIDY_KINDS),
  /** What was taken out, and its place among the notes. */
  out: z.array(pieceSchema),
  put: pieceSchema.optional(),
  /** `doing` and `undoing`: the notes may not follow yet; whoever reads this next brings it to its end. */
  state: z.enum(['doing', 'done', 'undoing', 'undone']),
  undone: z.object({ at: z.string(), by: personSchema.optional() }).optional(),
})
export type TidyChange = z.infer<typeof changeSchema>

/** What the model answered in a look: `asking`: it is asked now; `none`: no model is set up; `off`: nobody wants it to be asked. */
export const TIDY_MODEL_STATES = ['asking', 'asked', 'none', 'off', 'failed'] as const
/** Why the model gave no answer: it has too much to do, it took too long, it answered in another shape, the money is used up, the program ended, or it is away. */
export const TIDY_TROUBLES = ['busy', 'slow', 'shape', 'budget', 'ended', 'away'] as const
const lookSchema = z.object({
  at: z.string(),
  /** Absent: the weekly one. */
  by: personSchema.optional(),
  notes: z.number(),
  isRepository: z.boolean(),
  model: z.enum(TIDY_MODEL_STATES),
  trouble: z.enum(TIDY_TROUBLES).optional(),
  usd: z.number().optional(),
})
export type TidyLook = z.infer<typeof lookSchema>

export const tidySettingsSchema = z.object({
  isWeekly: z.boolean(),
  /** Who turned the weekly look on: it works for them, while they may. */
  weeklyFor: personSchema.optional(),
  removesDeadLines: z.boolean(),
  asksModel: z.boolean(),
})
export type TidySettings = z.infer<typeof tidySettingsSchema>

const stateSchema = z.object({
  version: z.literal(1),
  /** Since when it is written down which note was used. */
  since: z.string(),
  settings: tidySettingsSchema,
  look: lookSchema.optional(),
  findings: z.array(findingSchema),
  /** What the model said to a question: the same question is not paid for twice. */
  answers: z.array(z.object({ of: z.string(), found: z.array(findingSchema) })),
  /** What a person wants to keep as it is: by the id of the finding. */
  kept: z.record(z.string(), z.object({ at: z.string(), by: personSchema.optional() })),
  changes: z.array(changeSchema),
  /** By the id of a note: the day on which it was last used, and who wrote it when, as far as its file does not say so (`chat`: the name of the chat). */
  about: z.record(z.string(), z.object({ used: z.string().optional(), by: personSchema.optional(), at: z.number().optional(), chat: z.string().optional() })),
  /** All notes of the account memory are in `about` since a while ago: one that is not came after that. */
  isListed: z.boolean().optional(),
})
export type TidyState = z.infer<typeof stateSchema>

export class TidyFileError extends Error {}

export const newTidyState = (now: number): TidyState => ({
  version: 1, since: new Date(now).toISOString(), settings: { isWeekly: false, removesDeadLines: false, asksModel: true }, findings: [], answers: [], kept: {}, changes: [], about: {},
})

/** As it stands; a new one where there is none. One that cannot be read is refused and never written over: it holds what can be taken back. */
export function readTidyState(path: string, now: number): TidyState {
  const text = readFileOrEmpty(path)
  if (!text.trim()) return newTidyState(now)
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new TidyFileError('What was kept of the last look cannot be read.')
  }
  if (typeof (data as { version?: unknown } | null)?.version === 'number' && (data as { version: number }).version > 1) throw new TidyFileError('A newer version of the app looked through these notes.')
  const read = stateSchema.safeParse(data)
  if (!read.success) throw new TidyFileError('What was kept of the last look cannot be read.')
  return read.data
}

const isYoung = (at: string, now: number): boolean => now - Date.parse(at) < TIDY_LIMITS.undoDays * 86_400_000

/** Whole or not at all. What can no longer be taken back goes, with the text of the notes in it. */
export function writeTidyState(path: string, state: TidyState, now: number): TidyState {
  const kept: TidyState = { ...state, changes: state.changes.filter(({ at, state: is }) => is === 'doing' || is === 'undoing' || isYoung(at, now)) }
  mkdirSync(dirname(path), { recursive: true })
  atomicWriteFileSync(path, `${JSON.stringify(kept, null, 1)}\n`)
  return kept
}
