/**
 * A name as the service takes it. A name that was copied from a document can hold signs that nobody sees, such as those that turn the
 * direction of a text. The service refuses them, and nobody could find what is wrong with the name.
 */
import { withoutBidiControls } from '@nexgile/platform-client'

export const nameOf = (typed: string): string => withoutBidiControls(typed).replace(/\p{Cc}+/gu, ' ').trim()
/** The same for a text of several lines. */
export const textOf = (typed: string): string => withoutBidiControls(typed).replace(/\r\n?/g, '\n').trim()
