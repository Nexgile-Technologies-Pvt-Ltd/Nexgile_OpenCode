/**
 * **Where does your application run?** (BTN-3, QAL-1): above both ways to the button, because nothing is taken from an address that does not
 * stand here, whoever put the button there. It says loudly when that costs somebody their words: an address that tried to send and was
 * refused is one press away from being allowed.
 */
import { useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react'
import { matchingAddress, type FeedbackSender } from '@nexgile/platform-client'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import { SPECS_PANEL } from '../../components/specs-styles'
import { AddressField } from './AddressField'
import { agoOf, hostOf, isDevelopmentAddress, withAddress, type Words } from './model'
import { Chip, SMALL_BUTTON } from './parts'

/** The address that was refused last, while it is still not on the list as this person sees it. */
export const refusedAddress = (sender: Pick<FeedbackSender, 'addresses' | 'refusedFrom'> | null): string | null =>
  sender?.refusedFrom && matchingAddress(sender.addresses, sender.refusedFrom) === null ? sender.refusedFrom : null

export interface WhereItRunsProps {
  /** Null while the project has none. */
  sender: FeedbackSender | null
  now: number
  address: { typed: string; problem: Words | null }
  fieldRef: RefObject<HTMLInputElement>
  busy: boolean
  /** Cowork was asked to add the button, and nobody said where: what goes on without it. */
  onLater: (() => void) | null
  /** The address that was allowed just now. */
  allowed: string | null
  /** That a change could not be saved, with the ways on. */
  unsaved?: ReactNode
  onAddress(typed: string): void
  onAddAddress(): void
  onAllow(address: string): void
}

export function WhereItRuns({ sender, now, address, fieldRef, busy, onLater, allowed, unsaved, onAddress, onAddAddress, onAllow }: WhereItRunsProps) {
  const { t, i18n } = useTranslation()
  const [isAdding, setIsAdding] = useState(false)
  const addresses = sender?.addresses ?? []
  const refused = refusedAddress(sender)
  const isFirst = addresses.length === 0
  const cannot = refused ? withAddress(addresses, refused) : null
  const field = { fieldRef, typed: address.typed, problem: address.problem, busy, onType: onAddress, onAdd: onAddAddress }
  return (
    <div className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`} data-connect-card="where">
      {sender && refused && (
        <Notice>
          <span className="flex min-w-0 flex-wrap items-center justify-between gap-2" data-connect-refused={refused}>
            <span className="min-w-0 flex-1 basis-60 wrap-anywhere">
              {t('specs.feedback.connect.refused.text', { address: hostOf(refused), when: sender.refusedAt ? agoOf(sender.refusedAt, now, i18n.language, t('specs.feedback.desk.live.justNow')) : '' })}
              {cannot && 'problem' in cannot && ` ${t(cannot.problem.key, cannot.problem.values)}`}
            </span>
            {cannot && 'addresses' in cannot && <SecondaryButton className={`${SMALL_BUTTON} text-foreground`} onClick={() => onAllow(refused)} data-connect-allow="">{t('specs.feedback.connect.refused.allow', { address: hostOf(refused) })}</SecondaryButton>}
          </span>
        </Notice>
      )}
      {isFirst ? (
        <AddressField {...field} label={t('specs.feedback.connect.address.where')} isAsked={onLater !== null} hint={t(onLater ? 'specs.feedback.connect.address.first' : sender ? 'specs.feedback.connect.address.nobodyYet' : 'specs.feedback.connect.address.neededBelow')} />
      ) : (
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm">
          <span className="font-medium">{t('specs.feedback.connect.address.runsAt')}</span>
          <ul className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1" data-connect-runs-at={addresses.length}>
            {addresses.map((one) => (
              <li key={one} className="flex min-w-0 items-center gap-1.5 wrap-anywhere">{hostOf(one)}{isDevelopmentAddress(one) && <Chip tone="quiet">{t('specs.feedback.connect.address.development')}</Chip>}</li>
            ))}
          </ul>
          <SecondaryButton className={`${SMALL_BUTTON} border-transparent`} aria-expanded={isAdding} onClick={() => setIsAdding(!isAdding)} data-connect-address-more=""><Plus aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.feedback.connect.address.another')}</SecondaryButton>
        </div>
      )}
      {!isFirst && isAdding && <AddressField {...field} label={t('specs.feedback.connect.address.another')} hint={t('specs.feedback.connect.address.anotherHint')} />}
      {isFirst && onLater && <SecondaryButton className={`${SMALL_BUTTON} self-start`} onClick={onLater} data-connect-later="">{t('specs.feedback.connect.address.later')}</SecondaryButton>}
      {unsaved}
      <p role="status" className="text-label-sm empty:hidden" data-connect-allowed={allowed ?? undefined}>{allowed && !refused && !unsaved ? t('specs.feedback.connect.refused.allowed', { address: hostOf(allowed) }) : ''}</p>
    </div>
  )
}
