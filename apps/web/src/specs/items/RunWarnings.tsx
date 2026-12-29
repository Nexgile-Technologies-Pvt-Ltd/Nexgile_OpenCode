/** What the person should know before an agent begins: what the item waits for, and what it rests on or touches that is not settled. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CloudRunOptions, WorkItemAssumption, WorkItemOddity } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { AssumptionList } from './ItemAssumptions'
import { OddityList } from './ItemOddities'

/** At most this many of a list; how many more there are is said. */
const SHOWN = 20

export interface RunWarningsProps {
  orgSlug: string
  projectKey: string
  waitsForOpen: CloudRunOptions['waitsForOpen']
  /** REG-4: what the item's requirements rest on that nobody confirmed. */
  assumptions: readonly WorkItemAssumption[]
  /** IMP-7: what looks wrong in the item's code; the run is told of it. */
  oddities: readonly WorkItemOddity[]
}

const Note = ({ title, children, ...data }: { title: string; children: ReactNode }) => (
  <div className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border bg-foreground/[0.03] p-3 text-label-sm" {...data}>
    <p className="font-medium">{title}</p>
    {children}
  </div>
)

export function RunWarnings({ orgSlug, projectKey, waitsForOpen, assumptions, oddities }: RunWarningsProps) {
  const { t } = useTranslation()
  const [fixedHere, changedHere, left] = [oddities.filter(o => o.fixedHere), oddities.filter(o => o.changedHere), oddities.filter(o => !o.fixedHere && !o.changedHere)]
  const place = { orgSlug, projectKey }
  return (
    <>
      {waitsForOpen.length > 0 && (
        <Note title={t('specs.cloudRun.dialog.waitsFor')} data-run-waits-for="">
          <ul className="flex flex-col gap-0.5">
            {waitsForOpen.slice(0, SHOWN).map(d => (
              <li key={d.key} className="flex flex-wrap gap-2">
                <span className="font-mono">{d.key}</span>
                <span className="min-w-0 break-words" {...nameProps(d.title, 120)} />
              </li>
            ))}
          </ul>
          {waitsForOpen.length > SHOWN && <p>{t('specs.cloudRun.dialog.waitsForMore', { count: waitsForOpen.length - SHOWN })}</p>}
        </Note>
      )}
      {assumptions.length > 0 && (
        <Note title={t('specs.cloudRun.dialog.assumptions')} data-run-assumptions={assumptions.length}>
          <AssumptionList {...place} assumptions={assumptions.slice(0, SHOWN)} />
          {assumptions.length > SHOWN && <p>{t('specs.cloudRun.dialog.assumptionsMore', { count: assumptions.length - SHOWN })}</p>}
        </Note>
      )}
      {fixedHere.length > 0 && <Note title={t('specs.oddities.item.fixes')} data-run-fixes={fixedHere.length}><OddityList {...place} oddities={fixedHere} /></Note>}
      {changedHere.length > 0 && <Note title={t('specs.oddities.item.changes')} data-run-changes={changedHere.length}><OddityList {...place} oddities={changedHere} /></Note>}
      {left.length > 0 && <Note title={t('specs.oddities.item.run')} data-run-oddities={left.length}><OddityList {...place} oddities={left} /></Note>}
    </>
  )
}
