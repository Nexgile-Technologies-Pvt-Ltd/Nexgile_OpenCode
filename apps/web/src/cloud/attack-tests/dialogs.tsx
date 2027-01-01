/** The dialogs of the attack tests (SCN-6): add a target you own, agree what the agent may reach (a fresh sign-in is asked), and start a run with a spend limit. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { ATTACK_TEST_CHECKS, ATTACK_TEST_LIMITS as L, type AttackTest, type AttackTestAgreement, type AttackTestCheck, type AttackTestProof, type AttackTestProofDetail, type AttackTestTarget } from '@nexgile/platform-client'
import { activeLanguage, browserTimeZone, dateTimeFormat, formatNumber, typedNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { amount, dollarsIn } from '../amount'
import { Labelled, saidOf } from '../Labelled'
import { FIELD } from '../looks'
import { MoneyField } from '../MoneyField'
import { useStep } from '../use-step'
import { attackRefusal, Refused } from './parts'
import { RepositoryField, useChoices } from './RepositoryField'
import { checkWords, proofWords } from './words'

const LIMIT = { min: L.minUsd, max: L.maxUsd }
export const limitIn = (typed: string): number | null => dollarsIn(typedNumber(typed), LIMIT)

const lines = (text: string): string[] => text.split(/[\n,]/).map((one) => one.trim()).filter((one) => one.length > 0)
const weekdayName = (day: number): string => dateTimeFormat(activeLanguage(), { weekday: 'short', timeZone: 'UTC' }).format(Date.UTC(2024, 0, 7 + day))
const guessZone = (): string => browserTimeZone() ?? 'UTC'

/** Add a target you own. The token to place, with the exact place, comes back and is shown once. */
export function AddTargetDialog({ client, orgId, onClose, onAdded }: {
  client: { call: AttackClient }
  orgId: string
  onClose(): void
  onAdded(address: string, detail: AttackTestProofDetail): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [address, setAddress] = useState('')
  const [proof, setProof] = useState<AttackTestProof>('file')
  const [repositoryId, setRepositoryId] = useState<string | null>(null)
  const choices = useChoices(client, orgId, true)
  const { busy, error, run } = useStep()
  const trimmed = address.trim()
  const wrong = trimmed !== '' && !trimmed.toLowerCase().endsWith('.test') ? t('web.attackTests.addr.wrong') : null
  const submit = () => run(async () => {
    const detail = await client.call('attackTests.targets.add', { params: { orgId }, body: { address: trimmed, proof, repositoryId } })
    onAdded(trimmed, detail)
  })
  return (
    <SettingsDialog
      title={t('web.attackTests.add.title')} name="add-target" onClose={onClose} busy={busy}
      onSubmit={trimmed === '' || wrong ? undefined : submit}
      actions={<><SecondaryButton onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy || trimmed === '' || wrong !== null} data-add="">{t('web.attackTests.add.do')}</PrimaryButton></>}
    >
      <Labelled id={`${id}-address`} label={t('web.attackTests.add.address')} hint={t('web.attackTests.add.addressHint')} problem={wrong}>
        <input {...saidOf(`${id}-address`, true, wrong)} type="text" autoComplete="off" value={address} disabled={busy} maxLength={253} onChange={({ target }) => setAddress(target.value)} className={`${FIELD} h-9 w-full`} data-address="" />
      </Labelled>
      <fieldset className="flex min-w-0 flex-col gap-1">
        <legend className="text-label-sm font-medium">{t('web.attackTests.add.proof')}</legend>
        {(['file', 'dns'] as const).map((kind) => (
          <label key={kind} className="flex items-center gap-2 text-label-sm" data-proof={kind}>
            <input type="radio" name={`${id}-proof`} value={kind} checked={proof === kind} disabled={busy} onChange={() => setProof(kind)} />
            {proofWords(t, kind)}
          </label>
        ))}
      </fieldset>
      <RepositoryField id={`${id}-repository`} choices={choices} chosen={choices?.find((one) => one.id === repositoryId) ?? null} disabled={busy} onChoose={setRepositoryId} />
      <Refused error={error} />
    </SettingsDialog>
  )
}

/** Agree what the agent may reach. The signed-in person must have signed in a short while ago; the platform asks again when not. */
export function AgreementDialog({ client, orgId, target, agreement, onClose, onSaved, onOld }: {
  client: { call: AttackClient }
  orgId: string
  target: AttackTestTarget
  agreement: AttackTestAgreement | null
  onClose(): void
  onSaved(saved: AttackTestAgreement): void
  /** Somebody else changed it meanwhile: the page reads it again. */
  onOld(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [addresses, setAddresses] = useState((agreement?.addresses ?? [target.address]).join('\n'))
  const [accounts, setAccounts] = useState((agreement?.accounts ?? []).join('\n'))
  const [rate, setRate] = useState(String(agreement?.ratePerSecond ?? L.ratePerSecond))
  const [contact, setContact] = useState(agreement?.contact ?? '')
  const [days, setDays] = useState<readonly number[]>(agreement?.window.days ?? [0, 1, 2, 3, 4, 5, 6])
  const [fromHour, setFromHour] = useState(String(agreement?.window.fromHour ?? 0))
  const [toHour, setToHour] = useState(String(agreement?.window.toHour ?? 23))
  const [zone, setZone] = useState(agreement?.window.timeZone ?? guessZone())
  const { busy, error, run } = useStep()

  const hour = (text: string): number => Math.max(0, Math.min(23, Math.trunc(Number(typedNumber(text)) || 0)))
  const ratePerSecond = Math.max(1, Math.min(L.maxRatePerSecond, Math.trunc(Number(typedNumber(rate)) || L.ratePerSecond)))
  const addressList = lines(addresses)
  const accountList = lines(accounts)
  const problem = problemOf(t, { addressList, accountList, days, contact: contact.trim(), isNever: hour(fromHour) === hour(toHour) })
  const isOld = error !== null && attackRefusal(error).key === 'web.attackTests.refused.changed'
  const submit = () => run(async () => {
    const saved = await client.call('attackTests.agreement.accept', {
      params: { orgId, targetId: target.id },
      body: { addresses: addressList, accounts: accountList, ratePerSecond, contact: contact.trim(), window: { days: [...days].sort((a, b) => a - b), fromHour: hour(fromHour), toHour: hour(toHour), timeZone: zone.trim() || 'UTC' }, version: agreement?.version ?? 0 },
    }).catch((problem: unknown) => {
      if (attackRefusal(problem).isOld) onOld()
      throw problem
    })
    onSaved(saved)
  })
  const toggle = (day: number) => setDays((now) => (now.includes(day) ? now.filter((one) => one !== day) : [...now, day]))

  return (
    <SettingsDialog
      title={t('web.attackTests.agreement.title')} description={<p data-fresh-sign-in="">{t('web.attackTests.agreement.freshSignIn')}</p>}
      name="agreement" onClose={onClose} busy={busy} wide onSubmit={problem ? undefined : submit}
      actions={<><SecondaryButton onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy || problem !== null} data-save="">{t('web.attackTests.agreement.save')}</PrimaryButton></>}
    >
      <Labelled id={`${id}-addr`} label={t('web.attackTests.agreement.addressesLabel')} hint={t('web.attackTests.agreement.addressesHint')}>
        <textarea {...saidOf(`${id}-addr`, true, null)} rows={3} value={addresses} disabled={busy} onChange={({ target: el }) => setAddresses(el.value)} className={`${FIELD} w-full py-1.5`} data-addresses="" />
      </Labelled>
      <Labelled id={`${id}-accounts`} label={t('web.attackTests.agreement.accountsLabel')} hint={t('web.attackTests.agreement.accountsHint')}>
        <textarea {...saidOf(`${id}-accounts`, true, null)} rows={2} value={accounts} disabled={busy} onChange={({ target: el }) => setAccounts(el.value)} className={`${FIELD} w-full py-1.5`} data-accounts="" />
      </Labelled>
      <div className="grid gap-3 sm:grid-cols-2">
        <Labelled id={`${id}-rate`} label={t('web.attackTests.agreement.rateLabel')} hint={t('web.attackTests.agreement.rateHint', { max: L.maxRatePerSecond })}>
          <input {...saidOf(`${id}-rate`, true, null)} type="text" inputMode="numeric" value={rate} disabled={busy} maxLength={3} onChange={({ target }) => setRate(target.value)} className={`${FIELD} h-9 w-full`} data-rate="" />
        </Labelled>
        <Labelled id={`${id}-zone`} label={t('web.attackTests.agreement.zoneLabel')}>
          <input {...saidOf(`${id}-zone`, false, null)} type="text" autoComplete="off" value={zone} disabled={busy} maxLength={64} onChange={({ target }) => setZone(target.value)} className={`${FIELD} h-9 w-full`} data-zone="" />
        </Labelled>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Labelled id={`${id}-from`} label={t('web.attackTests.agreement.fromLabel')}>
          <input {...saidOf(`${id}-from`, false, null)} type="text" inputMode="numeric" value={fromHour} disabled={busy} maxLength={2} onChange={({ target }) => setFromHour(target.value)} className={`${FIELD} h-9 w-full`} data-from="" />
        </Labelled>
        <Labelled id={`${id}-to`} label={t('web.attackTests.agreement.toLabel')}>
          <input {...saidOf(`${id}-to`, false, null)} type="text" inputMode="numeric" value={toHour} disabled={busy} maxLength={2} onChange={({ target }) => setToHour(target.value)} className={`${FIELD} h-9 w-full`} data-to="" />
        </Labelled>
      </div>
      <fieldset className="flex min-w-0 flex-col gap-1">
        <legend className="text-label-sm font-medium">{t('web.attackTests.agreement.daysLabel')}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {[0, 1, 2, 3, 4, 5, 6].map((day) => (
            <label key={day} className="flex items-center gap-2 text-label-sm" data-day={day}>
              <input type="checkbox" checked={days.includes(day)} disabled={busy} onChange={() => toggle(day)} />
              {weekdayName(day)}
            </label>
          ))}
        </div>
      </fieldset>
      <Labelled id={`${id}-contact`} label={t('web.attackTests.agreement.contactLabel')} hint={t('web.attackTests.agreement.contactSeen')}>
        <input {...saidOf(`${id}-contact`, true, null)} type="text" autoComplete="off" value={contact} disabled={busy} maxLength={500} onChange={({ target }) => setContact(target.value)} className={`${FIELD} h-9 w-full`} data-contact="" />
      </Labelled>
      {problem && <p role="alert" className="text-label-sm text-destructive" data-problem="">{problem}</p>}
      {isOld ? <p role="alert" className="text-label-sm text-destructive" data-changed-meanwhile="">{t('web.attackTests.agreement.changedMeanwhile')}</p> : <Refused error={error} />}
    </SettingsDialog>
  )
}

function problemOf(t: TFunction, { addressList, accountList, days, contact, isNever }: { addressList: string[]; accountList: string[]; days: readonly number[]; contact: string; isNever: boolean }): string | null {
  if (addressList.length === 0) return t('web.attackTests.agreement.needAddress')
  if (addressList.some((one) => !one.toLowerCase().endsWith('.test'))) return t('web.attackTests.addr.wrong')
  if (accountList.length === 0) return t('web.attackTests.agreement.needAccount')
  if (accountList.some((one) => !one.toLowerCase().endsWith('.test'))) return t('web.attackTests.agreement.accountWrong')
  if (days.length === 0) return t('web.attackTests.agreement.needDay')
  if (isNever) return t('web.attackTests.agreement.needHours')
  if (contact === '') return t('web.attackTests.agreement.needContact')
  return null
}

/** Start a run: what to try, and how much it may spend. */
export function StartRunDialog({ client, orgId, target, onClose, onStarted, onRefused }: {
  client: { call: AttackClient }
  orgId: string
  target: AttackTestTarget
  onClose(): void
  onStarted(run: AttackTest): void
  /** The target is not what the page shows: its proof is gone, the agreement or its hours are others. */
  onRefused(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [checks, setChecks] = useState<readonly AttackTestCheck[]>(ATTACK_TEST_CHECKS)
  const [limit, setLimit] = useState(String(L.usd))
  const { busy, error, run } = useStep()
  const limitUsd = limitIn(limit)
  const limitWrong = limit.trim() !== '' && limitUsd === null ? t('web.attackTests.limit.wrong', { min: amount(L.minUsd), max: formatNumber(L.maxUsd) }) : null
  const problem = checks.length === 0 ? t('web.attackTests.start.pickOne') : limitWrong
  const toggle = (check: AttackTestCheck) => setChecks((now) => (now.includes(check) ? now.filter((one) => one !== check) : [...now, check]))
  const submit = () => run(async () => {
    const started = await client.call('attackTests.start', { params: { orgId }, body: { targetId: target.id, checks: [...checks], limitUsd: limitUsd ?? L.usd } }, { idempotencyKey: crypto.randomUUID() })
      .catch((problem: unknown) => { onRefused(); throw problem })
    onStarted(started)
  })
  return (
    <SettingsDialog
      title={t('web.attackTests.start.title')} name="start-run" onClose={onClose} busy={busy} onSubmit={problem ? undefined : submit}
      actions={<><SecondaryButton onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy || problem !== null || limitUsd === null} data-start="">{t('web.attackTests.start')}</PrimaryButton></>}
    >
      <fieldset className="flex min-w-0 flex-col gap-1">
        <legend className="text-label-sm font-medium">{t('web.attackTests.start.checks')}</legend>
        {ATTACK_TEST_CHECKS.map((check) => (
          <label key={check} className="flex items-center gap-2 text-label-sm" data-check={check}>
            <input type="checkbox" checked={checks.includes(check)} disabled={busy} onChange={() => toggle(check)} />
            {checkWords(t, check)}
          </label>
        ))}
      </fieldset>
      <MoneyField id={`${id}-limit`} label={t('web.attackTests.start.limit')} hint={t('web.attackTests.start.limitHint', { min: amount(L.minUsd), max: formatNumber(L.maxUsd) })} value={limit} disabled={busy} problem={limitWrong} onChange={setLimit} />
      {checks.length === 0 && <p role="alert" className="text-label-sm text-destructive" data-problem="">{t('web.attackTests.start.pickOne')}</p>}
      <Refused error={error} />
    </SettingsDialog>
  )
}

type AttackClient = import('@nexgile/platform-client').PlatformClient['call']
