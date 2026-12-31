/** The words that people note about agents: how a name, a tag and a text have to look, and when two names are the same (LIB-1, BLD-3). */
import { z } from 'zod'
import { BIDI_CONTROLS_MESSAGE, noBidiControls } from './common.ts'

/** One line, and no half of a character that takes two places. */
export const NoControls = /^[^\p{Cc}\p{Cs}\u2028\u2029]*$/u
/** The same with new lines. */
export const Printed = /^(?:[^\p{Cc}\p{Cs}]|[\t\n\r])*$/u
/** One line that a person typed, as it was typed. */
export const line = (max: number) => z.string().trim().min(1).max(max).regex(NoControls, { message: 'must be one line' }).refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
export const words = (max: number) => z.string().trim().min(1).max(max).regex(Printed, { message: 'has a character that nobody can see' }).refine(noBidiControls, BIDI_CONTROLS_MESSAGE)

/** Two names are the same when only capital letters or the way in which a letter is written are different: `EU only`, `eu Only`. */
export const registryKeyOf = (name: string): string => name.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()
