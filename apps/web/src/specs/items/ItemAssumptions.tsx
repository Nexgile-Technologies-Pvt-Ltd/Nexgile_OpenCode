/**
 * REG-4: the assumptions a work item's requirements rest on, each a link to its page: open ones that nobody confirmed
 * yet, and wrong ones that the requirements still name. In the item's Context, and in the dialog that starts a run.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkItemAssumption } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { ShellLink } from '../components/parts'
import { openPointPath } from '../paths'

const STATE_KEYS: Readonly<Record<WorkItemAssumption['state'], string>> = { open: 'specs.openPoints.state.open', wrong: 'specs.openPoints.state.wrong' }

export function AssumptionList({ orgSlug, projectKey, assumptions }: { orgSlug: string; projectKey: string; assumptions: readonly WorkItemAssumption[] }) {
  const { t } = useTranslation()
  return (
    <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
      {assumptions.map((a) => (
        <li key={a.number} className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 px-2 py-1.5 text-label-sm" data-item-assumption={a.key} data-assumption-state={a.state}>
          <ShellLink href={openPointPath(orgSlug, projectKey, a.number)} className="flex min-w-0 items-baseline gap-2 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            <span className="shrink-0 font-mono">{a.key}</span>
            <span className="min-w-0 break-words font-medium" {...nameProps(a.title, 200)} />
          </ShellLink>
          <span className="text-foreground/70">{t(STATE_KEYS[a.state])}</span>
        </li>
      ))}
    </ul>
  )
}

/** In the item's Context. */
export function ItemAssumptions(props: { orgSlug: string; projectKey: string; assumptions: readonly WorkItemAssumption[] }) {
  const { t } = useTranslation()
  const id = useId()
  if (props.assumptions.length === 0) return null
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-1" data-item-assumptions={props.assumptions.length}>
      <h3 id={id} className="text-label-sm font-medium text-foreground/70">{t('specs.workItems.context.assumptions')}</h3>
      <AssumptionList {...props} />
    </div>
  )
}
