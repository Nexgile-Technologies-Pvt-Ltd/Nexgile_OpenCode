/** The package that an agent wants to load on its workbench (TOL-4): what it is, why the agent needs it, and what a yes means. */
import { useState } from 'react'
import { WorkbenchView } from '../../runs/pages/WorkbenchView.tsx'
import type { Times } from '../../runs/times.ts'
import { useTexts } from '../../state/console.tsx'
import { areaPath } from '../../state/address.ts'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'
import { type InboxPlace, Section } from './parts.tsx'

export interface OnWorkbenchProps {
  place: InboxPlace
  view: Approval & { workbench: NonNullable<Approval['workbench']> }
  times: Times
  refresh(): Promise<void>
}

export function OnWorkbench({ place: { area, me }, view: { id, workbench: { name, from, why }, run }, times, refresh }: OnWorkbenchProps) {
  const { t } = useTexts()
  const [isOpen, setOpen] = useState(false)
  return (
    <Section title={t('workbenches.wants', { name: t('runs.quoted', { text: visible(name) }), from: visible(from) })}>
      <div className="space-y-2 text-label">
        <p>{t('workbenches.wants.all')}</p>
        {why.trim() !== '' && (
          <div>
            <p className="font-medium">{t('workbenches.wants.why')}</p>
            <blockquote className="mt-1 border-l-4 border-subtle pl-3 break-words whitespace-pre-wrap">{visible(why)}</blockquote>
          </div>
        )}
        {run.mayOpen && <p><Link to={areaPath(area.id, 'runs', run.id, 'workbench')} className="font-medium underline underline-offset-2">{t('workbenches.wants.watch')}</Link></p>}
        {/* whom the package asks may look at it and take it over, also when they may not open the run */}
        {!run.mayOpen && (
          <details open={isOpen} onToggle={(event) => setOpen(event.currentTarget.open)}>
            <summary className="cursor-pointer py-1 font-medium">{t('workbenches.wants.here')}</summary>
            {isOpen && <div className="mt-2"><WorkbenchView area={area} me={me.id} run={run.id} question={id} isGoing isHeld={false} times={times} stop={null} ask={refresh} /></div>}
          </details>
        )}
      </div>
    </Section>
  )
}
