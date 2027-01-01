/**
 * The first page after a first sign-in: one form with what the person's address does not say (their name, what they mostly
 * do, the terms), and one button that takes them where they work. The server says which organisations their address lets
 * them join (`me.company.get`), so nobody is asked about a workspace, and somebody whose company is here does not end up
 * alone in a space of their own. A company that lets nobody in by the domain is asked for it with the same button; from then on
 * the page looks by itself whether an administrator has decided, and goes in when one let the person in.
 *
 * Shown by `/` and `/welcome` for somebody who is in no organisation and no guest of one: by the acceptance screen while
 * the terms are still to be accepted (`legal/AcceptScreen.tsx`), which then stand on this form, else by `WelcomePage`.
 * The rules are in `first-run.ts`, what stands beside the form in `FirstRunAside.tsx`.
 */
import { LoaderCircle } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DISPLAY_NAME_MAX_LENGTH, JOIN_REQUEST_NOTE_MAX, type Company, type LegalRequirement, type WorkArea } from '@nexgile/platform-client'
import { LoadingScreen } from '../../shell/LoadingScreen'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { orgHomePath, sessionStore } from '../../shell/session'
import { organisationsOf } from '../../shell/spaces'
import { slugFromName, SLUG_MAX_CHARS } from '../../shell/slug'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { isHandledBySession } from '../../shell/errors'
import { AuthCard } from '../AuthCard'
import { checkName, checkSlug, CreateOrgForm, ORG_NAME_MAX, type CreateOrgProblem } from '../create-org'
import { NAME_FAULT_KEYS, SLUG_FAULT_KEYS } from '../create-org-messages'
import { NAME_PROBLEM_KEYS, nameProblem } from '../display-name'
import { NoteField } from '../NoteField'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../page-parts'
import { PersonalSpaceStarter } from '../personal-space'
import { TakeFreeSlug } from '../TakeFreeSlug'
import { firstWay, FirstRun, NO_COMPANY, otherWays, wayOnceKnown, type FirstRunProblem, type Way } from './first-run'
import { askLine } from './ask-line'
import { FirstRunAside } from './FirstRunAside'
import { TermsBox } from './TermsBox'
import { WorkAreaField } from './WorkAreaField'

export interface FirstRunPerson {
  email: string | null
  displayName: string | null
  workArea?: WorkArea | null
}

export interface FirstRunPageProps {
  person: FirstRunPerson
  /** The documents to accept on this page; empty when they are accepted. */
  documents?: readonly LegalRequirement[]
  /** What the person has to know first, such as that their organisation was deleted. */
  notice?: ReactNode
  /** They have asked to be let in, and the page waits for the answer. */
  onWaits?: () => void
}

const deps = { client: platform, setCurrentOrg: (orgId: string) => sessionStore.setCurrentOrg(orgId), refresh: () => sessionStore.refresh() }

/** How often the page looks whether an administrator has decided. */
const LOOK_MS = 30_000
/** How soon a page that could not ask about the company asks again by itself: a network that changes is back in seconds. After these every `LOOK_MS`. */
const SOON_MS = [3_000, 10_000]

interface Look { company: Company; failed: boolean }

/** Null: their session has ended, and its own screen shows. */
async function readCompany(): Promise<Look | null> {
  try {
    return { company: await platform.call('me.company.get', {}), failed: false }
  } catch (error) {
    // The form works without the answer: a company or a space of one's own can be made all the same
    return isHandledBySession(error) ? null : { company: NO_COMPANY, failed: true }
  }
}

export function FirstRunPage(props: FirstRunPageProps) {
  const [look, setLook] = useState<Look | undefined>()
  const { company, failed } = look ?? { company: null, failed: false }
  useEffect(() => {
    let isHere = true
    void readCompany().then(first => { if (isHere && first) setLook(first) })
    return () => { isHere = false }
  }, [])
  const waits = company?.ask?.state === 'waiting'
  const soon = useRef(0)
  const { onWaits } = props
  useEffect(() => { if (waits) onWaits?.() }, [waits, onWaits])
  const lookAgain = useCallback(async () => {
    // The company first, the session after it: who is let in between the two is then in the session. The other way round the
    // page would know neither, and would stop looking
    const next = await readCompany()
    await sessionStore.refresh().catch(() => {})
    const [org] = organisationsOf(sessionStore.snapshot().session?.memberships ?? [])
    if (org) navigateShell(orgHomePath(org.slug), { replace: true })
    else if (next) setLook(next)
  }, [])
  useEffect(() => {
    const ms = look?.failed ? SOON_MS[soon.current] : undefined
    if (ms === undefined) return
    const timer = setTimeout(() => {
      soon.current += 1
      void lookAgain()
    }, ms)
    return () => clearTimeout(timer)
  }, [look, lookAgain])
  usePeriodicRefresh(() => { if (waits || failed) void lookAgain() }, LOOK_MS)
  return company ? <FirstRunForm {...props} company={company} lookFailed={failed} onLookAgain={lookAgain} /> : <LoadingScreen />
}

function FirstRunForm({ person, documents: listed = [], notice, company, lookFailed, onLookAgain }: FirstRunPageProps & { company: Company; lookFailed: boolean; onLookAgain: () => Promise<void> }) {
  const { t } = useTranslation()
  const [way, setWay] = useState<Way>(() => firstWay(company))
  const [known, setKnown] = useState(company)
  const [hasBegun, setHasBegun] = useState(false)
  const [name, setName] = useState(person.displayName ?? '')
  const [area, setArea] = useState<WorkArea | null>(person.workArea ?? null)
  const [orgName, setOrgName] = useState(company.suggestedName ?? '')
  const [slug, setSlug] = useState(() => slugFromName(company.suggestedName ?? ''))
  const [ownSlug, setOwnSlug] = useState(false)
  const [note, setNote] = useState('')
  const [documents, setDocuments] = useState(listed)
  const [accepted, setAccepted] = useState(false)
  const [asked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [looking, setLooking] = useState(false)
  const [problem, setProblem] = useState<FirstRunProblem | null>(null)
  const [orgProblem, setOrgProblem] = useState<CreateOrgProblem | null>(null)
  // The answer changed (asked again, or the organisation is not open any more): the page starts from it. The same answer to
  // a look by itself changes nothing below somebody's hands, and the first answer after none leaves what they have begun
  if (known !== company) {
    setKnown(company)
    if (known === NO_COMPANY) {
      setWay(wayOnceKnown(company, way, hasBegun))
      if (orgName === '' && !ownSlug) {
        setOrgName(company.suggestedName ?? '')
        setSlug(slugFromName(company.suggestedName ?? ''))
      }
    } else if (JSON.stringify(known) !== JSON.stringify(company)) setWay(firstWay(company))
  }
  const nameRef = useRef<HTMLInputElement>(null)
  const orgRef = useRef<HTMLInputElement>(null)
  const slugRef = useRef<HTMLInputElement>(null)
  const [run] = useState(() => new FirstRun({ ...deps, create: new CreateOrgForm(deps), personal: new PersonalSpaceStarter(deps) }))

  const wrongName = asked ? nameProblem(name) : null
  const wrongOrg = asked && way.kind === 'create' ? checkName(orgName) : undefined
  const wrongSlug = asked && way.kind === 'create' ? checkSlug(slug) : undefined
  const orgError = wrongOrg ? t(NAME_FAULT_KEYS[wrongOrg], { max: ORG_NAME_MAX }) : orgProblem?.field === 'name' ? t(orgProblem.key, orgProblem.values) : null
  const slugError = wrongSlug ? t(SLUG_FAULT_KEYS[wrongSlug], { max: SLUG_MAX_CHARS }) : orgProblem?.field === 'slug' ? t(orgProblem.key, orgProblem.values) : null
  const showsSlug = ownSlug || slugError !== null
  const full = way.kind === 'join' && !way.org.seatFree
  const above = problem ?? (orgProblem && !orgProblem.field ? orgProblem : null)

  const goTo = (next: Way) => {
    setWay(next)
    setHasBegun(true)
    setAsked(false)
    setProblem(null)
    setOrgProblem(null)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || full) return
    setAsked(true)
    setProblem(null)
    setOrgProblem(null)
    const orgFault = way.kind === 'create' && checkName(orgName)
    const slugFault = way.kind === 'create' && checkSlug(slug)
    if (nameProblem(name) || orgFault || slugFault || (documents.length > 0 && !accepted)) {
      if (orgFault) orgRef.current?.focus()
      // Its field shows with the message
      else if (slugFault) requestAnimationFrame(() => slugRef.current?.focus())
      else if (nameProblem(name)) nameRef.current?.focus()
      return
    }
    setBusy(true)
    const outcome = await run.start(way, { name, area, company: { name: orgName, slug, isMadeUp: !ownSlug }, note }, { name: person.displayName, area: person.workArea ?? null }, documents)
    setBusy(false)
    if (outcome.kind === 'opened') navigateShell(orgHomePath(outcome.slug), { replace: true })
    else if (outcome.kind === 'failed') setProblem(outcome.problem)
    else if (outcome.kind === 'company') {
      setOrgProblem(outcome.problem)
      if (outcome.problem.field === 'slug') requestAnimationFrame(() => slugRef.current?.focus())
      else if (outcome.problem.field === 'name') orgRef.current?.focus()
    } else if (outcome.kind === 'terms') {
      setDocuments(outcome.documents)
      setAccepted(false)
      setProblem({ key: 'web.legal.accept.outdated' })
    } else if (outcome.kind === 'asked') {
      // they are accepted now
      setDocuments([])
      setAsked(false)
      await onLookAgain()
    } else if (outcome.kind === 'gone') {
      await onLookAgain()
      setProblem({ key: 'web.firstRun.problem.gone' })
    }
  }

  async function lookAgain() {
    setLooking(true)
    await onLookAgain()
    setLooking(false)
  }

  const title = way.kind === 'wait' ? t(company.ask?.state === 'waiting' ? 'web.firstRun.ask.waitingTitle' : 'web.firstRun.join.title') : way.kind === 'join' ? t('web.firstRun.join.heading', { name: way.org.name }) : way.kind === 'ask' ? t('web.firstRun.ask.heading') : way.kind === 'create' ? t('web.firstRun.create.heading') : t('web.firstRun.personal.heading')
  const press = way.kind === 'join' ? t('web.firstRun.join.press', { name: way.org.name }) : way.kind === 'ask' ? t('web.firstRun.ask.press') : way.kind === 'create' ? (orgName.trim() ? t('web.firstRun.create.press', { name: orgName.trim() }) : t('web.firstRun.create.pressUnnamed')) : t('web.firstRun.personal.press')
  const wayName = (other: Way) => (other.kind === 'join' ? t('web.firstRun.join.instead', { name: other.org.name }) : other.kind === 'ask' ? t('web.firstRun.ask.instead') : other.kind === 'create' ? t('web.firstRun.create.instead') : t('web.firstRun.personal.instead'))

  return (
    <AuthCard
      title={title}
      step="next"
      description={
        <>
          {person.email && <>{t('web.firstRun.signedInAs')} <strong>{person.email}</strong> </>}
          <button type="button" className="text-accent underline underline-offset-2" onClick={() => void sessionStore.signOut()} data-first-run-sign-out="">{t('web.firstRun.notYou')}</button>
        </>
      }
      aside={<FirstRunAside way={way} company={company} name={orgName} email={person.email} />}
    >
      {/* Nothing to fill in while the company decides: they were asked for the rest when they asked */}
      {way.kind === 'wait' ? (
        <div className="flex min-w-0 flex-col gap-5" data-first-run="wait">
          {notice}
          {problem && <Notice>{t(problem.key, problem.values)}</Notice>}
          {company.ask && company.ask.state !== 'open' && <Notice tone="info">{askLine(company.ask, t)}</Notice>}
          <p className="text-label text-secondary">{t('web.company.only.line')}</p>
        </div>
      ) : (
      <form noValidate onSubmit={event => void submit(event)} className="flex min-w-0 flex-col gap-5" onInput={() => setHasBegun(true)} aria-label={title} data-first-run={way.kind}>
        {notice}
        {lookFailed && <Notice tone="info">{t('web.firstRun.lookFailed')}</Notice>}
        {company.ask && company.ask.state !== 'open' && <Notice tone="info">{askLine(company.ask, t)}</Notice>}
        {full && <Notice tone="info">{t('web.firstRun.problem.full', { name: way.org.name })}</Notice>}
        {way.kind === 'create' && (
          <div className="flex flex-col gap-1.5">
            <TextField
              ref={orgRef}
              id="first-run-company"
              name="company"
              autoComplete="organization"
              label={t('web.firstRun.create.name')}
              value={orgName}
              error={orgError}
              readOnly={busy}
              maxLength={200}
              onChange={event => {
                setOrgName(event.target.value)
                if (!ownSlug) setSlug(slugFromName(event.target.value))
                setOrgProblem(null)
              }}
            />
            {!showsSlug && slug && (
              <p className="flex flex-wrap items-center gap-x-2 text-label-sm text-secondary">
                <span className="break-all">{t('web.firstRun.create.address', { address: `/o/${slug}` })}</span>
                <button type="button" className="text-accent underline underline-offset-2" onClick={() => { setOwnSlug(true); requestAnimationFrame(() => slugRef.current?.focus()) }}>{t('web.firstRun.create.changeAddress')}</button>
              </p>
            )}
          </div>
        )}
        {way.kind === 'create' && showsSlug && (
          <TextField
            ref={slugRef}
            id="first-run-address"
            name="address"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            label={t('web.orgs.create.slug')}
            inputPrefix="/o/"
            className="font-mono"
            hint={slugError ? undefined : t('web.orgs.create.slugFormat', { max: SLUG_MAX_CHARS })}
            value={slug}
            error={slugError}
            readOnly={busy}
            onChange={event => {
              setSlug(event.target.value)
              setOwnSlug(true)
              setOrgProblem(null)
            }}
          />
        )}
        {way.kind === 'create' && (
          <TakeFreeSlug slug={slugError ? orgProblem?.freeSlug : undefined} field={slugRef} disabled={busy} onTake={(free) => { setSlug(free); setOwnSlug(true); setOrgProblem(null) }} />
        )}
        <TextField
          ref={nameRef}
          id="first-run-name"
          name="name"
          autoComplete="name"
          label={t('web.firstRun.name')}
          value={name}
          error={wrongName ? t(NAME_PROBLEM_KEYS[wrongName], { max: DISPLAY_NAME_MAX_LENGTH }) : null}
          readOnly={busy}
          maxLength={200}
          onChange={event => setName(event.target.value)}
        />
        <WorkAreaField value={area} onChange={setArea} disabled={busy} />
        {way.kind === 'ask' && <NoteField id="first-run-note" label={t('web.firstRun.ask.note')} example={t('web.firstRun.ask.noteExample')} maxLength={JOIN_REQUEST_NOTE_MAX} value={note} onChange={setNote} readOnly={busy} />}
        {documents.length > 0 && (
          <TermsBox documents={documents} checked={accepted} onChange={setAccepted} disabled={busy} problem={asked && !accepted ? t('web.firstRun.terms.needed') : null} />
        )}
        {above && <Notice>{t(above.key, above.values)}</Notice>}
        <PrimaryButton type="submit" className="first-run-press" disabled={busy || full}>
          {busy && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
          <span className="line-clamp-1 min-w-0">{press}</span>
        </PrimaryButton>
      </form>
      )}
      <div className="flex flex-col items-center gap-1" data-first-run-others="">
        {company.ask?.state === 'waiting' && (
          <SecondaryButton className="auth-button w-full" disabled={looking} onClick={() => void lookAgain()}>{t('web.firstRun.ask.look')}</SecondaryButton>
        )}
        {otherWays(company, way).map(other => (
          <button
            key={other.kind === 'join' ? other.org.orgId : other.kind}
            type="button"
            disabled={busy}
            className="min-h-9 max-w-full rounded-md px-3 text-label font-semibold text-accent hover:underline focus-visible:outline-2 focus-visible:outline-focus"
            onClick={() => goTo(other)}
            data-first-run-other={other.kind}
          >
            {wayName(other)}
          </button>
        ))}
      </div>
    </AuthCard>
  )
}
