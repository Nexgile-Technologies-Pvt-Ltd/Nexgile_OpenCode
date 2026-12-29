/** What goes to the service that opens files of old Office programs and prints files as PDFs, and what comes back (docs/adr/0024-old-office-files.md). */
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { MESSAGE_CONTENT_TYPES, OLD_OFFICE_CONTENT_TYPES } from '@nexgile/file-readers/file-types'
import { z } from 'zod'

/** The largest file, with what stands around it. A run takes smaller ones only (docs/agents/files.md). */
export const MOST_BYTES = 100 * 1024 * 1024
/** The answer of the service whose disk is full, `Insufficient Storage`. */
export const NO_ROOM = 507
/** Of the order in words. That for an archive names each file in it. */
const MOST_ORDER = 100_000

const Order = z.string().max(MOST_ORDER).refine((text) => {
  try {
    return typeof JSON.parse(text) === 'object'
  } catch {
    return false
  }
})
const Old = z.enum(OLD_OFFICE_CONTENT_TYPES)
/** A length of `Cutting`, as `child.ts` takes it. */
const Letters = z.string().regex(/^\d{1,9}$/)
/** What can be printed, by its type. */
export const PRINTED_TYPES = { [TYPES.docx]: 'docx', [TYPES.xlsx]: 'xlsx', [TYPES.pptx]: 'pptx' } as const
export type PrintedType = keyof typeof PRINTED_TYPES
/** The arguments of `child.ts`, and only those for which it starts LibreOffice. Nobody can order anything else. */
export const OfficeOrder = z.union([
  z.tuple([z.literal('whole'), Old]),
  z.tuple([z.literal('whole'), Old, Letters, Letters]),
  z.tuple([z.enum(['rows', 'tables', 'begin']), Old, Order]),
  z.tuple([z.literal('inside'), z.enum([TYPES.zip, ...MESSAGE_CONTENT_TYPES]), Order]),
  z.tuple([z.literal('print'), z.enum([TYPES.docx, TYPES.xlsx, TYPES.pptx])]),
])
export type OfficeOrder = z.infer<typeof OfficeOrder>

export const OfficeAnswer = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), said: z.string() }),
  z.object({ ok: z.literal(false), why: z.enum(['too_much', 'no_room', 'broken']), said: z.string().optional() }),
])

export const OfficeState = z.object({ version: z.string().max(100), atWork: z.int().min(0), waiting: z.int().min(0), atOnce: z.int().min(1) })
export type OfficeState = z.infer<typeof OfficeState>
