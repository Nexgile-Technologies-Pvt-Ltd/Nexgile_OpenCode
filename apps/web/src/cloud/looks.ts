/** How cards, fields and links look on the pages of Cowork that open late (Security, the wikis of repositories). */
export const CARD = 'min-w-0 rounded-xl border border-border bg-raised'
export const LABEL = 'text-label-sm font-medium'
export const FIELD = 'min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label outline-none focus-visible:ring-2 focus-visible:ring-accent aria-[invalid]:border-destructive'
export const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-accent'
export const LINK = `rounded-sm text-label-sm font-medium text-accent hover:text-foreground ${FOCUS}`
/** The link to a guide, or to the next step, stands alone, so a thumb needs room for it. */
export const GUIDE_LINK = `${LINK} max-sm:inline-flex max-sm:min-h-11 max-sm:items-center`
