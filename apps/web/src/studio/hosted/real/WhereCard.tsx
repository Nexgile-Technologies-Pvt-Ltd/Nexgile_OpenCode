/** "Where and how" (RDY-6): in which region a hosted Runtime is, how large, whose key it uses, how people come in, and what it reaches. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Settings2 } from 'lucide-react'
import { STUDIO_HOSTED_PEOPLE, type StudioHosted, type StudioHostedLook } from '@nexgile/platform-client'
import { formatDate, formatDay, formatList, formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { SaidHere } from '../../changes/parts'
import { CARD, SECTION_TITLE, SUMMARY } from '../../layout'
import { FIELD } from '../../release/parts'
import { TAG } from '../TrialCard'
import { GOOD, STILL, WAITS } from '../trial-words'
import { CLOUDS, DOMAIN_STATES, SIZES } from './words'

export type HostedDialog = 'size' | 'key' | 'renew' | 'signIn' | 'domain' | 'address' | 'settings' | 'stay' | 'end'
/** From so many on they can be searched. */
const MANY = 12

function Row({ name, label, children, action }: { name: string; label: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-x-4 gap-y-1 border-b border-border py-2.5 first:pt-0 last:border-b-0 sm:grid-cols-[8rem_minmax(0,1fr)]" data-hosted-row={name}>
      <dt className="text-label-sm font-medium sm:pt-0.5">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 wrap-anywhere">
        <div className="flex min-w-0 flex-1 basis-40 flex-wrap items-center gap-x-2 gap-y-1.5">{children}</div>
        {action && <div className="flex flex-wrap gap-2">{action}</div>}
      </dd>
    </div>
  )
}

/** `of`: the row that it changes, for whoever hears the button without seeing the row. */
const Small = ({ onClick, action, children, of }: { onClick(): void; action: string; children: string; of: string }) => (
  <SecondaryButton onClick={onClick} className="min-h-8 !px-2.5 !text-label-sm max-sm:min-h-10" data-hosted-action={action}>{children}<span className="sr-only">: {of}</span></SecondaryButton>
)

function Reaches({ hosted, mayChange, onAdd, onOpen }: { hosted: StudioHosted; mayChange: boolean; onAdd(): void; onOpen(address: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [find, setFind] = useState('')
  const { addresses, ownAddresses } = hosted
  const wanted = lookedFor(find.trim())
  const shown = wanted === '' ? addresses : addresses.filter(({ address, note }) => lookedFor(address).includes(wanted) || lookedFor(note).includes(wanted))
  return (
    <div className="flex min-w-0 flex-col gap-2" data-hosted-reaches={addresses.length}>
      <h3 id={id} className="text-label font-semibold">{t('studio.hosted.reach.title')}</h3>
      {addresses.length > MANY && (
        <input
          type="search" value={find} onChange={(event) => setFind(event.target.value)} aria-label={t('studio.hosted.reach.find')} placeholder={t('studio.hosted.reach.find')} className={`${FIELD} h-9 w-full max-w-xs`} data-hosted-find=""
        />
      )}
      <SaidHere>{wanted !== '' && <p className="text-label-sm text-secondary">{t('studio.hosted.reach.found', { count: shown.length, formatted: formatNumber(shown.length) })}</p>}</SaidHere>
      {addresses.length === 0 && <p className="text-label-sm text-secondary">{t('studio.hosted.reach.none')}</p>}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {shown.length > 0 && (
          <ul role="list" aria-labelledby={id} className="contents">
            {shown.map(({ address, note }) => (
              <li key={address} className="min-w-0">
                <button
                  type="button" onClick={() => onOpen(address)} data-hosted-address={address}
                  className="inline-flex min-h-8 max-w-full items-center rounded-2xl border border-border bg-background px-3 py-1 text-start text-label-sm outline-none wrap-anywhere hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-10"
                >
                  <span className="min-w-0">{address}{note && <span dir="auto" className="block text-secondary" data-address-note="">{note}</span>}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {mayChange && <SecondaryButton onClick={onAdd} className="min-h-8 gap-1 !px-2.5 !text-label-sm max-sm:min-h-10" data-hosted-action="address"><Plus aria-hidden="true" className="size-4" />{t('studio.hosted.reach.add')}</SecondaryButton>}
      </div>
      <p className="text-label-sm text-secondary">{t('studio.hosted.reach.else')}</p>
      {ownAddresses.length > 0 && (
        <p className="text-label-sm text-secondary wrap-anywhere" data-hosted-own-addresses={ownAddresses.length}>{t('studio.hosted.reach.own', { addresses: formatList(ownAddresses.map(({ address }) => address)) })}</p>
      )}
    </div>
  )
}

/** What is used beside the region. The guide has the same list, and the contract names it. */
function Outside({ hosted }: { hosted: StudioHosted }) {
  const { t } = useTranslation()
  const { key, signIn, domain, region } = hosted
  const lines = [
    t('studio.hosted.outside.studio'),
    ...(domain ? [t('studio.hosted.outside.certificates')] : []),
    signIn ? t('studio.hosted.outside.signInAt', { host: URL.parse(signIn.issuer)?.host ?? signIn.issuer }) : t('studio.hosted.outside.signIn'),
    t('studio.hosted.outside.models'),
    ...(key.kind === 'own' && key.provider ? [t('studio.hosted.outside.key', { cloud: CLOUDS[key.provider].name })] : []),
  ]
  return (
    <details data-hosted-outside="">
      <summary className={SUMMARY}>{t('studio.hosted.outside.title', { region: region.name })}</summary>
      <ul role="list" className="mt-2 flex min-w-0 list-disc flex-col gap-1 ps-5 text-label-sm">{lines.map((line) => <li key={line} className="wrap-anywhere">{line}</li>)}</ul>
    </details>
  )
}

/** The certificate of the own name, or how far the name is. */
export function domainTag(t: (key: string, values?: Record<string, string>) => string, domain: NonNullable<StudioHosted['domain']>): { text: string; look: string } {
  if (domain.problem) return { text: t('studio.hosted.domain.needsYou'), look: 'border-destructive/40 bg-destructive-tint text-destructive' }
  if ((domain.state === 'used' || domain.state === 'ready') && domain.validUntil) return { text: t('studio.hosted.domain.until', { date: formatDate(domain.validUntil) }), look: domain.state === 'used' ? GOOD : WAITS }
  return { text: t(DOMAIN_STATES[domain.state]), look: WAITS }
}

export interface WhereCardProps {
  hosted: StudioHosted
  offer: StudioHostedLook['offer']
  may: StudioHostedLook['may']
  onOpen(dialog: HostedDialog): void
  onAddress(address: string): void
}

/** The name of a sign-in service, with what follows it where another one has the same name, as two tenants of one provider have. */
function issuerShown(issuer: string, others: ReadonlyArray<{ issuer: string }>): string {
  const url = URL.parse(issuer)
  if (!url) return issuer
  return others.some((other) => URL.parse(other.issuer)?.host === url.host) ? `${url.host}${url.pathname.replace(/\/$/, '')}` : url.host
}

export function WhereCard({ hosted, offer, may, onOpen, onAddress }: WhereCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const { state, region, size, key, address, domain, signIn, goesOutFrom } = hosted
  // what is being ended is not changed any more
  const isOpen = state === 'making' || state === 'ready' || state === 'changing' || state === 'stopped'
  const [mayOrder, mayManage] = [may.order && isOpen, may.manage && isOpen]
  const tag = domain && domainTag(t, domain)
  const change = t('studio.hosted.change')
  return (
    <section aria-labelledby={id} className={`${CARD} text-label`} data-hosted-where="">
      <h2 id={id} className={SECTION_TITLE}>{t('studio.hosted.where')}</h2>
      <dl className="flex min-w-0 flex-col">
        <Row name="region" label={t('studio.hosted.row.region')}>
          <strong className="font-semibold">{region.name}</strong>
          <span className="basis-full text-label-sm text-secondary">{t('studio.hosted.row.regionText')}</span>
        </Row>
        <Row name="size" label={t('studio.hosted.row.size')} action={mayOrder && <Small action="size" of={t('studio.hosted.row.size')} onClick={() => onOpen('size')}>{change}</Small>}>
          <span>{t('studio.hosted.size.line', { size: t(SIZES[size].name), count: STUDIO_HOSTED_PEOPLE[size] })}</span>
        </Row>
        <Row
          name="key" label={t('studio.hosted.row.key')}
          action={mayOrder && <>{offer.keyProviders.length > 0 && <Small action="key" of={t('studio.hosted.row.key')} onClick={() => onOpen('key')}>{change}</Small>}<Small action="renew" of={t('studio.hosted.row.key')} onClick={() => onOpen('renew')}>{t('studio.hosted.key.renew')}</Small></>}
        >
          <span>{key.kind === 'own' && key.provider ? t('studio.hosted.key.ownIn', { cloud: CLOUDS[key.provider].name }) : t('studio.hosted.key.oursLine')}</span>
          <span className={`${TAG} ${GOOD}`} data-hosted-tag="key">{t('studio.hosted.key.renewed', { date: formatDate(key.renewedAt) })}</span>
        </Row>
        <Row name="address" label={t('studio.hosted.row.address')} action={mayManage && (offer.ownDomains || domain) && <Small action="domain" of={t('studio.hosted.row.address')} onClick={() => onOpen('domain')}>{t(domain ? 'studio.hosted.change' : 'studio.hosted.domain.own')}</Small>}>
          <span className="min-w-0 wrap-anywhere">{address.replace(/^https:\/\//, '')}</span>
          {domain && domain.state !== 'used' && <span className="basis-full text-label-sm text-secondary wrap-anywhere">{t('studio.hosted.domain.soon', { name: domain.name })}</span>}
          {tag && <span className={`${TAG} ${tag.look}`} data-hosted-tag="domain">{tag.text}</span>}
        </Row>
        <Row name="signIn" label={t('studio.hosted.row.signIn')} action={mayManage && <Small action="changeSignIn" of={t('studio.hosted.row.signIn')} onClick={() => onOpen('signIn')}>{t(signIn ? 'studio.hosted.change' : 'studio.hosted.signIn.setShort')}</Small>}>
          <span>{t(signIn ? 'studio.hosted.signIn.only' : 'studio.hosted.signIn.nobody')}</span>
          {signIn && <span className="basis-full text-label-sm text-secondary wrap-anywhere">{issuerShown(signIn.issuer, signIn.formerly)}</span>}
          {signIn?.formerly.map(({ issuer, until }) => <span key={issuer} className="basis-full text-label-sm text-secondary wrap-anywhere" data-hosted-formerly={until}>{t('studio.hosted.signIn.before', { host: issuerShown(issuer, [signIn]), date: formatDay(until) })}</span>)}
        </Row>
        <Row name="goesOutFrom" label={t('studio.hosted.row.goesOutFrom')}>
          <span>{goesOutFrom.length > 0 ? formatList(goesOutFrom) : t('studio.hosted.goesOutFrom.changes')}</span>
        </Row>
      </dl>
      <Reaches hosted={hosted} mayChange={mayManage} onAdd={() => onOpen('address')} onOpen={onAddress} />
      {mayManage && <SecondaryButton onClick={() => onOpen('settings')} className="min-h-10 gap-2 self-start" data-hosted-action="settings"><Settings2 aria-hidden="true" className="size-4" />{t('studio.hosted.settings.open')}</SecondaryButton>}
      <Outside hosted={hosted} />
    </section>
  )
}
