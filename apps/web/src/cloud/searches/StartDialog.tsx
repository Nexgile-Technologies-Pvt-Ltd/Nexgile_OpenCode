/** A new search: what it reads, what it will probably cost, and how much it may. And one that goes on, with a limit of its own. */
import { useDeferredValue, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { CODE_SEARCH_LIMITS as L, type CodeSearch, type CodeSearchEstimate, type CodeSearchKind, type CodeSearchScope, type RepositoryCodeSearches } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatDate, formatNumber, typedNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useOnce } from '../../studio/once'
import { amount, dollarsIn } from '../amount'
import { Labelled, saidOf } from '../Labelled'
import { FIELD, LINK } from '../looks'
import { MoneyField } from '../MoneyField'
import { shortName } from '../repositories'
import { useAnswer } from '../use-answer'
import { useStep } from '../use-step'
import { Refused } from './parts'
import { searchRefusal } from './problems'
import type { OneKind, SearchesClient } from './use-searches'
import { isAlwaysAll, KIND_KEYS, SCOPE_KEYS } from './words'

const LIMIT = { min: L.minUsd, max: L.maxUsd }
export const limitIn = (typed: string): number | null => dollarsIn(typedNumber(typed), LIMIT)
export const limitWrong = (t: TFunction): string => t('web.searches.limit.wrong', { min: amount(L.minUsd), max: formatNumber(L.maxUsd) })

/** How long somebody types a branch before its cost is asked. */
const TYPING_MS = 600
function useSettled(text: string): string {
  const [settled, setSettled] = useState(text)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), TYPING_MS)
    return () => clearTimeout(timer)
  }, [text])
  return settled
}

/** What each kind looks for, for somebody who starts it for the first time. */
const ABOUT_KEYS: Readonly<Record<CodeSearchKind, string>> = {
  weaknesses: 'web.searches.start.aboutWeaknesses', slow_places: 'web.searches.start.aboutSlowPlaces', unused_code: 'web.searches.start.aboutUnusedCode', missing_tests: 'web.searches.start.aboutMissingTests', barriers: 'web.searches.start.aboutBarriers',
}

/** What it will probably cost, and for what. */
function Estimate({ search, estimate, isOther, error, reading, onAgain }: { search: CodeSearchKind; estimate: CodeSearchEstimate | null; isOther: boolean; error: unknown; reading: boolean; onAgain(): void }) {
  const { t } = useTranslation()
  if (error !== null) {
    const { key, values, isBranch, silent } = searchRefusal(error)
    // the field of the branch says it itself
    return isBranch || silent ? null : <p role="alert" className="text-label-sm" data-no-estimate="">{t(key, values)} <button type="button" className={LINK} disabled={reading} onClick={onAgain} data-estimate-again="">{t('cloud.common.tryAgain')}</button></p>
  }
  if (!estimate || isOther) return <p role="status" className="text-label-sm text-secondary" data-estimating="">{t('web.searches.estimate.counting')}</p>
  const { usd, why, files, model, isPriceKnown, scope } = estimate
  return (
    <div role="status" className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-sunken px-3 py-2 text-label-sm" data-estimate={usd ?? why ?? ''}>
      {why ? <p>{t(why === 'plain_server' ? 'web.searches.estimate.plainServer' : 'web.searches.estimate.hostUnavailable')}</p>
        : files === 0 ? <p>{t(scope === 'changed' ? 'web.searches.estimate.nothingChanged' : search === 'barriers' ? 'web.searches.estimate.noPages' : 'web.searches.estimate.noCode')}</p>
          : <><p className="text-label font-medium">{t('web.searches.estimate.about', { usd: amount(usd ?? 0) })}</p><p className="text-secondary">{t(isAlwaysAll(search) ? 'web.searches.estimate.listed' : 'web.searches.estimate.files', { count: files, number: formatNumber(files) })}{model && ` ${t('web.searches.estimate.model', { model: written(model) })}`}</p></>}
      {!isPriceKnown && <p className="text-secondary" data-price-unknown="">{t('web.searches.estimate.priceUnknown')}</p>}
    </div>
  )
}

export function StartDialog({ client, orgId, repository, kind, onClose, onStarted, onOld }: {
  client: SearchesClient
  orgId: string
  repository: RepositoryCodeSearches['repository']
  kind: OneKind
  onClose(): void
  onStarted(search: CodeSearch): void
  onOld(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const isAll = isAlwaysAll(kind.search)
  const [scope, setScope] = useState<CodeSearchScope>(kind.lastAt && !isAll ? 'changed' : 'all')
  const [branch, setBranch] = useState('')
  const [limit, setLimit] = useState<string | null>(null)
  const [isPressed, setPressed] = useState(false)
  const { busy, error, run } = useStep()
  const once = useOnce()
  const asked = useSettled(branch.trim())
  const what = { repositoryId: repository.id, search: kind.search, scope, ...(asked && { branch: asked }) }
  const read = useAnswer(JSON.stringify(what), (signal) => client.call('codeSearches.estimate', { params: { orgId }, body: what }, { signal }))
  const estimate = read.isOther ? null : read.value
  const usual = scope === 'changed' && estimate?.scope !== 'all' ? kind.settings.nightLimitUsd : kind.settings.limitUsd
  const shownLimit = limit ?? String(estimate?.suggestedLimitUsd ?? usual)
  const limitUsd = limitIn(shownLimit)
  const isShort = useDeferredValue(limitUsd !== null && estimate?.usd != null && limitUsd < estimate.usd)
  const refusal = error === null ? null : searchRefusal(error)
  const isWrongBranch = refusal?.isBranch === true || (read.error !== null && searchRefusal(read.error).isBranch === true)
  const branchProblem = isWrongBranch ? t('web.searches.refused.branch') : null
  const nothing = estimate !== null && estimate.why === null && estimate.files === 0
  const start = () => {
    setPressed(true)
    if (limitUsd === null) return
    const body = { repositoryId: repository.id, search: kind.search, scope, ...(branch.trim() && { branch: branch.trim() }), limitUsd }
    run(async () => {
      try {
        onStarted(await once(body, (idempotencyKey) => client.call('codeSearches.start', { params: { orgId }, body }, { idempotencyKey })))
      } catch (error) {
        if (searchRefusal(error).isOld) onOld()
        throw error
      }
    })
  }
  return (
    <SettingsDialog
      name="start-search" wide busy={busy} title={t(KIND_KEYS[kind.search].inRepository, { repository: shortName(repository.fullName) })} description={<><p>{t(ABOUT_KEYS[kind.search])}</p><p>{t('web.searches.start.about')}</p></>} onClose={onClose} onSubmit={start}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy || nothing} data-save="">{busy ? t('web.searches.start.starting') : t('web.searches.start.button')}</PrimaryButton></>}
    >
      {!isAll && <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy}>
        <legend className="mb-1 text-label-sm font-medium">{t('web.searches.start.scope')}</legend>
        {(['changed', 'all'] as const).map((one) => (
          <label key={one} className={`flex min-h-9 items-start gap-2 text-label ${one === 'changed' && !kind.lastAt ? 'text-secondary' : 'cursor-pointer'}`}>
            <input type="radio" name="scope" value={one} checked={scope === one} disabled={one === 'changed' && !kind.lastAt} onChange={() => setScope(one)} className="mt-1 size-4 accent-[color:var(--accent-solid)]" />
            <span className="min-w-0">{t(SCOPE_KEYS[one])}<span className="block text-label-sm text-secondary">{one === 'all' ? t('web.searches.scope.allHint') : kind.lastAt ? t('web.searches.scope.changedHint', { day: formatDate(kind.lastAt) }) : t('web.searches.scope.changedNever')}</span></span>
          </label>
        ))}
      </fieldset>}
      {!isAll && <Labelled id={`${id}-branch`} label={t('web.searches.start.branch')} hint={t('web.searches.start.branchHint', { branch: written(repository.defaultBranch ?? 'main') })} problem={branchProblem}>
        <input {...saidOf(`${id}-branch`, true, branchProblem)} type="text" value={branch} maxLength={255} readOnly={busy} spellCheck={false} autoCapitalize="off" autoComplete="off" dir="ltr" onChange={({ target }) => setBranch(target.value)} className={`${FIELD} h-9 w-full`} data-start-branch="" />
      </Labelled>}
      <Estimate search={kind.search} estimate={read.value} isOther={read.isOther} error={read.error} reading={read.reading} onAgain={read.again} />
      <MoneyField id={`${id}-limit`} label={t('web.searches.limit.label')} hint={t(isShort ? 'web.searches.limit.short' : 'web.searches.limit.hint')} value={shownLimit} disabled={busy} problem={isPressed && limitUsd === null ? limitWrong(t) : null} onChange={setLimit} />
      {!refusal?.isBranch && <Refused error={error} />}
    </SettingsDialog>
  )
}

/** The amount that has room for the rest: what it cost and what it will cost, or twice the limit that was too low. */
export function nextLimit({ costUsd, limitUsd, expectedUsd, reason }: Pick<CodeSearch, 'costUsd' | 'limitUsd' | 'expectedUsd' | 'reason'>): number {
  const isUsed = reason === 'limit_reached' || costUsd >= limitUsd
  return Math.min(L.maxUsd, isUsed ? Math.ceil(Math.max(limitUsd * 2, (expectedUsd ?? 0) * 1.3)) : limitUsd)
}

export function ContinueDialog({ client, orgId, search, onClose, onStarted, onOld }: { client: SearchesClient; orgId: string; search: CodeSearch; onClose(): void; onStarted(search: CodeSearch): void; onOld(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, error, run } = useStep()
  const once = useOnce()
  const [limit, setLimit] = useState(String(nextLimit(search)))
  const [isPressed, setPressed] = useState(false)
  const limitUsd = limitIn(limit)
  const isUsed = search.reason === 'limit_reached'
  const isLow = limitUsd !== null && (limitUsd <= search.costUsd || (isUsed && limitUsd <= search.limitUsd))
  const problem = !isPressed ? null : limitUsd === null ? limitWrong(t) : isLow ? t('web.searches.limit.more', { usd: amount(isUsed ? search.limitUsd : search.costUsd, true) }) : null
  const go = () => {
    setPressed(true)
    if (limitUsd === null || isLow) return
    const body = limitUsd === search.limitUsd ? {} : { limitUsd }
    run(async () => {
      try {
        onStarted(await once(body, (idempotencyKey) => client.call('codeSearches.continue', { params: { orgId, searchId: search.id }, body }, { idempotencyKey })))
      } catch (error) {
        if (searchRefusal(error).isOld) onOld()
        throw error
      }
    })
  }
  return (
    <SettingsDialog
      name="continue-search" wide busy={busy} title={t('web.searches.continue.title')} description={<p>{t(isUsed ? 'web.searches.continue.aboutLimit' : 'web.searches.continue.about', { cost: amount(search.costUsd) })}</p>} onClose={onClose} onSubmit={go}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-save="">{t('web.searches.continue.button')}</PrimaryButton></>}
    >
      <MoneyField id={`${id}-limit`} label={t('web.searches.limit.label')} hint={t('web.searches.limit.ofAll')} value={limit} disabled={busy} problem={problem} onChange={setLimit} />
      <Refused error={error} />
    </SettingsDialog>
  )
}
