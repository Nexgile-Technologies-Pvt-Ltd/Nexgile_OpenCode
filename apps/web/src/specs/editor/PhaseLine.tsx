/**
 * The documents of a spec in the order they are written, as one thin line under the bar (PGE-2): Requirements, Design,
 * Tasks, and Build at the end. The one on the screen is strong, and pressing another one opens it. What each of them waits
 * for stands in the panel (`WorkflowBar`). A page that belongs to no spec has no such line.
 *
 * The API contracts of a spec are approved with its design, so they stand behind it, in one menu.
 */
import { useTranslation } from 'react-i18next'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown } from 'lucide-react'
import { ShellLink } from '../components/parts'
import { navigateShell } from '../../shell/router'

export interface Phase {
  id: string
  name: string
  href: string
  isCurrent: boolean
  /** It is approved. */
  isDone?: boolean
  /** Its file. */
  title?: string
  data?: Readonly<Record<`data-${string}`, string>>
  contracts?: ReadonlyArray<{ id: string; name: string; href: string; isCurrent: boolean }>
}

export function PhaseLine({ phases }: { phases: readonly Phase[] }) {
  const { t } = useTranslation()
  if (phases.length === 0) return null
  return (
    <nav aria-label={t('specs.approvals.stepsLabel')} data-phase-line="">
      <ol>
        {phases.map(({ id, name, href, isCurrent, isDone, title, data, contracts = [] }) => {
          const words = (
            <>
              {isDone && <Check aria-hidden="true" />}
              {name}
              {isDone && <span className="sr-only"> {t('specs.approvals.state.approved')}</span>}
            </>
          )
          return (
            <li key={id} data-phase={id} data-done={isDone ? '' : undefined}>
              {isCurrent ? <span aria-current="page" title={title} {...data}>{words}</span> : <ShellLink href={href} title={title} {...data}>{words}</ShellLink>}
              {contracts.length > 0 && <Contracts contracts={contracts} />}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

function Contracts({ contracts }: { contracts: NonNullable<Phase['contracts']> }) {
  const { t } = useTranslation()
  const open = contracts.find((contract) => contract.isCurrent)
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className="phase-contracts" data-open-contract={open ? '' : undefined} data-phase-contracts={contracts.length}>
        <span dir="auto">{open ? open.name : t('specs.frame.contracts', { count: contracts.length })}</span>
        <ChevronDown aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={6} collisionPadding={12} loop className="page-bar-menu">
          {contracts.map(({ id, name, href, isCurrent }) => (
            <Menu.Item key={id} asChild className="page-bar-entry" textValue={name} data-contract-tab={name}>
              <a
                href={href}
                aria-current={isCurrent ? 'page' : undefined}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
                  event.preventDefault()
                  navigateShell(href)
                }}
              >
                <span dir="auto">{name}</span>
              </a>
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
