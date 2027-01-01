/**
 * `/welcome` (WEB-03 step 6, ADR 0014): where `/` sends a signed-in person who has nowhere to work yet.
 *
 * - **Somebody who is in no organisation and no guest of one** gets the first page (`first-run/FirstRunPage.tsx`): their
 *   name, what they mostly do, and their company, in one form.
 * - **A guest without a space** (SGN-2.2) sees what was shared with them first, because somebody who only came to approve
 *   a document needs neither a name nor a space to find it again; then their name is asked for, alone, and with a name
 *   the choice between a space of their own and an organisation.
 * - **Someone who already has spaces** sees them listed (their personal space first, then their organisations, each a link
 *   to its home) and what they can still add.
 *
 * After the owner deleted an organisation (WEB-07's General page), it first says so, and until when it can be
 * restored when the answer said.
 */
import { ArrowRight, LoaderCircle, LockKeyhole, Mail, Plus, UserRound, UsersRound } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Company } from '@nexgile/platform-client'
import { useGuestOrgs } from '../guest/orgs'
import { guestHomePath } from '../guest/paths'
import { deletedNoticeOf } from '../settings/deleted-notice'
import { formatDateTime } from '../settings/format'
import { nameProps } from '../shell/display'
import { LoadingScreen } from '../shell/LoadingScreen'
import { useRoleLabel } from '../shell/OrgSwitcher'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { navigateShell } from '../shell/router'
import { orgHomePath, sessionStore, useSession } from '../shell/session'
import { organisationsOf, PERSONAL_SPACE_ONLY_YOU_KEY, personalSpaceOf, spaceName, welcomeStep } from '../shell/spaces'
import { CompanyCard } from './first-run/CompanyCard'
import { FirstRunPage } from './first-run/FirstRunPage'
import { NameForm } from './NameForm'
import { RequestError } from '../notifications/RequestError'
import { Notice, PrimaryButton, SecondaryButton } from './page-parts'
import { PersonalSpaceStarter, type PersonalSpaceProblem } from './personal-space'

const CARD = 'min-w-0 rounded-xl border border-border bg-raised p-5 shadow-lift-1 sm:p-6'
const ICON = 'grid size-10 shrink-0 place-items-center rounded-lg bg-accent-tint text-accent'

/** A small stack of code layers, coloured by the active theme. */
function SpaceIllustration() {
  return (
    <svg aria-hidden="true" viewBox="0 0 200 100" className="hidden w-44 shrink-0 text-accent sm:block" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      <g opacity=".35">
        <path d="M7 58h24l18-18h26m55 22h20l18-18h23M34 73h13l9-9h21m53-29h16l9-9h15" />
        <circle cx="4" cy="58" r="3" /><circle cx="194" cy="44" r="3" />
        <circle cx="31" cy="73" r="3" /><circle cx="173" cy="26" r="3" />
      </g>
      <path opacity=".65" d="M29 24h8m-4-4v8m123 51h8m-4-4v8M138 9h4m-2-2v4" />
      <g strokeWidth="1.5">
        <path d="M60 66q-5 3 0 6l36 19q5 2 10 0l36-19q5-3 0-6l-41-21Z" fill="var(--accent-solid)" />
        <path d="M60 49q-5 3 0 6l36 19q5 2 10 0l36-19q5-3 0-6l-41-21Z" fill="color-mix(in srgb, var(--accent-raw) 20%, var(--surface-raised))" />
        <path d="M60 32q-5 3 0 6l36 19q5 2 10 0l36-19q5-3 0-6l-36-19q-5-2-10 0Z" fill="var(--surface-raised)" />
      </g>
      <path d="m93 30-10 5 10 5m16-10 10 5-10 5m-5-13-6 16" strokeWidth="2.5" />
    </svg>
  )
}

export default function WelcomePage() {
  const { t, i18n } = useTranslation()
  const heading = usePageHeadingFocus()
  const roleLabel = useRoleLabel()
  const { session } = useSession()
  const guestOrgs = useGuestOrgs(session !== null)
  const guests = guestOrgs.items
  // A failed read counts as none: what was shared with them is also in the email they got
  const guestsKnown = guestOrgs.status !== 'unknown'
  const [deleted] = useState(() => deletedNoticeOf(window.location.search))
  // Their company's sign-in let them in, and nobody has added them to its organisation (platform-api's sso/sign-in-flow.ts)
  const [notAdded] = useState(() => new URLSearchParams(window.location.search).get('sso') === 'not_added')
  // Shown once: the query leaves the address, so a reload or Back does not repeat it
  useEffect(() => {
    if (deleted || notAdded) navigateShell('/welcome', { replace: true })
  }, [deleted, notAdded])
  const [starter] = useState(() => new PersonalSpaceStarter({ client: platform, setCurrentOrg: orgId => sessionStore.setCurrentOrg(orgId) }))
  const [starting, setStarting] = useState(false)
  const [problem, setProblem] = useState<PersonalSpaceProblem | null>(null)
  /** What their company leaves them; null while it is asked. Without an answer the service decides when they press. */
  const [mayStart, setMayStart] = useState<boolean | null>(null)
  const learn = useCallback((company: Company | null) => setMayStart(company?.mayStart ?? true), [])

  const name = session?.user.displayName || session?.user.email || ''
  const memberships = session?.memberships ?? []
  const personal = personalSpaceOf(memberships)
  const organisations = organisationsOf(memberships)
  const spaces = personal ? [personal, ...organisations] : organisations
  // Whoever waits to be let in goes in as soon as they are. The page hears of it in more than one way (a look of its own,
  // the stream of the notifications), and with the membership the page that waited is gone
  const [waited, setWaited] = useState(false)
  const hasWaited = useCallback(() => setWaited(true), [])
  const letIn = waited ? organisations[0]?.slug : undefined
  useEffect(() => {
    if (letIn) navigateShell(orgHomePath(letIn), { replace: true })
  }, [letIn])
  const step = session ? welcomeStep(session) : null
  const OptionHeading = step === 'spaces' ? 'h3' : 'h2'

  async function startPersonalSpace() {
    if (starter.inFlight) return
    setStarting(true)
    setProblem(null)
    const outcome = await starter.start()
    setStarting(false)
    if (outcome.kind === 'opened') navigateShell(orgHomePath(outcome.slug))
    else if (outcome.kind === 'failed') setProblem(outcome.problem)
  }

  const notices = (
    <>
      {deleted && (
        <Notice tone="info">
          {deleted.restoreUntil
            ? t('web.settings.general.deletedRestoreUntil', { name: deleted.name, date: formatDateTime(deleted.restoreUntil, i18n.language || 'en') })
            : t('web.settings.general.deleted', { name: deleted.name })}
        </Notice>
      )}
      {notAdded && session && <Notice tone="info">{t('web.welcome.ssoNotAdded', { email: session.user.email })}</Notice>}
    </>
  )
  if (letIn) return <LoadingScreen />
  if (session && spaces.length === 0 && guests.length === 0) {
    return guestsKnown ? <FirstRunPage person={session.user} notice={notices} onWaits={hasWaited} /> : <LoadingScreen />
  }

  return (
    <div className="flex w-full max-w-full flex-col gap-5 px-4 py-6 font-sans text-foreground [overflow-wrap:anywhere] sm:gap-7 sm:px-6 sm:py-10 md:px-8">
      {notices}
      <div className="flex items-center justify-between gap-5">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 ref={heading} tabIndex={-1} className="line-clamp-3 text-2xl font-semibold tracking-tight outline-none sm:text-display">
            {name ? <>{t('web.welcome.titleNamed')} <span title={name} {...nameProps(name)} /></> : t('web.welcome.title')}
          </h1>
          {step === 'where' && <p className="text-copy text-secondary">{t('web.welcome.noOrg')}</p>}
          {step === 'spaces' && <p className="text-copy text-secondary">{t('web.welcome.hasOrgs')}</p>}
        </div>
        {step !== 'you' && <SpaceIllustration />}
      </div>

      {guests.length > 0 && (
        <section aria-labelledby="welcome-guest" className="flex flex-col gap-3" data-welcome-guest={guests.length}>
          <h2 id="welcome-guest" className="text-label-lg font-semibold">{t('web.guest.welcome.title')}</h2>
          <ul className="divide-y divide-border rounded-xl border border-border bg-raised shadow-lift-1">
            {guests.map(org => (
              <li key={org.orgId}>
                <a
                  href={guestHomePath(org.slug)}
                  onClick={event => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
                    event.preventDefault()
                    navigateShell(guestHomePath(org.slug))
                  }}
                  data-guest-org={org.slug}
                  className="flex items-center gap-3 rounded-xl p-4 text-foreground no-underline hover:bg-fill-hover focus-visible:outline-2 focus-visible:outline-accent sm:px-5"
                >
                  <span className="line-clamp-2 min-w-0 flex-1 text-label-lg font-semibold" {...nameProps(org.name)} />
                  <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-secondary rtl:rotate-180" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Step 1, alone on the page: the person's own name (ADR 0013 gives a sign-up by email none) */}
      {step === 'you' && (
        <section aria-labelledby="welcome-you" className={`${CARD} flex flex-col gap-4`} data-welcome-step="you">
          <span className={ICON}><UserRound className="size-5" aria-hidden="true" /></span>
          <div className="flex flex-col gap-1">
            <h2 id="welcome-you" className="text-title font-semibold">{t('web.welcome.you.title')}</h2>
            <p className="text-label leading-relaxed text-secondary">{t('web.welcome.you.description')}</p>
          </div>
          <NameForm initial="" autoFocus label={t('web.welcome.name.label')} hint={t('web.welcome.name.hint')} submitLabel={t('web.welcome.name.continue')} />
        </section>
      )}

      {session && step !== 'you' && <CompanyCard userId={session.user.id} onCompany={learn} />}

      {step === 'spaces' && (
        <div className="flex flex-col gap-3">
          <h2 id="welcome-spaces" className="text-label-lg font-semibold">{t('web.welcome.yourOrgs')}</h2>
          <ul className="divide-y divide-border rounded-xl border border-border bg-raised shadow-lift-1" aria-labelledby="welcome-spaces">
            {spaces.map(space => {
              const label = spaceName(space, t)
              return (
                <li key={space.orgId}>
                  <a
                    href={`/o/${encodeURIComponent(space.slug)}`}
                    onClick={event => {
                      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
                      event.preventDefault()
                      navigateShell(`/o/${encodeURIComponent(space.slug)}`)
                    }}
                    data-personal-space={space.personal ? '' : undefined}
                    className="group flex items-center gap-3 rounded-xl p-4 text-foreground no-underline transition-colors hover:bg-fill-hover focus-visible:outline-2 focus-visible:outline-accent sm:gap-4 sm:px-5"
                  >
                    <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent-solid text-label-lg font-semibold uppercase text-on-accent">
                      {space.personal ? <LockKeyhole className="size-5" /> : Array.from(space.name)[0]}
                    </span>
                    <span className="line-clamp-2 min-w-0 flex-1 text-label-lg font-semibold" title={label} {...nameProps(label)} />
                    <span className="max-w-[40%] rounded-full bg-accent-tint px-2.5 py-1 text-caption font-medium text-accent">
                      {space.personal ? t(PERSONAL_SPACE_ONLY_YOU_KEY) : roleLabel(space.role)}
                    </span>
                    <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-secondary group-hover:text-accent rtl:rotate-180" />
                  </a>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {(step === 'where' || (step === 'spaces' && !session?.isSingleOrg)) && mayStart === false && (
        <Notice tone="info">{t(session?.isSingleOrg ? 'web.oneOrg.line' : 'web.company.only.line')}</Notice>
      )}
      {(step === 'where' || step === 'spaces') && mayStart && (
        <div className="flex flex-col gap-3" data-welcome-step={step}>
          {step === 'spaces' && <h2 className="text-label-lg font-semibold">{t('web.welcome.addSpace')}</h2>}
          <div className={`grid gap-4 ${personal ? '' : 'sm:grid-cols-2'}`}>
            {!personal && (
              <section aria-labelledby="welcome-personal" className={`${CARD} flex flex-col gap-3`}>
                <div className="flex items-center gap-3">
                  <span className={ICON}><UserRound className="size-5" aria-hidden="true" /></span>
                  <OptionHeading id="welcome-personal" className="text-copy-lg font-semibold">{t('web.welcome.personal.title')}</OptionHeading>
                </div>
                <p className="mb-2 text-label leading-relaxed text-secondary">{t('web.welcome.personal.description')}</p>
                {problem && <RequestError problem={problem} />}
                <SecondaryButton className="mt-auto min-h-11 gap-2 transition-colors" onClick={() => void startPersonalSpace()} disabled={starting} aria-disabled={starting} data-start-personal="">
                  {starting ? <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin" /> : <Plus aria-hidden="true" className="size-4 shrink-0" />}
                  {starting ? t('web.welcome.personal.starting') : t('web.welcome.personal.start')}
                </SecondaryButton>
              </section>
            )}
            <section aria-labelledby="welcome-org" className={`${CARD} flex flex-col gap-3 ${personal ? 'sm:grid sm:grid-cols-[1fr_auto] sm:items-center sm:gap-x-6' : ''}`}>
              <div className="flex items-center gap-3">
                <span className={ICON}><UsersRound className="size-5" aria-hidden="true" /></span>
                <OptionHeading id="welcome-org" className="text-copy-lg font-semibold">{t('web.welcome.org.title')}</OptionHeading>
              </div>
              <p className="mb-2 text-label leading-relaxed text-secondary">{t('web.welcome.org.description')}</p>
              <PrimaryButton className={`min-h-11 gap-2 transition-[filter] hover:brightness-95 ${personal ? 'sm:col-start-2 sm:row-span-2 sm:row-start-1' : 'mt-auto'}`} onClick={() => navigateShell('/orgs/new')}>
                <Plus aria-hidden="true" className="size-4 shrink-0" />
                {t('web.welcome.createOrg')}
              </PrimaryButton>
            </section>
          </div>
          <p className="mt-2 flex items-start justify-center gap-2 text-label-sm leading-5 text-secondary">
            <Mail aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {t('web.welcome.invitationHint')}
          </p>
        </div>
      )}
    </div>
  )
}
