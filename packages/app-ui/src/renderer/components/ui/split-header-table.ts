import * as React from 'react'

/**
 * A table whose header row stays above its scrolling body, so the body's scrollbar starts under the header
 * (a sticky header inside the scroll box puts the scrollbar beside the header too).
 *
 * Two tables: the header's (`table-layout: fixed`, a `<col>` per column), and the body's, which carries a
 * copy of the header row marked `data-measure-row` (`visibility: hidden`, no height) so its columns are as
 * wide as the header text needs. This copies each column's width onto the header's `<col>`s, makes the
 * header table as wide as the body table, and keeps the header scrolled sideways with the body.
 *
 * `columnsKey` changes when the columns do (their cells are new elements to watch).
 */
export function useSplitHeaderTable(columnsKey: string) {
  const [headerScroll, setHeaderScroll] = React.useState<HTMLElement | null>(null)
  const [headerTable, setHeaderTable] = React.useState<HTMLTableElement | null>(null)
  const [bodyScroll, setBodyScroll] = React.useState<HTMLElement | null>(null)
  const [bodyTable, setBodyTable] = React.useState<HTMLTableElement | null>(null)

  React.useLayoutEffect(() => {
    if (!headerScroll || !headerTable || !bodyScroll || !bodyTable) return
    const measureRow = () => bodyTable.querySelector<HTMLTableRowElement>('tr[data-measure-row]')
    const sync = () => {
      const row = measureRow()
      if (!row) return
      const cols = headerTable.querySelectorAll<HTMLTableColElement>(':scope > colgroup > col')
      Array.from(row.cells).forEach((cell, index) => {
        const col = cols[index]
        if (col) col.style.width = `${cell.getBoundingClientRect().width}px`
      })
      headerTable.style.width = `${bodyTable.getBoundingClientRect().width}px`
      headerScroll.scrollLeft = bodyScroll.scrollLeft
    }
    sync()
    // A column changes width when the data does, when one is resized, and when the scrollbar comes or goes
    const observer = new ResizeObserver(sync)
    observer.observe(bodyTable)
    for (const cell of Array.from(measureRow()?.cells ?? [])) observer.observe(cell)
    const onScroll = () => { headerScroll.scrollLeft = bodyScroll.scrollLeft }
    bodyScroll.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      observer.disconnect()
      bodyScroll.removeEventListener('scroll', onScroll)
    }
  }, [headerScroll, headerTable, bodyScroll, bodyTable, columnsKey])

  return {
    headerScrollRef: setHeaderScroll,
    headerTableRef: setHeaderTable,
    bodyScrollRef: setBodyScroll,
    bodyTableRef: setBodyTable,
  }
}
