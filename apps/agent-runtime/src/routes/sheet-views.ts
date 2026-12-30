/** What a page gets of a sheet beside a conversation (TLK-1): docs/agents/sheets.md is the page. */
import { SheetContentSchema } from '@nexgile/agent-spec/sheet-schemas'
import { SHEET_KINDS } from '@nexgile/agent-spec/sheets'
import { z } from 'zod'
import { Time } from '../http/fields.ts'

export const SheetVersion = z.object({
  /** 1 is the first, and each next one has the next number, whoever has made it. */
  version: z.int(),
  /** Null: nobody has given it a title, or nobody can read it any more. */
  title: z.string().nullable(),
  kind: z.enum(SHEET_KINDS),
  by: z.enum(['agent', 'person']),
  /** The version that it was made from. Null: it is the first. */
  basedOn: z.int().nullable(),
  at: Time,
  /** The message of the person for which the agent has made it, or after which the person has changed it. */
  turn: z.int(),
  /** Bytes of what stands in it. */
  size: z.int(),
  /** Of a table or a chart: the columns, how many lines it has, and how many cells people have changed by hand. */
  columns: z.array(z.object({ title: z.string(), unit: z.string().optional() })).readonly().optional(),
  lines: z.int().optional(),
  byHand: z.int().optional(),
  /** Of a chart: its form. */
  form: z.string().optional(),
})
export const SheetInTalk = SheetVersion.extend({ /** Its number in the conversation. */ sheet: z.int(), /** So many versions of it are there. This one is the newest. */ versions: z.int() })
export const WholeSheet = SheetVersion.extend({
  sheet: z.int(),
  /** Null: nobody can read it any more. */
  content: SheetContentSchema.nullable(),
})
export const SheetWithVersions = WholeSheet.extend({ /** All that are there, the oldest first. */ versions: z.array(SheetVersion) })
