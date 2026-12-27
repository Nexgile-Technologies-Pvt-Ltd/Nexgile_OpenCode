export const SPECS_PANEL = 'rounded-xl border border-border bg-raised shadow-lift-1'
export const SPECS_PAGE = 'flex w-full min-w-0 max-w-full flex-col gap-4 px-4 pt-3 pb-6 font-sans text-foreground sm:gap-6 sm:px-8 sm:pt-6 sm:pb-10'
export const SPECS_CONTROL = 'min-h-11 rounded-lg'
export const SPECS_FIELD = `${SPECS_CONTROL} w-full border bg-background px-3 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent [&:not([aria-invalid=true])]:border-[color:var(--border-control)] aria-invalid:border-destructive`

export const SPECS_LIST = 'flex min-w-0 flex-col divide-y divide-border rounded-md border border-border'
export const SPECS_LINK = 'rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
export const SPECS_LINK_WRAP = `min-w-0 wrap-anywhere ${SPECS_LINK}`
export const SPECS_LINK_ACTION = `${SPECS_LINK} disabled:opacity-60`
export const SPECS_SELECT = 'h-8 rounded-md border border-border bg-background px-2 text-label-sm'
export const SPECS_FILTER_SELECT = `${SPECS_SELECT} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60`
export const SPECS_BADGE = 'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-label-sm'
export const SPECS_SIDE = `${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`
export const SPECS_SECTION = `${SPECS_SIDE} sm:p-5`
/** The heading of a panel, with its icon. */
export const SPECS_HEADING = 'flex min-w-0 items-center gap-2 text-label-lg font-semibold'
export const SPECS_HEADING_ICON = 'size-4 shrink-0 text-accent'
export const SPECS_LABEL = 'text-label-sm font-medium text-foreground'
/** A text of several lines, drawn as `SPECS_FIELD`. */
export const SPECS_AREA = `${SPECS_FIELD} py-2.5`
