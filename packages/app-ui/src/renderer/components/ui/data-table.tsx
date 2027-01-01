import { matchesSearchQuery } from '@nexgile/shared/search'
import * as React from 'react'
import type {
  ColumnDef,
  ColumnFiltersState,
  ColumnSizingState,
  SortingState,
  PaginationState,
  ExpandedState,
  Column,
  Header,
  Row,
  Table as TableInstance,
} from '@tanstack/react-table'
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  getPaginationRowModel,
  getExpandedRowModel,
  useReactTable,
} from '@tanstack/react-table'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useSplitHeaderTable } from '@/components/ui/split-header-table'
import { cn } from '@/lib/utils'
import { useTranslation } from 'react-i18next'

interface DataTableProps<TData, TValue> {
  columns: ColumnDef<TData, TValue>[]
  data: TData[]
  /** Global filter value (searches across all columns) */
  globalFilter?: string
  /** Column ID to apply column-specific filter to */
  filterColumn?: string
  /** Column-specific filter value */
  filterValue?: string
  /** Custom class for the table container */
  className?: string
  /** Empty state content */
  emptyContent?: React.ReactNode
  /** Callback to get table instance for external control */
  onTableReady?: (table: TableInstance<TData>) => void
  /** Skip the border wrapper (when parent provides it) */
  noBorder?: boolean
  /** Skip the table overflow wrapper (required for sticky headers) */
  noWrapper?: boolean
  /** Enable pagination */
  pagination?: boolean
  /** Page size when pagination is enabled (default: 50) */
  pageSize?: number
  /**
   * Enable tree/hierarchical rows. Provide a function that returns child rows.
   * When set, rows can be expanded/collapsed. All rows start expanded by default.
   */
  getSubRows?: (row: TData) => TData[] | undefined
  /** Initial expanded state (default: all expanded when getSubRows is provided) */
  defaultExpanded?: boolean
  /**
   * The rows scroll within this height under a header that stays above them, so the scrollbar starts
   * below the header (and the header follows the rows sideways).
   */
  bodyMaxHeight?: number
}

interface ColumnMeta {
  fillWidth?: boolean
  truncate?: boolean
  maxWidth?: string
}

/** The classes of `Table`'s <table>, for split mode's two tables */
const TABLE_CLASS = 'caption-bottom text-sm border-separate border-spacing-0'

export function DataTable<TData, TValue>({
  columns,
  data,
  globalFilter,
  filterValue,
  filterColumn,
  className,
  emptyContent,
  onTableReady,
  noBorder = false,
  noWrapper = false,
  pagination: paginationEnabled = false,
  pageSize = 50,
  getSubRows,
  defaultExpanded = true,
  bodyMaxHeight,
}: DataTableProps<TData, TValue>) {
  const { t } = useTranslation()
  const [sorting, setSorting] = React.useState<SortingState>([])
  const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>([])
  const [columnSizing, setColumnSizing] = React.useState<ColumnSizingState>({})
  const [internalGlobalFilter, setInternalGlobalFilter] = React.useState('')
  const [pagination, setPagination] = React.useState<PaginationState>({
    pageIndex: 0,
    pageSize,
  })
  // Tree expand state: default to all expanded when getSubRows is provided
  const [expanded, setExpanded] = React.useState<ExpandedState>(
    getSubRows && defaultExpanded ? true : {}
  )

  // Sync external global filter and reset pagination
  React.useEffect(() => {
    if (globalFilter !== undefined) {
      setInternalGlobalFilter(globalFilter)
      // Reset to first page when filter changes
      if (paginationEnabled) {
        setPagination(prev => ({ ...prev, pageIndex: 0 }))
      }
    }
  }, [globalFilter, paginationEnabled])

  // Update column filter when filterValue changes
  React.useEffect(() => {
    if (filterColumn && filterValue !== undefined) {
      setColumnFilters([{ id: filterColumn, value: filterValue }])
    } else if (filterColumn) {
      setColumnFilters([])
    }
  }, [filterValue, filterColumn])

  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    ...(paginationEnabled && { getPaginationRowModel: getPaginationRowModel() }),
    // Tree/expand support: only enabled when getSubRows is provided
    ...(getSubRows && { getExpandedRowModel: getExpandedRowModel(), getSubRows }),
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnSizingChange: setColumnSizing,
    onGlobalFilterChange: setInternalGlobalFilter,
    ...(paginationEnabled && { onPaginationChange: setPagination }),
    ...(getSubRows && { onExpandedChange: setExpanded }),
    // Match all query words across searchable cells; keep explicit column sorting.
    globalFilterFn: (row, _columnId, value) => matchesSearchQuery(String(value ?? ''),
      ...row.getAllCells().filter(cell => cell.column.getCanGlobalFilter()).map(cell => {
        const text = cell.getValue()
        return typeof text === 'string' || typeof text === 'number' ? String(text) : undefined
      })),
    defaultColumn: {
      filterFn: (row, columnId, value) => matchesSearchQuery(String(value ?? ''), String(row.getValue(columnId) ?? '')),
    },
    enableColumnResizing: true,
    columnResizeMode: 'onChange',
    state: {
      sorting,
      columnFilters,
      columnSizing,
      globalFilter: internalGlobalFilter,
      ...(paginationEnabled && { pagination }),
      ...(getSubRows && { expanded }),
    },
  })

  // Expose table instance
  React.useEffect(() => {
    onTableReady?.(table)
  }, [table, onTableReady])

  // Split mode: the header sits above a body that scrolls on its own (see useSplitHeaderTable). The two
  // <table>s are presentation only; the roles below make them one table for assistive technology.
  const split = bodyMaxHeight !== undefined
  const role = (name: string) => (split ? name : undefined)
  const leafColumns = table.getVisibleLeafColumns()
  const splitRefs = useSplitHeaderTable(leafColumns.map(column => column.id).join('|'))

  const headerCellStyle = (header: Header<TData, unknown>): React.CSSProperties => {
    const meta = header.column.columnDef.meta as ColumnMeta | undefined
    // Only apply explicit width if user has resized or there's a minSize
    const hasResized = columnSizing[header.id] !== undefined
    return {
      width: hasResized ? header.getSize() : undefined,
      minWidth: header.column.columnDef.minSize,
      maxWidth: meta?.maxWidth,
    }
  }
  const headerContent = (header: Header<TData, unknown>, resizable: boolean) => (
    <div className="flex items-center">
      <div className="flex-1">
        {header.isPlaceholder
          ? null
          : flexRender(
              header.column.columnDef.header,
              header.getContext()
            )}
      </div>
      {resizable && header.column.getCanResize() && (
        <div
          onMouseDown={header.getResizeHandler()}
          onTouchStart={header.getResizeHandler()}
          className={cn(
            'absolute right-0 top-0 h-full w-1 cursor-col-resize select-none touch-none',
            'opacity-0 hover:opacity-100 transition-opacity',
            'bg-border',
            header.column.getIsResizing() && 'opacity-100 bg-accent'
          )}
        />
      )}
    </div>
  )

  const headerRows = table.getHeaderGroups().map((headerGroup) => (
    <TableRow key={headerGroup.id} role={role('row')}>
      {headerGroup.headers.map((header) => {
        const meta = header.column.columnDef.meta as ColumnMeta | undefined
        return (
          <TableHead
            key={header.id}
            role={role('columnheader')}
            className={cn(meta?.fillWidth && 'w-full')}
            style={headerCellStyle(header)}
          >
            {headerContent(header, true)}
          </TableHead>
        )
      })}
    </TableRow>
  ))

  // Split mode: the body's own copy of the header row, never seen, so each column is as wide as its
  // header needs (same content and side padding as TableHead, no height).
  const lastHeaderGroup = table.getHeaderGroups().at(-1)
  const measureRow = split && lastHeaderGroup && (
    <tr data-measure-row="" className="invisible">
      {lastHeaderGroup.headers.map((header) => {
        const meta = header.column.columnDef.meta as ColumnMeta | undefined
        return (
          <th
            key={header.id}
            className={cn('px-1.5 py-0 text-left align-middle font-medium whitespace-nowrap [&:has([role=checkbox])]:pr-0', meta?.fillWidth && 'w-full')}
            style={headerCellStyle(header)}
          >
            <div className="h-0 overflow-hidden">{headerContent(header, false)}</div>
          </th>
        )
      })}
    </tr>
  )

  const tableBody = (
    <TableBody role={split ? 'none' : undefined}>
      {table.getRowModel().rows?.length ? (
        table.getRowModel().rows.map((row) => (
          <TableRow
            key={row.id}
            role={role('row')}
            data-state={row.getIsSelected() && 'selected'}
          >
            {row.getVisibleCells().map((cell) => {
              const meta = cell.column.columnDef.meta as ColumnMeta | undefined
              const minSize = cell.column.columnDef.minSize
              const currentSize = cell.column.getSize()
              const hasResized = columnSizing[cell.column.id] !== undefined
              return (
                <TableCell
                  key={cell.id}
                  role={role('cell')}
                  className={cn(
                    meta?.fillWidth && 'w-full',
                    meta?.truncate && 'overflow-hidden'
                  )}
                  style={{
                    width: hasResized ? currentSize : undefined,
                    minWidth: minSize,
                    maxWidth: meta?.maxWidth,
                  }}
                >
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </TableCell>
              )
            })}
          </TableRow>
        ))
      ) : (
        <TableRow role={role('row')}>
          <TableCell
            role={role('cell')}
            colSpan={columns.length}
            className="h-24 text-center"
          >
            {emptyContent ?? t('dataTable.noResults')}
          </TableCell>
        </TableRow>
      )}
    </TableBody>
  )

  const tableContent = (
    <Table noWrapper={noWrapper}>
      <TableHeader>{headerRows}</TableHeader>
      {tableBody}
    </Table>
  )

  const paginationControls = paginationEnabled && table.getPageCount() > 1 && (
    <div className="flex items-center justify-between px-2 py-3 border-t border-border">
      <div className="text-sm text-muted-foreground">
        {t('dataTable.total', { number: table.getFilteredRowModel().rows.length })}
      </div>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => table.previousPage()}
          disabled={!table.getCanPreviousPage()}
        >
          {t('dataTable.previous')}
        </Button>
        <span className="text-sm text-muted-foreground">
          {t('dataTable.page', { page: table.getState().pagination.pageIndex + 1, pages: table.getPageCount() })}
        </span>
        <Button
          variant="outline"
          size="sm"
          onClick={() => table.nextPage()}
          disabled={!table.getCanNextPage()}
        >
          {t('dataTable.next')}
        </Button>
      </div>
    </div>
  )

  if (split) {
    return (
      <div role="table" className={cn('w-full', className)}>
        {/* The line under the header runs the full width, over the body's scrollbar too */}
        <div ref={splitRefs.headerScrollRef} className="overflow-hidden shadow-bottom-border">
          <table ref={splitRefs.headerTableRef} role="presentation" className={cn(TABLE_CLASS, 'table-fixed')}>
            <colgroup>
              {leafColumns.map(column => <col key={column.id} />)}
            </colgroup>
            <TableHeader role="rowgroup">{headerRows}</TableHeader>
          </table>
        </div>
        {/* The rows' group, and focusable so they scroll from the keyboard too (axe: scrollable-region-focusable;
            a focusable element in a table must have a table role, so the group is this box, not its tbody) */}
        <div
          ref={splitRefs.bodyScrollRef}
          data-table-body-scroll=""
          role="rowgroup"
          tabIndex={0}
          className="overflow-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          style={{ maxHeight: bodyMaxHeight }}
        >
          <table ref={splitRefs.bodyTableRef} role="presentation" className={cn(TABLE_CLASS, 'w-full')}>
            <thead aria-hidden="true">{measureRow}</thead>
            {tableBody}
          </table>
        </div>
        {paginationControls}
      </div>
    )
  }

  if (noBorder) {
    return (
      <div className={cn('w-full', className)}>
        {tableContent}
        {paginationControls}
      </div>
    )
  }

  return (
    <div className={cn('w-full', className)}>
      <div className="rounded-md border">
        {tableContent}
        {paginationControls}
      </div>
    </div>
  )
}

/**
 * Sortable column header component
 * Use in column definitions: header: ({ column }) => <SortableHeader column={column} title="Name" />
 */
interface SortableHeaderProps<TData, TValue> {
  column: Column<TData, TValue>
  title: string
  className?: string
}

export function SortableHeader<TData, TValue>({
  column,
  title,
  className,
}: SortableHeaderProps<TData, TValue>) {
  return (
    <Button
      variant="ghost"
      onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
      className={cn('w-full justify-start p-1.5 pl-2.5', className)}
    >
      {title}
    </Button>
  )
}

export type { ColumnDef, Column, Row, TableInstance }
