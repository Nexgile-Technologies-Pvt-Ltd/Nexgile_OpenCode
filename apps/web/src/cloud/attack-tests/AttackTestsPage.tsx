/**
 * The page Attack test of Cowork, `/o/:orgSlug/agents/attack-tests` and `/o/:orgSlug/agents/attack-tests/:runId` (SCN-6, docs/cloud/attack-tests.md):
 * a safe agent tries to break into a target you own in a test environment, within an agreement you accept, and writes down what it found and what it could
 * not reach. It runs behind `cloud.attack_tests`, beside the list of findings (`cloud.findings`).
 */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Plus } from 'lucide-react'
import { memberAllows, type AttackTestProofDetail, type AttackTestTarget } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { PrimaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { useSetFlags } from '../../shell/flags'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch, useWayFromHere } from '../../shell/router'
import type { ShellPageProps } from '../../shell/routes'
import { ShellLink } from '../../shell/ShellLink'
import { CARD, LINK } from '../looks'
import { securityPath } from '../security/asked'
import { useStep } from '../use-step'
import { WeakCodeGuide } from '../WeakCodeGuide'
import { attackTestsPath, placeOf } from './address'
import { AddTargetDialog, AgreementDialog, StartRunDialog } from './dialogs'
import { NotRead, Refused, StatusMark } from './parts'
import { RepositoryField, useChoices } from './RepositoryField'
import { NoRunYet, RunCard } from './RunCard'
import { TargetCard } from './TargetCard'
import { firstOf, isAtWork, useAgreement, useHoles, useRun, useRunRows, useTargets, type AttackTestsClient } from './use-attack-tests'
import { statusWords } from './words'

const REFRESH_MS = 60_000
const REFRESH_WORKS_MS = 5_000
const PAGE = 'mx-auto flex w-full max-w-[100rem] min-w-0 flex-col gap-4 px-4 pt-4 pb-8 font-sans wrap-break-word text-foreground sm:px-8 sm:pt-5'

type Dialog = { kind: 'add' } | { kind: 'agreement' | 'start'; target: AttackTestTarget }

function OpenAttackTests({ client, rest }: { client: AttackTestsClient; rest: string }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const mayManage = memberAllows(org, 'security.manage')
  const place = placeOf(rest, useShellSearch())
  const heading = usePageHeadingFocus()

  const targets = useTargets(client, orgId)
  const linkRun = useRun(client, orgId, place.runId)
  const only = targets.value?.length === 1 ? targets.value[0]!.id : null
  const targetId = place.targetId ?? linkRun.value?.targetId ?? only
  const target = targetId === null ? null : (targets.value?.find((one) => one.id === targetId) ?? null)
  const agreement = useAgreement(client, orgId, targetId)
  const runs = useRunRows(client, orgId, targetId)
  const rows = runs.items ?? []
  // A run link shows that run; otherwise the newest or the one at work, read in full for its report and money.
  const newestId = place.runId ? null : (firstOf(rows)?.id ?? null)
  const newestRun = useRun(client, orgId, newestId)
  const shownRun = place.runId ? linkRun.value : newestRun.value

  const holes = useHoles(client, orgId, shownRun)
  const choices = useChoices(client, orgId, mayManage)
  // what a press on the card of the target, or of the run, was refused for stands on that card
  const onTarget = useStep()
  const onRun = useStep()

  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [tokenByAddress, setTokenByAddress] = useState<Readonly<Record<string, string>>>({})

  const works = shownRun !== null && isAtWork(shownRun)
  const refresh = useCallback(() => { targets.again(); agreement.again(); runs.again(); linkRun.again(); newestRun.again(); holes.again() }, [targets, agreement, runs, linkRun, newestRun, holes])
  usePeriodicRefresh(refresh, works ? REFRESH_WORKS_MS : REFRESH_MS)

  const added = (address: string, detail: AttackTestProofDetail) => {
    setTokenByAddress((now) => ({ ...now, [address.toLowerCase()]: detail.token }))
    setDialog(null)
    targets.again()
  }
  const select = (id: string) => navigateShell(attackTestsPath(slug, { targetId: id }))

  const isLoading = targets.value === null && targets.error === null
  const isNone = targets.value !== null && targets.value.length === 0

  return (
    <div className={PAGE}>
      <ShellLink href={`/o/${encodeURIComponent(slug)}/agents`} className={PROJECT_BACK} data-back-to-cowork=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('web.attackTests.back')}</ShellLink>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('web.attackTests.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('web.attackTests.intro')}</p>
        </div>
        {mayManage && <PrimaryButton onClick={() => setDialog({ kind: 'add' })} className="min-h-10 gap-2" aria-haspopup="dialog" data-add-target=""><Plus aria-hidden="true" className="size-4" />{t('web.attackTests.addTarget')}</PrimaryButton>}
      </div>

      {targets.error !== null && <NotRead error={targets.error} reading={targets.reading} onRetry={targets.again} />}
      {isLoading && <LoadingRows label={t('web.attackTests.title')} />}
      {isNone && <p className={`${CARD} px-5 py-6 text-label text-secondary`} data-no-targets="">{t(mayManage ? 'web.attackTests.noTargets' : 'web.attackTests.noTargetsOthers')}</p>}

      {!isNone && targets.value && targets.value.length > 0 && (
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[18rem_1fr]">
          <nav className="flex min-w-0 flex-col gap-1" aria-label={t('web.attackTests.targetsTitle')} data-targets="">
            {targets.value.map((one) => (
              <ShellLink
                key={one.id} href={attackTestsPath(slug, { targetId: one.id })}
                className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-label-sm ${one.id === targetId ? 'border-accent bg-raised font-medium' : 'border-border hover:bg-raised'}`}
                aria-current={one.id === targetId ? 'true' : undefined} data-target-row={one.id}
              >
                <span className="min-w-0 truncate">{one.address}</span>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-label-sm ${one.ownership === 'proven' ? 'bg-success-tint text-success' : 'bg-sunken text-secondary'}`} data-ownership={one.ownership} />
              </ShellLink>
            ))}
          </nav>

          <div className="flex min-w-0 flex-col gap-4">
            {target === null ? (
              <p className={`${CARD} px-5 py-6 text-label text-secondary`} data-choose-target="">{t('web.attackTests.chooseTarget')}</p>
            ) : (
              <>
                <TargetCard
                  target={target} proofToken={tokenByAddress[target.address.toLowerCase()] ?? null} agreement={agreement.isOther ? null : agreement.value ?? null} busy={onTarget.busy} mayManage={mayManage} mayAgree={memberAllows(org, 'security.attack.agree')}
                  repository={mayManage ? (
                    <RepositoryField
                      id={`repository-${target.id}`} choices={choices} chosen={target.repository && { id: target.repository.id, name: target.repository.fullName }} disabled={onTarget.busy}
                      onChoose={(repositoryId) => onTarget.run(() => client.call('attackTests.targets.place', { params: { orgId, targetId: target.id }, body: { repositoryId } }).finally(refresh))}
                    />
                  ) : undefined}
                  onVerify={() => onTarget.run(() => client.call('attackTests.targets.verify', { params: { orgId, targetId: target.id } }).finally(refresh))}
                  refused={<Refused error={onTarget.error} />}
                  onAgreement={() => setDialog({ kind: 'agreement', target })}
                  onStart={() => setDialog({ kind: 'start', target })}
                />
                {shownRun ? (
                  <RunCard
                    run={shownRun} holes={holes.isOther ? [] : holes.value ?? []} findingHref={(findingId) => securityPath(slug, {}, findingId)} busy={onRun.busy} mayStop={memberAllows(org, 'security.write')} mayManage={mayManage}
                    requestsHref={`/api/v1/orgs/${encodeURIComponent(orgId)}/attack-tests/${encodeURIComponent(shownRun.id)}/requests`}
                    onStop={() => onRun.run(() => client.call('attackTests.stop', { params: { orgId, runId: shownRun.id } }).finally(refresh))}
                    onRecheck={() => onRun.run(async () => {
                      const holeIds = (holes.isOther ? [] : holes.value ?? []).filter((hole) => hole.findingId !== null).map((hole) => hole.id)
                      if (holeIds.length > 0) await client.call('attackTests.recheck', { params: { orgId }, body: { runId: shownRun.id, holeIds } })
                      await refresh()
                    })}
                    refused={<Refused error={onRun.error} />}
                  />
                ) : <NoRunYet mayStart={mayManage && target.ownership === 'proven' && !agreement.isOther && agreement.value !== null} onStart={() => setDialog({ kind: 'start', target })} />}

                {rows.length > 1 && (
                  <ul className="flex min-w-0 flex-col gap-1" data-history="">
                    {rows.filter((row) => row.id !== shownRun?.id).map((row) => (
                      <li key={row.id}>
                        <ShellLink href={attackTestsPath(slug, { runId: row.id })} className={`${LINK} flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2`} data-history-row={row.id}>
                          <span className="min-w-0 truncate text-foreground">{formatDateTime(row.createdAt)} · {t('web.attackTests.counts.findings', { count: row.counts.findings })}</span>
                          <StatusMark status={row.status}>{statusWords(t, row.status)}</StatusMark>
                        </ShellLink>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <WeakCodeGuide part="attackTests" />
      {dialog?.kind === 'add' && <AddTargetDialog client={client} orgId={orgId} onClose={() => setDialog(null)} onAdded={added} />}
      {dialog?.kind === 'agreement' && <AgreementDialog client={client} orgId={orgId} target={dialog.target} agreement={agreement.isOther ? null : agreement.value ?? null} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); refresh() }} />}
      {dialog?.kind === 'start' && <StartRunDialog client={client} orgId={orgId} target={dialog.target} onClose={() => setDialog(null)} onStarted={(run) => { setDialog(null); refresh(); leadOn(attackTestsPath(slug, { runId: run.id })) }} />}
    </div>
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function AttackTestsPage({ params, client = platform }: ShellPageProps & { client?: AttackTestsClient }) {
  const { orgId } = useCurrentOrg()
  const rest = params['*'] ?? ''
  const isOn = useSetFlags(orgId)
  if (!isOn('cloud.attack_tests') || !isOn('cloud.findings')) return <FeatureDisabledPage flag="cloud.attack_tests" />
  return <OpenAttackTests key={orgId} client={client} rest={rest} />
}
