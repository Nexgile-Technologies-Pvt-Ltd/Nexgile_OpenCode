/** "What Priya sees first": the top of their first page as it will look with what the form says now. A picture: nothing in it can be pressed. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { type InvitableRole, type InvitationStartChoice, roleAllows } from '@nexgile/platform-client'
import { greetingKey } from '../../home/greeting'
import { invitedLine, WelcomeCard } from '../../home/WelcomeCard'

export function InvitePreview({ name, invitedBy, orgName, role, start, isEmpty = false, hour }: { name: string | null; invitedBy: string | null; orgName: string; role: InvitableRole; start: InvitationStartChoice | null; /** Nothing here is open to them. */ isEmpty?: boolean; hour: number }) {
  const { t } = useTranslation()
  const id = useId()
  const greeting = greetingKey(hour)
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col rounded-lg border border-border bg-raised shadow-lift-1" data-invite-preview={start?.kind ?? 'nothing'}>
      <h2 id={id} className="border-b border-border px-4 py-4 text-label font-semibold wrap-anywhere sm:px-6">{name ? t('web.settings.invite.preview.title', { name }) : t('web.settings.invite.preview.titleAll')}</h2>
      <div className="flex min-w-0 flex-col gap-5 p-4 sm:p-6">
        <div className="text-center">
          <p className="text-title font-semibold leading-tight wrap-anywhere">{name ? t(greeting.named, { name }) : t(greeting.plain)}</p>
          <p className="mt-1.5 text-label text-secondary [overflow-wrap:anywhere]">{t(invitedLine(invitedBy), { name: invitedBy, org: orgName })}</p>
        </div>
        {start
          ? <WelcomeCard kind={start.kind} name={start.name} mayWrite={roleAllows(role, start.kind === 'agent' ? 'studio.package.edit' : 'specs.work')} who={{ role }} />
          : <p className="rounded-md bg-sunken p-4 text-center text-label-sm text-secondary">{t(isEmpty ? 'web.settings.invite.preview.empty' : 'web.settings.invite.preview.nothing')}</p>}
      </div>
    </section>
  )
}
