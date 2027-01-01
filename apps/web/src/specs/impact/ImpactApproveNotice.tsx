/**
 * What the Approve dialog says of what the spec touches (IMP-1 step 6): the sentence of the Impact tab with the same
 * numbers, how many entries nobody looked at, and that the report is old. Where the policy asks for it, open entries or
 * a missing report keep the design from being approved, and it says so. For another phase it is only there with a report.
 */
import { useTranslation } from 'react-i18next'
import type { SpecImpact, SpecPhase } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import { WarningNotRead } from '../components/choices'
import { ShellLink } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ImpactOldWords, ImpactSentence } from './ImpactWords'
import { isEmpty } from './model'
import { useImpact } from './useImpact'

export interface ImpactApproveViewProps {
  impact: SpecImpact
  phase: SpecPhase
  /** The policy wants it looked at before the design is approved. */
  required: boolean
  href: string
}

export function ImpactApproveView({ impact: { report }, phase, required, href }: ImpactApproveViewProps) {
  const { t } = useTranslation()
  if (!report && phase !== 'design') return null
  const blocks = required && phase === 'design' && (!report || report.open > 0)
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-md border border-border bg-foreground/[0.03] p-3 text-label-sm" data-approve-impact={report ? report.open : 'none'}>
      {report ? <ImpactSentence report={report} /> : <p>{t('specs.impact.approve.none')}</p>}
      {report && !isEmpty(report) && <p>{t(report.open === 0 ? 'specs.impact.allLookedAt' : 'specs.impact.approve.open', { count: report.open })}</p>}
      {report?.old && <p><ImpactOldWords old={report.old} /></p>}
      {blocks && <p className="text-destructive" data-approve-impact-blocks="">{t(report ? 'specs.impact.approve.blocks' : 'specs.impact.approve.blocksNone')}</p>}
      <p><ShellLink href={href} className="font-medium underline underline-offset-2" data-approve-impact-link="">{t(report ? 'specs.impact.approve.show' : 'specs.impact.approve.look')}</ShellLink></p>
    </div>
  )
}

/** Null while the report is read, and while `specs.impact` is off. */
export function ImpactApproveNotice({ client, orgId, specId, ...view }: Omit<ImpactApproveViewProps, 'impact'> & { client: Pick<SpecsClient, 'call'>; orgId: string; specId: string }) {
  return useFlag('specs.impact', orgId) ? <Notice client={client} orgId={orgId} specId={specId} {...view} /> : null
}
function Notice({ client, orgId, specId, ...view }: Omit<ImpactApproveViewProps, 'impact'> & { client: Pick<SpecsClient, 'call'>; orgId: string; specId: string }) {
  const { state, reload } = useImpact(client, orgId, specId)
  if (state.status === 'error') return <WarningNotRead of="impact" error={state.error} again={() => void reload(false)} />
  // the button that it warns of stands below it
  return state.status === 'ready' ? <ImpactApproveView impact={state.value} {...view} /> : <div data-answer-waits="" />
}
