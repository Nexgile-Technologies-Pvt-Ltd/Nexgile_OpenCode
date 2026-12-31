/**
 * A small table in a card (BLD-3): with room it is a table, and in a narrow card each row is a block with the names of its columns in it. The card
 * is an `@container`. The roles stand in the page once more, because a table that is drawn as blocks is no table for some screen readers.
 */
export const SMALL_TABLE = {
  table: 'block w-full min-w-0 text-label-sm @min-[22rem]:table @min-[22rem]:table-fixed',
  head: 'sr-only @min-[22rem]:not-sr-only @min-[22rem]:table-header-group',
  column: 'text-start align-bottom font-medium text-secondary wrap-anywhere @min-[22rem]:border-b @min-[22rem]:border-border @min-[22rem]:py-1.5 @min-[22rem]:pe-3',
  body: 'block @min-[22rem]:table-row-group',
  row: 'grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-0.5 border-b border-border py-2 last:border-b-0 @min-[22rem]:table-row',
  cell: 'col-start-1 min-w-0 wrap-anywhere text-start font-normal @min-[22rem]:table-cell @min-[22rem]:py-2 @min-[22rem]:pe-3 @min-[22rem]:align-top',
  buttons: 'col-start-2 row-start-1 row-end-4 text-end @min-[22rem]:table-cell @min-[22rem]:py-1 @min-[22rem]:align-top',
  /** The name of the column, in front of what stands there. */
  label: 'text-secondary @min-[22rem]:hidden',
} as const
