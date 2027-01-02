/**
 * "Invite people" (docs/cloud/organisations-and-roles.md#what-they-see-first), shown on the Members page at `#invite`:
 * several addresses, what they may do, and the spec, page or agent they see first, beside a picture of their first page. Each
 * address gets an invitation of its own; the links are shown once, to whoever invites, and never stored. An address that
 * was refused stays in the field with the reason.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Check } from 'lucide-react'
import { type InvitableRole, type InvitationStartAnswer, type InvitationStartChoice, memberAllows, roleAllows } from '@nexgile/platform-client'
import { CopyLinkButton } from '../../cloud/agents/CopyLinkButton'
import { formatDateTime } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useRoleLabel } from '../../shell/OrgSwitcher'
import { platform } from '../../shell/platform'
import { useKnownSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { useCountdown } from '../components/use-countdown'
import { useLoaded } from '../components/use-loaded'
import { InviteForm, type MembersProblem } from '../pages/members-model'
import { settingsPath } from '../registry'
import { AddressField } from './AddressField'
import { domainOf, firstNameOf, INVITE_AT_ONCE, readAddresses, withAddresses, type InviteAddress } from './addresses'
import { inviteAll, LONGEST_PAUSE_SECONDS, pauseFor, type KeptAddress, type SentInvitation } from './invite-all'
import { InvitePreview } from './InvitePreview'

/** What each role is for, in the words of whoever invites; the role's own name stands beside it. */
const ROLES: readonly { role: InvitableRole; name: string; does: string }[] = [
  { role: 'editor', name: 'web.settings.invite.role.editor.name', does: 'web.settings.invite.role.editor.does' },
  { role: 'viewer', name: 'web.settings.invite.role.viewer.name', does: 'web.settings.invite.role.viewer.does' },
  { role: 'admin', name: 'web.settings.invite.role.admin.name', does: 'web.settings.invite.role.admin.does' },
]

type FieldFault = 'required' | 'invalid' | 'over'
const FAULTS: Readonly<Record<FieldFault, string>> = { required: 'web.settings.members.emailRequired', invalid: 'web.settings.invite.notAnAddress', over: 'web.settings.invite.tooMany' }

const keyOf = (start: InvitationStartChoice) => `${start.kind}:${start.id}`
const NOTHING_TO_SHOW: InvitationStartAnswer = { items: [] }

/** The newest that everybody here may see anyway: nobody gets into a closed place because of a field that was not looked at. */
export const firstOffer = (starts: readonly InvitationStartChoice[]): InvitationStartChoice | null => starts.find(start => !start.isPrivate) ?? null

/** What comes with the spec or the page beside itself: a role on the place it is in. */
export function comesWith(start: InvitationStartChoice | null, role: InvitableRole): string | null {
  if (!start || start.kind === 'agent' || roleAllows(role, 'specs.manage')) return null
  if (roleAllows(role, 'specs.work')) return 'web.settings.invite.start.writes'
  return start.isPrivate ? 'web.settings.invite.start.reads' : null
}

/** That they would arrive on an empty page: nothing is chosen, and all there is is open to its own people only. */
export function seesNothing(starts: readonly InvitationStartChoice[], start: InvitationStartChoice | null, role: InvitableRole): string | null {
  if (start || roleAllows(role, 'specs.manage') || starts.length === 0 || firstOffer(starts)) return null
  return starts.some(one => one.kind !== 'agent') ? 'web.settings.invite.start.closed' : 'web.settings.invite.start.closedAgents'
}

/** `documentId`: the page that was open when somebody pressed "Invite" in its Share. It is what they see first, unless another is chosen. */
export function InvitePeople({ documentId, onDone, onInvited }: { documentId?: string | undefined; onDone(): void; onInvited(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const roleLabel = useRoleLabel()
  const me = useKnownSession().session?.user
  const id = useId()
  const [form] = useState(() => new InviteForm({ client: platform, orgId: org.orgId }))
  const starts = useLoaded(`${org.orgId}/starts/${documentId ?? ''}`, () => platform.call('orgs.invitations.starts', { params: { orgId: org.orgId }, query: { documents: 'true', ...(documentId ? { document: documentId } : {}) } }))
  const [addresses, setAddresses] = useState<readonly KeptAddress[]>([])
  const [text, setText] = useState('')
  const [fault, setFault] = useState<FieldFault | null>(null)
  const [role, setRole] = useState<InvitableRole>(documentId ? 'viewer' : 'editor')
  const [picked, setPicked] = useState<string | null>(null)
  const [going, setGoing] = useState<{ done: number; total: number; emails: boolean; pausing?: boolean } | null>(null)
  const [problem, setProblem] = useState<MembersProblem | null>(null)
  const [sent, setSent] = useState<{ items: readonly SentInvitation[]; emails: boolean } | null>(null)
  const { left, hold } = useCountdown()
  const field = useRef<HTMLInputElement>(null)

  const { items: offers, asked } = starts.state.status === 'ready' ? starts.state.data : NOTHING_TO_SHOW
  // whoever comes from a page chose it there; it may be closed, and the line below says that they get in with it
  const offer = offers.find(one => one.kind === asked?.kind && one.id === asked.id) ?? firstOffer(offers)
  const chosen = picked ?? (offer ? keyOf(offer) : '')
  const start = offers.find(one => keyOf(one) === chosen) ?? null
  const typed = readAddresses(text).found
  const all = withAddresses(addresses, typed).addresses
  const showsForm = !sent || addresses.length > 0 || text !== ''

  // a list of a department takes a minute or two: whoever leaves the page would lose the rest of it
  const isGoing = going !== null
  useEffect(() => {
    if (!isGoing) return
    const stay = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', stay)
    return () => window.removeEventListener('beforeunload', stay)
  }, [isGoing])

  // the heading takes the focus of a page first (an effect of a child); here the field is what one came for
  useEffect(() => {
    if (!sent) field.current?.focus({ preventScroll: true })
  }, [sent])

  function add(found: readonly InviteAddress[], rest: string) {
    const { addresses: next, over } = withAddresses(addresses, found)
    setAddresses(next.map(one => ({ problem: null, ...one })))
    const still = [...over.map(one => one.email), ...(rest ? [rest] : [])].join(', ')
    setText(still)
    setFault(over.length > 0 ? 'over' : rest ? 'invalid' : null)
  }

  async function send(emails: boolean) {
    if (going || left > 0) return
    const { found, rest } = readAddresses(text)
    const { addresses: people, over } = withAddresses(addresses, found)
    if (found.length > 0) add(found, rest)
    if (rest || over.length > 0 || people.length === 0) {
      setFault(over.length > 0 ? 'over' : rest ? 'invalid' : 'required')
      field.current?.focus()
      return
    }
    setProblem(null)
    setSent(null)
    setGoing({ done: 0, total: people.length, emails })
    const pause = async (seconds: number) => {
      setGoing(was => was && { ...was, pausing: true })
      await pauseFor(seconds)
      setGoing(was => was && { ...was, pausing: false })
    }
    const result = await inviteAll(form, people, { role, start: start && { kind: start.kind, id: start.id }, sendEmail: emails }, done => setGoing({ done, total: people.length, emails }), pause)
    setGoing(null)
    setAddresses(result.kept)
    const seconds = result.stopped?.retryAfterSeconds ?? 0
    // the limit of an hour or a day is a time to come back at, not a number of seconds to sit out
    setProblem(result.stopped && seconds > LONGEST_PAUSE_SECONDS ? { ...result.stopped, key: 'web.settings.invite.wait', values: { time: formatDateTime(serverNow() + seconds * 1000) } } : result.stopped)
    if (result.stopped?.field === 'start') starts.refresh()
    if (result.stopped?.retryAfterSeconds) hold(form.heldSeconds())
    if (result.sent.length > 0) {
      setSent({ items: result.sent, emails })
      onInvited()
    } else if (result.kept.some(one => one.problem)) field.current?.focus()
  }

  const stopped = problem?.retryAfterSeconds ? (left > 0 ? { ...problem, values: { seconds: left, ...problem.values } } : null) : problem?.field === 'start' ? null : problem
  const locked = going !== null || left > 0
  const first = all[0]
  return (
    <SettingsColumn className="@container">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SettingsPageHeading title={t('web.settings.invite.title')}>{t('web.settings.invite.line')}</SettingsPageHeading>
        <button type="button" onClick={onDone} className="inline-flex min-h-9 items-center gap-2 rounded-md border border-border bg-raised px-3 text-label-sm font-medium text-secondary hover:bg-fill-hover hover:text-foreground pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-accent" data-invite-back="">
          <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('web.settings.members.title')}
        </button>
      </div>
      {/* Goes by the room of the page and the size of the letters: with letters twice as large, a second column leaves the first one none */}
      <div className="grid items-start gap-6 @min-[60rem]:grid-cols-[minmax(0,1fr)_minmax(19rem,32%)]" data-invite-people="">
        <div className="flex min-w-0 flex-col gap-6">
          {sent && (
            <Results
              {...sent}
              actions={showsForm ? null : (
                <>
                  <PrimaryButton className="min-h-11" onClick={onDone}>{t('web.settings.members.done')}</PrimaryButton>
                  <SecondaryButton className="min-h-11" onClick={() => setSent(null)} data-invite-more="">{t('web.settings.invite.more')}</SecondaryButton>
                </>
              )}
            />
          )}
          {showsForm && (
            <form
              noValidate
              className="flex min-w-0 flex-col gap-5 rounded-lg border border-border bg-raised p-4 shadow-lift-1 sm:p-6"
              onSubmit={(event: FormEvent) => {
                event.preventDefault()
                void send(true)
              }}
            >
              <AddressField
                ref={field}
                id={`${id}-addresses`}
                addresses={addresses}
                text={text}
                error={fault && t(FAULTS[fault], { count: INVITE_AT_ONCE })}
                disabled={going !== null}
                onText={(value) => {
                  setText(value)
                  setFault(null)
                }}
                onAdd={add}
                onRemove={email => setAddresses(was => was.filter(one => one.email !== email))}
                onWrong={() => setFault('invalid')}
              />
              <fieldset className="flex min-w-0 flex-col">
                <legend className="mb-2 text-label font-semibold">{t('web.settings.invite.role.title')}</legend>
                <div className="grid gap-3 @min-[37rem]:grid-cols-3">
                  {ROLES.map(one => (
                    <label
                      key={one.role}
                      className={`relative flex min-w-0 cursor-pointer flex-col gap-1 rounded-lg border p-3 text-label-sm wrap-anywhere hover:bg-fill-hover has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${one.role === role ? 'border-accent bg-accent-tint/40 ring-1 ring-accent' : 'border-border bg-raised'}`}
                      data-invite-role={one.role}
                    >
                      <input type="radio" name={`${id}-role`} value={one.role} checked={one.role === role} disabled={going !== null} onChange={() => setRole(one.role)} className="absolute end-3 top-3.5 size-4 accent-accent-solid" />
                      <span className="pe-6 text-label font-semibold">{t(one.name)}</span>
                      <span className="text-secondary">{t(one.does)}</span>
                      <span className="mt-auto pt-1 text-secondary">{t('web.settings.invite.role.called', { role: roleLabel(one.role) })}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <StartField
                id={`${id}-start`}
                state={starts.state.status}
                offers={offers}
                value={start ? keyOf(start) : ''}
                hint={comesWith(start, role)}
                warning={seesNothing(offers, start, role)}
                place={start?.place ?? ''}
                error={problem?.field === 'start' ? t(problem.key) : null}
                disabled={going !== null}
                onPick={(value) => {
                  setPicked(value)
                  setProblem(was => (was?.field === 'start' ? null : was))
                }}
              />
              <ProblemNotice problem={stopped} inline />
              <div className="flex flex-wrap items-center gap-3 max-sm:flex-col max-sm:items-stretch">
                <PrimaryButton type="submit" disabled={locked} aria-disabled={locked} className="min-h-9 px-4 pointer-coarse:min-h-11" data-invite-send="">
                  {going?.emails ? t('web.settings.invite.sending', { done: Math.min(going.done + 1, going.total), total: going.total }) : all.length > 0 ? t('web.settings.invite.send', { count: all.length }) : t('web.settings.invite.sendNone')}
                </PrimaryButton>
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => void send(false)}
                  className="min-h-9 rounded-md px-3 text-label font-semibold text-accent hover:bg-fill-hover focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 pointer-coarse:min-h-11"
                  data-invite-links=""
                >
                  {going && !going.emails ? t('web.settings.invite.making') : t('web.settings.invite.linkInstead', { count: all.length || 1 })}
                </button>
              </div>
              <p className="text-label-sm text-secondary" role={going?.pausing ? 'status' : undefined}>{going?.pausing ? t('web.settings.invite.pausing', { done: going.done, total: going.total }) : t('web.settings.invite.expires')}</p>
              <DomainHint addresses={all} />
            </form>
          )}
        </div>
        {showsForm && <InvitePreview name={first ? firstNameOf(first) : null} invitedBy={me?.displayName ?? null} orgName={org.name} role={role} start={start} isEmpty={seesNothing(offers, start, role) !== null} hour={new Date(serverNow()).getHours()} />}
      </div>
    </SettingsColumn>
  )
}

interface StartFieldProps {
  id: string
  state: 'loading' | 'ready' | 'error'
  offers: readonly InvitationStartChoice[]
  value: string
  hint: string | null
  /** What costs the invited person their first day; said louder than a hint. */
  warning: string | null
  place: string
  error: string | null
  disabled: boolean
  onPick(value: string): void
}

function StartField({ id, state, offers, value, hint, warning, place, error, disabled, onPick }: StartFieldProps) {
  const { t } = useTranslation()
  const groups = [
    { name: t('web.shell.products.specs'), items: offers.filter(one => one.kind !== 'agent') },
    { name: t('web.shell.products.studio'), items: offers.filter(one => one.kind === 'agent') },
  ].filter(group => group.items.length > 0)
  if (state === 'ready' && groups.length === 0) {
    return (
      <div className="flex flex-col gap-1" data-invite-start="none">
        <p className="text-label font-semibold">{t('web.settings.invite.start.title')}</p>
        <p className="text-label-sm text-secondary">{t('web.settings.invite.start.none')}</p>
      </div>
    )
  }
  const said = error ?? (hint ? t(hint, { place }) : state === 'error' ? t('web.settings.invite.start.failed') : null)
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-label font-semibold">{t('web.settings.invite.start.title')}</label>
      <select
        id={id}
        value={value}
        disabled={disabled || state !== 'ready'}
        aria-invalid={error ? true : undefined}
        aria-describedby={said || warning ? `${id}-said` : undefined}
        onChange={event => onPick(event.target.value)}
        className={`select-long-label h-10 w-full [--select-line:2.375rem] min-w-0 rounded-md border bg-raised px-3 text-label-sm ${error ? 'border-destructive' : 'border-control'}`}
        data-invite-start={state}
      >
        <option value="">{t('web.settings.invite.start.nothing')}</option>
        {groups.map(group => (
          <optgroup key={group.name} label={group.name}>
            {group.items.map(one => <option key={keyOf(one)} value={keyOf(one)}>{one.place ? t('web.settings.invite.start.option', { name: one.name, place: one.place }) : one.name}</option>)}
          </optgroup>
        ))}
      </select>
      {said && <p id={`${id}-said`} className={`text-label-sm [overflow-wrap:anywhere] ${error ? 'text-destructive' : 'text-secondary'}`} data-invite-comes-with="">{said}</p>}
      {!said && warning && <Notice tone="info" id={`${id}-said`}><span className="font-medium" data-invite-sees-nothing="">{t(warning)}</span></Notice>}
    </div>
  )
}

/** The links of what was just made. */
function Results({ items, emails, actions }: { items: readonly SentInvitation[]; emails: boolean; actions: React.ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [items])
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4" data-invite-sent={items.length}>
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-solid text-on-accent"><Check className="size-4.5" strokeWidth={2.5} /></span>
        <div className="min-w-0">
          <h2 ref={heading} id={id} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('web.settings.invite.done.title', { count: items.length })}</h2>
          <p className="text-label-sm text-secondary">{t(emails ? 'web.settings.invite.done.line' : 'web.settings.invite.done.lineLinks')}</p>
        </div>
      </div>
      {items.length > 1 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-invite-copy-all="">
          <CopyLinkButton label={t('web.settings.invite.done.copyAll')} url={() => items.map(({ email, acceptUrl }) => `${email}\t${acceptUrl}`).join('\n')} failedKey="web.settings.members.copyFailed" />
          <span className="text-label-sm text-secondary">{t('web.settings.invite.done.copyAllHint')}</span>
        </div>
      )}
      <ul className="flex max-h-[32rem] flex-col divide-y divide-border overflow-y-auto border-y border-border" tabIndex={items.length > 4 ? 0 : undefined} aria-label={t('web.settings.invite.done.title', { count: items.length })}>
        {items.map(({ id: key, email, acceptUrl, emailed }) => (
          <li key={key} className="flex flex-col gap-2 py-4" data-invited={email} data-emailed={emailed}>
            <label id={`${id}-${key}-who`} htmlFor={`${id}-${key}`} className="text-label font-semibold [overflow-wrap:anywhere]">{t('web.settings.invite.done.linkFor', { email })}</label>
            {emails && !emailed && <p className="text-label-sm text-secondary">{t('web.settings.invite.done.noEmail')}</p>}
            <div role="group" aria-labelledby={`${id}-${key}-who`} className="flex flex-wrap items-center gap-2">
              <input id={`${id}-${key}`} readOnly value={acceptUrl} data-invitation-link="" onFocus={event => event.currentTarget.select()} className="h-9 min-w-0 flex-1 basis-56 rounded-md border border-[color:var(--border-control)] bg-sunken px-3 font-mono text-label-sm" />
              <CopyLinkButton url={() => acceptUrl} failedKey="web.settings.members.copyFailed" />
            </div>
          </li>
        ))}
      </ul>
      {actions && <div className="flex flex-wrap gap-3">{actions}</div>}
    </section>
  )
}

/** For an owner whose company has its own domain, while nobody has confirmed it: one step instead of many invitations. */
function DomainHint({ addresses }: { addresses: readonly InviteAddress[] }) {
  const org = useCurrentOrg()
  return memberAllows(org, 'org.sso.manage') && !org.personal ? <OwnDomainHint orgId={org.orgId} slug={org.slug} addresses={addresses} /> : null
}

function OwnDomainHint({ orgId, slug, addresses }: { orgId: string; slug: string; addresses: readonly InviteAddress[] }) {
  const { t } = useTranslation()
  const { state } = useLoaded(`${orgId}/domain`, async () => {
    const [company, setup] = await Promise.all([platform.call('me.company.get', {}), platform.call('orgs.setup.get', { params: { orgId } })])
    return setup.signIn === 'off' ? company.domain : null
  })
  const domain = state.status === 'ready' ? state.data : null
  if (!domain || (addresses.length > 0 && !addresses.some(({ email }) => domainOf(email) === domain))) return null
  return (
    <p className="border-t border-border pt-5 text-label-sm text-secondary" data-invite-domain={domain}>
      {t('web.settings.invite.domain', { domain })}{' '}
      <ShellLink href={settingsPath(slug, 'sso')} className="font-medium text-accent underline underline-offset-2">{t('web.settings.invite.domainAction')}</ShellLink>
    </p>
  )
}
