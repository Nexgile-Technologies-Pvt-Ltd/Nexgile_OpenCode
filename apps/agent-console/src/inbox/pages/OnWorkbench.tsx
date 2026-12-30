/** The package that an agent wants to load on its workbench (TOL-4): what it is, why the agent needs it, and what a yes means. */
import { useTexts } from '../../state/console.tsx'
import { areaPath } from '../../state/address.ts'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'
import { Section } from './parts.tsx'

export interface OnWorkbenchProps {
  area: string
  workbench: NonNullable<Approval['workbench']>
  run: Approval['run']
}

export function OnWorkbench({ area, workbench: { name, from, why }, run }: OnWorkbenchProps) {
  const { t } = useTexts()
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
        {run.mayOpen && <p><Link to={areaPath(area, 'runs', run.id, 'workbench')} className="font-medium underline underline-offset-2">{t('workbenches.wants.watch')}</Link></p>}
      </div>
    </Section>
  )
}
