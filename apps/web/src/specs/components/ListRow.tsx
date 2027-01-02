/**
 * One quiet line for each thing of a list (UIK-4): a symbol, the name, more about it in grey, at most two chips and two facts, and a menu
 * at the end with everything that can be done with it. `RowList` puts them into a list with one Tab stop, the arrow keys and choosing.
 *
 * A row has one height (32 pixels, 40 for a finger). What has no room is cut or left out, never wrapped: the name last.
 */
import { memo, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { ExternalLink, LoaderCircle, MoreHorizontal, type LucideIcon } from 'lucide-react'
import { useScrollableMenu } from '../../shell/menu-scroll'
import { navigateShell } from '../../shell/router'
import type { SpecsProblem } from '../specs-errors'
import { ShellLink } from './parts'
import { menuRow } from './SpecMenu'
import './segments.css'

/** Something that can be done with a row. Its words begin with a verb. */
export type RowAction = {
  id: string
  label: string
  icon?: LucideIcon
  /** It takes something away: drawn in red. */
  danger?: boolean
  /** A line stands above it in the menu. */
  apart?: boolean
} & (
  | { href: string; run?: undefined }
  /** With a promise the row waits, a second press does nothing, and a refusal is said in the row. */
  | { href?: undefined; run(): void | Promise<void> }
)

type AtMostTwo<T> = readonly [] | readonly [T] | readonly [T, T]

export type RowWords = {
  id: string
  name: string
  /** What a screen reader says right after the name, such as the number that the list is sorted by. */
  told?: string
  symbol?: ReactNode
  /** More about it, in grey behind the name. */
  second?: string | null
  chips?: AtMostTwo<ReactNode>
  /** Short facts at the right end, such as a day or a number. */
  facts?: AtMostTwo<ReactNode>
  /** The first fact in a word or two, for a list that is too narrow to show it, such as on a phone. */
  brief?: string
  actions?: readonly RowAction[]
} & (
  /** With both, a plain press does `onOpen`, and the address is for another tab. */
  | { href: string; onOpen?(): void }
  | { href?: undefined; onOpen(): void }
)

/** The parts of a row that take the focus, in their order. */
export const ROW_STOPS = ['name', 'menu'] as const
export type RowStop = (typeof ROW_STOPS)[number]
export const hasMenu = (row: RowWords): boolean => row.href !== undefined || (row.actions?.length ?? 0) > 0

const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent'
/** What a row shows only while somebody is at it. A finger is never "at" a row, so there it always shows. */
const QUIET = 'opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 pointer-coarse:opacity-100 finger:opacity-100'
const LINE = 'my-1.5 h-px bg-border'

/** The whole name for the pointer, only where it is cut. */
const showWhole = ({ currentTarget: name }: MouseEvent<HTMLElement>) => {
  if (name.scrollWidth > name.clientWidth) name.title = name.textContent ?? ''
  else name.removeAttribute('title')
}
const isPlain = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey

/** Where the menu stands when the right button was pressed, seen from the button at the end of the row. */
type Beside = { sideOffset: number; alignOffset: number } | null

interface RowMenuProps {
  row: Pick<RowWords, 'id' | 'name' | 'second' | 'href' | 'actions'>
  isBusy: boolean
  tabIndex: number
  menu: Omit<ReturnType<typeof useScrollableMenu>, 'root'> & { root: { open: boolean; onOpenChange(isOpen: boolean): void } }
  beside: Beside
  onRun(action: RowAction): void
}

export function RowMenu({ row, isBusy, tabIndex, menu, beside, onRun }: RowMenuProps) {
  const { t } = useTranslation()
  const { actions = [], href } = row
  const close = () => menu.root.onOpenChange(false)
  // The button of a row that waits keeps the focus, and does nothing
  const still = isBusy && {
    'aria-disabled': true,
    onPointerDown: (event: PointerEvent) => event.preventDefault(),
    onKeyDown: (event: KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') event.preventDefault() },
  }
  const entry = `${menuRow} pointer-coarse:min-h-11`
  /** A menu runs the entry on which a button of the mouse is let go. The right one, which opened it, is no choice. */
  const onPointerUp = (event: PointerEvent) => { if (event.button !== 0) event.preventDefault() }
  const words = (Icon: LucideIcon | undefined, label: string) => <>{Icon && <Icon aria-hidden="true" className="size-4 shrink-0" />}<span className="min-w-0 wrap-anywhere">{label}</span></>
  return (
    <Menu.Root {...menu.root}>
      <Menu.Trigger
        ref={menu.trigger}
        tabIndex={tabIndex}
        aria-label={t(isBusy ? 'specs.rows.working' : 'specs.rows.menuOf', { name: row.name })}
        // two rows may have one name: the sentence of a requirement in two documents
        aria-description={row.second || undefined}
        className={`relative z-[1] flex size-7 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground pointer-coarse:size-11 ${FOCUS} data-[state=open]:bg-accent-tint data-[state=open]:text-accent data-[state=open]:opacity-100 ${isBusy ? '' : QUIET}`}
        data-row-menu={row.id}
        data-row-stop="menu"
        {...still}
      >
        {isBusy ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin text-accent" /> : <MoreHorizontal aria-hidden="true" className="size-4" />}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          {...menu.content}
          // "always": at the pointer, which may be far from the button
          {...(beside ? { align: 'start', sticky: 'always', ...beside } : { align: 'end', sideOffset: 4 })}
          collisionPadding={8}
          data-specs-segments="spacious"
          data-row-actions={row.id}
          className="z-dropdown max-h-[min(26rem,var(--radix-dropdown-menu-content-available-height))] w-max max-w-[calc(100vw-1rem)] min-w-48 overflow-y-auto border border-border bg-background shadow-elev-2"
        >
          {actions.map((action, n) => [
            action.apart && n > 0 && <Menu.Separator key={`above ${action.id}`} className={LINE} />,
            action.href !== undefined ? (
              <Menu.Item key={action.id} asChild className={entry} onPointerUp={onPointerUp}>
                <a
                  href={action.href}
                  onClick={(event) => {
                    if (!isPlain(event)) return
                    event.preventDefault()
                    close()
                    navigateShell(action.href)
                  }}
                  data-row-action={action.id}
                >{words(action.icon, action.label)}</a>
              </Menu.Item>
            ) : (
              <Menu.Item
                key={action.id}
                className={action.danger ? `${entry} text-destructive data-[highlighted]:bg-destructive/10 data-[highlighted]:text-destructive` : entry}
                onPointerUp={onPointerUp}
                onSelect={() => {
                  // A dialog that this opens gives the focus back to the button: the entry itself is gone by then
                  menu.trigger.current?.focus({ preventScroll: true })
                  onRun(action)
                }}
                data-row-action={action.id}
              >{words(action.icon, action.label)}</Menu.Item>
            ),
          ])}
          {actions.length > 0 && href !== undefined && <Menu.Separator className={LINE} />}
          {href !== undefined && <Menu.Item asChild className={entry} onPointerUp={onPointerUp}><a href={href} target="_blank" rel="noopener" data-row-action="new-tab">{words(ExternalLink, t('specs.rows.newTab'))}</a></Menu.Item>}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

/**
 * The menu of a row and where it opens: at its button, or at the pointer for the right button anywhere on the row
 * (`onContextMenu` of the row). `isOff`: the row has no menu, or waits.
 */
export function useRowMenu(isOff = false) {
  const menu = useScrollableMenu()
  const [beside, setBeside] = useState<Beside>(null)
  const showMenu = (isOpen: boolean, where: Beside = null) => {
    if (isOpen) {
      // The list then knows which row somebody is at, also when the menu was opened by a press
      menu.trigger.current?.focus({ preventScroll: true })
      setBeside(where)
    }
    menu.root.onOpenChange(isOpen)
  }
  const onContextMenu = (event: MouseEvent<HTMLElement>) => {
    // Shift leaves the browser its own menu; what is inside the open menu is drawn elsewhere on the page
    if (isOff || event.shiftKey || !event.currentTarget.contains(event.target as Node)) return
    event.preventDefault()
    const button = menu.trigger.current!.getBoundingClientRect()
    // The key for menus has no place of its own: the menu stands at the button then
    showMenu(true, event.button === 2 ? { sideOffset: event.clientY - button.bottom + 2, alignOffset: event.clientX - button.left + 2 } : null)
  }
  return { menu: { ...menu, root: { ...menu.root, onOpenChange: (isOpen: boolean) => showMenu(isOpen) } }, beside, onContextMenu }
}

export interface ListRowProps {
  row: RowWords
  /** Undefined: nothing can be chosen in this list. */
  isChosen?: boolean | undefined
  /** Something is chosen in the list, so that each row shows its box. */
  isChoosing?: boolean
  isBusy?: boolean
  problem?: SpecsProblem | null
  /** The part of this row that is the Tab stop of the list. */
  stop?: RowStop | null
  /** Another row of the list has the same name. */
  isTwin?: boolean
  onChoose?(id: string, isRange: boolean): void
  onRun?(row: RowWords, action: RowAction): void
}

const nothing = () => {}

export const ListRow = memo(function ListRow({ row, isChosen, isChoosing = false, isBusy = false, problem = null, stop = null, isTwin = false, onChoose = nothing, onRun = nothing }: ListRowProps) {
  const { t } = useTranslation()
  const withMenu = hasMenu(row)
  const { menu, beside, onContextMenu } = useRowMenu(!withMenu || isBusy)
  const { chips = [], facts = [], brief, second, onOpen } = row

  const name = {
    tabIndex: stop === 'name' ? 0 : -1,
    // a name in Arabic loses its end, not its beginning, and stands beside its symbol like every other
    dir: 'auto' as const,
    className: `block min-w-0 truncate rounded-sm text-left font-medium text-foreground ${FOCUS} after:absolute after:inset-0 after:content-['']`,
    onMouseEnter: showWhole,
    children: row.name,
    'aria-label': row.told ? `${row.name}, ${row.told}` : undefined,
    'aria-description': (isTwin && second) || undefined,
    'data-row-stop': 'name',
  }
  return (
    <>
      <div
        className={`group/row relative flex h-8 min-w-0 items-center gap-2 border-b border-border ps-2.5 pe-1 text-label-sm pointer-coarse:h-11 print:h-auto print:min-h-8 print:py-1 [li:last-child>&]:border-b-0 ${isChosen ? 'bg-accent-tint' : 'hover:bg-fill-hover has-data-[state=open]:bg-fill-hover'}`}
        onContextMenu={onContextMenu}
        aria-busy={isBusy || undefined}
      >
        {(row.symbol || isChosen !== undefined) && (
          <span className="flex shrink-0 items-center gap-2.5">
            {isChosen !== undefined && (
              // It stands where the symbol is, and with a finger beside it
              <input
                type="checkbox"
                tabIndex={-1}
                checked={isChosen}
                aria-label={t('specs.rows.choose', { name: row.name })}
                aria-description={second || undefined}
                onChange={nothing}
                onClick={(event) => onChoose(row.id, event.shiftKey)}
                className={`absolute z-[1] size-4 pointer-coarse:relative pointer-coarse:size-5 ${isChosen || isChoosing ? '' : QUIET}`}
                data-row-choose=""
              />
            )}
            <span aria-hidden="true" className={`flex size-4 items-center justify-center text-secondary [&>svg]:size-4 pointer-coarse:opacity-100 ${isChosen === undefined ? '' : isChosen || isChoosing ? 'opacity-0' : 'group-focus-within/row:opacity-0 group-hover/row:opacity-0 finger:opacity-0'}`}>{row.symbol}</span>
          </span>
        )}
        <span className="flex min-w-0 flex-1 items-baseline gap-2">
          {row.href === undefined ? (
            <button type="button" {...name} onClick={onOpen} />
          ) : (
            <ShellLink
              href={row.href}
              {...name}
              onClick={(event) => {
                if (!onOpen || !isPlain(event)) return
                event.preventDefault()
                onOpen()
              }}
            />
          )}
          {second && <span className="hidden min-w-24 flex-1 basis-0 truncate text-secondary @md:block" dir="auto" data-row-second="">{second}</span>}
        </span>
        {chips.map((chip, n) => <span key={`chip ${n}`} className={`shrink-0 overflow-hidden rounded-md *:max-w-32 *:truncate @2xl:*:max-w-48 ${n === 1 ? 'hidden @lg:block' : '@max-[16rem]:hidden'}`} data-row-chip="">{chip}</span>)}
        {brief && <span aria-hidden={row.told !== undefined || undefined} className={`shrink-0 text-secondary tabular-nums @xl:hidden ${chips.length > 0 ? 'hidden @sm:block' : ''}`} data-row-brief="">{brief}</span>}
        {facts.map((fact, n) => <span key={`fact ${n}`} className={`hidden max-w-48 shrink-0 truncate text-secondary tabular-nums ${n === 1 ? '@3xl:block' : '@xl:block'}`} data-row-fact="">{fact}</span>)}
        {withMenu && <RowMenu row={row} isBusy={isBusy} tabIndex={stop === 'menu' ? 0 : -1} menu={menu} beside={beside} onRun={(action) => onRun(row, action)} />}
      </div>
      {problem && !problem.silent && <p role="alert" className="px-2.5 pb-1.5 text-label-sm text-destructive wrap-anywhere" data-row-problem={problem.key}>{t(problem.key, problem.values)}</p>}
    </>
  )
})
