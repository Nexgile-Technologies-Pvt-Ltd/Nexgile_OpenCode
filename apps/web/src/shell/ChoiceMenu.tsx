import type { ReactNode } from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { StyledDropdownMenuContent } from '@nexgile/ui/ui/styled-dropdown'
import { Check, ChevronDown } from 'lucide-react'
import { useScrollableMenu } from './menu-scroll'

interface Choice {
  id: string
  label: string
  icon?: ReactNode
}

interface ChoiceMenuProps {
  id: string
  value: string
  onChange(value: string): void
  sections: ReadonlyArray<{ title?: string; items: readonly Choice[] }>
  placeholder?: string
  className?: string
}

/** A single-choice menu that leaves the page scrollable, including while open. */
export function ChoiceMenu({ id, sections, value, onChange, placeholder, className, ...data }: ChoiceMenuProps) {
  const menu = useScrollableMenu()
  const selected = sections.flatMap(section => section.items).find(item => item.id === value)

  return (
    <Menu.Root {...menu.root}>
      <Menu.Trigger
        {...data}
        ref={menu.trigger}
        id={id}
        aria-labelledby={`${id}-label ${id}-value`}
        className={`field-surface flex min-w-0 items-center gap-2 rounded-lg px-3 text-label-sm font-medium data-[state=open]:[&>svg:last-child]:rotate-180 ${className}`}
      >
        {selected?.icon}
        <span id={`${id}-value`} className="truncate" title={selected?.label}>{selected?.label ?? placeholder}</span>
        <ChevronDown className="ms-auto size-4 shrink-0 text-tertiary" aria-hidden="true" />
      </Menu.Trigger>
      <StyledDropdownMenuContent
        {...menu.content}
        aria-labelledby={`${id}-label`}
        align="start"
        sideOffset={6}
        collisionPadding={8}
        minWidth="min-w-[max(var(--radix-dropdown-menu-trigger-width),min(14rem,100vw-1rem))]"
        className="max-h-[min(18rem,var(--radix-dropdown-menu-content-available-height))] max-w-[min(22rem,100vw-1rem)] overscroll-contain rounded-xl whitespace-normal"
      >
        <Menu.RadioGroup value={value} onValueChange={onChange} className="shrink-0">
          {sections.map(({ title, items }) => items.length > 0 && (
            <Menu.Group key={title ?? id} aria-label={title} className="flex flex-col gap-1 not-first:mt-1 not-first:border-t not-first:border-border">
              {title && <Menu.Label className="px-2.5 py-2 text-caption font-semibold text-tertiary">{title}</Menu.Label>}
              {items.map(item => (
                <Menu.RadioItem
                  key={item.id}
                  value={item.id}
                  textValue={item.label}
                  className="relative flex min-h-9 cursor-pointer items-center gap-2 rounded-lg py-2 ps-2.5 pe-8 text-label-sm wrap-anywhere outline-hidden select-none data-[highlighted]:bg-fill-hover data-[highlighted]:hover:inset-ring-1 data-[highlighted]:hover:inset-ring-border data-[state=checked]:bg-accent-tint data-[state=checked]:font-medium data-[state=checked]:text-accent"
                >
                  {item.icon}
                  {item.label}
                  <Menu.ItemIndicator className="absolute end-2.5" aria-hidden="true"><Check className="size-4" /></Menu.ItemIndicator>
                </Menu.RadioItem>
              ))}
            </Menu.Group>
          ))}
        </Menu.RadioGroup>
      </StyledDropdownMenuContent>
    </Menu.Root>
  )
}
