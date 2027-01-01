/** Classes that the cards of Settings, Benefit share (CTL-11). */
export const CARD = 'flex min-w-0 flex-col rounded-lg border border-border bg-raised p-4 shadow-lift-1 sm:p-5'
/** High enough for a thumb. */
export const TALL = 'max-sm:min-h-11 pointer-coarse:min-h-11'
const FIELD = `h-9 min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${TALL}`
export const INPUT = `${FIELD} aria-invalid:border-destructive`
export const SELECT = `${FIELD} max-w-full`
