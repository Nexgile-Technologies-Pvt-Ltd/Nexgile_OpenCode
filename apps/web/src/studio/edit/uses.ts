import type { PlaceOfUse } from '@nexgile/agent-spec/edit'

/** The steps, and the files without a step, that use something: each one once, however often it names it. */
export const eachOnce = (uses: readonly PlaceOfUse[]): PlaceOfUse[] => [...new Map(uses.map((use) => [`${use.file}\n${use.step?.id ?? ''}`, use])).values()]
