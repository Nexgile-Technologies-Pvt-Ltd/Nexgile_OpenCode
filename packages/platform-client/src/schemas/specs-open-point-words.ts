/** What a person writes of an open point (`specs-open-points.ts`), apart from it because the answer to a difference has it too (MAP-5). */
import { z } from 'zod'
import { BIDI_CONTROLS_MESSAGE, noBidiControls } from './common.ts'

export const OPEN_POINT_TITLE_CHARS = 300
export const RELIED_ON_BY_CHARS = 1000

const MULTI_LINE = /^(?:[^\p{Cc}]|[\t\n\r])*$/u
const MULTI_LINE_MESSAGE = 'must not contain control characters other than line breaks and tabs'

export const linesOfText = (max: number) => z.string().trim().min(1).max(max).regex(MULTI_LINE, { message: MULTI_LINE_MESSAGE })
/** An empty text is no text. */
export const linesOrNull = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(MULTI_LINE, { message: MULTI_LINE_MESSAGE })
    .nullable()
    .transform((s) => (s ? s : null))

/** One line that says what a point is about. */
export const OpenPointTitle = z.string().trim().min(1).max(OPEN_POINT_TITLE_CHARS).regex(/^[^\p{Cc}]*$/u, { message: 'must be one line' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
/** Who relies on what looks wrong. */
export const ReliedOnBy = linesOrNull(RELIED_ON_BY_CHARS)
