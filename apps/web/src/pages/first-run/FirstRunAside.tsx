/**
 * What the first page shows beside its form: where the person is about to go. For a company that is here, who is in it and
 * what they may do; for a new one, what comes after it; for a space of one's own, who sees it.
 */
import { useId, type ReactNode } from 'react'
import { Bot, Check, FileText, KeyRound, LockKeyhole, Mail, MessagesSquare, Search, SlidersHorizontal, Sparkles, UserRound, UsersRound, GitBranch, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { listFormat } from '../../format'
import type { Company, CompanyOrg, InvitableRole } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { useRoleLabel } from '../../shell/OrgSwitcher'
import type { Way } from './first-run'
import './first-run.css'

const ROLE_DOES = {
  admin: 'web.firstRun.role.admin',
  editor: 'web.firstRun.role.editor',
  viewer: 'web.firstRun.role.viewer',
} as const satisfies Record<InvitableRole, string>

/** What is left to do after a company was made, in no order. */
const AFTER: { id: string; Icon: LucideIcon; name: string; does: string }[] = [
  { id: 'ai', Icon: Sparkles, name: 'web.firstRun.after.ai.name', does: 'web.firstRun.after.ai.does' },
  { id: 'people', Icon: UsersRound, name: 'web.firstRun.after.people.name', does: 'web.firstRun.after.people.does' },
  { id: 'signIn', Icon: KeyRound, name: 'web.firstRun.after.signIn.name', does: 'web.firstRun.after.signIn.does' },
  { id: 'git', Icon: GitBranch, name: 'web.firstRun.after.git.name', does: 'web.firstRun.after.git.does' },
  { id: 'limits', Icon: SlidersHorizontal, name: 'web.firstRun.after.limits.name', does: 'web.firstRun.after.limits.does' },
]

const initial = (name: string) => Array.from(name.trim())[0]?.toUpperCase() ?? ''
const initials = (name: string) => {
  const words = name.trim().split(/\s+/)
  return initial(words[0] ?? '') + (words.length > 1 ? initial(words.at(-1)!) : '')
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="first-run-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function Card({ name, icon, line, chip, children }: { name: string; icon?: ReactNode; line?: string | null; chip?: ReactNode; children: ReactNode }) {
  return (
    <div className="first-run-card">
      <div className="first-run-head">
        <span aria-hidden="true" className="first-run-mark">{icon ?? initial(name)}</span>
        <div className="min-w-0 flex-1">
          <p className="first-run-name line-clamp-2" title={name} {...nameProps(name)} />
          {line && <p className="truncate text-label text-secondary">{line}</p>}
        </div>
        {chip}
      </div>
      {children}
    </div>
  )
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
  const id = useId()
  const closed = company.isHere && company.organisations.length === 0
  const [title, line] = closed
    ? [t('web.firstRun.closed.title'), t('web.firstRun.closed.line', { domain: company.domain })]
    : way.kind === 'join'
      ? [t(way.org.by === 'domain' ? 'web.firstRun.join.title' : 'web.firstRun.join.invitedTitle'), t(way.org.by === 'domain' ? 'web.firstRun.join.line' : 'web.firstRun.join.invitedLine')]
      : way.kind === 'create'
        ? [t(company.domain ? 'web.firstRun.create.first' : 'web.firstRun.create.place'), t('web.firstRun.create.line')]
        : [t('web.firstRun.personal.title'), t('web.firstRun.personal.line')]
  const notes: [LucideIcon, string][] = closed
    ? [[Mail, t('web.firstRun.closed.ask', { email })], [Search, t('web.firstRun.closed.again')]]
    : way.kind === 'join'
      ? [[Check, t('web.firstRun.join.ready')], [LockKeyhole, t('web.firstRun.join.belongs', { name: way.org.name })]]
      : way.kind === 'create'
        ? [[UserRound, t('web.firstRun.create.handOver')]]
        : [[Check, t('web.firstRun.personal.ready')]]
  return (
    <aside className="auth-aside" aria-labelledby={`${id}-title`} data-first-run-aside={closed ? 'closed' : way.kind}>
      <div>
        <h2 id={`${id}-title`} className="first-run-title">{title}</h2>
        <p className="first-run-line">{line}</p>
        {way.kind === 'join' ? <JoinCard org={way.org} domain={company.domain} /> : way.kind === 'create' ? <CreateCard name={name} domain={company.domain} /> : <PersonalCard />}
        <ul className="first-run-notes">
          {notes.map(([Icon, text]) => (
            <li key={text}><Icon aria-hidden="true" size={18} strokeWidth={1.8} /><span>{text}</span></li>
          ))}
        </ul>
      </div>
    </aside>
  )
}
