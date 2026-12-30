import * as Menu from '@radix-ui/react-dropdown-menu'
import './segments.css'
import { ChevronDown, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { isFocusLost } from '@nexgile/ui/focus-soon'

export const menuRow = 'flex cursor-pointer items-center gap-2.5 px-3 py-2 text-label-sm text-foreground no-underline outline-none data-[highlighted]:bg-accent-tint data-[highlighted]:text-accent'

/**
 * For an entry that opens a dialog or the agent's drawer: before that, the button of its menu gets the focus. What was opened gives the focus
 * back to where it was, and the entry itself is gone by then with its menu.
 */
export function focusMenuButton(event: Event): void {
  const menu = event.currentTarget instanceof Element ? event.currentTarget.closest('[role="menu"]') : null
  document.getElementById(menu?.getAttribute('aria-labelledby') ?? '')?.focus()
}

export function SpecMenu({ label, icon: Icon, children, align = 'start' }: {
  /** For a menu with a sign alone: words for a screen reader. */
  label: ReactNode
  icon?: LucideIcon
  children: ReactNode
  align?: 'start' | 'end'
}) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-2.5 text-label-sm font-medium whitespace-nowrap text-secondary outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent data-[state=open]:bg-accent-tint data-[state=open]:text-accent">
        {Icon && <Icon aria-hidden className="size-4 text-accent" />}
        {label}
        <ChevronDown aria-hidden className="size-3.5" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align={align}
          sideOffset={6}
          collisionPadding={12}
          data-specs-segments="spacious"
          className="z-dropdown max-h-[min(26rem,var(--radix-dropdown-menu-content-available-height))] w-max max-w-[calc(100vw-1.5rem)] min-w-48 overflow-y-auto border border-border bg-background shadow-elev-2"
          onCloseAutoFocus={event => {
            // An action can already have focused the document or opened a dialog.
            if (!isFocusLost() && event.currentTarget instanceof HTMLElement && !event.currentTarget.contains(document.activeElement)) event.preventDefault()
          }}
        >
          {children}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
