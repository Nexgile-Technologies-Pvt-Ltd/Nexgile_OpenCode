/**
 * PRQ-7: "Signed commits", a section of `/o/<slug>/settings/git`, behind `cloud.signed_commits`: the key with which the organisation signs
 * what its agents commit (docs/cloud/signed-commits.md). Every member reads the public half (`git.signing.get`); Owners and Admins make a key
 * or bring one, name the account at the Git server that holds it, check it with a commit that is pushed and deleted again, and change it.
 *
 * A new key waits beside the old one until its day, so that it can be entered at the servers first. The private half is never in an answer.
 */
import { useEffect, useId, useState } from 'react'
import { BadgeCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { GitSigning, SigningKey } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { apart } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { useLine } from '../components/form-fields'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsDialog } from '../components/SettingsDialog'
import { SettingsLoading } from '../components/SettingsLoading'
import { useCheckedForm } from '../components/use-checked-form'
import { useLoaded } from '../components/use-loaded'
import type { SettingsProblem } from '../settings-errors'
import { settingsProblem } from '../settings-errors'
import { CheckSigningDialog } from './CheckSigningDialog'
import { EndedKeys, KeyBox, LINK_BUTTON, longDate, MadeLine, NewKeyDialog, Pill, refusalOf, WhereToEnterDialog } from './SigningKeyParts'
import { accountProblems, checkWords, markOf, NEW_KEY_LABELS, newKeyBody, type SigningRefusal } from './signing-model'

/** What is open over the card, and for which key. */
export type SigningOpen = { kind: 'new' | 'stop' } | { kind: 'account' | 'where' | 'check' | 'now' | 'cancel'; keyId: string }

export function SignedCommitsPanel({ canEdit, connections, onKeys }: {
  canEdit: boolean
  /** How many Git connections the page shows: with another one the servers are read again. */
  connections: number
  /** Whether there is a key, or was one: then commits have signatures to show. */
  onKeys(hasKeys: boolean): void
}) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const params = { orgId }
  const { state, reload, refresh, set } = useLoaded(`git-signing:${orgId}:${connections}`, () => platform.call('git.signing.get', { params: { orgId } }))
  const [open, setOpen] = useState<SigningOpen | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const signing = state.status === 'ready' ? state.data : null
  const hasKeys = signing !== null && (signing.key !== null || signing.ended.length > 0)
  useEffect(() => { onKeys(hasKeys) }, [hasKeys, onKeys])

  if (state.status === 'loading') return <SettingsLoading />
  if (!signing) {
    return (
      <div className="flex flex-col gap-2">
        <ProblemNotice problem={state.status === 'error' ? refusalOf(state.error) : null} inline />
        <div><SecondaryButton onClick={reload}>{t('cloud.common.retry')}</SecondaryButton></div>
      </div>
    )
  }

  const show = (next: SigningOpen) => {
    setSaid(null)
    setProblem(null)
    setOpen(next)
  }
  const changed = (answer: GitSigning, words: string, next: SigningOpen | null = null) => {
    set(answer)
    setSaid(words)
    setProblem(null)
    setOpen(next)
  }
  /** Somebody else was faster: what the card shows is read again. */
  const isLate = (found: SigningRefusal) => {
    setOpen(null)
    setSaid(null)
    setProblem(found)
    refresh()
  }
  /** Runs what a question was asked for; the dialog closes also when there is nothing left to do it to. */
  const act = async (run: () => Promise<GitSigning>, words: string) => {
    try {
      changed(await run(), words)
    } catch (error) {
      const found = refusalOf(error)
      if (!found.isStale) throw error
      isLate(found)
    }
  }
  const keyOf = (keyId: string): SigningKey | null => [signing.key, signing.next].find(key => key?.id === keyId) ?? null
  const chosen = open && 'keyId' in open ? keyOf(open.keyId) : null

  return (
    <>
      <SignedCommitsView signing={signing} canEdit={canEdit} said={said} problem={problem} onOpen={show} />
      {open?.kind === 'new' && (
        <NewKeyDialog
          what={{ owner: 'organisation', key: signing.key }}
          help={t(signing.key ? 'web.settings.git.signing.new.changeHelp' : 'web.settings.git.signing.new.firstHelp')}
          onSend={async (form) => {
            const answer = await platform.call('git.signing.add', { params, body: newKeyBody({ owner: 'organisation', key: signing.key }, form) })
            const added = answer.next ?? answer.key
            changed(answer, t(answer.next ? 'web.settings.git.signing.said.waits' : 'web.settings.git.signing.said.signs'), added && { kind: 'where', keyId: added.id })
          }}
          onStop={signing.key ? () => show({ kind: 'stop' }) : undefined}
          onClose={() => setOpen(null)}
          onStale={isLate}
        />
      )}
      {open?.kind === 'stop' && signing.key && (
        <ConfirmDialog
          name="stop-signing"
          danger
          title={t('web.settings.git.signing.stopTitle')}
          description={<p>{t('web.settings.git.signing.stopBody')}</p>}
          confirmLabel={t('web.settings.git.signing.stop')}
          busyLabel={t('web.settings.git.commitNames.saving')}
          describe={refusalOf}
          onClose={() => setOpen(null)}
          onConfirm={() => act(() => platform.call('git.signing.remove', { params: { ...params, keyId: signing.key!.id } }), t('web.settings.git.signing.said.stopped'))}
        />
      )}
      {open?.kind === 'account' && chosen && (
        <AccountDialog
          signingKey={chosen}
          onSend={async (account) => {
            changed(await platform.call('git.signing.update', { params: { ...params, keyId: chosen.id }, body: { account } }), t('web.settings.git.signing.said.account'))
          }}
          onClose={() => setOpen(null)}
          onStale={isLate}
        />
      )}
      {open?.kind === 'where' && chosen && (
        <WhereToEnterDialog signingKey={chosen} account={chosen.account} places={signing.places} onClose={() => setOpen(null)} onCheck={canEdit && signing.places.length > 0 ? () => show({ kind: 'check', keyId: chosen.id }) : undefined} />
      )}
      {open?.kind === 'check' && chosen && (
        <CheckSigningDialog
          orgId={orgId}
          signingKey={chosen}
          onClose={() => setOpen(null)}
          onChecked={refresh}
          onStale={isLate}
          onAccount={() => show({ kind: 'account', keyId: chosen.id })}
          onWhere={() => show({ kind: 'where', keyId: chosen.id })}
        />
      )}
      {open?.kind === 'now' && chosen && (
        <ConfirmDialog
          name="use-signing-key-now"
          title={t('web.settings.git.signing.next.nowTitle')}
          description={<p>{t('web.settings.git.signing.next.nowBody')}</p>}
          confirmLabel={t('web.settings.git.signing.next.now')}
          busyLabel={t('web.settings.git.commitNames.saving')}
          describe={refusalOf}
          onClose={() => setOpen(null)}
          onConfirm={() => act(() => platform.call('git.signing.update', { params: { ...params, keyId: chosen.id }, body: { signsNow: true } }), t('web.settings.git.signing.said.changed'))}
        />
      )}
      {open?.kind === 'cancel' && chosen && (
        <ConfirmDialog
          name="keep-old-signing-key"
          title={t('web.settings.git.signing.next.cancelTitle')}
          description={<p>{t('web.settings.git.signing.next.cancelBody')}</p>}
          confirmLabel={t('web.settings.git.signing.next.cancel')}
          busyLabel={t('web.settings.git.commitNames.saving')}
          describe={refusalOf}
          onClose={() => setOpen(null)}
          onConfirm={() => act(() => platform.call('git.signing.remove', { params: { ...params, keyId: chosen.id } }), t('web.settings.git.signing.said.kept'))}
        />
      )}
    </>
  )
}

export interface SignedCommitsViewProps {
  signing: GitSigning
  /** Owners and Admins (`git.installation.manage`) make and change the key; everybody else reads its public half. */
  canEdit: boolean
  said: string | null
  problem: SettingsProblem | null
  onOpen(next: SigningOpen): void
}

/** The section once read (tested on its own: `signed-commits.test.tsx`). */
export function SignedCommitsView({ signing, canEdit, said, problem, onOpen }: SignedCommitsViewProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const { key, next, ended, places } = signing
  const mark = key && markOf(places, 'check', t)
  const nextMark = next && markOf(places, 'nextCheck', t)
  return (
    <div data-signed-commits={key ? 'on' : 'off'}>
      <SettingsCard
        id={`${id}-title`}
        icon={BadgeCheck}
        title={t('web.settings.git.signing.title')}
        subtitle={key ? <p className="wrap-anywhere" data-signing-made=""><MadeLine signingKey={key} /></p> : <p>{t('web.settings.git.signing.help')}</p>}
        toolbar={mark ? <Pill tone={mark.tone} data-signing-mark={mark.tone}>{mark.text}</Pill> : undefined}
        accent
      >
        {key
          ? (
              <>
                <KeyBox publicKey={key.publicKey} onWhere={canEdit ? () => onOpen({ kind: 'where', keyId: key.id }) : undefined}>
                  {canEdit && places.length > 0 && <SecondaryButton className="!px-3 !text-label-sm" onClick={() => onOpen({ kind: 'check', keyId: key.id })} data-signing-check="">{t('web.settings.git.signing.check')}</SecondaryButton>}
                  {canEdit && !next && <SecondaryButton className="!px-3 !text-label-sm" onClick={() => onOpen({ kind: 'new' })} data-signing-change="">{t('web.settings.git.signing.change')}</SecondaryButton>}
                </KeyBox>
                <Account signingKey={key} canEdit={canEdit} onChange={() => onOpen({ kind: 'account', keyId: key.id })} />
                <Doubts signing={signing} which="check" />
              </>
            )
          : canEdit
            ? <div><PrimaryButton onClick={() => onOpen({ kind: 'new' })} data-signing-make="">{t('web.settings.git.signing.make')}</PrimaryButton></div>
            : <p className="text-label-sm" data-signing-none="">{t('web.settings.git.signing.none')}</p>}
        {next && (
          <section aria-labelledby={`${id}-next`} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border p-4" data-signing-next="">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <h3 id={`${id}-next`} className="text-label font-semibold">{t('web.settings.git.signing.next.title', { date: longDate(next.signsFrom, i18n.language) })}</h3>
              {nextMark && <Pill tone={nextMark.tone} data-signing-mark={nextMark.tone}>{nextMark.text}</Pill>}
            </div>
            <p className="text-label-sm text-secondary">{t('web.settings.git.signing.next.help')}</p>
            <KeyBox publicKey={next.publicKey} onWhere={canEdit ? () => onOpen({ kind: 'where', keyId: next.id }) : undefined}>
              {canEdit && places.length > 0 && <SecondaryButton className="!px-3 !text-label-sm" onClick={() => onOpen({ kind: 'check', keyId: next.id })} data-signing-check="">{t('web.settings.git.signing.check')}</SecondaryButton>}
              {canEdit && <SecondaryButton className="!px-3 !text-label-sm" onClick={() => onOpen({ kind: 'now', keyId: next.id })} data-signing-now="">{t('web.settings.git.signing.next.now')}</SecondaryButton>}
              {canEdit && <SecondaryButton className="!px-3 !text-label-sm" onClick={() => onOpen({ kind: 'cancel', keyId: next.id })} data-signing-cancel="">{t('web.settings.git.signing.next.cancel')}</SecondaryButton>}
            </KeyBox>
            <Account signingKey={next} canEdit={canEdit} onChange={() => onOpen({ kind: 'account', keyId: next.id })} />
            <Doubts signing={signing} which="nextCheck" />
          </section>
        )}
        <EndedKeys keys={ended} />
        {!canEdit && <p className="text-label-sm text-secondary">{t('web.settings.git.commitNames.whoChanges')}</p>}
        <div role="status" data-press-result="" className="contents">{said && <Notice tone="info">{said}</Notice>}</div>
        {problem && <ProblemNotice problem={problem} />}
      </SettingsCard>
    </div>
  )
}

function Account({ signingKey, canEdit, onChange }: { signingKey: SigningKey; canEdit: boolean; onChange(): void }) {
  const { t } = useTranslation()
  const { account } = signingKey
  if (!account) return null
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm" data-signing-account={account.email}>
      <span className="wrap-anywhere">{t('web.settings.git.signing.signsAs', { name: apart(account.name), email: account.email })}</span>
      {canEdit && <button type="button" onClick={onChange} className={LINK_BUTTON} data-signing-account-change="">{t('web.settings.git.signing.changeAccount')}</button>}
    </p>
  )
}

/** Why a server does not call the commits verified, for each that said so. */
function Doubts({ signing, which }: { signing: GitSigning; which: 'check' | 'nextCheck' }) {
  const { t } = useTranslation()
  const email = (which === 'check' ? signing.key : signing.next)?.account?.email ?? ''
  const doubted = signing.places.filter(place => place[which]?.result === 'unverified')
  if (doubted.length === 0) return null
  return (
    <ul className="flex flex-col gap-1 text-label-sm" data-signing-doubts="">
      {doubted.map(place => <li key={place.baseUrl}>{checkWords(place[which]!, place, email, t)}</li>)}
    </ul>
  )
}

/** The account at the Git servers that holds a key: another name or address. */
function AccountDialog({ signingKey, onSend, onClose, onStale }: { signingKey: SigningKey; onSend(account: { name: string; email: string }): Promise<void>; onClose(): void; onStale(problem: SigningRefusal): void }) {
  const { t } = useTranslation()
  const state = useCheckedForm<{ name: string; email: string }, 'name' | 'email', SettingsProblem & { fieldProblems?: ReturnType<typeof accountProblems> }>({
    initial: { name: signingKey.account?.name ?? '', email: signingKey.account?.email ?? '' },
    check: accountProblems,
    labels: () => ({ name: NEW_KEY_LABELS.name, email: NEW_KEY_LABELS.email }),
    async send(form) {
      try {
        await onSend({ name: form.name.trim(), email: form.email.trim() })
      } catch (error) {
        const found = refusalOf(error)
        if (found.isStale) onStale(found)
        throw error
      }
    },
    describe(error) {
      const { fieldProblems, ...found } = refusalOf(error)
      return fieldProblems ? { ...found, fieldProblems: { ...(fieldProblems.name && { name: fieldProblems.name }), ...(fieldProblems.email && { email: fieldProblems.email }) } } : found
    },
    emptied: form => form,
  })
  const line = useLine(state.fields)
  const { busy, waiting } = state
  return (
    <SettingsDialog
      name="signing-account"
      wide
      title={t('web.settings.git.signing.new.account')}
      description={<p>{t('web.settings.git.signing.new.accountHelp')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void state.submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} onMouseDown={event => event.preventDefault()} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || waiting > 0} data-signing-account-save="">
            {busy ? t('web.settings.git.commitNames.saving') : waiting > 0 ? t('web.settings.connections.saveIn', { seconds: waiting }) : t('web.settings.git.signing.save')}
          </PrimaryButton>
        </>
      }
    >
      {state.summary}
      {line('name', t(NEW_KEY_LABELS.name), { maxLength: 200 })}
      {line('email', t(NEW_KEY_LABELS.email), { type: 'email', maxLength: 254 })}
      <ProblemNotice problem={state.refusal?.fieldProblems ? null : state.refusal} />
    </SettingsDialog>
  )
}
