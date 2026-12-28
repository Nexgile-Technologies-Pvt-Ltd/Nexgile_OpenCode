/**
 * The documents of a spec in the order they are written, as one thin line under the bar (PGE-2): Requirements, Design, Tasks.
 * The one on the screen is strong, and pressing another one opens it. What each of them waits for stands in the panel
 * (`WorkflowBar`). A page that belongs to no spec has no such line.
 *
 * An API contract is approved with the design of its spec, so its page says Design / orders.yaml. The way to a contract, and to
 * Build, is an entry of the menu and a link in the panel: there is room for a few controls over the text, and no more.
 */
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import { ShellLink } from '../components/parts'

export interface Phase {
  id: string
  name: string
  href: string
  isCurrent: boolean
  /** It is approved. */
  isDone?: boolean
  /** Its file. */
  title?: string
  /** It belongs to the one before it. */
  isPart?: boolean
  data?: Readonly<Record<`data-${string}`, string>>
}

export function PhaseLine({ phases }: { phases: readonly Phase[] }) {
  const { t } = useTranslation()
  if (phases.length === 0) return null
  return (
    <nav aria-label={t('specs.approvals.stepsLabel')} data-phase-line="">
      <ol>
        {phases.map(({ id, name, href, isCurrent, isDone, title, isPart, data }) => {
          const words = (
            <>
              {isDone && <Check aria-hidden="true" />}
              {name}
              {isDone && <span className="sr-only"> {t('specs.approvals.state.approved')}</span>}
            </>
          )
          return (
            <li key={id} data-phase={id} data-done={isDone ? '' : undefined} data-part={isPart ? '' : undefined}>
              {isCurrent ? <span aria-current="page" dir="auto" title={title} {...data}>{words}</span> : <ShellLink href={href} title={title} {...data}>{words}</ShellLink>}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
