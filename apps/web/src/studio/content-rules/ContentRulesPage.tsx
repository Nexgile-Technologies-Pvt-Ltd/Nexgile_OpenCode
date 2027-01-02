/**
 * The content rules of the whole organisation, `/o/:orgSlug/studio/content-rules` (SAF-1, docs/agents/content-rules.md#in-studio): what no agent may take in
 * or give out. Whoever may write changes the draft right here, a second person approves it, and the page says in which area of which Runtime a version
 * works. `?version=` shows an older one, `?set=` a ready set of rules for a law (SAF-8), `?view=sets` all of them with what is missing, `?view=report` how they
 * held in a time (GRD-1), `?view=papers` what an assessor asks for (GRD-3), `?view=models` what a model judges (GRD-4), and `?page=key` the key that signs.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import type { LawSetId, WrittenRules } from '@nexgile/agent-spec/content-rules'
import { memberAllows, type PlatformClient, type StudioContentRulesAt, type StudioContentRulesPage } from '@nexgile/platform-client'
import { useDrawnEachMinute } from '../../shell/use-now'
import { formatDateTime } from '../../format'
import { Notice, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { HEADER_ACTION, PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { serverNow } from '../../server-clock'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { flagsStore } from '../../shell/flags'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { useShellSearch, useWayFromHere } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { LINK, Problem, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { STUDIO_PAGE } from '../layout'
import { studioContentRulesPath, studioPath, studioRulesTryPath } from '../paths'
import { Keys } from '../release/KeyPage'
import { useKept, useKeptFresh } from '../tests/use-kept'
import { studioProblem } from '../studio-errors'
import { CloudChecks, OwnChecks } from './Checks'
import { Classes } from './Classes'
import { AskDialog, DespiteLine, DifferenceDialog, DraftCard, type StepProps, toReview } from './Draft'
import { type FitCardProps, OnlyTopicsCard, SenseCard } from './FitRules'
import { Harmful } from './Harmful'
import { OwnRules, Readable, Topics } from './Lists'
import { JudgedCard } from './JudgedCard'
import { JudgedPage } from './JudgedPage'
import { LawsPage } from './LawsPage'
import { Clouds, Memory, RunsOutside } from './Listed'
import { Models } from './Models'
import { Others } from './Others'
import type { CardProps } from './parts'
import { placeOf, Refused, SMALL_BUTTON } from './parts'
import { PersonalData } from './PersonalData'
import { PersonalPage } from './PersonalPage'
import { SetPage } from './SetPage'
import { setIn, Sets, SetsAdd } from './Sets'
import { fitRulesOf, rulesOf, withFit } from './rules'
import { BelowEmails } from './BelowEmails'
import { MessagesToOne } from './MessagesToOne'
import { AskedInAnswers, Sources, WorkInAnswers } from './Sources'
import { type AskedReport, askedIn } from './time'
import { PapersPage } from './papers/PapersPage'
import { TimeReportPage } from './TimeReportPage'
import { type RulesPage, useRules } from './use-rules'
import { type SetsSeen, useSetsSeen } from './use-sets'
import { FileLink, GoBack, Versions } from './Versions'
import { everywhereWords, nameOr } from './words'
import { Where } from './Where'

/** What an agent speaks about has the same cards here and in a project. */
const fitCard = ({ rules, edit }: CardProps): FitCardProps => ({
  rules: fitRulesOf(rules), edit: edit && { place: placeOf(edit, 'fit'), isLocal: false, choose: (change) => edit.choose(withFit(change)), save: (change) => edit.save(withFit(change)) },
})

/** Every rule of a version. Without `edit` nothing can be changed. `slug`: null for an older version. */
const Rules = ({ slug, ...props }: CardProps & { slug: string | null }) => (
  <div className="flex min-w-0 flex-col gap-4">
    <SetsAdd rules={props.rules} />
    <PersonalData {...props} slug={slug} />
    <Harmful {...props} />
    <JudgedCard rules={props.rules} slug={slug} />
    <div className="grid min-w-0 items-start gap-4 xl:grid-cols-2">
      <OnlyTopicsCard {...fitCard(props)} />
      <SenseCard {...fitCard(props)} />
      <CloudChecks {...props} />
      <OwnChecks {...props} />
      <Topics {...props} />
      <OwnRules {...props} />
      <Models {...props} />
      <Classes {...props} />
      <Readable {...props} />
      <Sources {...props} />
      <WorkInAnswers {...props} />
      <AskedInAnswers {...props} />
      <MessagesToOne {...props} />
      <BelowEmails {...props} />
      <Memory {...props} />
      <RunsOutside {...props} />
      <Clouds {...props} />
    </div>
    <Others {...props} />
  </div>
)

const TONES = { good: 'bg-success-tint text-success', attention: 'bg-info-tint text-info', quiet: 'bg-fill-selected text-secondary' } as const

function Badge({ page }: { page: StudioContentRulesPage }) {
  const { t } = useTranslation()
  const words = everywhereWords(t, page)
  return words && <span className={`rounded-full px-2.5 py-1 text-label-sm font-medium ${TONES[words.tone]}`} data-rules-badge={words.tone}>{words.text}</span>
}

const Columns = ({ children, side }: { children: ReactNode; side: ReactNode }) => (
  <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)]">
    {children}
    {/* on a small screen what somebody has to decide stands above the long list of rules */}
    <div className="flex min-w-0 flex-col gap-4 max-lg:order-first">{side}</div>
  </div>
)

/** Why nothing can be changed, or where a change goes. `isApart`: a page of its own, where nothing else says that there is a draft. */
function Note({ page, slug, isApart = false }: { page: StudioContentRulesPage; slug: string; isApart?: boolean }) {
  const { t } = useTranslation()
  if (page.isPersonal) return <Notice tone="info"><span data-rules-note="personal">{t('studio.contentRules.lacks.personal')} <ShellLink href={studioPath(slug)} className={LINK}>{t('studio.project.back')}</ShellLink></span></Notice>
  const { draft, newest, mayWrite } = page
  if (!mayWrite) return newest || draft ? null : <Notice tone="info"><span data-rules-note="nothing">{t('studio.contentRules.note.nothing')}</span></Notice>
  if (draft && draft.version.state !== 'draft') return <Notice tone="info"><span data-rules-note="waits">{t('studio.contentRules.note.waits', { number: draft.version.number })}</span></Notice>
  if (!draft) return <Notice tone="info"><span data-rules-note="new">{t(newest ? 'studio.contentRules.note.next' : 'studio.contentRules.note.first', { number: (newest?.version.number ?? 0) + 1 })}</span></Notice>
  if (isApart) return <Notice tone="info"><span data-rules-note="draft">{t('studio.contentRules.note.draft', { number: draft.version.number })} <ShellLink href={studioContentRulesPath(slug)} className={LINK}>{t('studio.contentRules.note.toAsk')}</ShellLink></span></Notice>
  return null
}

/** The report for an auditor is a file, so the page also loads one. */
type RulesClient = StudioClient & Pick<PlatformClient, 'download'>

interface ViewProps {
  of: RulesPage
  client: RulesClient
  orgId: string
  slug: string
  /** The older version that is open, or null. */
  older: number | null
  isKeyOpen: boolean
  sets: SetsSeen
  /** The ready set that is open, or null. */
  set: LawSetId | null
  /** All sets with what is missing, or how they held in a time. Null: neither. */
  view?: LawsView | null
  asked?: AskedReport | null
  /** The person may open and save the report for a time. */
  mayReport?: boolean
}
export type LawsView = 'sets' | 'report' | 'models' | 'personal' | 'papers'
const VIEWS: Record<LawsView, { title: string; intro: string }> = {
  sets: { title: 'studio.contentRules.sets.laws.title', intro: 'studio.contentRules.sets.noAdvice' },
  report: { title: 'studio.contentRules.sets.time.title', intro: 'studio.contentRules.sets.time.intro' },
  models: { title: 'studio.contentRules.judged.title', intro: 'studio.contentRules.judged.intro' },
  personal: { title: 'studio.contentRules.personal.title', intro: 'studio.contentRules.personal.intro' },
  papers: { title: 'studio.contentRules.papers.title', intro: 'studio.contentRules.papers.about' },
}
/** The draft and how far it is: others ask for it, approve it and refuse it meanwhile. */
const standsOf = ({ draft, newest }: StudioContentRulesPage): string => `${draft?.version.id ?? ''} ${draft?.version.state ?? ''} ${newest?.version.number ?? 0}`
const isView = (word: string | null): word is LawsView => word !== null && Object.hasOwn(VIEWS, word)

export function ContentRulesView({ of, client, orgId, slug, older, isKeyOpen, sets, set, view = null, asked = null, mayReport = false }: ViewProps) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const { title, intro } = view ? VIEWS[view] : { title: 'studio.contentRules.pageTitle', intro: 'studio.contentRules.intro' }
  useShellTitle(title)
  const { page, error, again, rules, notSaved, isSaving, save, choose, take } = of
  const here = isKeyOpen ? 'key' : older !== null ? String(older) : (view ?? set ?? '')
  /** What was done, and on which page of these rules somebody reads it: on another one it is old, and also when the version it tells of has gone on since. */
  const [saidAt, setSaidAt] = useState<{ words: string; at: string; stood: string } | null>(null)
  const said = saidAt?.at === here && page !== null && saidAt.stood === standsOf(page) ? saidAt.words : null
  const setSaid = (words: string | null) => setSaidAt(words === null || !page ? null : { words, at: here, stood: standsOf(page) })
  const [isAsking, setAsking] = useState(false)
  const steps: Omit<StepProps, 'page'> = {
    client, orgId, orgSlug: slug, onRefused: again,
    onDone: (next, words) => {
      take(next)
      // each step ends on the page itself: going back to an older version leads there
      setSaidAt({ words, at: '', stood: standsOf(next) })
    },
  }
  const draft = page?.draft ?? null
  const mayEdit = page !== null && page.mayWrite && !page.isPersonal && (!draft || draft.version.state === 'draft')
  const mayAsk = mayEdit && draft !== null && draft.changes.length > 0
  const isSide = older !== null || isKeyOpen
  const isMain = !isSide && set === null && view === null
  const editing = mayEdit ? { choose, save, orgId } : null
  // a set and the report lead back to all of the sets, and these to the rules
  const [back, backTo] = isMain ? [studioPath(slug), 'studio.project.back'] : !isSide && (view === 'report' || view === 'papers' || view === null) ? [studioContentRulesPath(slug, { view: 'sets' }), VIEWS.sets.title] : [studioContentRulesPath(slug), 'studio.contentRules.pageTitle']
  return (
    <div className={STUDIO_PAGE} data-content-rules="" data-ready={page ? '' : undefined} data-saving={isSaving || undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={back} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t(backTo)}</ShellLink>
        <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-3 sm:gap-6">
          <div className="flex min-w-0 max-w-5xl flex-1 basis-96 flex-col gap-1">
            <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t(title)}</h1>
            <p className={PAGE_DESCRIPTION}>{t(intro)}</p>
          </div>
          {!isSide && view === 'sets' && mayReport && <ShellLink href={studioContentRulesPath(slug, { view: 'report' })} className={`${SECONDARY_BUTTON_CLASS} ${HEADER_ACTION}`} {...{ 'data-laws-to-report': '' }}>{t('studio.contentRules.sets.time.open')}</ShellLink>}
          {page && isMain && (
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <Badge page={page} />
              <ShellLink href={studioRulesTryPath(slug)} className={`${SECONDARY_BUTTON_CLASS} ${HEADER_ACTION}`} {...{ 'data-rules-to-try': '' }}>{t('studio.contentRules.try.pageTitle')}</ShellLink>
              {mayAsk && <PrimaryButton onClick={() => { setSaid(null); setAsking(true) }} disabled={isSaving} className={HEADER_ACTION} data-rules-ask="">{t('studio.contentRules.ask.title', { number: draft.version.number })}</PrimaryButton>}
              {draft?.version.state === 'asked' && page.mayNotReview === null && <PrimaryButton onClick={toReview} className={HEADER_ACTION} data-rules-to-review="">{t('studio.contentRules.review.decide', { number: draft.version.number })}</PrimaryButton>}
            </div>
          )}
        </div>
      </header>
      <SaidHere isResult>{said && <p className="rounded-md bg-fill-selected px-3 py-2 text-label-sm wrap-anywhere" data-rules-done="">{said}</p>}</SaidHere>
      {error !== null && <Problem error={error} onRetry={again} />}
      {!page && error === null && <LoadingRows label={t('studio.contentRules.reading')} />}
      {page && isKeyOpen && <Key client={client} orgId={orgId} onSay={setSaid} onChanged={again} />}
      {page && older !== null && !isKeyOpen && <Older key={older} number={older} {...steps} page={page} />}
      {page && !isSide && view === 'report' && <TimeReportPage client={client} orgId={orgId} slug={slug} page={page} asked={asked} mayReport={mayReport} />}
      {page && !isSide && view === 'papers' && <PapersPage client={client} orgId={orgId} slug={slug} set="irap" rules={(page.newest?.rules ?? {}) as WrittenRules} sets={sets} mayRead={mayReport} />}
      {page && !isSide && view === 'personal' && (
        <>
          <Note page={page} slug={slug} isApart />
          <Refused error={notSaved} />
          <PersonalPage rules={rules} edit={editing} client={client} orgId={orgId} slug={slug} page={page} isSaving={isSaving} />
        </>
      )}
      {page && !isSide && view === 'models' && (
        <>
          <Note page={page} slug={slug} isApart />
          <Refused error={notSaved} />
          <JudgedPage rules={rules} edit={editing} client={client} orgId={orgId} slug={slug} page={page} isSaving={isSaving} />
        </>
      )}
      {page && !isSide && (view === 'sets' || (view === null && set !== null)) && (
        <>
          <Note page={page} slug={slug} isApart />
          <Refused error={notSaved} />
          {view === 'sets' ? <LawsPage rules={rules} edit={editing} page={page} slug={slug} sets={sets} set={set} mayReport={mayReport} />
            : <SetPage key={set} id={set!} rules={rules} edit={editing} client={client} orgId={orgId} slug={slug} page={page} sets={sets} />}
        </>
      )}
      {page && isMain && (
        <>
          <Note page={page} slug={slug} />
          <Refused error={notSaved} />
          <Columns
            side={(
              <>
                <Where number={page.newest?.version.number ?? null} runtimes={page.runtimes} now={serverNow()} orgSlug={slug} />
                {draft && <DraftCard {...steps} page={page} isSaving={isSaving} />}
                {!page.isPersonal && <Sets rules={rules} edit={editing} page={page} slug={slug} sets={sets} />}
                {page.newest && <Newest at={page.newest} orgId={orgId} mayLoad={page.mayWrite} />}
                {page.newest && <Versions {...steps} page={page} open={draft ? null : page.newest.version.number} />}
              </>
            )}
          >
            <Rules rules={rules} edit={editing} slug={slug} />
          </Columns>
          {isAsking && draft && <AskDialog {...steps} page={page} onClose={() => setAsking(false)} />}
        </>
      )}
    </div>
  )
}

/** What holds now: who approved it and why, and its file for a Runtime without a connection. */
function Newest({ at, orgId, mayLoad }: { at: StudioContentRulesAt; orgId: string; mayLoad: boolean }) {
  const { t } = useTranslation()
  const { number, asked, approved, signed } = at.version
  return (
    <section aria-label={t('studio.contentRules.versions.name', { number })} className="flex min-w-0 flex-col gap-2 px-1 text-label-sm text-secondary" data-rules-newest={number}>
      <p dir="auto" className="wrap-anywhere">{t('studio.contentRules.newest.line', { number, name: nameOr(t, approved?.by ?? null), time: formatDateTime(signed!.at) })} {asked?.words && t('studio.contentRules.newest.why', { words: asked.words })}</p>
      <DespiteLine version={at.version} />
      {mayLoad && <p>{t('studio.contentRules.versions.fileAbout')} <FileLink orgId={orgId} version={at.version} /></p>}
    </section>
  )
}

/** An older version, to read, to take its file, and to go back to it. */
function Older({ number, ...props }: StepProps & { number: number }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const { client, orgId, orgSlug, page } = props
  const read = useCallback((signal: AbortSignal) => client.call('studio.contentRules.version', { params: { orgId, number } }, { signal }), [client, orgId, number])
  const { value: at, error, again } = useKept(read)
  const [isOpen, setOpen] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const isThere = at !== null
  useEffect(() => {
    if (isThere) heading.current?.focus()
  }, [isThere])
  if (!at) return error === null ? <LoadingRows label={t('studio.contentRules.reading')} /> : <Problem error={error} onRetry={again} />
  const { approved, asked, signed, state } = at.version
  return (
    <>
      <section aria-labelledby="rules-older" className="flex min-w-0 flex-col items-start gap-2 rounded-xl border border-border bg-raised p-4 shadow-lift-1 sm:p-5" data-rules-older={number}>
        <h2 id="rules-older" ref={heading} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('studio.contentRules.versions.name', { number })}</h2>
        {state === 'signed' && <p dir="auto" className="text-label-sm wrap-anywhere">{t('studio.contentRules.versions.line', { name: nameOr(t, approved?.by ?? null), time: formatDateTime(signed!.at) })} {asked?.words && t('studio.contentRules.newest.why', { words: asked.words })}</p>}
        <DespiteLine version={at.version} />
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <GoBack {...props} to={number} onDone={(next, words) => { leadOn(studioContentRulesPath(orgSlug)); props.onDone(next, words) }} />
          <SecondaryButton onClick={() => setOpen(true)} className={SMALL_BUTTON} data-rules-difference="">{t('studio.contentRules.draft.difference')}</SecondaryButton>
          {page.mayWrite && <FileLink orgId={orgId} version={at.version} />}
        </div>
      </section>
      <Columns side={page.newest && <Versions {...props} open={number} />}>
        <Rules rules={rulesOf(at)} edit={null} slug={null} />
      </Columns>
      {isOpen && <DifferenceDialog at={at} onClose={() => setOpen(false)} />}
    </>
  )
}

function Key({ client, orgId, onSay, onChanged }: { client: StudioClient; orgId: string; onSay(words: string): void; onChanged(): void }) {
  const { t } = useTranslation()
  const heading = useRef<HTMLHeadingElement>(null)
  const read = useCallback((signal: AbortSignal) => client.call('studio.signing.get', { params: { orgId } }, { signal }), [client, orgId])
  const { value, error, again } = useKeptFresh(read)
  if (!value) return error === null ? <LoadingRows label={t('studio.releases.key.reading')} /> : <Problem error={error} onRetry={again} />
  return <Keys client={client} params={{ orgId }} heading={heading} signing={value} about={t('studio.contentRules.key.about')} isKeyOnly onSay={onSay} onChanged={() => { again(); onChanged() }} />
}

function ContentRules({ client }: { client: RulesClient }) {
  const org = useCurrentOrg()
  const query = new URLSearchParams(useShellSearch())
  const written = query.get('version')
  const older = written !== null && /^[1-9]\d{0,9}$/.test(written) ? Number(written) : null
  const of = useRules(client, org.orgId)
  const sets = useSetsSeen(client, org.orgId)
  // a new version has other writers, and the Runtimes hold something else
  const { again: readSets } = sets
  const signed = of.page?.newest?.version.number
  const before = useRef(signed)
  useEffect(() => {
    if (before.current !== undefined && before.current !== signed) readSets()
    before.current = signed
  }, [signed, readSets])
  const switchedOff = of.error !== null && studioProblem(of.error).switchedOff === true
  useEffect(() => {
    if (switchedOff) void flagsStore.load(org.orgId)
  }, [switchedOff, org.orgId])
  if (switchedOff) return <FeatureDisabledPage flag="studio.gaps.saf" />
  const view = query.get('view')
  return <ContentRulesView of={of} client={client} orgId={org.orgId} slug={org.slug} older={older} isKeyOpen={query.get('page') === 'key'} sets={sets} set={setIn(query)} view={isView(view) ? view : null} asked={view === 'report' ? askedIn(query) : null} mayReport={memberAllows(org, 'audit.read')} />
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function ContentRulesPage({ client = platform }: { client?: RulesClient }) {
  return <ContentRules key={useCurrentOrg().orgId} client={client} />
}
