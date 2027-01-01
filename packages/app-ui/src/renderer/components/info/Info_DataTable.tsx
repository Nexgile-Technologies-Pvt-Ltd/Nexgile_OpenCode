/**
 * Info_DataTable
 *
 * Enhanced data table for Info pages with built-in search, sort, and filter UI.
 * Wraps shadcn DataTable with Info-page styling and toolbar controls.
 */

import * as React from 'react'
import { useTranslation } from "react-i18next"
import type { ColumnDef } from '@tanstack/react-table'
import { DataTable, SortableHeader } from '@/components/ui/data-table'
import { Input } from '@/components/ui/input'
import { Spinner } from '@nexgile/ui'
import { cn } from '@/lib/utils'

export interface Info_DataTableProps<TData, TValue> {
  /** TanStack Table column definitions */
  columns: ColumnDef<TData, TValue>[]
  /** Table data */
  data: TData[]
  /** Show search input in toolbar */
  searchable?: boolean | {
    /** Placeholder text */
    placeholder?: string
    /** Column ID to search (defaults to global search) */
    column?: string
  }
  /** Max height with scroll (similar to Info_Markdown) */
  maxHeight?: number
  /** Show loading state */
  loading?: boolean
  /** Show error message */
  error?: string
  /** Empty state content */
  emptyContent?: React.ReactNode
  /**
   * Floating action rendered OVER the table header (e.g., fullscreen button).
   * Uses absolute positioning inside scroll container - appears on hover via group-hover.
   * Parent should have 'group' class for hover detection.
   */
  floatingAction?: React.ReactNode
  /** Enable tree/hierarchical rows (passed through to DataTable) */
  getSubRows?: (row: TData) => TData[] | undefined
  /** Additional class names */
  className?: string
}

/**
 * Info_DataTable - Enhanced data table for Info pages
 *
 * @example
 * ```tsx
 * const columns: ColumnDef<ToolRow>[] = [
 *   {
 *     accessorKey: 'name',
 *     header: ({ column }) => <SortableHeader column={column} title="Name" />,
 *   },
 *   // ...
 * ]
 *
 * <Info_DataTable
 *   columns={columns}
 *   data={tools}
 *   searchable={{ placeholder: 'Search tools...' }}
 *   maxHeight={400}
 * />
 * ```
 */
export function Info_DataTable<TData, TValue>({
  columns,
  data,
  searchable = false,
  maxHeight,
  loading = false,
  error,
  emptyContent,
  floatingAction,
  getSubRows,
  className,
}: Info_DataTableProps<TData, TValue>) {
  const { t } = useTranslation()
  const [searchValue, setSearchValue] = React.useState('')

  // Parse searchable prop
  const searchConfig = React.useMemo(() => {
    if (!searchable) return null
    if (searchable === true) {
      return { placeholder: t("common.search"), column: undefined }
    }
    return {
      placeholder: searchable.placeholder ?? t("common.search"),
      column: searchable.column,
    }
  }, [searchable, t])

  // Loading state
  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Spinner className="text-tertiary" />
      </div>
    )
  }

  // Error state
  if (error) {
    return (
      <div className="px-3.5 py-6 text-label text-tertiary">
        {error === 'Source requires authentication' ? (
          <span>{t('sourceInfo.authenticateToViewData')}</span>
        ) : (
          <span>{error}</span>
        )}
      </div>
    )
  }

  // Column content pads 6px (cell) + 10px (content); the first column trims its cell to 4px so
  // the first column lands on the card inset (14px), like Info_Table rows and settings rows.
  const table = (
    <DataTable
      columns={columns}
      data={data}
      globalFilter={searchConfig?.column ? undefined : searchValue}
      filterColumn={searchConfig?.column}
      filterValue={searchConfig?.column ? searchValue : undefined}
      emptyContent={emptyContent}
      getSubRows={getSubRows}
      bodyMaxHeight={maxHeight}
      noBorder
      noWrapper
    />
  )
  const firstColumnInset = '[&_th:first-child]:pl-1 [&_td:first-child]:pl-1'

  if (maxHeight) {
    // The header stays above the rows, which scroll under it within maxHeight, so their scrollbar starts
    // below the header (DataTable bodyMaxHeight). The floating action sits at
    // the header's right end, where the last title leaves room for it: in a narrow window it would lie on the title.
    return (
      <div className={cn('relative', firstColumnInset, floatingAction && '[&_th:last-child]:pr-10', className)}>
        {floatingAction && (
          <div className="absolute top-2.5 right-1.5 z-20">
            {floatingAction}
          </div>
        )}
        {table}
      </div>
    )
  }

  // No height of its own (a fullscreen overlay): the page scrolls it, and the table scrolls sideways alone.
  return (
    <div className={className}>
      {/* Floating action - sticky positioned to stay at top-right while the page scrolls.
          Height 0 ensures it doesn't add vertical space to the layout. */}
      {floatingAction && (
        <div className="sticky top-2.5 float-right mr-1.5 z-20 h-0">
          {floatingAction}
        </div>
      )}
      <div className={cn('overflow-x-auto', firstColumnInset)}>
        {table}
      </div>
    </div>
  )
}

// Re-export SortableHeader for convenience
export { SortableHeader } from '@/components/ui/data-table'

/** Column header text: quiet 12px tertiary (plain and sortable headers read the same). */
export const INFO_TABLE_HEADER_CLASS = 'text-label-sm font-medium text-tertiary'
/** Extra classes for SortableHeader buttons so they match plain headers */
export const INFO_TABLE_SORTABLE_HEADER_CLASS = 'text-label-sm text-tertiary hover:text-foreground'
export type { ColumnDef } from '@tanstack/react-table'
