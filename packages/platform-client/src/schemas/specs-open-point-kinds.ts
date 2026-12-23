/** The kinds and states of an open point (`specs-open-points.ts`), apart from it because a requirement's source names them too. */

/** `contradiction`: two sources, or a source and a document, say different things. `assumption` (REG-4): nobody knows the answer yet, and the team goes on with a guess. */
export const OPEN_POINT_KINDS = ['contradiction', 'assumption'] as const
export type OpenPointKind = (typeof OPEN_POINT_KINDS)[number]

/** A contradiction ends `decided`, an assumption `confirmed` or `wrong`, both `dismissed` when there was nothing to settle. */
export const OPEN_POINT_STATES = ['proposed', 'open', 'decided', 'confirmed', 'wrong', 'dismissed'] as const
export type OpenPointState = (typeof OPEN_POINT_STATES)[number]
/** The states a point ends in with an answer. */
export const OPEN_POINT_SETTLED_STATES = ['decided', 'confirmed', 'wrong'] as const satisfies readonly OpenPointState[]
export const isSettledPoint = (state: OpenPointState): boolean => (OPEN_POINT_SETTLED_STATES as readonly OpenPointState[]).includes(state)
