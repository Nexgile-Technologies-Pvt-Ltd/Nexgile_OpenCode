/**
 * The page Attack test of Cowork, `/o/:orgSlug/agents/attack-tests` and `/o/:orgSlug/agents/attack-tests/:runId` (SCN-6, docs/cloud/attack-tests.md):
 * a safe agent tries to break into a target you own in a test environment, within an agreement you accept, and writes down what it found and what it could
 * not reach. It runs behind `cloud.attack_tests`, beside the list of findings (`cloud.findings`).
 */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Plus, Search } from 'lucide-react'
import { memberAllows, type AttackTestProofDetail, type AttackTestTarget } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { saveBlobAs } from '../../settings/audit-export'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { useFlagOffByDefault } from '../../shell/flags'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { useShellSearch, useWayFromHere } from '../../shell/router'
import type { ShellPageProps } from '../../shell/routes'
import { ShellLink } from '../../shell/ShellLink'
import { CARD, FIELD } from '../looks'
import { securityPath } from '../security/asked'
import { useStep } from '../use-step'
import { WeakCodeGuide } from '../WeakCodeGuide'
import { attackTestsPath, placeOf } from './address'
import { AddTargetDialog, AgreementDialog, StartRunDialog } from './dialogs'
import { NotRead, Refused, StatusMark } from './parts'
import { RepositoryField, useChoices } from './RepositoryField'
import { requestFile } from './request-file'
import { NoRunYet, RunCard } from './RunCard'
import { OwnSign, TargetCard } from './TargetCard'
import { firstOf, isAtWork, useAgreement, useHoles, useRun, useRunRows, useTargets, type AttackTestsClient } from './use-attack-tests'
import { statusWords } from './words'
import { holdsWords } from '../../shell/find-words'

const REFRESH_MS = 60_000
const REFRESH_WORKS_MS = 5_000
const PAGE = 'mx-auto flex w-full max-w-[100rem] min-w-0 flex-col gap-4 px-4 pt-4 pb-8 font-sans wrap-break-word text-foreground sm:px-8 sm:pt-5'

/** So many targets are seen at one look; with more there is a field to find one. */
const SEEN_AT_ONCE = 8
/** So many stand in the list; the field finds the others. */
const IN_THE_LIST = 100

type Dialog = { kind: 'add' } | { kind: 'agreement' | 'start' | 'remove'; target: AttackTestTarget }

const NONE: readonly never[] = []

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
  const rows = runs.isOther ? NONE : (runs.items ?? NONE)
  // A run link shows that run; otherwise the newest or the one at work, read in full for its report and money.
  const newestId = place.runId ? null : (firstOf(rows)?.id ?? null)
  const newestRun = useRun(client, orgId, newestId)
  const shownRun = place.runId ? (linkRun.isOther ? null : linkRun.value) : newestRun.isOther ? null : newestRun.value

  const others = rows.filter(({ id }) => id !== shownRun?.id)
  const holes = useHoles(client, orgId, shownRun)
  const choices = useChoices(client, orgId, mayManage)
  // what a press on the card of the target, or of the run, was refused for stands on that card
  const onTarget = useStep()
  const onRun = useStep()

  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [tokenByAddress, setTokenByAddress] = useState<Readonly<Record<string, string>>>({})
  const [wanted, setWanted] = useState('')

  const works = shownRun !== null && isAtWork(shownRun)
  const refresh = useCallback(() => { targets.again(); agreement.again(); runs.again(); linkRun.again(); newestRun.again(); holes.again() }, [targets, agreement, runs, linkRun, newestRun, holes])
  usePeriodicRefresh(refresh, works ? REFRESH_WORKS_MS : REFRESH_MS)

  const added = (address: string, detail: AttackTestProofDetail) => {
    setTokenByAddress((now) => ({ ...now, [address.toLowerCase()]: detail.token }))
    setDialog(null)
    targets.again()
  }
  const removed = (id: string) => {
    setDialog(null)
    refresh()
    if (id === targetId) leadOn(attackTestsPath(slug), { replace: true })
  }
  const isLoading = targets.value === null && targets.error === null
  const isNone = targets.value !== null && targets.value.length === 0
  const isLong = (targets.value?.length ?? 0) > SEEN_AT_ONCE
  const found = (targets.value ?? []).filter((one) => !isLong || holdsWords(wanted, one.address))
  // the one that is open stands in the list, however old it is
  const listed = found.filter((one, i) => i < IN_THE_LIST || one.id === targetId)

  const theTarget = target && (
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
      agreementNotRead={agreement.error === null ? undefined : <NotRead error={agreement.error} reading={agreement.reading} onRetry={agreement.again} />}
      onRemove={() => setDialog({ kind: 'remove', target })}
      onAgreement={() => setDialog({ kind: 'agreement', target })}
      onStart={() => setDialog({ kind: 'start', target })}
    />
  )
  // of a run that somebody opened, the run comes first, and Stop now with it
  const theRun = target && (shownRun ? (
    <RunCard
      run={shownRun} holes={holes.isOther ? [] : holes.value ?? []} findingHref={(findingId) => securityPath(slug, {}, findingId)} busy={onRun.busy} mayStop={memberAllows(org, 'security.write')} mayManage={mayManage}
      onRequests={() => onRun.run(async () => saveBlobAs(await requestFile(client, orgId, shownRun.id, t), `attack-test-${shownRun.address}-${shownRun.createdAt.slice(0, 10)}.csv`))}
      onStop={() => onRun.run(() => client.call('attackTests.stop', { params: { orgId, runId: shownRun.id } }).finally(refresh))}
      onRecheck={(holeIds) => onRun.run(async () => {
        const started = await client.call('attackTests.recheck', { params: { orgId }, body: { runId: shownRun.id, holeIds } })
        refresh()
        leadOn(attackTestsPath(slug, { runId: started.id }))
      })}
      refused={<Refused error={onRun.error} />}
    />
  ) : newestRun.error !== null ? (
    <NotRead error={newestRun.error} reading={newestRun.reading} onRetry={newestRun.again} />
  ) : runs.items === null || runs.isOther || newestId !== null ? (
    runs.error === null && <LoadingRows label={t('web.attackTests.history.title')} />
  ) : (
    <NoRunYet mayStart={mayManage && target.ownership === 'proven' && !agreement.isOther && agreement.value !== null} onStart={() => setDialog({ kind: 'start', target })} />
  ))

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
          <nav className="flex min-w-0 flex-col gap-1" aria-label={t('web.attackTests.targetsTitle')} data-targets={found.length}>
            {isLong && (
              <search className="relative mb-1 flex">
                <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-secondary" />
                <input type="search" value={wanted} maxLength={253} aria-label={t('web.attackTests.find')} placeholder={t('web.attackTests.find')} onChange={({ target: el }) => setWanted(el.value)} className={`${FIELD} h-9 w-full ps-8`} data-find-target="" />
              </search>
            )}
            {listed.length === 0 && <p role="status" className="px-3 py-2 text-label-sm text-secondary" data-nothing-found="">{t('web.attackTests.findNothing')}</p>}
            {listed.map((one) => (
              <ShellLink
                key={one.id} href={attackTestsPath(slug, { targetId: one.id })}
                className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-label-sm ${one.id === targetId ? 'border-accent bg-raised font-medium' : 'border-border hover:bg-raised'}`}
                aria-current={one.id === targetId ? 'true' : undefined} data-target-row={one.id}
              >
                <span className="min-w-0 truncate">{one.address}</span>
                <OwnSign ownership={one.ownership} />
              </ShellLink>
            ))}
            {found.length > listed.length && <p className="px-3 py-2 text-label-sm text-secondary" data-more-targets={found.length - listed.length}>{t('web.attackTests.moreTargets', { count: found.length - listed.length })}</p>}
          </nav>

          <div className="flex min-w-0 flex-col gap-4">
            {place.runId && linkRun.error !== null ? (
              <NotRead error={linkRun.error} reading={linkRun.reading} onRetry={linkRun.again} />
            ) : place.runId && linkRun.value === null ? (
              <LoadingRows label={t('web.attackTests.title')} />
            ) : target === null ? (
              <p className={`${CARD} px-5 py-6 text-label text-secondary`} data-choose-target="">{t((place.targetId && !targets.reading) || place.isWrong ? 'web.attackTests.refused.gone' : 'web.attackTests.chooseTarget')}</p>
            ) : (
              <>
                {place.runId ? <>{theRun}{theTarget}</> : <>{theTarget}{theRun}</>}

                {runs.error !== null && <NotRead error={runs.error} reading={runs.reading} onRetry={runs.again} />}
                {others.length > 0 && (
                  <section aria-labelledby="attack-tests-history" className="flex min-w-0 flex-col gap-2">
                    <h2 id="attack-tests-history" className="text-label font-semibold">{t('web.attackTests.history.title')}</h2>
                    <ul role="list" className="flex min-w-0 flex-col gap-1" data-history={others.length}>
                      {others.map((row) => (
                        <li key={row.id}>
                          <ShellLink href={attackTestsPath(slug, { runId: row.id })} className="flex min-h-10 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-border px-3 py-2 text-label-sm hover:bg-raised" data-history-row={row.id}>
                            <span className="min-w-0 text-foreground">{formatDateTime(row.createdAt)} · {t('web.attackTests.counts.findings', { count: row.counts.findings })}</span>
                            <StatusMark status={row.status}>{statusWords(t, row.status)}</StatusMark>
                          </ShellLink>
                        </li>
                      ))}
                    </ul>
                    {runs.isMore && <SecondaryButton onClick={runs.more} disabled={runs.reading} className="min-h-9 self-start" data-more="">{t('web.attackTests.history.more')}</SecondaryButton>}
                    <Refused error={runs.moreError} />
                  </section>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <WeakCodeGuide part="attackTests" />
      {dialog?.kind === 'add' && <AddTargetDialog client={client} orgId={orgId} onClose={() => setDialog(null)} onAdded={added} onOld={targets.again} />}
      {dialog?.kind === 'agreement' && <AgreementDialog client={client} orgId={orgId} target={dialog.target} agreement={agreement.isOther ? null : agreement.value ?? null} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); refresh() }} onOld={agreement.again} />}
      {dialog?.kind === 'remove' && (
        <ConfirmDialog
          danger name="remove-target" title={t('web.attackTests.remove.title', { address: dialog.target.address })} description={<p>{t('web.attackTests.remove.about')}</p>}
          confirmLabel={t('web.attackTests.remove.do')} busyLabel={t('web.attackTests.remove.busy')} onClose={() => setDialog(null)}
          onConfirm={async () => {
            await client.call('attackTests.targets.remove', { params: { orgId, targetId: dialog.target.id } })
            removed(dialog.target.id)
          }}
        />
      )}
      {dialog?.kind === 'start' && <StartRunDialog client={client} orgId={orgId} target={dialog.target} onClose={() => setDialog(null)} onStarted={(run) => { setDialog(null); refresh(); leadOn(attackTestsPath(slug, { runId: run.id })) }} onRefused={refresh} />}
    </div>
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function AttackTestsPage({ params, client = platform }: ShellPageProps & { client?: AttackTestsClient }) {
  const { orgId } = useCurrentOrg()
  const rest = params['*'] ?? ''
  // where the platform could not be asked what is on, the page itself says what is wrong: that it is turned off nobody knows
  const states = [useFlagOffByDefault('cloud.attack_tests', orgId), useFlagOffByDefault('cloud.findings', orgId)]
  if (states.includes('off')) return <FeatureDisabledPage flag="cloud.attack_tests" />
  return <OpenAttackTests key={orgId} client={client} rest={rest} />
}
