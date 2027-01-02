/**
 * **After each merge**, on the Drift checks tab of a project's settings: the other check that finds differences. It is no setting of the
 * project but an automation, which the page of the automations calls **Compare code and documents**, one for each repository, so the tab says whether it is on, leads to it, and lets an
 * Owner or Admin switch it on with the price beside it, as the offer in the list does (DFT-6).
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION } from '../components/ProjectSettingsParts'
import { SPECS_LINK } from '../components/specs-styles'
import { Cost, useChecks, useCost, type ChecksNow } from '../differences/ChecksOffer'
import { useShowsDifferences } from '../differences/WaitingLinks'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { automationsPath } from '../paths'
import { seesLess } from '../permissions'
import { specsProblem, type SpecsProblem } from '../specs-errors'

const NAMED = 3

interface AfterMergesProps {
  client: SpecsClient
  org: CurrentOrg
  project: SpecProjectDetail
}

export function AfterMerges(props: AfterMergesProps) {
  const isShown = useShowsDifferences(props.org.orgId) && !seesLess(props.project)
  const now = useChecks(props.client, props.org.orgId, isShown ? props.project.id : null)
  return isShown ? <AfterMergesView {...props} now={now} /> : null
}

export function AfterMergesView({ client, org, project, now }: AfterMergesProps & { now: ChecksNow }) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const id = useId()
  const { checks, problem: unread, reload, put } = now
  const isOff = checks !== null && checks.hasCode && !checks.merges
  // without an offer there is nothing to compare yet, or the organisation has no automations
  const maySwitch = isOff && checks.offer !== null && checks.mayAnswer
  const cost = useCost(client, org.orgId, project.id, maySwitch)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const [refused, setRefused] = useState<SpecsProblem | null>(null)
  const says = useRef<HTMLParagraphElement>(null)

  const switchOn = async () => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setRefused(null)
    try {
      put(await client.call('specs.differences.switchChecksOn', { params: { orgId: org.orgId, projectId: project.id }, body: { pullRequests: false, merges: true } }))
      // the button goes with what it did
      says.current?.focus({ preventScroll: true })
    } catch (error) {
      setRefused(specsProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const names = checks?.offer?.repositories ?? []
  const more = names.length - NAMED
  const repositories = formatList([...names.slice(0, NAMED), ...(more > 0 ? [t('specs.differences.whoCan.more', { count: more })] : [])])
  return (
    <section aria-labelledby={id} className={`${PROJECT_SETTINGS_SECTION} flex min-w-0 flex-col gap-3`} data-drift-merges={checks === null ? undefined : !checks.hasCode ? 'none' : checks.merges ? 'on' : 'off'}>
      <div className="flex min-w-0 flex-col items-start gap-1">
        <h3 id={id} className="text-label font-semibold">{t('specs.drift.settings.merges')}</h3>
        <p className="text-label-sm text-foreground/70">{t('specs.drift.settings.mergesWhat', { name: t('specs.automations.lines.compare.name') })}</p>
        <ShellLink href={automationsPath(org.slug, project.key)} className={`${SPECS_LINK} w-fit text-label-sm`} data-drift-merges-automations="">{t('specs.drift.settings.mergesLink')}</ShellLink>
      </div>
      {now.state === 'loading' && <SkeletonRows rows={1} label={t('specs.drift.settings.loading')} />}
      {now.state === 'error' && <SpecsProblemNotice problem={unread} onRetry={reload} />}
      {checks && (
        <p ref={says} role="status" tabIndex={-1} className="w-fit max-w-full rounded-sm text-label-sm wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-accent" data-drift-merges-says="">
          {!checks.hasCode ? t('specs.drift.settings.mergesNoCode') : checks.merges ? t('specs.drift.settings.mergesOn') : names.length > 0 ? t('specs.drift.settings.mergesOffIn', { repositories }) : t('specs.drift.settings.mergesOff')}
        </p>
      )}
      {maySwitch && (
        <>
          <div className="min-w-0 text-label-sm"><Cost cost={cost} wants={{ pullRequests: false, merges: true }} asksMerges t={t} /></div>
          <SpecsProblemNotice problem={refused} />
          <SecondaryButton className="min-h-9 self-start text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11" disabled={busy} aria-busy={busy || undefined} onClick={() => void switchOn()} data-drift-merges-switch="">
            {t(busy ? 'specs.drift.settings.mergesSwitching' : 'specs.drift.settings.mergesSwitch')}
          </SecondaryButton>
        </>
      )}
      {isOff && checks.offer !== null && !checks.mayAnswer && (
        <p className="text-label-sm text-foreground/70 wrap-anywhere" data-drift-merges-who="">{checks.people.length > 0 ? who('specs.differences.offer.whoCan', { names: formatList(checks.people, { type: 'disjunction' }) }) : who('specs.differences.offer.adminsCan')}</p>
      )}
    </section>
  )
}
