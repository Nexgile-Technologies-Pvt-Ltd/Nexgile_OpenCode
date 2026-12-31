/**
 * DPH-8: what the agent took from a picture, from the notes of a meeting or from the words of a question, before it writes.
 *
 * An answer of Ask the agent shows it as lists (`AgentChatMessage.taken`): for each picture, page or file one, with a line
 * for each field, button, column, state, message and number that it saw, or for each thing that the notes say. A person
 * leaves lines out and adds others, answers the questions beside it, and only then the agent writes. A criterion names the
 * line it comes from, so its source says "picture, button Approve" and opens the picture with that part marked.
 *
 * A line has an id that is unique in its chat (`L4`), and a list one that is unique in its answer (`S1`).
 */
import { z } from 'zod'
import { Id } from './common.ts'

export const TAKEN_LINE_KINDS = ['field', 'button', 'column', 'state', 'message', 'number', 'fact'] as const
export type TakenLineKind = (typeof TAKEN_LINE_KINDS)[number]
/** `fact`: what notes say, or a sentence that stands in a picture (a whiteboard). The others are the parts that a screen is made of. */

export const TAKEN_LIMITS = {
  /** Lists of one answer: pictures, pages, files and the question itself. */
  lists: 10,
  /** Lines of one list, and of all lists of one answer. */
  linesPerList: 80,
  lines: 200,
  nameChars: 120,
  saysChars: 300,
  quoteChars: 1000,
  /** Lines that a person adds to one answer's lists. */
  added: 20,
  addedChars: 300,
} as const

const L = TAKEN_LIMITS

/** Where a part is in its picture, in percent of its width and height. */
export const TakenBox = z.strictObject({
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  width: z.number().min(0).max(100),
  height: z.number().min(0).max(100),
})
export type TakenBox = z.infer<typeof TakenBox>

export const TakenLineId = z.string().regex(/^L[1-9]\d{0,3}$/)
export const TakenListId = z.string().regex(/^S[1-9]\d?$/)

export const TakenLine = z.strictObject({
  id: TakenLineId,
  kind: z.enum(TAKEN_LINE_KINDS),
  /** What it is called there: `Approve`, `Amount`; '' for something without a name. */
  name: z.string().max(L.nameChars),
  /** What the picture or the notes say of it; '' when the name is all. */
  says: z.string().max(L.saysChars),
  /** Of a picture: where it is; null when the agent could not say. */
  box: TakenBox.nullable(),
  /** Of a file with words: the words it rests on. */
  quote: z.string().max(L.quoteChars).nullable(),
  /** Nothing explains it: the answer asks. */
  unclear: z.boolean(),
  /** The lines of other lists that say something else about the same thing: the answer asks. */
  differs: z.array(TakenLineId).max(10),
  /** The criterion that rests on it, found when the list was made (the same picture was used before) or written since; `documentId` is null for a page that is only proposed. */
  at: z.strictObject({ anchor: z.string().max(200), title: z.string().max(300), documentId: Id.nullable() }).nullable(),
})
export type TakenLine = z.infer<typeof TakenLine>

export const TAKEN_FROM = ['attachment', 'knowledge', 'frame', 'message'] as const
export type TakenFrom = (typeof TAKEN_FROM)[number]

export const TakenList = z.strictObject({
  id: TakenListId,
  from: z.enum(TAKEN_FROM),
  /** The attached file, the knowledge file or the frame; null for the question's own words. */
  refId: Id.nullable(),
  /** The version of the knowledge file, or of the frame. */
  version: z.number().int().min(1).nullable(),
  /** The page of a PDF, or the picture inside a file. */
  page: z.number().int().min(1).nullable(),
  picture: z.number().int().min(1).nullable(),
  /** The file's or the frame's name; '' for the question's own words. */
  name: z.string().max(300),
  /** Somebody looked at it as a picture: its parts have a place in it. */
  isPicture: z.boolean(),
  width: z.number().int().min(1).nullable(),
  height: z.number().int().min(1).nullable(),
  lines: z.array(TakenLine).max(L.linesPerList),
  /** Lines that the agent named again although the person had left them out in this chat: they are not in `lines`. */
  leftOut: z.number().int().min(0),
})
export type TakenList = z.infer<typeof TakenList>

export const AgentChatTaken = z.array(TakenList).min(1).max(L.lists)
export type AgentChatTaken = z.infer<typeof AgentChatTaken>

/** What the person made of the lists: the lines they left out, and what they added to a list. */
export const AgentChatTakenAnswer = z.strictObject({
  struck: z.array(TakenLineId).max(L.lines).default([]),
  added: z
    .array(
      z.strictObject({
        list: TakenListId,
        text: z
          .string()
          .max(L.addedChars * 2)
          .refine((t) => t.trim().length > 0, { message: 'must not be empty' })
          .refine((t) => [...t.trim()].length <= L.addedChars, { message: `must be at most ${L.addedChars} characters` }),
      }),
    )
    .max(L.added)
    .default([]),
  /** The attached pictures are kept in the project's Knowledge, so that everybody who reads the page can open what its criteria rest on. */
  keepPictures: z.boolean().optional(),
})
export type AgentChatTakenAnswer = z.infer<typeof AgentChatTakenAnswer>

/** The part of a picture that a source of a requirement names (`RequirementSource.part`). */
export const PicturePart = z.strictObject({
  kind: z.enum(TAKEN_LINE_KINDS),
  name: z.string().max(L.nameChars),
  says: z.string().max(L.saysChars),
  box: TakenBox.nullable(),
  page: z.number().int().min(1).nullable(),
  picture: z.number().int().min(1).nullable(),
  width: z.number().int().min(1).nullable(),
  height: z.number().int().min(1).nullable(),
})
export type PicturePart = z.infer<typeof PicturePart>

/** What one list holds, counted: `4 fields, 3 buttons, 2 messages`. */
export function takenCounts(lines: readonly Pick<TakenLine, 'kind'>[]): Array<{ kind: TakenLineKind; count: number }> {
  return TAKEN_LINE_KINDS.flatMap((kind) => {
    const count = lines.filter((l) => l.kind === kind).length
    return count > 0 ? [{ kind, count }] : []
  })
}
