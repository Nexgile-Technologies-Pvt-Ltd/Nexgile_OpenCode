/** What Owners and Admins change about a hosted Runtime (RDY-6): its size, whose key it uses, the sign-in service, the addresses that it reaches, and its own name. */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_HOSTED_LIMITS as L, StudioHostedDomain, StudioHostedSignIn, type StudioHosted, type StudioHostedLook, type StudioHostedSize } from '@nexgile/platform-client'
import { useDrawnEachMinute } from '../../../shell/use-now'
import { formatDateTime, formatRelative } from '../../../format'
import { DangerButton, Notice, PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { ConfirmDialog } from '../../../settings/components/ConfirmDialog'
import { Choice, useLine } from '../../../settings/components/form-fields'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { ToldValue, ToldValues } from '../../../settings/components/ToldValues'
import type { FieldProblems } from '../../../settings/components/use-checked-form'
import { SaidHere } from '../../changes/parts'
import { type HostedDialogProps, Refused, useHostedChange, useHostedForm } from './form'
import { checkKey, KEY_PATHS, KeyChoice, type KeyField, keyFieldsOf, keyOf, SizeChoice } from './OrderCard'
import { DOMAIN_PROBLEMS, DOMAIN_STATES, hostedProblem } from './words'

function Buttons({ busy, onClose, children }: { busy: boolean; onClose(): void; children: ReactNode }) {
  const { t } = useTranslation()
  return <><SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton>{children}</>
}

export function SizeDialog(props: HostedDialogProps) {
  const { client, orgId, hosted, onClose } = props
  const { t } = useTranslation()
  const [size, setSize] = useState<StudioHostedSize>(hosted.size)
  const { busy, error, change } = useHostedChange(props)
  const send = () => (size === hosted.size ? onClose() : void change('size', size, (was, idempotencyKey) => client.call('studio.hosted.resize', { params: { orgId }, body: { was, size } }, { idempotencyKey }), onClose))
  return (
    <SettingsDialog
      name="hosted-size" title={t('studio.hosted.size.change')} wide busy={busy !== null} onClose={onClose} onSubmit={send}
      actions={<Buttons busy={busy !== null} onClose={onClose}><PrimaryButton type="submit" disabled={busy !== null}>{busy ? t('studio.runtimes.busy') : t('studio.hosted.size.change')}</PrimaryButton></Buttons>}
    >
      <SizeChoice value={size} busy={busy !== null} onPick={setSize} />
      <p className="text-label-sm text-secondary">{t('studio.hosted.size.pause')}</p>
      <Refused error={error} />
    </SettingsDialog>
  )
}

export function KeyDialog({ offer, ...props }: HostedDialogProps & { offer: StudioHostedLook['offer'] }) {
  const { client, orgId, hosted, onClose } = props
  const { t } = useTranslation()
  const { orThrow } = useHostedChange(props)
  const { parts, busy, error, under, submit, forget } = useHostedForm<KeyField>({
    place: `hosted.key.${hosted.id}`, was: keyFieldsOf(offer, hosted.key), check: checkKey, of: KEY_PATHS,
    async send(fields) {
      await orThrow(fields, (was, idempotencyKey) => client.call('studio.hosted.setKey', { params: { orgId }, body: { was, key: keyOf(fields) } }, { idempotencyKey }))
      onClose()
    },
  })
  const close = () => { forget(); onClose() }
  return (
    <SettingsDialog
      name="hosted-key" title={t('studio.hosted.key.change')} wide="lg" busy={busy} onClose={close} onSubmit={submit}
      actions={<Buttons busy={busy} onClose={close}><PrimaryButton type="submit" disabled={busy}>{busy ? t('studio.runtimes.busy') : t('common.save')}</PrimaryButton></Buttons>}
    >
      <KeyChoice offer={offer} parts={parts} />
      <p className="text-label-sm text-secondary">{t('studio.hosted.key.before')}</p>
      <Refused error={error} under={under} />
    </SettingsDialog>
  )
}

export function RenewDialog(props: HostedDialogProps) {
  const { client, orgId, onClose } = props
  const { t } = useTranslation()
  const { orThrow } = useHostedChange(props)
  return (
    <ConfirmDialog
      name="hosted-renew" title={t('studio.hosted.key.renewTitle')} description={<p>{t('studio.hosted.key.renewText')}</p>} confirmLabel={t('studio.hosted.key.renew')} busyLabel={t('studio.runtimes.busy')} describe={hostedProblem} onClose={onClose}
      onConfirm={async () => {
        await orThrow('renew', (was, idempotencyKey) => client.call('studio.hosted.renewKey', { params: { orgId }, body: { was } }, { idempotencyKey }))
        onClose()
      }}
    />
  )
}

// ── the sign-in service ──────────────────────────────────────────────────────

const SIGN_IN = ['issuer', 'people', 'clientId', 'groupsClaim'] as const
type SignInField = (typeof SIGN_IN)[number]
const SIGN_IN_PATHS: Readonly<Record<string, SignInField>> = { issuer: 'issuer', people: 'people', clientId: 'clientId', groupsClaim: 'groupsClaim' }
const bare = (issuer: string): string => issuer.trim().replace(/\/+$/, '')
/** Another service than the one through which people have come already: then somebody has to say whether its people are the same. */
export const isAnotherService = ({ signIn, steps }: Pick<StudioHosted, 'signIn' | 'steps'>, issuer: string): boolean =>
  signIn !== null && steps.some(({ step, doneAt }) => step === 'sign_in' && doneAt !== null) && bare(issuer) !== '' && bare(issuer) !== bare(signIn.issuer)
export function checkSignIn(fields: Readonly<Record<SignInField, string>>, hosted: Pick<StudioHosted, 'signIn' | 'steps'>): FieldProblems<SignInField> {
  const found: FieldProblems<SignInField> = {}
  if (!StudioHostedSignIn.shape.issuer.safeParse(fields.issuer).success) found.issuer = { key: 'studio.hosted.signIn.issuerWrong' }
  if (fields.people === '' && isAnotherService(hosted, fields.issuer)) found.people = { key: 'studio.hosted.signIn.peopleMissing' }
  if (fields.clientId.trim() === '') found.clientId = { key: 'studio.hosted.signIn.clientMissing' }
  if (fields.groupsClaim.trim() === '') found.groupsClaim = { key: 'studio.hosted.signIn.claimMissing' }
  return found
}

export function SignInDialog(props: HostedDialogProps) {
  const { client, orgId, hosted, onClose } = props
  const { t } = useTranslation()
  const { signIn } = hosted
  /** Never kept in the browser. */
  const [secret, setSecret] = useState('')
  const [hasNone, setHasNone] = useState(signIn !== null && !signIn.hasSecret)
  const [trusts, setTrusts] = useState(signIn?.trustAddresses ?? false)
  const { orThrow } = useHostedChange(props)
  const { id, fields, parts, problems, busy, error, under, submit, forget } = useHostedForm<SignInField>({
    place: `hosted.signIn.${hosted.id}`, was: { issuer: signIn?.issuer ?? '', people: '', clientId: signIn?.clientId ?? '', groupsClaim: signIn?.groupsClaim ?? 'groups' }, check: (now) => checkSignIn(now, hosted), of: SIGN_IN_PATHS,
    async send(now) {
      const body = { issuer: now.issuer.trim(), clientId: now.clientId.trim(), groupsClaim: now.groupsClaim.trim(), trustAddresses: trusts, ...(isAnotherService(hosted, now.issuer) && { people: now.people as StudioHostedSignIn['people'] }), ...(hasNone ? { clientSecret: null } : secret !== '' && { clientSecret: secret }) }
      await orThrow(body, (was, idempotencyKey) => client.call('studio.hosted.setSignIn', { params: { orgId }, body: { was, ...body } }, { idempotencyKey }))
      onClose()
    },
  })
  const line = useLine(parts)
  // the secret of before belongs to the client of before, and is not sent to another service
  const keeps = signIn?.hasSecret === true && fields.issuer.trim() === signIn.issuer && fields.clientId.trim() === signIn.clientId
  const close = () => { forget(); onClose() }
  return (
    <SettingsDialog
      name="hosted-sign-in" title={t('studio.hosted.signIn.title')} wide="lg" busy={busy} onClose={close} onSubmit={submit}
      actions={<Buttons busy={busy} onClose={close}><PrimaryButton type="submit" disabled={busy}>{busy ? t('studio.runtimes.busy') : t('common.save')}</PrimaryButton></Buttons>}
    >
      <p className="text-label-sm">{t('studio.hosted.signIn.text')}</p>
      <ToldValues><ToldValue name="redirect" label={t('studio.hosted.signIn.redirect')} value={hosted.redirectAddress} copy /></ToldValues>
      {line('issuer', t('studio.hosted.signIn.issuer'), { type: 'url', maxLength: 500, hint: t('studio.hosted.signIn.issuerHint') })}
      {isAnotherService(hosted, fields.issuer) && (
        <div className="flex min-w-0 flex-col gap-1.5" data-hosted-group="people">
          <Choice
            legend={t('studio.hosted.signIn.peopleQuestion')} name="hosted-people" value={fields.people} busy={busy} onPick={(people) => parts.onChange({ people })}
            options={[
              { value: 'same', label: t('studio.hosted.signIn.people.same'), hint: t('studio.hosted.signIn.peopleHint.same') },
              { value: 'others', label: t('studio.hosted.signIn.people.others'), hint: t('studio.hosted.signIn.peopleHint.others') },
            ]}
          />
          {problems.people && <p className="text-label-sm text-destructive" role="alert">{t(problems.people.key, problems.people.values)}</p>}
        </div>
      )}
      {line('clientId', t('studio.hosted.signIn.client'), { maxLength: 200 })}
      {!hasNone && (
        <TextField
          id={`${id}-secret`} type="password" label={t('studio.hosted.signIn.secret')} value={secret} maxLength={L.secretValue} disabled={busy} autoComplete="new-password" onChange={(event) => setSecret(event.target.value)} className="w-full" data-hosted-secret=""
          hint={t(keeps ? 'studio.hosted.signIn.secretKept' : 'studio.hosted.signIn.secretHint')}
        />
      )}
      <label className="flex min-w-0 items-start gap-2 text-label-sm">
        <input type="checkbox" checked={hasNone} disabled={busy} onChange={(event) => { setHasNone(event.target.checked); setSecret('') }} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" />
        <span className="min-w-0">{t('studio.hosted.signIn.noSecret')}</span>
      </label>
      {line('groupsClaim', t('studio.hosted.signIn.claim'), { maxLength: 200, hint: t('studio.hosted.signIn.claimHint') })}
      <label className="flex min-w-0 items-start gap-2 text-label-sm">
        <input type="checkbox" checked={trusts} disabled={busy} onChange={(event) => setTrusts(event.target.checked)} aria-describedby={`${id}-trusts`} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" data-hosted-trusts="" />
        <span className="flex min-w-0 flex-col gap-0.5">{t('studio.hosted.signIn.trust')}<span id={`${id}-trusts`} className="text-secondary">{t('studio.hosted.signIn.trustHint')}</span></span>
      </label>
      <Refused error={error} under={under} />
    </SettingsDialog>
  )
}

// ── what it reaches ──────────────────────────────────────────────────────────

export function AddAddressDialog({ client, orgId, hosted, onLook, onClose }: HostedDialogProps) {
  const { t } = useTranslation()
  const { parts, busy, error, under, submit, forget } = useHostedForm<'address' | 'note'>({
    place: `hosted.address.${hosted.id}`, was: { address: '', note: '' }, of: { address: 'address', note: 'note' },
    check: ({ address }) => (address.trim() === '' ? { address: { key: 'studio.hosted.reach.missing' } } : {}),
    async send({ address, note }) {
      onLook(await client.call('studio.hosted.allow', { params: { orgId }, body: { address: address.trim(), note: note.trim() } }))
      onClose()
    },
  })
  const line = useLine(parts)
  const close = () => { forget(); onClose() }
  return (
    <SettingsDialog
      name="hosted-address" title={t('studio.hosted.reach.addTitle')} wide busy={busy} onClose={close} onSubmit={submit}
      actions={<Buttons busy={busy} onClose={close}><PrimaryButton type="submit" disabled={busy}>{busy ? t('studio.runtimes.busy') : t('studio.hosted.reach.allow')}</PrimaryButton></Buttons>}
    >
      {line('address', t('studio.hosted.reach.address'), { maxLength: 260, hint: t('studio.hosted.reach.addressHint') })}
      {line('note', t('studio.hosted.reach.note'), { maxLength: L.note, hint: t('studio.hosted.reach.noteHint') })}
      <p className="text-label-sm text-secondary">{t('studio.hosted.reach.soon')}</p>
      <Refused error={error} under={under} />
    </SettingsDialog>
  )
}

export function AddressDialog({ client, orgId, hosted, address, mayChange, onLook, onClose }: HostedDialogProps & { address: string; mayChange: boolean }) {
  const { t } = useTranslation()
  // what it was when it was opened: somebody else may take it away meanwhile
  const [one] = useState(() => hosted.addresses.find((each) => each.address === address))
  const said = one && (
    <>
      {one.note !== '' && <p dir="auto" className="wrap-anywhere" data-hosted-note="">{one.note}</p>}
      <p dir="auto" className="text-secondary wrap-anywhere">{t('studio.hosted.reach.addedBy', { name: one.addedBy?.name || t('studio.changes.maker.nobody'), time: formatDateTime(one.addedAt) })}</p>
    </>
  )
  if (!mayChange) return <SettingsDialog name="hosted-address-of" title={address} description={said} onClose={onClose} onSubmit={onClose} actions={<PrimaryButton type="submit">{t('common.close')}</PrimaryButton>} />
  return (
    <ConfirmDialog
      name="hosted-address-of" title={address} description={<>{said}<p>{t('studio.hosted.reach.closeText')}</p></>} confirmLabel={t('studio.hosted.reach.close')} busyLabel={t('studio.runtimes.busy')} danger describe={hostedProblem} onClose={onClose}
      onConfirm={async () => {
        onLook(await client.call('studio.hosted.disallow', { params: { orgId }, body: { address } }))
        onClose()
      }}
    />
  )
}

// ── its own name ─────────────────────────────────────────────────────────────

const redirectOf = (hosted: StudioHosted, name: string): string => `https://${name}${new URL(hosted.redirectAddress).pathname}`

function NameForm(props: HostedDialogProps) {
  const { client, orgId, hosted, onClose } = props
  const { t } = useTranslation()
  const { orThrow } = useHostedChange(props)
  const { parts, busy, error, under, submit, forget } = useHostedForm<'domain'>({
    place: `hosted.domain.${hosted.id}`, was: { domain: '' }, of: { domain: 'domain' },
    check: ({ domain }) => (StudioHostedDomain.safeParse(domain).success ? {} : { domain: { key: 'studio.hosted.domain.wrong' } }),
    // the dialog stays: it says next where the name has to lead
    send: ({ domain }) => orThrow(domain, (was, idempotencyKey) => client.call('studio.hosted.setDomain', { params: { orgId }, body: { was, domain: domain.trim().toLowerCase() } }, { idempotencyKey })),
  })
  const line = useLine(parts)
  const close = () => { forget(); onClose() }
  return (
    <SettingsDialog
      name="hosted-domain" title={t('studio.hosted.domain.title')} wide busy={busy} onClose={close} onSubmit={submit}
      actions={<Buttons busy={busy} onClose={close}><PrimaryButton type="submit" disabled={busy}>{busy ? t('studio.runtimes.busy') : t('studio.hosted.domain.next')}</PrimaryButton></Buttons>}
    >
      <p className="text-label-sm">{t('studio.hosted.domain.text')}</p>
      {line('domain', t('studio.hosted.domain.name'), { maxLength: 253, hint: t('studio.hosted.domain.nameHint') })}
      <Refused error={error} under={under} />
    </SettingsDialog>
  )
}

export function DomainDialog(props: HostedDialogProps) {
  useDrawnEachMinute()
  const { client, orgId, hosted, onLook, onClose } = props
  const { t } = useTranslation()
  const { busy, error, run, orThrow } = useHostedChange(props)
  const { domain } = hosted
  if (!domain) return <NameForm {...props} />
  const { name, state, problem, target, lookedAt } = domain
  const use = (to: boolean) => void run('use', () => orThrow(to, (was, idempotencyKey) => client.call('studio.hosted.useDomain', { params: { orgId }, body: { was, use: to } }, { idempotencyKey })))
  return (
    <SettingsDialog
      name="hosted-domain" title={t('studio.hosted.domain.title')} wide="lg" busy={busy !== null} onClose={onClose} onSubmit={onClose}
      actions={<PrimaryButton type="submit" disabled={busy !== null}>{t('common.close')}</PrimaryButton>}
    >
      <p className="text-label-sm">{t('studio.hosted.domain.record')}</p>
      <ToldValues>
        <ToldValue name="domain" label={t('studio.hosted.domain.name')} value={name} copy />
        <ToldValue name="target" label={t('studio.hosted.domain.target')} value={target} copy />
      </ToldValues>
      <SaidHere>
        <p className="text-label-sm" data-hosted-domain={state}>{t(DOMAIN_STATES[state])}{lookedAt && <span className="text-secondary"> {t('studio.hosted.domain.looked', { when: formatRelative(lookedAt) })}</span>}</p>
        {problem && <Notice><span data-hosted-domain-problem={problem}>{t(DOMAIN_PROBLEMS[problem])}</span></Notice>}
      </SaidHere>
      {state === 'ready' && (
        <>
          <p className="text-label-sm">{t('studio.hosted.domain.first')}</p>
          <ToldValues><ToldValue name="redirect" label={t('studio.hosted.signIn.redirect')} value={redirectOf(hosted, name)} copy /></ToldValues>
        </>
      )}
      <div className="flex min-w-0 flex-wrap gap-2">
        {state === 'ready' && <PrimaryButton onClick={() => use(true)} disabled={busy !== null} data-hosted-action="useDomain">{t('studio.hosted.domain.use')}</PrimaryButton>}
        {state === 'used' && <SecondaryButton onClick={() => use(false)} disabled={busy !== null} data-hosted-action="useOurs">{t('studio.hosted.domain.useOurs')}</SecondaryButton>}
        <SecondaryButton onClick={() => void run('look', async () => onLook(await client.call('studio.hosted.lookAtDomain', { params: { orgId }, body: {} })))} disabled={busy !== null} data-hosted-action="lookAtDomain">{t('studio.hosted.domain.look')}</SecondaryButton>
        <DangerButton onClick={() => void run('remove', () => orThrow('remove', (was, idempotencyKey) => client.call('studio.hosted.setDomain', { params: { orgId }, body: { was, domain: null } }, { idempotencyKey })))} disabled={busy !== null} data-hosted-action="removeDomain">{t('studio.hosted.domain.remove')}</DangerButton>
      </div>
      <Refused error={error} />
    </SettingsDialog>
  )
}
