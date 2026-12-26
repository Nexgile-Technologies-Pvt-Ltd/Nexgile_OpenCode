/** Texts that come from outside, such as from a server or a database: how a page writes them, so that nothing in them can hide. */

import { written } from '@nexgile/agent-spec/signs'

/** Signs that change the direction, have no width, or are a second alphabet that nobody sees, are written out: `[U+202E]`. */
export const visible = (text: string): string => written(text)

/** `finance-lead`, or the address of a person. */
export const ownerName = (owner: string): string => owner.replace(/^person:/, '')
