/**
 * EDT-4: the table menu of the spec page's editor. While the caret is in a table and the person edits (not in
 * Suggesting or Viewing: a suggestion holds text only), a small **Table** button stands at the table's top right corner
 * (above the table, below it when the table starts at the top of the page), so it covers almost nothing of the text
 * around. It opens a menu of SPC-15's table commands: insert a row above or below, insert a column left or right,
 * delete the row or the column, align the column, delete the table. A command that cannot apply here (deleting the only
 * column) is disabled. A row or a column inserted takes the caret.
 *
 * Keyboard: Alt+F10 in a table opens the menu on its first item; the Up and Down arrows move in it (Home and End to its
 * ends), Enter runs an item, and Escape or Tab closes it and goes back to the cell. The editor's own keys (Tab,
 * Shift+Tab, Enter, the arrows) are in SPC-15's `SpecTableKeys`.
 */
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { isInTable } from '@tiptap/pm/tables'
import { columnAlignAt, N, TABLE_COMMANDS, type TableAlign, type TableCommandId } from '@nexgile/spec-editor'

/** The menu's items, in groups. */
export const TABLE_MENU_GROUPS: readonly (readonly TableCommandId[])[] = [
  ['addRowBefore', 'addRowAfter', 'deleteRow'],
  ['addColumnBefore', 'addColumnAfter', 'deleteColumn'],
  ['alignLeft', 'alignCenter', 'alignRight'],
  ['deleteTable'],
]

const ALIGN_OF: Partial<Record<TableCommandId, TableAlign>> = { alignLeft: 'left', alignCenter: 'center', alignRight: 'right' }

/** The i18n key of each item's name. */
export const TABLE_ACTION_LABELS: Record<TableCommandId, string> = {
  addRowBefore: 'specs.editor.table.addRowBefore',
  addRowAfter: 'specs.editor.table.addRowAfter',
  deleteRow: 'specs.editor.table.deleteRow',
  addColumnBefore: 'specs.editor.table.addColumnBefore',
  addColumnAfter: 'specs.editor.table.addColumnAfter',
  deleteColumn: 'specs.editor.table.deleteColumn',
  alignLeft: 'specs.editor.table.alignLeft',
  alignCenter: 'specs.editor.table.alignCenter',
  alignRight: 'specs.editor.table.alignRight',
  deleteTable: 'specs.editor.table.deleteTable',
}

/** The space the button needs above a table before it goes below it instead (px). */
const ROOM_ABOVE = 32

export interface TableMenuState {
  /** Where the button stands in the editor area: on the table's top edge (`above`: the button's bottom there) or its bottom edge. */
  top: number
  /** From the area's right edge to the table's. */
  right: number
  above: boolean
  enabled: Record<TableCommandId, boolean>
  align: TableAlign | null
}

/** The position of the table around the selection, or null. */
export function tablePosAt(editor: Pick<Editor, 'state'>): number | null {
  const { $head } = editor.state.selection
  for (let d = $head.depth; d > 0; d--) if ($head.node(d).type.name === N.specTable) return $head.before(d)
  return null
}

/** What the menu shows for the editor's state, placed in `area`; null when the caret is not in a table. */
export function tableMenuState(editor: Pick<Editor, 'state' | 'view' | 'isDestroyed'>, area: HTMLElement | null): TableMenuState | null {
  if (editor.isDestroyed || !isInTable(editor.state)) return null
  const pos = tablePosAt(editor)
  if (pos === null) return null
  const enabled = Object.fromEntries(Object.entries(TABLE_COMMANDS).map(([id, command]) => [id, command(editor.state)])) as Record<TableCommandId, boolean>
  let top = 0
  let right = 0
  let above = true
  const box = area?.getBoundingClientRect()
  const dom = editor.view.nodeDOM(pos)
  if (box && dom instanceof HTMLElement) {
    const rect = dom.getBoundingClientRect()
    above = rect.top - box.top >= ROOM_ABOVE
    top = above ? rect.top - box.top : rect.bottom - box.top
    right = Math.max(0, box.right - Math.min(rect.right, box.right))
  }
  return { top, right, above, enabled, align: columnAlignAt(editor.state) }
}

export function TableMenu({ editor, area, enabled }: { editor: Editor | null; area: RefObject<HTMLDivElement | null>; enabled: boolean }) {
  const { t } = useTranslation()
  const [state, setState] = useState<TableMenuState | null>(null)
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const focusFirst = useRef(false)
  const menuId = useId()

  useEffect(() => {
    if (!editor || !enabled) {
      setState(null)
      return
    }
    let frame = 0
    const read = () => {
      frame = 0
      setState(tableMenuState(editor, area.current))
    }
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(read)
    }
    read()
    editor.on('transaction', schedule)
    window.addEventListener('resize', schedule)
    return () => {
      editor.off('transaction', schedule)
      window.removeEventListener('resize', schedule)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [area, editor, enabled])

  // the caret left the table: the menu closes
  useEffect(() => {
    if (!state) setOpen(false)
  }, [state])

  const items = () => Array.from(list.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not([disabled])') ?? [])

  // opened from the keyboard: its first item takes the focus once drawn
  useEffect(() => {
    if (!open || !focusFirst.current) return
    focusFirst.current = false
    items()[0]?.focus()
  }, [open])

  // a press outside the button and the menu closes it
  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [open])

  // Alt+F10 in a table opens the menu on its first item
  useEffect(() => {
    if (!editor || !enabled) return
    const dom = editor.view.dom
    const onKey = (event: KeyboardEvent) => {
      if (!(event.altKey && event.key === 'F10') || !isInTable(editor.state)) return
      event.preventDefault()
      focusFirst.current = true
      setOpen(true)
      items()[0]?.focus()
    }
    dom.addEventListener('keydown', onKey)
    return () => dom.removeEventListener('keydown', onKey)
  }, [editor, enabled])

  const back = useCallback(() => {
    setOpen(false)
    if (editor && !editor.isDestroyed) editor.view.focus()
  }, [editor])

  const run = useCallback(
    (id: TableCommandId) => {
      if (editor && !editor.isDestroyed && editor.isEditable) TABLE_COMMANDS[id](editor.state, editor.view.dispatch)
      back()
    },
    [back, editor],
  )

  const onMenuKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault()
      back()
      return
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    const all = items()
    if (all.length === 0) return
    const at = all.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : (at + (event.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length
    event.preventDefault()
    all[next]?.focus()
  }

  const onButtonKey = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      back()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    focusFirst.current = true
    setOpen(true)
  }

  if (!state) return null
  return (
    <div
      ref={root}
      // open, it lies over the menu of a selection, which Tab into a filled cell opens in the same place
      className={`absolute flex flex-col items-end ${open ? 'z-20' : 'z-10'}`}
      style={{ top: state.top, right: state.right, transform: state.above ? 'translateY(-100%)' : undefined }}
      data-table-menu=""
      data-table-menu-open={open ? 'true' : 'false'}
    >
      <button
        type="button"
        className={`min-h-6 border border-border bg-background px-2 py-0.5 text-label-sm hover:bg-foreground/[0.06] ${state.above ? 'rounded-t border-b-0' : 'rounded-b border-t-0'}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-keyshortcuts="Alt+F10"
        onMouseDown={event => event.preventDefault()}
        onClick={() => setOpen(value => !value)}
        onKeyDown={onButtonKey}
        data-table-menu-button=""
      >
        {t('specs.editor.table.menuButton')} <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div
          ref={list}
          id={menuId}
          role="menu"
          aria-label={t('specs.editor.table.menu')}
          className="absolute right-0 top-full z-20 mt-1 flex min-w-48 flex-col rounded-md border border-border bg-background p-1 shadow-modal-small"
          onKeyDown={onMenuKey}
          data-table-menu-list=""
        >
          {TABLE_MENU_GROUPS.map((group, index) => (
            <div key={group.join()} role="group" className="flex flex-col">
              {index > 0 && <div role="separator" className="my-1 border-t border-border" />}
              {group.map(id => {
                const align = ALIGN_OF[id]
                return (
                  <button
                    key={id}
                    type="button"
                    role={align ? 'menuitemradio' : 'menuitem'}
                    aria-checked={align ? state.align === align : undefined}
                    className={`flex items-center justify-between gap-3 rounded px-2 py-1 text-start text-label-sm hover:bg-foreground/[0.06] focus-visible:bg-foreground/[0.08] disabled:opacity-50 ${id === 'deleteTable' ? 'text-destructive' : ''}`}
                    disabled={!state.enabled[id]}
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => run(id)}
                    data-table-action={id}
                  >
                    <span>{t(TABLE_ACTION_LABELS[id])}</span>
                    {align && <span aria-hidden="true">{state.align === align ? '✓' : ''}</span>}
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
