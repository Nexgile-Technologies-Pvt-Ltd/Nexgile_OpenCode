/**
 * NXT-1: a person's own accounts in the connected systems. What they approve is done with them, so that the other system shows their name.
 *
 * - `AccountDialog` asks for the token of one system. The system says whose it is before it is kept, and nobody sees it again.
 * - `AccountsDialog` lists the systems of the person's projects, and takes an account away.
 */
import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { OutsideActionAccount } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { unlessGone } from '../specs-errors'
import { formatDate } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { useLine } from '../../settings/components/form-fields'
import { ProblemNotice } from '../../settings/components/ProblemNotice'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useCheckedForm } from '../../settings/components/use-checked-form'
import { KIND_KEYS as SYSTEM_KEYS } from '../../settings/pages/connection-model'
import { firstExpiryDay } from '../../settings/pages/secret-rules'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LIST } from '../components/specs-styles'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { useSendOf } from '../hooks/use-send'
import { accountBody, accountProblem, accountProblems, accountStateKey, emptyAccount, rightsOf, takesEmail, withoutToken, type AccountField, type AccountForm, type AccountProblem } from './account-model'
import { outsideProblem, type OutsideClient } from './use-outside-list'

const LABELS: Readonly<Record<AccountField, string>> = { email: 'specs.outsideActions.account.email', token: 'specs.outsideActions.account.token', ends: 'specs.outsideActions.account.ends' }

export function AccountDialog({ client, orgId, account, onClose, onSaved }: { client: OutsideClient; orgId: string; account: OutsideActionAccount; onClose(): void; onSaved(account: OutsideActionAccount): void }) {
  const { t } = useTranslation()
  const { kind } = account
  const system = t(SYSTEM_KEYS[kind])
  const { fields, busy, refusal, summary, waiting, submit, clear } = useCheckedForm<AccountForm, AccountField, AccountProblem>({
    initial: emptyAccount(),
    check: (form) => accountProblems(form, kind, new Date(serverNow())),
    labels: () => LABELS,
    send: async (form) => onSaved(await client.call('specs.outsideActionAccounts.set', { params: { orgId, connectionId: account.connectionId }, body: accountBody(form, kind) })),
    describe: (error) => accountProblem(error, kind),
    emptied: withoutToken,
  })
  const line = useLine(fields)
  const rights = rightsOf(kind)
  const close = () => {
    clear()
    onClose()
  }
  return (
    <SettingsDialog
      name="outside-account" wide busy={busy} onClose={close} onSubmit={() => void submit()}
      title={t('specs.outsideActions.account.title', { system: account.name })}
      description={<p>{t('specs.outsideActions.account.why', { system })}</p>}
      actions={
        <>
          <SecondaryButton onClick={close} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || waiting > 0} data-outside-account-save="">{t(busy ? 'specs.outsideActions.account.asking' : 'specs.outsideActions.account.save', { system })}</PrimaryButton>
        </>
      }
    >
      {summary}
      {takesEmail(kind) && line('email', t(LABELS.email), { type: 'email', maxLength: 320, hint: t('specs.outsideActions.account.emailHint') })}
      {line('token', t(LABELS.token), { type: 'password', mono: true, hint: t(rights.length > 0 ? 'specs.outsideActions.account.tokenHint' : 'specs.outsideActions.account.tokenHintPlain', { system }) })}
      {rights.length > 0 && (
        <ul aria-label={t('specs.outsideActions.account.rights')} className="-mt-2 flex flex-wrap gap-1.5" data-outside-rights="">
          {rights.map((right) => <li key={right}><code dir="ltr" className="rounded bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-caption wrap-anywhere">{right}</code></li>)}
        </ul>
      )}
      {line('ends', t(LABELS.ends), { type: 'date', hint: t('specs.outsideActions.account.endsHint'), min: firstExpiryDay(new Date(serverNow())) })}
      {refusal && !refusal.fieldProblems && <ProblemNotice problem={refusal} />}
    </SettingsDialog>
  )
}

export function AccountsDialog({ client, orgId, onClose, onChanged }: { client: OutsideClient; orgId: string; onClose(): void; onChanged(): void }) {
  const { t } = useTranslation()
  const read = useCallback(() => client.call('specs.outsideActionAccounts.list', { params: { orgId } }), [client, orgId])
  const { state, reload } = useQuietRead(read, orgId, null)
  const { busy, problem, send } = useSendOf(outsideProblem, () => void reload(true))
  const [adding, setAdding] = useState<OutsideActionAccount | null>(null)
  const list = useRef<HTMLUListElement>(null)
  const lineOf = (id: string) => list.current?.querySelector<HTMLElement>(`[data-outside-account="${CSS.escape(id)}"] button`) ?? null
  const accounts = state.status === 'ready' ? state.value.accounts : []
  const remove = (account: OutsideActionAccount) =>
    void send(async () => {
      await unlessGone(client.call('specs.outsideActionAccounts.remove', { params: { orgId, connectionId: account.connectionId } }))
      await reload(true)
      onChanged()
      focusSoon(() => lineOf(account.connectionId))
    })
  return (
    <SettingsDialog
      name="outside-accounts" wide="lg" onClose={onClose} busy={busy} title={t('specs.outsideActions.accounts.title')} description={<p>{t('specs.outsideActions.accounts.about')}</p>}
      actions={<SecondaryButton onClick={onClose} disabled={busy}>{t('specs.outsideActions.accounts.close')}</SecondaryButton>}
    >
      {state.status === 'loading' && <SkeletonRows rows={2} />}
      {state.status === 'error' && <SpecsProblemNotice problem={outsideProblem(state.error)} onRetry={() => void reload(false)} />}
      {state.status === 'ready' && accounts.length === 0 && <p data-outside-accounts="0">{t('specs.outsideActions.accounts.none')}</p>}
      {accounts.length > 0 && (
        <ul ref={list} className={SPECS_LIST} data-outside-accounts={accounts.length}>
          {accounts.map((a) => (
            <li key={a.connectionId} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 p-3 text-label-sm" data-outside-account={a.connectionId} data-state={a.state}>
              <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
                <span className="font-medium wrap-anywhere"><bdi>{a.name}</bdi> <span className="font-normal text-secondary">{t(SYSTEM_KEYS[a.kind])}</span></span>
                <span className="text-secondary wrap-anywhere">
                  {t(accountStateKey(a), { name: a.account ?? '' })}
                  {a.state === 'valid' && a.expiresAt && <> {t('specs.outsideActions.account.until', { day: formatDate(a.expiresAt) })}</>}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <SecondaryButton disabled={busy} onClick={() => setAdding(a)} aria-label={t(a.state === 'needed' ? 'specs.outsideActions.account.addTo' : 'specs.outsideActions.account.replaceOf', { system: a.name })}>{t(a.state === 'needed' ? 'specs.outsideActions.account.add' : 'specs.outsideActions.account.replace')}</SecondaryButton>
                {a.state !== 'needed' && <SecondaryButton disabled={busy} onClick={() => remove(a)} aria-label={t('specs.outsideActions.account.removeOf', { system: a.name })}>{t('specs.outsideActions.account.remove')}</SecondaryButton>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <SpecsProblemNotice problem={problem} />
      {adding && (
        <AccountDialog
          client={client} orgId={orgId} account={adding} onClose={() => setAdding(null)}
          onSaved={() => {
            setAdding(null)
            void reload(true)
            onChanged()
          }}
        />
      )}
    </SettingsDialog>
  )
}
