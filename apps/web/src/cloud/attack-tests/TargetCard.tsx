/** One target of the attack tests (SCN-6): its address, whether you have proved you own it, where to put the token, and what the agent may reach. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldCheck, ShieldAlert, ShieldX } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { AttackTestAgreement, AttackTestOwnership, AttackTestTarget } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { CARD, LINK } from '../looks'
import { ownershipWords, proofWords, refusalWords } from './words'

const OWN_LOOK: Readonly<Record<AttackTestOwnership, { tone: string; Icon: typeof ShieldCheck }>> = {
  proven: { tone: 'bg-success-tint text-success', Icon: ShieldCheck },
  unproven: { tone: 'bg-sunken text-secondary', Icon: ShieldAlert },
  lost: { tone: 'bg-destructive-tint text-destructive', Icon: ShieldX },
}

/** In the list of targets: the sign alone, with its words for those who do not see it. */
export function OwnSign({ ownership }: { ownership: AttackTestOwnership }) {
  const { t } = useTranslation()
  const { tone, Icon } = OWN_LOOK[ownership]
  return (
    <span className={`inline-flex size-6 shrink-0 items-center justify-center rounded-full ${tone}`} title={ownershipWords(t, ownership)} data-ownership={ownership}>
      <Icon aria-hidden="true" className="size-3.5" /><span className="sr-only">{ownershipWords(t, ownership)}</span>
    </span>
  )
}

function OwnBadge({ ownership }: { ownership: AttackTestOwnership }) {
  const { t } = useTranslation()
  const { tone, Icon } = OWN_LOOK[ownership]
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-label-sm font-medium ${tone}`} data-ownership={ownership}><Icon aria-hidden="true" className="size-3.5" />{ownershipWords(t, ownership)}</span>
}

/** A few lines of the agreement, for the card. The dialog edits the whole of it. */
function AgreementSummary({ agreement }: { agreement: AttackTestAgreement }) {
  const { t } = useTranslation()
  const { window } = agreement
  return (
    <dl className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary" data-agreement-summary="">
      <div data-addresses=""><dt className="inline font-medium text-foreground">{t('web.attackTests.agreement.addressesLabel')} </dt><dd className="inline wrap-anywhere">{agreement.addresses.join(', ')}</dd></div>
      <div><dt className="inline font-medium text-foreground">{t('web.attackTests.agreement.accountsLabel')} </dt><dd className="inline wrap-anywhere">{agreement.accounts.join(', ')}</dd></div>
      <div><dd>{t('web.attackTests.agreement.rate', { rate: agreement.ratePerSecond })}</dd></div>
      <div><dd>{t('web.attackTests.agreement.window', { from: window.fromHour, to: window.toHour, zone: window.timeZone, count: window.days.length })}</dd></div>
      {agreement.acceptedAt && (
        <div data-agreed-by="">
          <dt className="inline font-medium text-foreground">{t('web.attackTests.agreement.agreedBy')} </dt>
          <dd className="inline wrap-anywhere">
            {agreement.acceptedByName
              ? t('web.attackTests.agreement.agreedByAt', { name: written(agreement.acceptedByName), at: formatDate(agreement.acceptedAt) })
              : t('web.attackTests.agreement.agreedByGone', { at: formatDate(agreement.acceptedAt) })}
          </dd>
        </div>
      )}
      {agreement.contact && <div><dt className="inline font-medium text-foreground">{t('web.attackTests.agreement.contactLabel')} </dt><dd className="inline wrap-anywhere">{agreement.contact}</dd></div>}
    </dl>
  )
}

export function TargetCard({ target, repository, proofToken, agreement, agreementNotRead, busy, mayManage, mayAgree, onVerify, onAgreement, onStart, onRemove, refused }: {
  target: AttackTestTarget
  /** Where its repository is chosen, for those who may. */
  repository?: ReactNode
  /** Shown once, right after the target is added. */
  proofToken: string | null
  agreement: AttackTestAgreement | null
  /** Why nobody knows now whether there is one. */
  agreementNotRead?: ReactNode
  busy: boolean
  mayManage: boolean
  /** An owner alone agrees what a test may reach. */
  mayAgree: boolean
  onVerify(): void
  onAgreement(): void
  onStart(): void
  onRemove(): void
  refused?: ReactNode
}) {
  const { t } = useTranslation()
  const canStart = target.ownership === 'proven' && agreement !== null
  return (
    <section className={`${CARD} flex min-w-0 flex-col gap-3 p-5`} data-target={target.id}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="min-w-0 wrap-anywhere text-heading-sm font-semibold" data-address="">{target.address}</h2>
        <OwnBadge ownership={target.ownership} />
      </header>

      {target.refusal && <p role="alert" className="text-label-sm text-destructive" data-refusal={target.refusal}>{refusalWords(t, target.refusal)}</p>}

      {target.ownership !== 'proven' && (
        <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-sunken px-3 py-2 text-label-sm">
          <p data-proof-at="">{t('web.attackTests.proofWhere', { where: proofWords(t, target.proof), proofAt: target.proofAt })}</p>
          {proofToken && (
            <div className="flex min-w-0 flex-col gap-1" data-token="">
              <code dir="ltr" className="min-w-0 select-all rounded bg-background px-2 py-1 font-mono wrap-anywhere">{proofToken}</code>
              <p className="text-secondary">{t('web.attackTests.tokenOnce')}</p>
            </div>
          )}
          {!proofToken && mayManage && <p className="text-secondary" data-token-gone="">{t('web.attackTests.tokenGone')}</p>}
          {mayManage && <SecondaryButton onClick={onVerify} disabled={busy} className="min-h-9 self-start" data-verify="">{t('web.attackTests.verify')}</SecondaryButton>}
        </div>
      )}

      <div className="flex min-w-0 flex-col gap-1">
        {repository}
        {(!repository || target.isRepositoryHidden) && (
          <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-repository-name="">
            {target.repository ? t('web.attackTests.repository.of', { repository: written(target.repository.fullName) }) : t(target.isRepositoryHidden ? 'web.attackTests.repository.hidden' : 'web.attackTests.repository.none')}
          </p>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-2">
        <h3 className="text-label font-medium">{t('web.attackTests.agreement.title')}</h3>
        {agreementNotRead ?? (agreement ? <AgreementSummary agreement={agreement} /> : <p className="text-label-sm text-secondary" data-no-agreement="">{t(mayAgree ? 'web.attackTests.agreement.none' : 'web.attackTests.agreement.noneOthers')}</p>)}
        {mayAgree && !agreementNotRead && <SecondaryButton onClick={onAgreement} disabled={busy} className="min-h-9 self-start" data-agreement="">{t(agreement ? 'web.attackTests.agreement.change' : 'web.attackTests.agreement.accept')}</SecondaryButton>}
      </div>

      {refused}

      {mayManage && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <PrimaryButton onClick={onStart} disabled={busy || !canStart} className="min-h-9" data-start="">{t('web.attackTests.start')}</PrimaryButton>
          <button type="button" onClick={onRemove} disabled={busy} className={`${LINK} min-h-9 text-label-sm`} aria-haspopup="dialog" data-remove="">{t('web.attackTests.remove')}</button>
        </div>
      )}
    </section>
  )
}
