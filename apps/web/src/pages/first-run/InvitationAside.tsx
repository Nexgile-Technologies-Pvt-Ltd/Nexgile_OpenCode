/** What the page of an invitation shows beside its form: the organisation, who invited, and what the person may do there. */
import { Check, KeyRound, LockKeyhole, Mail } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { InvitableRole } from '@nexgile/platform-client'
import { dateTimeFormat } from '../../format'
import { nameProps } from '../../shell/display'
import { useRoleLabel } from '../../shell/OrgSwitcher'
import { Aside, Card, ROLE_DOES, Row } from './aside-parts'

export interface ShownInvitation {
  orgName: string
  inviterName: string | null
  /** `owner`: the link of the first owner of an installation for one customer (CTL-10), who is invited by nobody. */
  role: InvitableRole | 'owner'
  expiresAt: string
}

export function InvitationAside({ invitation, isSingleOrg = false }: { invitation: ShownInvitation; /** CTL-10: nobody has a personal space here. */ isSingleOrg?: boolean }) {
  const { t, i18n } = useTranslation()
  const roleLabel = useRoleLabel()
  const { orgName, inviterName, role, expiresAt } = invitation
  const isFirst = role === 'owner'
  return (
    <Aside
      kind="invitation"
      title={t(isFirst ? 'web.invite.first.title' : 'web.firstRun.join.invitedTitle')}
      line={t(isFirst ? 'web.invite.first.line' : 'web.firstRun.join.invitedLine')}
      notes={isFirst
        ? [[Check, t('web.invite.first.once')], [LockKeyhole, t('web.invite.first.nobody')]]
        : [[Check, t('web.firstRun.join.ready')], [LockKeyhole, t(isSingleOrg ? 'web.oneOrg.belongs' : 'web.firstRun.join.belongs', { name: orgName })]]}
    >
      <div data-invitation="">
        <Card
          name={orgName}
          chip={<span className="first-run-chip">{isFirst ? <KeyRound aria-hidden="true" size={14} /> : <Mail aria-hidden="true" size={14} />}{t(isFirst ? 'web.invite.first.chip' : 'web.firstRun.join.invitation')}</span>}
        >
          <dl>
            {!isFirst && (
              <Row label={t('web.invite.invitedBy')}>
                <strong className="line-clamp-2" data-invitation-inviter="" {...nameProps(inviterName ?? t('web.invite.someone'))} />
              </Row>
            )}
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
