/**
 * What the first page shows beside its form: where the person is about to go. For a company that is here, who is in it and
 * what they may do, or what asking it leads to; for a new one, what comes after it; for a space of one's own, who sees it.
 */
import { Bot, Building2, Check, FileText, KeyRound, LockKeyhole, Mail, MessagesSquare, Search, SlidersHorizontal, Sparkles, UserRound, UsersRound, GitBranch, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { listFormat } from '../../format'
import type { Company, CompanyOrg } from '@nexgile/platform-client'
import { useRoleLabel } from '../../shell/OrgSwitcher'
import { Aside, Card, initial, ROLE_DOES, Row, type Note } from './aside-parts'
import type { Way } from './first-run'

/** What is left to do after a company was made, in no order. */
const AFTER: { id: string; Icon: LucideIcon; name: string; does: string }[] = [
  { id: 'ai', Icon: Sparkles, name: 'web.firstRun.after.ai.name', does: 'web.firstRun.after.ai.does' },
  { id: 'people', Icon: UsersRound, name: 'web.firstRun.after.people.name', does: 'web.firstRun.after.people.does' },
  { id: 'signIn', Icon: KeyRound, name: 'web.firstRun.after.signIn.name', does: 'web.firstRun.after.signIn.does' },
  { id: 'git', Icon: GitBranch, name: 'web.firstRun.after.git.name', does: 'web.firstRun.after.git.does' },
  { id: 'limits', Icon: SlidersHorizontal, name: 'web.firstRun.after.limits.name', does: 'web.firstRun.after.limits.does' },
]

const initials = (name: string) => {
  const words = name.trim().split(/\s+/)
  return initial(words[0] ?? '') + (words.length > 1 ? initial(words.at(-1)!) : '')
}

function JoinCard({ org, domain }: { org: CompanyOrg; domain: string | null }) {
  const { t, i18n } = useTranslation()
  const roleLabel = useRoleLabel()
  const byDomain = org.by === 'domain'
  const faces = [...org.colleagues, ...org.administrators].slice(0, 4)
  return (
    <Card
      name={org.name}
      line={byDomain ? domain : org.invitedBy ? t('web.firstRun.join.invitedBy', { name: org.invitedBy }) : null}
      chip={<span className="first-run-chip">{byDomain ? <Check aria-hidden="true" size={14} /> : <Mail aria-hidden="true" size={14} />}{t(byDomain ? 'web.firstRun.join.domain' : 'web.firstRun.join.invitation')}</span>}
    >
      <dl>
        <Row label={t('web.firstRun.join.people')}>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <strong>{t('web.firstRun.join.colleagues', { count: org.members })}</strong>
              <p>{t('web.firstRun.join.colleaguesHint')}</p>
            </div>
            {faces.length > 1 && (
              <span className="first-run-faces" aria-hidden="true">
                {faces.map((name, index) => <span key={index}>{initials(name)}</span>)}
              </span>
            )}
          </div>
        </Row>
        <Row label={t('web.firstRun.yourRole')}>
          <strong>{roleLabel(org.role)}</strong>
          <p>{t(ROLE_DOES[org.role])}</p>
        </Row>
        {org.administrators.length > 0 && (
          <Row label={t('web.firstRun.join.administrator', { count: org.administrators.length })}>
            <strong>{listFormat(i18n.language || 'en', { type: 'unit' }).format(org.administrators)}</strong>
            <p>{t('web.firstRun.join.administratorHint')}</p>
          </Row>
        )}
        <Row label={t('web.firstRun.join.products')}>
          <ul className="flex flex-wrap gap-2">
            <li className="first-run-product" data-area="agents"><MessagesSquare aria-hidden="true" size={15} />{t('web.shell.products.agents')}</li>
            {org.products.specs && <li className="first-run-product" data-area="specs"><FileText aria-hidden="true" size={15} />{t('web.shell.products.specs')}</li>}
            {org.products.studio && <li className="first-run-product" data-area="studio"><Bot aria-hidden="true" size={15} />{t('web.shell.products.studio')}</li>}
          </ul>
        </Row>
      </dl>
    </Card>
  )
}

function CreateCard({ name, domain }: { name: string; domain: string | null }) {
  const { t } = useTranslation()
  const roleLabel = useRoleLabel()
  return (
    <Card name={name.trim() || t('web.firstRun.create.unnamed')} line={domain} chip={<span className="first-run-chip" data-plain="">{t('web.firstRun.create.new')}</span>}>
      <dl>
        <Row label={t('web.firstRun.yourRole')}>
          <strong>{roleLabel('owner')}</strong>
          <p>{t('web.firstRun.role.owner')}</p>
        </Row>
      </dl>
      <div className="first-run-after">
        <p className="text-label text-secondary">{t('web.firstRun.after.title')}</p>
        <ul>
          {AFTER.map(({ id, Icon, name: title, does }) => (
            <li key={id}>
              <Icon aria-hidden="true" size={19} strokeWidth={1.7} />
              <div><strong>{t(title)}</strong><p>{t(does)}</p></div>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  )
}

/** The name of the organisation is not told before somebody in it lets them in. */
function AskCard({ domain, email, mayStart }: { domain: string | null; email: string | null; mayStart: boolean }) {
  const { t } = useTranslation()
  return (
    <Card name={domain ?? ''} icon={<Building2 className="size-6" />} chip={<span className="first-run-chip"><Check aria-hidden="true" size={14} />{t('web.firstRun.join.domain')}</span>}>
      <dl>
        <Row label={t('web.firstRun.ask.who')}>
          <strong>{t('web.firstRun.ask.administrators')}</strong>
          <p>{t('web.firstRun.ask.theySee')}</p>
        </Row>
        <Row label={t('web.firstRun.ask.answer')}>
          <strong>{t('web.firstRun.ask.byEmail')}</strong>
          <p>{t('web.firstRun.ask.sentTo', { email })}</p>
        </Row>
        {mayStart && (
          <Row label={t('web.firstRun.ask.until')}>
            <strong>{t('web.firstRun.personal.title')}</strong>
            <p>{t('web.firstRun.ask.untilHint')}</p>
          </Row>
        )}
      </dl>
    </Card>
  )
}

function PersonalCard() {
  const { t } = useTranslation()
  return (
    <Card name={t('web.orgs.personal.name')} icon={<LockKeyhole className="size-6" />}>
      <dl>
        <Row label={t('web.firstRun.personal.sees')}>
          <strong>{t('web.orgs.personal.onlyYou')}</strong>
          <p>{t('web.firstRun.personal.seesHint')}</p>
        </Row>
        <Row label={t('web.firstRun.personal.later')}>
          <strong>{t('web.firstRun.personal.laterTitle')}</strong>
          <p>{t('web.firstRun.personal.laterHint')}</p>
        </Row>
      </dl>
    </Card>
  )
}

export function FirstRunAside({ way, company, name, email }: { way: Way; company: Company; name: string; email: string | null }) {
  const { t } = useTranslation()
  // asked, and nobody has let them in: a space of one's own meanwhile, when their company leaves them that
  const closed = (way.kind === 'personal' || way.kind === 'wait') && company.ask !== null && company.ask.state !== 'open' ? company.ask.state : null
  const [title, line] = closed
    ? [t(closed === 'waiting' ? 'web.firstRun.ask.waitingTitle' : 'web.firstRun.join.title'), t(closed === 'waiting' ? 'web.firstRun.ask.waitingLine' : 'web.firstRun.ask.declinedLine', { email })]
    : way.kind === 'ask'
      ? [t('web.firstRun.join.title'), t('web.firstRun.ask.line')]
      : way.kind === 'join'
      ? [t(way.org.by === 'domain' ? 'web.firstRun.join.title' : 'web.firstRun.join.invitedTitle'), t(way.org.by === 'domain' ? 'web.firstRun.join.line' : 'web.firstRun.join.invitedLine')]
      : way.kind === 'create'
        ? [t(company.domain ? 'web.firstRun.create.first' : 'web.firstRun.create.place'), t('web.firstRun.create.line')]
        : [t('web.firstRun.personal.title'), t('web.firstRun.personal.line')]
  const notes: Note[] = closed
    ? closed === 'waiting' ? [[Search, t('web.firstRun.ask.looks')], ...(company.mayStart ? [[LockKeyhole, t('web.firstRun.ask.untilHint')] satisfies Note] : [])] : [[Mail, t('web.firstRun.ask.invite', { email })]]
    : way.kind === 'ask'
      ? [[UserRound, t('web.firstRun.ask.noteHelps')]]
      : way.kind === 'join'
      ? [[Check, t('web.firstRun.join.ready')], [LockKeyhole, t('web.firstRun.join.belongs', { name: way.org.name })]]
      : way.kind === 'create'
        ? [[UserRound, t('web.firstRun.create.handOver')]]
        : [[Check, t('web.firstRun.personal.ready')]]
  return (
    <Aside title={title} line={line} notes={notes} kind={closed ?? way.kind}>
      {way.kind === 'join' ? <JoinCard org={way.org} domain={company.domain} /> : way.kind === 'ask' || way.kind === 'wait' ? <AskCard domain={company.domain} email={email} mayStart={company.mayStart} /> : way.kind === 'create' ? <CreateCard name={name} domain={company.domain} /> : <PersonalCard />}
    </Aside>
  )
}
