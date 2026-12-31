/**
 * TRC-6: the text of a knowledge file as agents read it, in one of its versions, and the passage that an address leads to.
 * `specs.knowledge.text` answers it part by part, from the passage on when one is asked for.
 *
 * A passage has an id: that of a requirement's source or of what an answer of the agent cites. It is looked for by its words,
 * never by its position, so an address still leads to it when the file was read anew. A search hit has a number, which is
 * known until the file is read anew.
 */
import { z } from 'zod'
import { Id } from './common.ts'
import { KNOWLEDGE_CHAPTER_ABOUT_CHARS } from './knowledge-outline.ts'

/** Parts of a text in one answer (each at most 1,500 characters), and before the passage that is asked for. */
export const KNOWLEDGE_TEXT_PARTS = 40
export const KNOWLEDGE_TEXT_PARTS_BEFORE = 4
/** Headings in the table of contents; a longer file shows its upper levels only. */
export const KNOWLEDGE_CONTENTS_MAX = 1_000

/** The words that a flag of a page quotes which nobody took over yet: the page of the run and the number of the flag. */
export const WaitingFlagPassage = z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.\d{1,3}$/i)

export const KnowledgeTextQuery = z.strictObject({
  /** The version to read; without it, the last one that was read. */
  version: z.coerce.number().int().min(1).max(2_147_483_647).optional(),
  /** The id of a passage or of a comment that quotes it, the number of a search hit, or a flag that waits with its page. */
  passage: z.union([Id, z.string().regex(/^\d{1,18}$/), WaitingFlagPassage]).optional(),
  /** The first part of the answer; without it, the start, or a little before the passage. */
  from: z.coerce.number().int().min(0).max(1_000_000).optional(),
})
export type KnowledgeTextQuery = z.infer<typeof KnowledgeTextQuery>

/**
 * SRC-16: why words of a file are left out of its text: they speak to an AI, or a person who opens the file does not see
 * them. In the text, which is what agents read, stands `[left out 3: speaks to an AI]` in their place.
 */
export const KNOWLEDGE_LEFT_OUT_WORDS = { speaks_to_ai: 'speaks to an AI', unseen: 'not visible in the file' } as const
export type KnowledgeLeftOutWhy = keyof typeof KNOWLEDGE_LEFT_OUT_WORDS
export const knowledgeLeftOutMark = (n: number, why: KnowledgeLeftOutWhy): string => `[left out ${n}: ${KNOWLEDGE_LEFT_OUT_WORDS[why]}]`
export const KNOWLEDGE_LEFT_OUT_MARKS = new RegExp(`\\[left out (\\d{1,6}): (?:${Object.values(KNOWLEDGE_LEFT_OUT_WORDS).join('|')})\\]`, 'g')
/** Characters that are kept of the words that were left out of one place. */
export const KNOWLEDGE_LEFT_OUT_CHARS = 2_000

/** KB-1: the line that names an image in its text, for an agent that can look at it. It says nothing of what the image shows. */
export const knowledgeImageLine = (name: string, facts: string): string => `Image ${name} (${facts}): look at it with view_knowledge_image.`
const KNOWLEDGE_IMAGE_LINE = /^Image [^\n]*: look at it with view_knowledge_image\.\s*/
/** The text of an image without that line, for a person and for a prompt: its description, and the words that were read on it. */
export const withoutKnowledgeImageLine = (text: string): string => text.replace(KNOWLEDGE_IMAGE_LINE, '')

/** Words that were left out, for the people who read the file. */
export const KnowledgeLeftOut = z.strictObject({
  /** Its number in the text. */
  n: z.number().int().min(1),
  why: z.enum(['speaks_to_ai', 'unseen']),
  /** As the file has them; the start of long ones. */
  words: z.string().max(KNOWLEDGE_LEFT_OUT_CHARS),
})
export type KnowledgeLeftOut = z.infer<typeof KnowledgeLeftOut>

export const KnowledgeTextPart = z.strictObject({
  /** Its place in the text, counted from 0. */
  part: z.number().int().min(0),
  /** The headings that begin before it, outermost first. */
  headings: z.array(z.strictObject({ depth: z.number().int().min(1), text: z.string() })),
  text: z.string(),
  /** The page of the file it starts on; null for a file without pages, and for one read before pages were kept. */
  page: z.number().int().min(1).nullable(),
  /** SRC-16: what the marks in its text and headings stand for; absent for most. */
  leftOut: z.array(KnowledgeLeftOut).optional(),
})
export type KnowledgeTextPart = z.infer<typeof KnowledgeTextPart>

/** A place in the text: a part, and the character in it. */
const Place = z.strictObject({ part: z.number().int().min(0), at: z.number().int().min(0) })
export type KnowledgeTextPlace = z.infer<typeof Place>

export const KnowledgeTextPassage = z.strictObject({
  /**
   * `marked`: its words stand from `start` to `end`. `heading`: only the heading above it is known, at `start`. `changed`: this
   * version does not have its words; `start` and `end` say where the ones that took their place stand, when that is known.
   * `not_kept`: nothing is known of it any more.
   */
  state: z.enum(['marked', 'heading', 'changed', 'not_kept']),
  /** What it says, as the file wrote it; null for `heading` and `not_kept`. */
  quote: z.string().nullable(),
  headingPath: z.array(z.string()),
  /** The first and the last page that it can stand on; null when they are not known. */
  page: z.number().int().min(1).nullable(),
  pageTo: z.number().int().min(1).nullable(),
  start: Place.nullable(),
  end: Place.nullable(),
})
export type KnowledgeTextPassage = z.infer<typeof KnowledgeTextPassage>

export const KnowledgeText = z.strictObject({
  /** The version this text is of. */
  version: z.number().int().min(1),
  /** The file's newest version: a higher number means that there is a newer one. */
  currentVersion: z.number().int().min(1),
  /** False: the version that was asked for is not kept, or its text is not; this is the last one that was read. */
  kept: z.boolean(),
  /** Parts of the whole text; 0 for a file without any. */
  total: z.number().int().min(0),
  parts: z.array(KnowledgeTextPart).max(KNOWLEDGE_TEXT_PARTS),
  contents: z
    .array(
      z.strictObject({
        part: z.number().int().min(0),
        depth: z.number().int().min(1),
        text: z.string(),
        page: z.number().int().min(1).nullable(),
        /** TRC-8: what an agent wrote of the chapter; absent for most. */
        about: z.string().max(KNOWLEDGE_CHAPTER_ABOUT_CHARS).optional(),
      }),
    )
    .max(KNOWLEDGE_CONTENTS_MAX),
  /** Headings that the table of contents leaves out. */
  contentsLeftOut: z.number().int().min(0),
  /** Null when none was asked for. */
  passage: KnowledgeTextPassage.nullable(),
})
export type KnowledgeText = z.infer<typeof KnowledgeText>
