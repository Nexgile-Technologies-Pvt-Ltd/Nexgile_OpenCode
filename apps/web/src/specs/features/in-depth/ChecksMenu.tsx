/** A button above a list whose menu has things to tick, several at once: the menu stays open until the person closes it. */
import * as Menu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown, type LucideIcon } from 'lucide-react'
import { formatNumber } from '../../../format'
import { menuRow } from '../../components/SpecMenu'

export interface OneCheck {
  id: string
  label: string
  isOn: boolean
  /** How many it finds. */
  count?: number
  isOff?: boolean
}

export function ChecksMenu({ name, label, icon: Icon, checks, onToggle, chosen = 0, note, isSmallOnPhone = false }: { /** For the tests: `data-checks`. */ name: string; label: string; icon: LucideIcon; checks: readonly OneCheck[]; onToggle(id: string): void; /** How many are set, beside the button's name. */ chosen?: number; note?: string; /** On a phone its sign stands alone. */ isSmallOnPhone?: boolean }) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        className={`inline-flex min-h-8 items-center gap-1.5 justify-center rounded-lg border px-2.5 text-label-sm whitespace-nowrap pointer-coarse:min-w-11 outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11 ${chosen > 0 ? 'border-accent/40 bg-accent-tint font-medium text-accent' : 'border-border'}`}
        data-checks={name}
      >
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        <span className={isSmallOnPhone ? 'max-sm:sr-only' : ''}>{label}</span>
        {chosen > 0 && <span className="tabular-nums">{formatNumber(chosen)}</span>}
        <ChevronDown aria-hidden="true" className={`size-3.5 shrink-0 ${isSmallOnPhone ? 'max-sm:hidden' : ''}`} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={6} collisionPadding={12} className="z-dropdown max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-56 max-w-[min(22rem,calc(100vw-1.5rem))] overflow-y-auto rounded-lg border border-border bg-background py-1 shadow-elev-2" data-checks-menu={name}>
          {checks.map((one) => (
            <Menu.CheckboxItem key={one.id} checked={one.isOn} disabled={one.isOff} onCheckedChange={() => onToggle(one.id)} onSelect={(event) => event.preventDefault()} className={`${menuRow} data-[disabled]:cursor-default data-[disabled]:text-muted-foreground pointer-coarse:min-h-11`} data-check={one.id}>
              <Check aria-hidden="true" className={`size-4 shrink-0 ${one.isOn ? '' : 'invisible'}`} />
              <span className="min-w-0 flex-1 wrap-anywhere">{one.label}</span>
              {one.count !== undefined && <span className="shrink-0 tabular-nums text-secondary">{formatNumber(one.count)}</span>}
            </Menu.CheckboxItem>
          ))}
          {note && <p className="border-t border-border px-3 pt-2 pb-1 text-caption text-secondary wrap-anywhere">{note}</p>}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
