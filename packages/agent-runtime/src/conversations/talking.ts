/** Small things that everything about conversations uses. */
import type { TalkRefusal, TalkRefused } from './types.ts'

export const refused = (reason: TalkRefusal, message: string): TalkRefused => ({ kind: 'refused', reason, message })

/** What a reader sees of a text: the values in the place of the signs that they may read. */
export type Shown = (text: string) => Promise<string>
