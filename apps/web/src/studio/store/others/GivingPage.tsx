/**
 * What the organisation gives to others, `/o/:orgSlug/studio/store/giving` (LIB-4, docs/agents/given-projects.md): whether an owner allows it, how far each project is, who works with it, and what
 * the person has reported about projects of others. `?send=<entry>` opens the form for one of the own store.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, BadgeCheck, Ban, CircleSlash, Hourglass, type LucideIcon } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { memberAllows, type StudioGiving, type StudioGivingProject, type StudioGivingVersion } from '@nexgile/platform-client'
import { formatDate, formatDateTime, formatNumber } from '../../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { LoadingRows } from '../../../shell/LoadingState'
import NotFoundPage from '../../../shell/NotFoundPage'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { useShellTitle } from '../../../shell/titles'
import { LINK, Problem, SaidHere } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { TAG } from '../../hosted/TrialCard'
import { GOOD, WAITS } from '../../hosted/trial-words'
import { CARD, SECTION_TITLE, STUDIO_PAGE, SUMMARY } from '../../layout'
import { studioGivenPath, studioGivingPath, studioStoreEntryPath, studioStorePath } from '../../paths'
import { useWhileOn } from '../../while-on'
import { Part } from '../LookPage'
import { personWords } from '../store-words'
import { NOTE_WORDS, sentWords } from './given-words'
import { Reported } from './GivenPage'
import { AskGiving, type AskedOfGiving, Found, LicenceLine, useGiving } from './parts'
import { SendDialog } from './SendDialog'

const STATES: Readonly<Record<StudioGivingVersion['state'] | 'ended', { word: string; icon: LucideIcon; look: string }>> = {
  waiting: { word: 'studio.gift.state.waiting', icon: Hourglass, look: WAITS },
  approved: { word: 'studio.gift.state.approved', icon: BadgeCheck, look: GOOD },
  refused: { word: 'studio.gift.state.refused', icon: Ban, look: 'border-destructive/40 text-destructive' },
  ended: { word: 'studio.gift.state.ended', icon: CircleSlash, look: 'border-border text-secondary' },
}
export function GivenState({ state }: { state: keyof typeof STATES }) {
  const { t } = useTranslation()
  const { word, icon: Icon, look } = STATES[state]
  return <span className={`${TAG} gap-1.5 ${look}`} data-given-state={state}><Icon aria-hidden="true" className="size-4 shrink-0" />{t(word)}</span>
}

function Version({ of, version, children }: { of: StudioGivingProject; version: StudioGivingVersion; children?: ReactNode }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const { state, number, storeNumber, sentAt, decided, notes, licence, note } = version
  return (
    <div className="flex min-w-0 flex-col gap-2 border-t border-border pt-3 text-label-sm" data-giving-version={number}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1"><GivenState state={state} /><span>{t('studio.gift.version', { number: formatNumber(number), store: formatNumber(storeNumber) })}</span><span dir="auto" className="text-secondary wrap-anywhere">{sentWords(t, version, formatDate(sentAt))}</span></div>
      {decided?.reason && <><p>{t(state === 'refused' ? 'studio.gift.refusedBecause' : 'studio.gift.said')}</p><blockquote dir="auto" className="border-s-2 border-border ps-3 whitespace-pre-line wrap-anywhere" data-giving-reason="">{written(decided.reason)}</blockquote></>}
      {note && <p dir="auto" className="whitespace-pre-line text-secondary wrap-anywhere"><span className="font-medium text-foreground">{t('studio.store.note.new')}</span> {written(note)}</p>}
      <LicenceLine licence={licence} />
      {notes.length > 0 && state !== 'approved' && (
        <details className="min-w-0">
          <summary className={SUMMARY}>{t('studio.gift.notes', { count: notes.length, number: formatNumber(notes.length) })}</summary>
          <p className="mt-2 text-secondary">{t('studio.gift.notesAbout')}</p>
          <Found places={notes} total={notes.length} words={NOTE_WORDS} name="notes" hrefOf={of.entryId === null ? undefined : (file) => studioStoreEntryPath(slug, of.entryId!, { file })} />
        </details>
      )}
      {children}
    </div>
  )
}

function Project({ project, mayGive, isAllowed, onAsk, onSend }: { project: StudioGivingProject; mayGive: boolean; isAllowed: boolean; onAsk(asked: AskedOfGiving): void; onSend(entryId: string): void }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const titleId = useId()
  const { id, newest, open, ended, entryId, uses } = project
  const title = (open ?? newest)?.title ?? ended?.title ?? ''
  return (
    <li className={CARD} data-giving-project={id}>
      <h3 id={titleId} dir="auto" className={SECTION_TITLE}>{written(title)}</h3>
      {ended && (
        <div className="flex min-w-0 flex-col gap-2 text-label-sm">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1"><GivenState state="ended" /><span dir="auto" className="text-secondary wrap-anywhere">{ended.by === 'nexgile' ? t('studio.gift.ended.nexgile', { time: formatDateTime(ended.at) }) : t('studio.gift.ended.us', { name: written(personWords(t, ended.person)), time: formatDateTime(ended.at) })}</span></div>
          {ended.reason && <blockquote dir="auto" className="border-s-2 border-border ps-3 whitespace-pre-line wrap-anywhere" data-giving-reason="">{written(ended.reason)}</blockquote>}
        </div>
      )}
      {uses > 0 && <p className="text-label-sm" data-given-uses={uses}>{t('studio.gift.uses', { count: uses, number: formatNumber(uses) })}</p>}
      {open && (
        <Version of={project} version={open}>
          {mayGive && <SecondaryButton aria-describedby={titleId} className="self-start" onClick={() => onAsk({ ask: 'takeBack', project, number: open.number })} data-giving-do="takeBackOpen">{t('studio.gift.takeBack.button')}</SecondaryButton>}
        </Version>
      )}
      {newest && (
        <Version of={project} version={newest}>
          <div role="group" aria-labelledby={titleId} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
            <ShellLink href={studioGivenPath(slug, id)} className={LINK} data-giving-look="">{t('studio.gift.asOthers')}</ShellLink>
            {mayGive && isAllowed && entryId !== null && !open && <SecondaryButton onClick={() => onSend(entryId)} data-giving-do="sendNewer">{t('studio.gift.send.newer')}</SecondaryButton>}
            {mayGive && <SecondaryButton onClick={() => onAsk({ ask: 'takeBack', project, number: null })} data-giving-do="takeBack">{t('studio.gift.takeBack.all')}</SecondaryButton>}
          </div>
        </Version>
      )}
    </li>
  )
}

export default function GivingPage({ client = platform }: { client?: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const heading = usePageHeadingFocus()
  useShellTitle('studio.gift.page.title')
  const { giving, error, again, onChanged } = useGiving(client, orgId, org.personal !== true)
  const query = new URLSearchParams(useShellSearch())
  const [asked, setAsked] = useState<AskedOfGiving | null>(null)
  const [sending, setSending] = useState<{ entryId: string | null } | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const wanted = query.get('send')
  const isReported = query.get('part') === 'reported'
  const mayGive = memberAllows(org, 'studio.store.approve')
  const isAllowed = giving?.allowed != null
  // The address opens the form once. Closed, it is an address like any other
  useEffect(() => {
    if (wanted === null || !giving) return
    if (isAllowed && mayGive) setSending({ entryId: wanted })
    navigateShell(studioGivingPath(slug), { replace: true })
  }, [wanted, giving, isAllowed, mayGive, slug])
  const reported = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!isReported || !giving) return
    reported.current?.scrollIntoView({ block: 'start' })
    reported.current?.focus({ preventScroll: true })
  }, [isReported, giving !== null]) // eslint-disable-line react-hooks/exhaustive-deps -- once, when it is there
  const change = useCallback((next: StudioGiving) => { onChanged(next); setSaid(null) }, [onChanged])
  const off = useWhileOn(error, orgId)
  // In a personal space nobody answers for a project but the person
  if (org.personal === true) return <NotFoundPage />
  if (off) return off
  const there = giving?.projects.filter(({ ended }) => !ended) ?? []
  const ended = giving?.projects.filter((project) => project.ended) ?? []
  const project = (one: StudioGivingProject) => <Project key={one.id} project={one} mayGive={mayGive} isAllowed={isAllowed} onAsk={setAsked} onSend={(entryId) => setSending({ entryId })} />
  return (
    <div className={STUDIO_PAGE} data-studio-giving="" data-ready={giving ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioStorePath(slug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.store.back')}</ShellLink>
        <div className="flex w-full min-w-0 flex-wrap items-start justify-between gap-3 sm:gap-6">
          <div className="flex min-w-0 max-w-5xl flex-1 basis-96 flex-col gap-1">
            <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.gift.page.title')}</h1>
            <p dir="auto" className={PAGE_DESCRIPTION}>{giving ? t('studio.gift.card.about', { name: written(giving.maker) }) : t('studio.gift.page.about')}</p>
          </div>
          {isAllowed && mayGive && <PrimaryButton className="min-h-10" onClick={() => setSending({ entryId: null })} data-giving-send="">{t('studio.gift.send.button')}</PrimaryButton>}
        </div>
      </header>
      {error !== null && <Problem error={error} onRetry={again} />}
      {!giving && error === null && <LoadingRows label={t('studio.gift.page.loading')} />}
      <SaidHere isResult>{said && <p dir="auto" className="text-label wrap-anywhere" data-giving-said="">{said}</p>}</SaidHere>
      {giving && (
        <>
          <Allowed giving={giving} mayAllow={memberAllows(org, 'studio.store.give')} onAsk={setAsked} />
          <Part name="given" title={t('studio.gift.page.ours')}>
            {there.length === 0 && <p className="text-label-sm" data-giving-none="">{isAllowed && mayGive ? t('studio.gift.page.noneYou') : t('studio.gift.page.none')}</p>}
            {there.length > 0 && <ul role="list" className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-2">{there.map(project)}</ul>}
            {ended.length > 0 && (
              <details className="min-w-0" data-giving-ended={ended.length}>
                <summary className={SUMMARY}>{t('studio.gift.page.ended', { count: ended.length, number: formatNumber(ended.length) })}</summary>
                <ul role="list" className="mt-3 grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-2">{ended.map(project)}</ul>
              </details>
            )}
          </Part>
          {(giving.reported.length > 0 || isReported) && (
            <div ref={reported} tabIndex={-1} className="min-w-0 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-accent">
              <Part name="reported" title={t('studio.gift.page.reported')}>
                {giving.reported.length > 0 ? <Reported reported={giving.reported} isAll /> : <p className="text-label-sm">{t('studio.gift.page.reportedNone')}</p>}
              </Part>
            </div>
          )}
          {giving.checks && <p><ShellLink href="/given-projects" className={LINK} data-give-check="">{t('studio.gift.card.check')}</ShellLink></p>}
          {asked && <AskGiving client={client} giving={giving} asked={asked} onClose={() => setAsked(null)} onChanged={change} />}
          {sending && (
            <SendDialog
              client={client} giving={giving} entryId={sending.entryId} onClose={() => setSending(null)}
              onSent={(sent) => {
                setSending(null)
                onChanged({ ...giving, projects: [sent, ...giving.projects.filter(({ id }) => id !== sent.id)] })
                setSaid(t('studio.gift.send.done', { number: formatNumber(sent.open!.number), title: written(sent.open!.title) }))
              }}
            />
          )}
        </>
      )}
    </div>
  )
}

function Allowed({ giving: { allowed, maker }, mayAllow, onAsk }: { giving: StudioGiving; mayAllow: boolean; onAsk(asked: AskedOfGiving): void }) {
  const { t } = useTranslation()
  return (
    <section aria-label={t('studio.gift.allow.label')} className={CARD} data-giving-allowed={allowed ? 'on' : 'off'}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-label-sm">
        <span className={`${TAG} ${allowed ? GOOD : WAITS}`}>{allowed ? t('studio.gift.card.on') : t('studio.gift.card.off')}</span>
        <p dir="auto" className="min-w-0 flex-1 basis-72 wrap-anywhere">{allowed ? t('studio.gift.allow.since', { name: written(personWords(t, allowed.by)), date: formatDate(allowed.at), maker: written(maker) }) : t('studio.gift.allow.not')}</p>
        {mayAllow && (allowed ? <SecondaryButton onClick={() => onAsk({ ask: 'forbid' })} data-give-forbid="">{t('studio.gift.forbid.button')}</SecondaryButton> : <PrimaryButton onClick={() => onAsk({ ask: 'allow' })} data-give-allow="">{t('studio.gift.allow.button')}</PrimaryButton>)}
      </div>
      {!mayAllow && !allowed && <p className="text-label-sm text-secondary">{t('studio.gift.allow.onlyOwner')}</p>}
    </section>
  )
}
