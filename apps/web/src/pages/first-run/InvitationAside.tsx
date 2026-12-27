/** What the page of an invitation shows beside its form: the organisation, who invited, and what the person may do there. */
import { Check, LockKeyhole, Mail } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { InvitableRole } from '@nexgile/platform-client'
import { dateTimeFormat } from '../../format'
import { nameProps } from '../../shell/display'
import { useRoleLabel } from '../../shell/OrgSwitcher'
import { Aside, Card, ROLE_DOES, Row } from './aside-parts'

export interface ShownInvitation {
  orgName: string
  inviterName: string | null
  role: InvitableRole
  expiresAt: string
}

export function InvitationAside({ invitation }: { invitation: ShownInvitation }) {
  const { t, i18n } = useTranslation()
  const roleLabel = useRoleLabel()
  const { orgName, inviterName, role, expiresAt } = invitation
  return (
    <Aside
      kind="invitation"
      title={t('web.firstRun.join.invitedTitle')}
      line={t('web.firstRun.join.invitedLine')}
      notes={[[Check, t('web.firstRun.join.ready')], [LockKeyhole, t('web.firstRun.join.belongs', { name: orgName })]]}
    >
      <div data-invitation="">
        <Card
          name={orgName}
          chip={<span className="first-run-chip"><Mail aria-hidden="true" size={14} />{t('web.firstRun.join.invitation')}</span>}
        >
          <dl>
            <Row label={t('web.invite.invitedBy')}>
              <strong className="line-clamp-2" data-invitation-inviter="" {...nameProps(inviterName ?? t('web.invite.someone'))} />
            </Row>
            <Row label={t('web.firstRun.yourRole')}>
              <strong>{roleLabel(role)}</strong>
              <p>{t(ROLE_DOES[role])}</p>
            </Row>
            <Row label={t('web.invite.expires')}>
              <time dateTime={expiresAt}>{dateTimeFormat(i18n.language || 'en', { dateStyle: 'long', timeStyle: 'short' }).format(new Date(expiresAt))}</time>
            </Row>
          </dl>
        </Card>
      </div>
    </Aside>
  )
}
