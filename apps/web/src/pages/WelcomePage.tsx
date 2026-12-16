/**
 * `/welcome` (WEB-03 step 6, ADR 0014): where `/` sends a signed-in person who has nowhere to work yet. It keeps the
 * person and the places they work in apart, one question at a time:
 *
 * 1. **You.** Someone without a name (a sign-up by email, ADR 0013) is asked for their own name, alone on the page:
 *    nothing about a space shows until they have one, so nobody types their company's name into it.
 * 2. **Where you work.** With a name and no space: the choice between a personal space ("On your own": theirs alone)
 *    and an organisation ("With a team": shared, named, with members and roles), and the line about invitations.
 * 3. Someone who already has spaces sees them listed (their personal space first, then their organisations, each a
 *    link to its Agents home) and what they can still add.
 *
 * After the owner deleted an organisation (WEB-07's General page), it first says so, and until when it can be
 * restored when the answer said.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { deletedNoticeOf } from '../settings/deleted-notice'
import { formatDateTime } from '../settings/format'
import { nameProps } from '../shell/display'
import { useRoleLabel } from '../shell/OrgSwitcher'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { navigateShell } from '../shell/router'
import { sessionStore, useSession } from '../shell/session'
import { organisationsOf, PERSONAL_SPACE_ONLY_YOU_KEY, personalSpaceOf, spaceName, welcomeStep } from '../shell/spaces'
import { NameForm } from './NameForm'
import { Notice, PageColumn, PrimaryButton, SecondaryButton } from './page-parts'
import { PersonalSpaceStarter, spaceHomePath, type PersonalSpaceProblem } from './personal-space'

export default function WelcomePage() {
  const { t, i18n } = useTranslation()
  const heading = usePageHeadingFocus()
  const roleLabel = useRoleLabel()
  const { session } = useSession()
  const [deleted] = useState(() => deletedNoticeOf(window.location.search))
  // Shown once: the query leaves the address, so a reload or Back does not repeat it
  useEffect(() => {
    if (deleted) navigateShell('/welcome', { replace: true })
  }, [deleted])
  const [starter] = useState(() => new PersonalSpaceStarter({ client: platform, setCurrentOrg: orgId => sessionStore.setCurrentOrg(orgId) }))
  const [starting, setStarting] = useState(false)
  const [problem, setProblem] = useState<PersonalSpaceProblem | null>(null)

  const name = session?.user.displayName || session?.user.email || ''
  const memberships = session?.memberships ?? []
  const personal = personalSpaceOf(memberships)
  const organisations = organisationsOf(memberships)
  const spaces = personal ? [personal, ...organisations] : organisations
  const step = session ? welcomeStep(session) : null

  async function startPersonalSpace() {
    if (starter.inFlight) return
    setStarting(true)
    setProblem(null)
    const outcome = await starter.start()
    setStarting(false)
    if (outcome.kind === 'opened') navigateShell(spaceHomePath(outcome.slug))
    else if (outcome.kind === 'failed') setProblem(outcome.problem)
  }

  return (
    <PageColumn wide={step !== 'you'}>
      {deleted && (
        <Notice tone="info">
          {deleted.restoreUntil
            ? t('web.settings.general.deletedRestoreUntil', { name: deleted.name, date: formatDateTime(deleted.restoreUntil, i18n.language || 'en') })
            : t('web.settings.general.deleted', { name: deleted.name })}
        </Notice>
      )}
      <div className="flex flex-col gap-2">
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">
          {name ? <>{t('web.welcome.titleNamed')} <span {...nameProps(name)} /></> : t('web.welcome.title')}
        </h1>
        {step === 'where' && <p className="text-label-sm text-foreground/70">{t('web.welcome.noOrg')}</p>}
        {step === 'spaces' && <p className="text-label-sm text-foreground/70">{t('web.welcome.hasOrgs')}</p>}
      </div>

      {/* Step 1, alone on the page: the person's own name (ADR 0013 gives a sign-up by email none) */}
      {step === 'you' && (
        <section aria-labelledby="welcome-you" className="flex max-w-sm flex-col gap-3" data-welcome-step="you">
          <div className="flex flex-col gap-1">
            <h2 id="welcome-you" className="text-label font-semibold">{t('web.welcome.you.title')}</h2>
            <p className="text-label-sm text-foreground/70">{t('web.welcome.you.description')}</p>
          </div>
          <NameForm initial="" autoFocus label={t('web.welcome.name.label')} hint={t('web.welcome.name.hint')} submitLabel={t('web.welcome.name.continue')} />
        </section>
      )}

      {step === 'spaces' && (
        <ul className="flex flex-col gap-1" aria-label={t('web.welcome.yourOrgs')}>
          {spaces.map(space => (
            <li key={space.orgId}>
              <a
                href={spaceHomePath(space.slug)}
                onClick={event => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
                  event.preventDefault()
                  navigateShell(spaceHomePath(space.slug))
                }}
                data-personal-space={space.personal ? '' : undefined}
                className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-label text-foreground no-underline hover:bg-foreground/5"
              >
                <span className="min-w-0 truncate" {...nameProps(spaceName(space, t))} />
                <span className="text-label-sm text-foreground/60">{space.personal ? t(PERSONAL_SPACE_ONLY_YOU_KEY) : roleLabel(space.role)}</span>
              </a>
            </li>
          ))}
        </ul>
      )}

      {/* Step 2, and what someone with spaces can still add: the two kinds of space, each said in a line */}
      {(step === 'where' || step === 'spaces') && (
        <div className={`grid gap-3 ${personal ? '' : 'sm:grid-cols-2'}`} data-welcome-step={step}>
          {!personal && (
            <section aria-labelledby="welcome-personal" className="flex flex-col gap-3 rounded-md border border-border p-4">
              <div className="flex flex-col gap-1">
                <h2 id="welcome-personal" className="text-label font-semibold">{t('web.welcome.personal.title')}</h2>
                <p className="text-label-sm text-foreground/70">{t('web.welcome.personal.description')}</p>
              </div>
              {problem && <Notice>{t(problem.key, problem.values)}</Notice>}
              <div className="mt-auto">
                <SecondaryButton onClick={() => void startPersonalSpace()} disabled={starting} aria-disabled={starting} data-start-personal="">
                  {starting ? t('web.welcome.personal.starting') : t('web.welcome.personal.start')}
                </SecondaryButton>
              </div>
            </section>
          )}
          <section aria-labelledby="welcome-org" className="flex flex-col gap-3 rounded-md border border-border p-4">
            <div className="flex flex-col gap-1">
              <h2 id="welcome-org" className="text-label font-semibold">{t('web.welcome.org.title')}</h2>
              <p className="text-label-sm text-foreground/70">{t('web.welcome.org.description')}</p>
            </div>
            <div className="mt-auto">
              <PrimaryButton onClick={() => navigateShell('/orgs/new')}>{t('web.welcome.createOrg')}</PrimaryButton>
            </div>
          </section>
        </div>
      )}
      {(step === 'where' || step === 'spaces') && <p className="text-label-sm text-foreground/70">{t('web.welcome.invitationHint')}</p>}
    </PageColumn>
  )
}
