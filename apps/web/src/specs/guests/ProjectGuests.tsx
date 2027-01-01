/**
 * The guests of a project, or of one of its documents (SGN-2.2), with **Invite a guest**: the body of the Guests tab of
 * the project's settings and of the "People outside" section of a document's Share dialog. For the project's Owners and
 * Admins (`members.manage`). When the organisation has no guests now, the reason stands in place of the button, and
 * who is still listed can be ended.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GUEST_LIMITS, type GuestEntry, type ProjectGuests as ProjectGuestsAnswer } from '@nexgile/platform-client'
import { GUEST_ROLE_KEYS, lastDay } from '../../guest/model'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { AREAS_FLAG } from '../areas/model'
import { SeesDialog } from '../areas/SeesDialog'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useChangedSettings } from '../hooks/use-changed-settings'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, unlessGone } from '../specs-errors'
import { GuestList } from './GuestList'
import { InvitationLinkField, InviteGuestDialog, type InviteFrom } from './InviteGuestDialog'
import { BLOCKED_KEYS, grantInSentence, grantsFor, guestName, guestsProblem, toConfirm, type GuestsProblem } from './model'

type Loaded = { status: 'loading' } | { status: 'ready'; value: ProjectGuestsAnswer } | { status: 'error'; error: unknown }
type Asked = { kind: 'invite' } | { kind: 'link'; email: string; acceptUrl: string; emailed: boolean } | { kind: 'revoke'; entry: GuestEntry } | { kind: 'end'; entry: GuestEntry; grantId: string; title: string } | { kind: 'sees'; person: { userId: string; name: string } }

export interface ProjectGuestsProps {
  orgId: string
  projectId: string
  /** The document whose guests are shown, or the whole project. */
  from: InviteFrom
  client?: SpecsClient
}

export function ProjectGuests({ orgId, projectId, from, client = platform }: ProjectGuestsProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const documentId = from === 'project' ? undefined : from.documentId
  // SGN-7: for the project's guests, what each of them sees
  const seesOn = useFlag(AREAS_FLAG, orgId) && from === 'project'
  const [guests, setGuests] = useState<Loaded>({ status: 'loading' })
  const [asked, setAsked] = useState<Asked | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<GuestsProblem | null>(null)
  const [said, setSaid] = useState('')
  const running = useRef(false)
  const round = useRef(0)

  const load = useCallback(async () => {
    const mine = ++round.current
    try {
      const value = await client.call('specs.guests.list', { params: { orgId, projectId }, query: documentId ? { documentId } : {} })
      if (mine === round.current) setGuests({ status: 'ready', value })
    } catch (error) {
      if (mine === round.current) setGuests(before => (before.status === 'ready' ? before : { status: 'error', error }))
    }
  }, [client, documentId, orgId, projectId])
  useEffect(() => void load(), [load])
  useChangedSettings(orgId, projectId, ['specs.guest.'], () => void load())

  /** One change at a time; what it said is read out, and the list is read again either way. */
  const run = async (change: () => Promise<string | null>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const sentence = await change()
      if (sentence) setSaid(sentence)
    } catch (error) {
      setProblem(guestsProblem(error))
    } finally {
      running.current = false
      setBusy(false)
      void load()
    }
  }

  const value = guests.status === 'ready' ? guests.value : null
  // at a document: what opens this one; the project's settings have the rest
  const items = value ? (from === 'project' ? value.items : value.items.map(entry => grantsFor(entry, from))) : []
  const waiting = toConfirm(items)
  const confirm = (grantIds: string[], said: (resumed: number) => string) =>
    void run(async () => said((await client.call('specs.guests.confirm', { params: { orgId, projectId }, body: { grantIds } })).resumed))
  const close = () => setAsked(null)
  return (
    <div className="flex flex-col gap-3" data-project-guests={documentId ?? 'project'}>
      {guests.status === 'loading' && <SkeletonRows rows={2} label={t('specs.guests.loading')} />}
      {guests.status === 'error' && <SpecsProblemNotice problem={specsProblem(guests.error)} onRetry={() => { setGuests({ status: 'loading' }); void load() }} />}
      {value?.blocked && (
        <div data-guests-blocked={value.blocked}>
          <Notice tone="info">{t(BLOCKED_KEYS[value.blocked] ?? 'specs.guests.errors.notAllowed')}</Notice>
        </div>
      )}
      {value && !value.blocked && (
        <PrimaryButton type="button" className="self-start" disabled={busy} onClick={() => setAsked({ kind: 'invite' })} data-invite-guest="">
          {t('specs.guests.invite.action')}
        </PrimaryButton>
      )}
      {problem && <SpecsProblemNotice problem={problem} />}
      {waiting.length > 0 && (
        <div className="flex flex-col items-start gap-2 rounded-md border border-border bg-foreground/[0.03] p-3 text-label-sm" data-guests-to-confirm={waiting.length}>
          <p className="min-w-0 break-words">{t('specs.guests.review.toConfirm', { count: waiting.length })}</p>
          {waiting.length > 1 && (
            <SecondaryButton type="button" disabled={busy} onClick={() => confirm(waiting.slice(0, GUEST_LIMITS.endAtOnce).map(grant => grant.id), () => t('specs.guests.said.confirmedAll', { count: Math.min(waiting.length, GUEST_LIMITS.endAtOnce) }))} data-guests-confirm-all="">
              {t('specs.guests.review.confirmAll', { count: Math.min(waiting.length, GUEST_LIMITS.endAtOnce) })}
            </SecondaryButton>
          )}
        </div>
      )}
      {value && items.length === 0 && <p className="text-label-sm text-foreground/70" data-guests-empty="">{t(documentId ? 'specs.guests.emptyDocument' : 'specs.guests.emptyProject')}</p>}
      {items.length > 0 && (
        <GuestList
          items={items}
          label={t('specs.guests.title')}
          busy={busy}
          allowedDomains={value?.allowedDomains}
          onRole={(entry, grant, role) =>
            void run(async () => {
              await client.call('specs.guests.updateGrant', { params: { orgId, projectId, grantId: grant.id }, body: { role } })
              return t('specs.guests.said.role', { name: guestName(entry), role: t(GUEST_ROLE_KEYS[role]) })
            })
          }
          onEndsOn={(entry, grant, endsOn) =>
            void run(async () => {
              await client.call('specs.guests.updateGrant', { params: { orgId, projectId, grantId: grant.id }, body: { endsOn } })
              return t('specs.guests.said.endsOn', { name: guestName(entry), date: lastDay(endsOn, i18n.language || 'en') })
            })
          }
          onConfirm={(entry, grant) => confirm([grant.id], resumed => t(resumed > 0 ? 'specs.guests.said.resumed' : 'specs.guests.said.confirmed', { name: guestName(entry) }))}
          onEndGrant={(entry, grant) => setAsked({ kind: 'end', entry, grantId: grant.id, title: grantInSentence(t, grant) })}
          onResend={entry =>
            void run(async () => {
              const answer = await client.call('specs.guests.resend', { params: { orgId, projectId, invitationId: entry.id } })
              if (answer.result === 'invited') setAsked({ kind: 'link', email: entry.email ?? '', acceptUrl: answer.acceptUrl, emailed: answer.emailed !== false })
              return null
            })
          }
          onRevoke={entry => setAsked({ kind: 'revoke', entry })}
          onSees={seesOn ? entry => entry.userId && setAsked({ kind: 'sees', person: { userId: entry.userId, name: guestName(entry) } }) : undefined}
        />
      )}
      <p id={`${id}-said`} className="sr-only" role="status" data-guests-said="">{said}</p>
      {asked?.kind === 'invite' && value && <InviteGuestDialog orgId={orgId} projectId={projectId} from={from} allowedDomains={value.allowedDomains} client={client} onClose={close} onInvited={() => void load()} />}
      {asked?.kind === 'sees' && <SeesDialog client={client} orgId={orgId} projectId={projectId} person={asked.person} onClose={close} />}
      {asked?.kind === 'link' && (
        <SettingsDialog name="guest-link" title={t('web.settings.invitations.resentTitle')} description={<p>{t(asked.emailed ? 'web.settings.invitations.resent' : 'web.settings.invitations.resentWithoutEmail', { email: asked.email })}</p>} wide onClose={close} onSubmit={close} actions={<SecondaryButton type="submit">{t('web.settings.members.done')}</SecondaryButton>}>
          <InvitationLinkField acceptUrl={asked.acceptUrl} />
        </SettingsDialog>
      )}
      {asked?.kind === 'revoke' && (
        <ConfirmDialog
          name="guest-revoke"
          danger
          title={t('specs.guests.withdrawTitle')}
          description={<p>{t('specs.guests.withdrawText', { name: guestName(asked.entry) })}</p>}
          confirmLabel={t('specs.guests.withdraw')}
          busyLabel={t('specs.guests.withdrawing')}
          describe={guestsProblem}
          onClose={close}
          onConfirm={async () => {
            await unlessGone(client.call('specs.guests.revoke', { params: { orgId, projectId, invitationId: asked.entry.id } }))
            setSaid(t('specs.guests.said.withdrawn', { name: guestName(asked.entry) }))
            close()
            void load()
          }}
        />
      )}
      {asked?.kind === 'end' && (
        <ConfirmDialog
          name="guest-end"
          danger
          title={t('specs.guests.endTitle')}
          description={<p>{t('specs.guests.endText', { name: guestName(asked.entry), title: asked.title })}</p>}
          confirmLabel={t('specs.guests.grant.end')}
          busyLabel={t('specs.guests.ending')}
          describe={guestsProblem}
          onClose={close}
          onConfirm={async () => {
            await unlessGone(client.call('specs.guests.endGrant', { params: { orgId, projectId, grantId: asked.grantId } }))
            setSaid(t('specs.guests.said.ended', { name: guestName(asked.entry) }))
            close()
            void load()
          }}
        />
      )}
    </div>
  )
}
