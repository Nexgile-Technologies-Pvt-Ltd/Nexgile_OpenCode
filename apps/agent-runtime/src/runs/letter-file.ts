/** The attached file in which a letter stands (#2215, docs/agents/letters-in-files.md), for whoever reads what was found there. */
import type { LetterFile } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { WORDS } from './others-data.ts'

export const InFile = z.object({
  /** Its number among the files of the run. */
  id: z.string(),
  /** Null: this caller may not read what stands there, or the file is not here any more. */
  name: z.string().nullable(),
}).nullable()

/** A name such as "Letter of Kay Lamont" says something too. */
export const fileView = (file: LetterFile | null, words: (typeof WORDS)[number]): z.input<typeof InFile> => file && { id: file.id, name: words === 'shown' ? file.name : null }
