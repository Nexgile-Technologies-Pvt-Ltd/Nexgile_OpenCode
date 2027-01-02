/**
 * The guests of a document or a project, one entry each (SGN-2.2): who, from which mail domain, since when and who
 * invited them, and under it each access with its role, its last day and **End**. An invitation nobody accepted yet is
 * sent again or withdrawn. Questions somebody was asked (SCP-6) end with the last day of their answers, which the set of
 * questions decides, so nothing of such an access is changed here.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DELETION_GRACE_DAYS, type GuestEntry, type GuestGrant, type GuestGrantRole } from '@nexgile/platform-client'
import { GUEST_ROLE_KEYS, lastDay } from '../../guest/model'
import { SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { nameProps } from '../../shell/display'
import { formatDate } from '../../format'
import { domainShutOut, endDays, extendTo, grantTitle, GUEST_STATE_KEYS, guestName, isInvitation, rolesOf } from './model'

export interface GuestActions {
  onRole(entry: GuestEntry, grant: GuestGrant, role: GuestGrantRole): void
  onEndsOn(entry: GuestEntry, grant: GuestGrant, endsOn: string): void
  onEndGrant(entry: GuestEntry, grant: GuestGrant): void
  /** SGN-10: it is still right; one that was paused gives again what it gave. */
  onConfirm(entry: GuestEntry, grant: GuestGrant): void
  onResend(entry: GuestEntry): void
  onRevoke(entry: GuestEntry): void
  /** SGN-7: **What can this person see?**, where it is offered. */
  onSees?(entry: GuestEntry): void
}

export interface GuestListProps extends GuestActions {
  items: readonly GuestEntry[]
  label: string
  busy: boolean
  /** The mail domains the organisation takes guests from; empty: every one. */
  allowedDomains?: readonly string[] | undefined
}

const CONTROL = 'h-8 rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'

export function GuestList({ items, label, busy, allowedDomains, ...actions }: GuestListProps) {
  return (
    <ul aria-label={label} className="flex flex-col divide-y divide-border rounded-md border border-border" data-guests-list={items.length}>
      {items.map(entry => <GuestRow key={entry.id} entry={entry} busy={busy} allowedDomains={allowedDomains} {...actions} />)}
    </ul>
  )
}

/** Who a guest is, in two lines; used by the organisation's page too. */
export function GuestIdentity({ entry, allowedDomains = [] }: { entry: GuestEntry; allowedDomains?: readonly string[] | undefined }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const name = guestName(entry)
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-label-sm">
        <span className="min-w-0 break-words font-medium" {...nameProps(name, 80)} />
        {entry.email && entry.email !== name && <span className="break-all text-foreground/70">{entry.email}</span>}
        <span className="rounded bg-foreground/[0.06] px-1.5 text-foreground/80" data-guest-state={entry.state}>{t(GUEST_STATE_KEYS[entry.state])}</span>
      </p>
      <p className="break-words text-label-sm text-foreground/70">
        {t('specs.guests.from', { domain: entry.domain })}
        {' · '}
        {entry.invitedBy?.name ? t('specs.guests.invitedBy', { name: entry.invitedBy.name, date: formatDate(entry.since, { locale }) }) : t('specs.guests.invitedOn', { date: formatDate(entry.since, { locale }) })}
        {entry.state === 'invited' && entry.invitationExpiresAt && ` · ${t('specs.guests.linkUntil', { date: formatDate(entry.invitationExpiresAt, { locale }) })}`}
        {entry.state === 'active' && ` · ${entry.lastSeenAt ? t('specs.guests.lastSeen', { date: formatDate(entry.lastSeenAt, { locale }) }) : t('specs.guests.neverSeen')}`}
      </p>
      {entry.notArrived && entry.state === 'invited' && <p className="break-words text-label-sm text-destructive" data-guest-not-arrived="">{t('specs.guests.notArrived')}</p>}
      {entry.accountDeleted && <p className="break-words text-label-sm text-foreground/70" data-guest-account-deleted="">{t('web.settings.members.accountDeleted', { days: DELETION_GRACE_DAYS })}</p>}
      {domainShutOut(entry, allowedDomains) && <p className="break-words text-label-sm text-destructive" data-guest-shut-out="">{t('specs.guests.domainShutOut', { domain: entry.domain })}</p>}
    </div>
  )
}

function GuestRow({ entry, busy, allowedDomains, onRole, onEndsOn, onEndGrant, onConfirm, onResend, onRevoke, onSees }: GuestActions & { entry: GuestEntry; busy: boolean; allowedDomains: readonly string[] | undefined }) {
  const { t } = useTranslation()
  const name = guestName(entry)
  const invitation = isInvitation(entry)
  return (
    <li className="flex flex-col gap-2 px-3 py-2.5" data-guest-entry={entry.id}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <GuestIdentity entry={entry} allowedDomains={allowedDomains} />
        {onSees && entry.state === 'active' && !entry.accountDeleted && (
          <SecondaryButton type="button" className="h-8 px-3 text-label-sm" aria-label={t('specs.areas.sees.of', { name })} onClick={() => onSees(entry)} data-guest-sees={entry.id}>{t('specs.areas.sees.button')}</SecondaryButton>
        )}
        {invitation && (
          <span className="flex flex-wrap gap-2">
            <SecondaryButton type="button" className="h-8 px-3 text-label-sm" disabled={busy} aria-label={t('web.settings.invitations.resendOf', { email: entry.email ?? name })} onClick={() => onResend(entry)} data-guest-resend={entry.id}>{t('web.settings.invitations.resend')}</SecondaryButton>
            <SecondaryButton type="button" className="h-8 px-3 text-label-sm" disabled={busy} aria-label={t('specs.guests.withdrawOf', { name })} onClick={() => onRevoke(entry)} data-guest-revoke={entry.id}>{t('specs.guests.withdraw')}</SecondaryButton>
          </span>
        )}
      </div>
      {entry.grants.length > 0 && (
        <ul className="flex flex-col gap-2">
          {entry.grants.map(grant => (
            <GrantRow key={grant.id} grant={grant} name={name} busy={busy} fixed={invitation || entry.state === 'ended' || entry.accountDeleted === true || grant.questions !== null} onRole={role => onRole(entry, grant, role)} onEndsOn={day => onEndsOn(entry, grant, day)} onConfirm={() => onConfirm(entry, grant)} onEnd={() => onEndGrant(entry, grant)} />
          ))}
        </ul>
      )}
    </li>
  )
}

function GrantRow({ grant, name, busy, fixed, onRole, onEndsOn, onEnd, onConfirm }: { grant: GuestGrant; name: string; busy: boolean; fixed: boolean; onRole(role: GuestGrantRole): void; onEndsOn(day: string): void; onConfirm(): void; onEnd(): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const title = grantTitle(t, grant)
  const [days] = useState(() => endDays(serverNow()))
  // the day being typed: sent when the field is left, as a date field changes with every part of it
  const [day, setDay] = useState<string | null>(null)
  const date = lastDay(grant.endsOn, i18n.language || 'en')
  const changed = day !== null && day !== grant.endsOn
  const longer = fixed || grant.over ? null : extendTo(grant, serverNow())
  const asks = !fixed && !grant.over && (grant.pausedAt !== undefined || grant.confirmBy !== undefined)
  const wrong = changed && day !== '' && (day < days.min || day > days.max)
  return (
    <li className="flex flex-col gap-1.5 rounded-md bg-foreground/[0.03] px-3 py-2 text-label-sm" data-guest-grant={grant.id}>
      <span className="min-w-0 break-words" {...nameProps(title, 200)} />
      {fixed ? (
        <span className="text-foreground/70">{t(grant.questions ? 'specs.guests.grant.answers' : GUEST_ROLE_KEYS[grant.role])} · {grant.over ? t('specs.guests.grant.over', { date }) : t('specs.guests.grant.until', { date })}</span>
      ) : (
        <span role="group" aria-label={title} className="flex flex-wrap items-center gap-2">
          <select value={grant.role} disabled={busy || grant.over} aria-label={t('specs.guests.grant.roleOf', { name, title })} onChange={event => onRole(event.target.value as GuestGrantRole)} className={CONTROL} data-guest-grant-role={grant.role}>
            {rolesOf(grant).map(role => <option key={role} value={role}>{t(GUEST_ROLE_KEYS[role])}</option>)}
          </select>
          <input type="date" min={days.min} max={days.max} value={day ?? grant.endsOn} disabled={busy} aria-label={t('specs.guests.grant.endsOnOf', { name, title })} aria-invalid={wrong ? true : undefined} aria-describedby={wrong ? `${id}-day` : undefined} onChange={event => setDay(event.target.value)} className={`${CONTROL} ${wrong ? 'border-destructive' : ''}`} data-guest-grant-ends={grant.endsOn} />
          {changed && (
            <SecondaryButton
              type="button"
              className="h-8 px-3 text-label-sm"
              disabled={busy || wrong || day === ''}
              onClick={() => {
                onEndsOn(day)
                setDay(null)
              }}
              data-guest-grant-save=""
            >
              {t('specs.guests.grant.saveDay')}
            </SecondaryButton>
          )}
          {longer && !changed && (
            <SecondaryButton type="button" className="h-8 px-3 text-label-sm" disabled={busy} aria-label={t('specs.guests.grant.extendOf', { name, title, date: lastDay(longer, i18n.language || 'en') })} onClick={() => onEndsOn(longer)} data-guest-grant-extend={longer}>
              {t('specs.guests.grant.extend', { date: lastDay(longer, i18n.language || 'en') })}
            </SecondaryButton>
          )}
          <SecondaryButton type="button" className="h-8 px-3 text-label-sm" disabled={busy} aria-label={t('specs.guests.grant.endOf', { name, title })} onClick={onEnd} data-guest-grant-end={grant.id}>{t('specs.guests.grant.end')}</SecondaryButton>
          {grant.over && <span className="text-foreground/70">{t('specs.guests.grant.over', { date })}</span>}
          {wrong && <span id={`${id}-day`} className="basis-full text-destructive">{t('specs.guests.invite.endsOnTooLate')}</span>}
        </span>
      )}
      {grant.deleted && <span className="text-destructive" data-guest-grant-deleted={grant.id}>{t('specs.guests.grant.deleted')}</span>}
      {asks && (
        <span className="flex flex-wrap items-center gap-2" data-guest-grant-review={grant.pausedAt !== undefined ? 'paused' : 'asked'}>
          <span className={grant.pausedAt !== undefined ? 'text-destructive' : 'text-foreground/80'}>
            {grant.pausedAt !== undefined ? t('specs.guests.review.paused', { date: formatDate(grant.pausedAt, { locale: i18n.language || 'en' }) }) : t('specs.guests.review.asked', { date: lastDay(grant.confirmBy!, i18n.language || 'en') })}
          </span>
          <SecondaryButton type="button" className="h-8 px-3 text-label-sm" disabled={busy} aria-label={t(grant.pausedAt !== undefined ? 'specs.guests.review.resumeOf' : 'specs.guests.review.confirmOf', { name, title })} onClick={onConfirm} data-guest-grant-confirm={grant.id}>
            {t(grant.pausedAt !== undefined ? 'specs.guests.review.resume' : 'specs.guests.review.confirm')}
          </SecondaryButton>
        </span>
      )}
    </li>
  )
}
