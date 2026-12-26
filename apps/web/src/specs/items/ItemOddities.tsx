/**
 * IMP-7: what the code of a work item does that looks wrong and that somebody may rely on, each a link to its page, with
 * whether it stays or is to be fixed. In the item's Context, and in the dialog that starts a run, which is told the same.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkItemOddity } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { ShellLink } from '../components/parts'
import { openPointPath } from '../paths'

const VERDICT_KEYS: Readonly<Record<'keep' | 'fix' | 'unknown', string>> = { keep: 'specs.oddities.impact.keep', fix: 'specs.oddities.impact.fix', unknown: 'specs.oddities.impact.undecided' }

export interface OddityListProps {
  orgSlug: string
  projectKey: string
  oddities: readonly WorkItemOddity[]
}

export function OddityList({ orgSlug, projectKey, oddities }: OddityListProps) {
  const { t } = useTranslation()
  return (
    <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
      {oddities.map((o) => (
        <li key={`${o.project ?? ''}:${o.number}`} className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 px-2 py-1.5 text-label-sm" data-item-oddity={o.key} data-oddity-verdict={o.verdict ?? 'none'}>
          <ShellLink href={openPointPath(orgSlug, o.project ?? projectKey, o.number)} className="flex min-w-0 items-baseline gap-2 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            {/* a key counts in its own project */}
            <span className="shrink-0 font-mono">{o.project ? `${o.project} ${o.key}` : o.key}</span>
            <span className="min-w-0 break-words font-medium" {...nameProps(o.title, 200)} />
          </ShellLink>
          <span className="text-foreground/70">{t(o.fixedHere ? 'specs.oddities.item.fixedHere' : o.changedHere ? 'specs.oddities.item.changedHere' : VERDICT_KEYS[o.verdict ?? 'unknown'])}</span>
        </li>
      ))}
    </ul>
  )
}

/** In the item's Context. */
export function ItemOddities(props: OddityListProps) {
  const { t } = useTranslation()
  const id = useId()
  if (props.oddities.length === 0) return null
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-1" data-item-oddities={props.oddities.length}>
      <h3 id={id} className="text-label-sm font-medium text-foreground/70">{t('specs.oddities.item.heading')}</h3>
      <OddityList {...props} />
    </div>
  )
}
