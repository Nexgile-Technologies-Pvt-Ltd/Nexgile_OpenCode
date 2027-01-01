/** What can be done with one person of the list (SEE-5): the actions that a row had as buttons, behind one button. */
import * as Menu from '@radix-ui/react-dropdown-menu'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Ellipsis, type LucideIcon } from 'lucide-react'
import { focusMenuButton, menuRow } from '../../../specs/components/SpecMenu'

export interface RowAction {
  name: string
  label: string
  icon: LucideIcon
  danger?: boolean
  run(): void
}

/** `label`: what stands on the button. Without it, three dots that are called after `name`. */
export function RowMenu({ name, label, actions }: { name?: string; label?: string; actions: readonly RowAction[] }) {
  const { t } = useTranslation()
  if (actions.length === 0) return null
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        aria-label={label ?? t('web.settings.people.menu', { name })} data-people-menu=""
        className={`${label ? 'inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-label-sm font-medium text-foreground pointer-coarse:min-h-11' : 'inline-flex size-8 items-center justify-center rounded-md text-secondary hover:text-foreground pointer-coarse:size-11'} outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent data-[state=open]:bg-accent-tint data-[state=open]:text-accent`}
      >{label ?? <Ellipsis aria-hidden="true" className="size-4" />}{label && <ChevronDown aria-hidden="true" className="size-4 shrink-0" />}</Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={4} collisionPadding={12} className="z-dropdown w-max max-w-[calc(100vw-1.5rem)] min-w-48 overflow-hidden rounded-lg border border-border bg-background py-1 shadow-elev-2">
          {actions.map(({ name: action, label, icon: Icon, danger, run }) => (
            <Menu.Item
              key={action} data-people-action={action} className={`${menuRow} ${danger ? 'data-[highlighted]:!bg-destructive-tint data-[highlighted]:!text-destructive' : ''}`}
              onSelect={(event) => {
                focusMenuButton(event)
                run()
              }}
            ><Icon aria-hidden="true" className="size-4 shrink-0" />{label}</Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
