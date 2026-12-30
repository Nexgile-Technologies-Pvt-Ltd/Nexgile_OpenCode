/** Small pieces of the Feedback screen (FDB-2): a chip, a menu of three dots, and a card with a heading. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { Ellipsis, LoaderCircle } from 'lucide-react'
import { useScrollableMenu } from '../../../shell/menu-scroll'
import { navigateShell } from '../../../shell/router'
import type { RowAction } from '../../components/ListRow'
import { menuRow } from '../../components/SpecMenu'
import { SPECS_PANEL } from '../../components/specs-styles'
import type { Chip } from './model'

const TONES: Readonly<Record<Chip['tone'], string>> = {
  good: 'bg-success-tint text-success',
  wait: 'bg-info-tint text-info',
  accent: 'bg-accent-tint text-accent',
  neutral: 'bg-foreground/[0.06] text-secondary',
}

export function DeskChip({ chip, ...data }: { chip: Chip } & Record<`data-${string}`, string>) {
  const { t } = useTranslation()
  return <span className={`inline-flex min-w-0 items-center rounded-full px-2 py-0.5 text-caption ${TONES[chip.tone]}`} data-chip-tone={chip.tone} {...data}><span className="truncate">{t(chip.words.key, chip.words.values)}</span></span>
}

/** Everything else that can be done with a thing, behind three dots. A dialog that an entry opens gives the focus back to the dots. */
export function DotsMenu({ label, actions, isBusy = false, isQuiet = false, ...data }: { label: string; actions: readonly RowAction[]; isBusy?: boolean; isQuiet?: boolean } & Record<`data-${string}`, string>) {
  const menu = useScrollableMenu()
  if (actions.length === 0) return null
  const content = (action: RowAction) => <>{action.icon && <action.icon aria-hidden="true" className="size-4 shrink-0" />}<span className="min-w-0 wrap-anywhere">{action.label}</span></>
  const entry = `${menuRow} pointer-coarse:min-h-11`
  return (
    <Menu.Root {...menu.root}>
      <Menu.Trigger
        ref={menu.trigger}
        disabled={isBusy}
        aria-label={label}
        className={`relative z-[1] flex size-8 shrink-0 items-center justify-center rounded-md text-secondary outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent data-[state=open]:bg-accent-tint data-[state=open]:text-accent data-[state=open]:opacity-100 pointer-coarse:size-11 ${isQuiet && !isBusy ? 'opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100 finger:opacity-100' : ''}`}
        {...data}
      >
        {isBusy ? <LoaderCircle aria-hidden="true" className="size-4 text-accent motion-safe:animate-spin" /> : <Ellipsis aria-hidden="true" className="size-4" />}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          {...menu.content}
          align="end"
          sideOffset={4}
          collisionPadding={8}
          data-specs-segments="spacious"
          className="z-dropdown max-h-[min(26rem,var(--radix-dropdown-menu-content-available-height))] w-max max-w-[calc(100vw-1rem)] min-w-48 overflow-y-auto border border-border bg-background shadow-elev-2"
        >
          {actions.map((action, n) => [
            action.apart && n > 0 && <Menu.Separator key={`above ${action.id}`} className="my-1.5 h-px bg-border" />,
            action.href !== undefined ? (
              <Menu.Item key={action.id} asChild className={entry}>
                <a
                  href={action.href}
                  data-desk-action={action.id}
                  onClick={(event) => {
                    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                    event.preventDefault()
                    menu.root.onOpenChange(false)
                    navigateShell(action.href)
                  }}
                >{content(action)}</a>
              </Menu.Item>
            ) : (
              <Menu.Item
                key={action.id}
                className={action.danger ? `${entry} text-destructive data-[highlighted]:bg-destructive/10 data-[highlighted]:text-destructive` : entry}
                data-desk-action={action.id}
                onSelect={() => {
                  menu.trigger.current?.focus({ preventScroll: true })
                  void action.run()
                }}
              >{content(action)}</Menu.Item>
            ),
          ])}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

export function DeskCard({ id, title, aside, children, ...data }: { id: string; title: string; aside?: ReactNode; children: ReactNode } & Record<`data-${string}`, string>) {
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`} {...data}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="text-label-lg font-semibold">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  )
}
