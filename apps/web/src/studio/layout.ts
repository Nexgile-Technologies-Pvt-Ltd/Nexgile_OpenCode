/** Shared surfaces for Studio pages. Editor panes keep their own scrolling and sizing. */
/** A word that is longer than its line, such as in the name of a project or a unit, breaks: no text makes a page wider than the screen. `tour-room`: the end can be scrolled out from under the
 *  card of a tour. */
export const STUDIO_PAGE = 'tour-room flex w-full min-w-0 max-w-full flex-col gap-4 px-4 pt-3 pb-4 font-sans wrap-break-word text-foreground sm:gap-7 sm:px-8 sm:pt-6 sm:pb-10'
export const PAGE_STACK = 'flex w-full min-w-0 max-w-full flex-col gap-4 text-label'
export const CARD = 'flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-4 shadow-lift-1 sm:p-5'
export const SECTION_TITLE = 'text-label-lg font-semibold outline-none wrap-anywhere'
export const SUMMARY = 'flex w-full cursor-pointer list-none items-center justify-between gap-2 rounded-lg border border-border bg-sunken px-3 py-2 text-label-sm font-medium hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent after:size-2 after:shrink-0 after:-translate-y-0.5 after:rotate-45 after:border-r-2 after:border-b-2 after:border-current [details[open]>&]:after:translate-y-0.5 [details[open]>&]:after:rotate-225 [&::-webkit-details-marker]:hidden'
/** One thing that the page of a project says, above what it is about. */
export const LINE = 'flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-3 py-2 text-label-sm sm:px-4'
export const ICON_TILE = 'grid size-10 shrink-0 place-items-center rounded-xl bg-accent-tint text-accent'
/** The field of a filter or a search above a list. */
export const FILTER_FIELD = 'min-w-0 rounded-lg border border-[color:var(--border-control)] bg-background px-2 text-label outline-none focus-visible:ring-2 focus-visible:ring-accent aria-[invalid]:border-destructive'
