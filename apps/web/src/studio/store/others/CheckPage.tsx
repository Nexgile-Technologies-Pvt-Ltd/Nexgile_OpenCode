/**
 * `/given-projects` (LIB-4, docs/agents/given-projects-operators.md): what organisations sent for all others, for the people at Nexgile who check it. `?list=` is one of four lists, and
 * `?project=&version=` one of them with all of its files. The settings of the installation name these people. For everybody else there is no such page.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { bytesOfWords } from '@nexgile/agent-spec/files'
import { written } from '@nexgile/agent-spec/signs'
import { GIVEN_CHECK_LISTS, STUDIO_GIVEN_LIMITS, type GivenCheckList, type GivenForChecker, type GivenReportForChecker, type GivenToRead } from '@nexgile/platform-client'
import { formatDate, formatDateTime, formatNumber } from '../../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { statusOf } from '../../../shell/errors'
import { LoadingRows } from '../../../shell/LoadingState'
import NotFoundPage from '../../../shell/NotFoundPage'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { shellTitle, useShellTitle, useWholeTitle } from '../../../shell/titles'
import { MoreButton, Problem, SaidHere } from '../../changes/parts'
import { useRead, useReadBack } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { CARD, STUDIO_PAGE } from '../../layout'
import { textOf } from '../../project/name'
import { useStep, WordsField } from '../../release/parts'
import { useUnsentText } from '../../unsent'
import { Different, Flow, Inside, LOADING, NeedsAndHolds, type Opened, openFiles, Part, type Place } from '../LookPage'
import { AreaMark, IndustryMark } from '../parts'
import { givenProblem, NOTE_WORDS, REPORT_WORDS } from './given-words'
import { GivenState } from './GivingPage'
import { Found, GivenRefused, LicenceLine } from './parts'
import { useMoreAgain } from '../../kept-place'

const LISTS: Readonly<Record<GivenCheckList, { word: string; none: string }>> = {
  waiting: { word: 'studio.gift.check.list.waiting', none: 'studio.gift.check.none.waiting' },
  reported: { word: 'studio.gift.check.list.reported', none: 'studio.gift.check.none.reported' },
  there: { word: 'studio.gift.check.list.there', none: 'studio.gift.check.none.there' },
  ended: { word: 'studio.gift.check.list.ended', none: 'studio.gift.check.none.ended' },
}
const REASONED = {
  refuse: { title: 'studio.gift.check.refuse.title', hint: 'studio.gift.check.refuse.hint', button: 'studio.gift.check.refuse.button', done: 'studio.gift.check.refuse.done' },
  takeDown: { title: 'studio.gift.check.takeDown.title', hint: 'studio.gift.check.takeDown.hint', button: 'studio.gift.check.takeDown.button', done: 'studio.gift.check.takeDown.done' },
} as const
const isId = (text: string | null): text is string => text !== null && /^[0-9a-f-]{36}$/i.test(text)
const pathOf = (place: Place): string => {
  const query = new URLSearchParams(Object.entries(place).filter((entry): entry is [string, string] => Boolean(entry[1]))).toString()
  return `/given-projects${query && `?${query}`}`
}

/** It has an address of its own, outside of every organisation (`TryLinkPage` is another one). */
export default function CheckPage({ client = platform }: { client?: StudioClient }) {
  const query = new URLSearchParams(useShellSearch())
  const list = GIVEN_CHECK_LISTS.find((one) => one === query.get('list')) ?? 'waiting'
  const [project, version] = [query.get('project'), Number(query.get('version'))]
  return isId(project) && Number.isInteger(version) && version > 0 ? <One key={`${project} ${version}`} client={client} givenId={project} number={version} list={list} /> : <Lists client={client} list={list} />
}

function Lists({ client, list }: { client: StudioClient; list: GivenCheckList }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.gift.check.title')
  const read = useCallback(async (signal: AbortSignal) => ({ of: list, first: await client.call('me.given.list', { query: { list } }, { signal }) }), [client, list])
  const [rest, setRest] = useState<{ after: unknown; projects: GivenForChecker[]; next: string | null; reading: boolean; error: unknown } | null>(null)
  // whoever has read on keeps the place in the list
  const { value, error, reading, again } = useReadBack(read, rest === null)
  const more = rest && rest.after === value ? rest : null
  const now = useRef<unknown>(null)
  useEffect(() => { now.current = value }, [value])
  const here = value?.of === list ? value.first : null
  const next = more ? more.next : here?.next ?? null
  const projects = here && [...here.projects, ...(more?.projects ?? [])]
  const onMore = () => {
    if (next === null || more?.reading) return
    const mine = value
    const before = { after: mine, projects: more?.projects ?? [], next, reading: false, error: null }
    setRest({ ...before, reading: true })
    client.call('me.given.list', { query: { list, after: next } }).then(
      (part) => { if (now.current === mine) setRest({ ...before, projects: [...before.projects, ...part.projects], next: part.next }) },
      (caught: unknown) => { if (now.current === mine) setRest({ ...before, error: caught }) },
    )
  }
  useMoreAgain(`given.${list}`, projects?.length ?? null, next !== null && !more?.reading && more?.error == null ? onMore : null)
  if (error !== null && statusOf(error) === 404) return <NotFoundPage />
  return (
    <div className={`${STUDIO_PAGE} mx-auto max-w-7xl`} data-given-check={list} data-ready={here ? '' : undefined}>
      <header className="flex min-w-0 max-w-5xl flex-col gap-1">
        <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.gift.check.title')}</h1>
        <p className={PAGE_DESCRIPTION}>{t('studio.gift.check.about')}</p>
      </header>
      <nav aria-label={t('studio.gift.check.lists')} className="flex min-w-0 flex-wrap gap-2">
        {GIVEN_CHECK_LISTS.map((one) => (
          <ShellLink key={one} href={pathOf({ list: one === 'waiting' ? null : one })} aria-current={one === list ? 'page' : undefined} className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 py-1 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-10 ${one === list ? 'border-accent bg-accent-tint text-accent' : 'border-border bg-raised'}`} data-given-list={one}>
            {t(LISTS[one].word)}{value && <span data-given-count={value.first.counts[one]}>{formatNumber(value.first.counts[one])}</span>}
          </ShellLink>
        ))}
      </nav>
      {error !== null && <Problem error={error} onRetry={again} reading={reading} />}
      {!here && error === null && <LoadingRows label={t('studio.gift.check.loading')} />}
      {projects?.length === 0 && <p className="text-label" data-given-none="">{t(LISTS[list].none)}</p>}
      {projects && projects.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-3">
          {projects.map((one) => (
            <li key={`${one.id} ${one.number}`} className={`${CARD} group relative focus-within:border-focus hover:border-accent`} data-given-row={one.id}>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <GivenState state={one.state} />{one.industry && <IndustryMark industry={one.industry} />}<AreaMark area={one.area} />
                {one.reports > 0 && <span className="text-label-sm font-medium" data-given-reports={one.reports}>{t('studio.gift.check.reports', { count: one.reports, number: formatNumber(one.reports) })}</span>}
              </div>
              <h2 className="text-label-lg font-semibold wrap-anywhere"><ShellLink href={pathOf({ list: list === 'waiting' ? null : list, project: one.id, version: String(one.number) })} dir="auto" className="after:absolute after:inset-0 group-hover:text-accent">{t('studio.gift.titleAndVersion', { title: written(one.title), number: formatNumber(one.number) })}</ShellLink></h2>
              <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.gift.check.from', { name: written(one.maker), time: formatDateTime(one.sentAt) })}{one.isOwnWork && ` ${t('studio.gift.check.ownWork')}`}</p>
            </li>
          ))}
        </ul>
      )}
      {more?.error != null && <Problem error={more.error} onRetry={onMore} />}
      {next !== null && more?.error == null && <MoreButton reading={more?.reading === true} onMore={onMore} className="self-center" data-given-more="">{t('studio.gift.check.more')}</MoreButton>}
    </div>
  )
}

function One({ client, givenId, number, list }: { client: StudioClient; givenId: string; number: number; list: GivenCheckList }) {
  const { t } = useTranslation()
  const read = useCallback(async (signal: AbortSignal): Promise<GivenToRead & { opened: Opened }> => {
    const one = await client.call('me.given.get', { params: { givenId, number } }, { signal })
    return { ...one, opened: await openFiles(new Map(one.files.map(({ path, content }) => [path, bytesOfWords(content)]))) }
  }, [client, givenId, number])
  const { value, error, again } = useRead(read)
  // What was read stays on the page while it is read again after a decision
  const [last, setLast] = useState(value)
  useEffect(() => { if (value) setLast(value) }, [value])
  const shown = value ?? last
  if (error !== null && statusOf(error) === 404) return <NotFoundPage />
  if (error !== null && !shown) return <div className={LOADING}><Problem error={error} onRetry={again} /></div>
  if (!shown) return <LoadingRows className={LOADING} label={t('studio.store.loadingOne')} />
  return <ToCheck client={client} read={shown} list={list} onChanged={again} />
}

type Asked = { what: 'approve' | 'refuse' | 'takeDown' } | { what: 'answer'; report: GivenReportForChecker }

function ToCheck({ client, read: { project, reports, opened }, list, onChanged }: { client: StudioClient; read: GivenToRead & { opened: Opened }; list: GivenCheckList; onChanged(): void }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useWholeTitle(shellTitle(written(project.title), t('web.shell.productName')))
  const query = new URLSearchParams(useShellSearch())
  const { id, number, state, before, isOwnWork, notes, decided, ended, note, maker } = project
  const hrefOf = useCallback((place: Place) => pathOf({ list: list === 'waiting' ? null : list, project: id, version: String(number), ...place }), [list, id, number])
  const onPlace = useCallback((place: Place) => navigateShell(hrefOf(place), { replace: true }), [hrefOf])
  const compare = useCallback((signal: AbortSignal) => client.call('me.given.compare', { params: { givenId: id }, query: { from: before!, to: number } }, { signal }), [client, id, before, number])
  const [asked, setAsked] = useState<Asked | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const close = () => setAsked(null)
  const done = (words: string) => { close(); setSaid(t(words)); onChanged() }
  const place = { givenId: id, number }
  const step = useMemo(() => ({
    approve: () => client.call('me.given.decide', { params: place, body: { decision: 'approve' } }),
    refuse: (reason: string) => client.call('me.given.decide', { params: place, body: { decision: 'refuse', reason } }),
    takeDown: (reason: string) => client.call('me.given.takeDown', { params: { givenId: id }, body: { reason } }),
  }), [client, id, number]) // eslint-disable-line react-hooks/exhaustive-deps -- `place` is these two
  const reasoned = asked?.what === 'refuse' || asked?.what === 'takeDown' ? asked.what : null
  const isThere = state === 'approved' && !ended
  const buttons: ReactNode[] = []
  if (state === 'waiting' && !isOwnWork) {
    buttons.push(
      <PrimaryButton key="approve" onClick={() => setAsked({ what: 'approve' })} data-given-do="approve">{t('studio.gift.check.approve.button')}</PrimaryButton>,
      <SecondaryButton key="refuse" onClick={() => setAsked({ what: 'refuse' })} data-given-do="refuse">{t('studio.gift.check.refuse.button')}</SecondaryButton>,
    )
  }
  if (isThere) buttons.push(<SecondaryButton key="takeDown" onClick={() => setAsked({ what: 'takeDown' })} data-given-do="takeDown">{t('studio.gift.check.takeDown.button')}</SecondaryButton>)
  return (
    <div className={`${STUDIO_PAGE} mx-auto max-w-7xl`} data-given-to-check={state} data-ready="">
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={pathOf({ list: list === 'waiting' ? null : list })} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.gift.check.title')}</ShellLink>
        <div className="flex min-w-0 max-w-5xl flex-col gap-2">
          <h1 ref={heading} tabIndex={-1} dir="auto" className={PAGE_TITLE}>{written(project.title)}</h1>
          <p dir="auto" className={`${PAGE_DESCRIPTION} whitespace-pre-line`}>{written(project.description)}</p>
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm text-secondary">
            <GivenState state={state} />{project.industry && <IndustryMark industry={project.industry} />}<AreaMark area={project.area} />
            <span dir="auto" className="wrap-anywhere">{t('studio.gift.check.versionFrom', { number: formatNumber(number), name: written(maker), time: formatDateTime(project.sentAt) })}</span>
          </div>
        </div>
      </header>
      <section aria-label={t('studio.store.say.label')} className={CARD} data-given-decide={state}>
        <SaidHere isResult>{said && <p className="text-label font-medium" data-given-said="">{said}</p>}</SaidHere>
        <p dir="auto" className="text-label wrap-anywhere">
          {ended ? t(ended.by === 'nexgile' ? 'studio.gift.check.say.takenDown' : 'studio.gift.check.say.takenBack', { time: formatDateTime(ended.at) })
            : state === 'waiting' ? (isOwnWork ? t('studio.gift.refused.ownWork') : t('studio.gift.check.say.decide'))
            : t(state === 'refused' ? 'studio.gift.check.say.refused' : 'studio.gift.check.say.approved', { time: decided ? formatDateTime(decided.at) : '' })}
        </p>
        {(ended?.reason || decided?.reason) && <blockquote dir="auto" className="border-s-2 border-border ps-3 text-label-sm whitespace-pre-line wrap-anywhere" data-given-reason="">{written(ended?.reason || decided!.reason)}</blockquote>}
        {buttons.length > 0 && <div className="flex min-w-0 flex-wrap gap-2">{buttons}</div>}
      </section>
      {reports.length > 0 && (
        <Part name="reports" title={t('studio.gift.check.reportsTitle')}>
          <ul role="list" className="flex min-w-0 flex-col gap-4 text-label-sm">
            {reports.map((report) => (
              <li key={report.id} className="flex min-w-0 flex-col items-start gap-1" data-given-report-of={report.answer ? 'answered' : 'open'}>
                <p dir="auto" className="font-medium wrap-anywhere">{t(REPORT_WORDS[report.kind])}</p>
                <p id={`report-${report.id}`} dir="auto" className="text-secondary wrap-anywhere">{t('studio.gift.check.reportFrom', { name: written(report.organization), number: formatNumber(report.number), date: formatDate(report.at) })}</p>
                <p dir="auto" className="whitespace-pre-line wrap-anywhere">{written(report.words)}</p>
                {report.answer
                  ? <div className="flex min-w-0 flex-col gap-0.5 border-s-2 border-accent ps-3"><p className="text-secondary">{t('studio.gift.check.answered', { date: formatDate(report.answer.at) })}</p><p dir="auto" className="whitespace-pre-line wrap-anywhere">{written(report.answer.words)}</p></div>
                  : <SecondaryButton aria-describedby={`report-${report.id}`} onClick={() => setAsked({ what: 'answer', report })} data-given-do="answer">{t('studio.gift.check.answer.button')}</SecondaryButton>}
              </li>
            ))}
          </ul>
        </Part>
      )}
      <Part name="notes" title={t('studio.gift.check.notesTitle')}>
        <p className="text-label-sm text-secondary">{t('studio.gift.check.notesAbout')}</p>
        {notes.length > 0 ? <Found places={notes} total={notes.length} words={NOTE_WORDS} name="notes" hrefOf={(file) => hrefOf({ file })} /> : <p className="text-label-sm">{t('studio.gift.check.noNotes')}</p>}
      </Part>
      {note && <Part name="note" title={t('studio.store.note.new')}><p dir="auto" className="text-label-sm whitespace-pre-line wrap-anywhere">{written(note)}</p></Part>}
      <Part name="licence" title={t('studio.gift.licence.title')}><LicenceLine licence={project.licence} /></Part>
      {before !== null && before !== number && <Different read={compare} from={before} model={opened.read.package.model} hrefOf={hrefOf} />}
      <NeedsAndHolds summary={project.summary} />
      <Part name="flow" title={t('studio.store.part.flow')}><Flow opened={opened} query={query} onPlace={onPlace} /></Part>
      <Inside opened={opened} wantedFile={query.get('file')} />
      {asked?.what === 'approve' && <ApproveDialog title={written(project.title)} maker={written(maker)} onClose={close} onSend={step.approve} onDone={() => done('studio.gift.check.approve.done')} />}
      {reasoned && (
        <ReasonDialog key={reasoned} name={reasoned} place={`${id}.${number}`} max={STUDIO_GIVEN_LIMITS.reason} title={t(REASONED[reasoned].title, { title: written(project.title) })} label={t('studio.store.refuse.reason')} hint={t(REASONED[reasoned].hint)} button={t(REASONED[reasoned].button)} onClose={close} onSend={step[reasoned]} onDone={() => done(REASONED[reasoned].done)} />
      )}
      {asked?.what === 'answer' && (
        <ReasonDialog
          name="answer" place={asked.report.id} max={STUDIO_GIVEN_LIMITS.reason} title={t('studio.gift.check.answer.title')} label={t('studio.gift.check.answer.words')} hint={t('studio.gift.check.answer.hint')} button={t('studio.gift.check.answer.button')} onClose={close}
          onSend={(words) => client.call('me.given.answer', { params: { reportId: asked.report.id }, body: { words } })} onDone={() => done('studio.gift.check.answer.done')}
        >
          <blockquote dir="auto" className="border-s-2 border-border ps-3 text-label-sm whitespace-pre-line wrap-anywhere">{written(asked.report.words)}</blockquote>
        </ReasonDialog>
      )}
    </div>
  )
}

/** The last question before everybody sees it. `ConfirmDialog` cannot ask it: this page stands beside the organisations, not in one. */
function ApproveDialog({ title, maker, onClose, onSend, onDone }: { title: string; maker: string; onClose(): void; onSend(): Promise<unknown>; onDone(): void }) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep(undefined, givenProblem)
  return (
    <SettingsDialog
      name="given-approve" title={t('studio.gift.check.approve.title', { title })} description={t('studio.gift.check.approve.about', { name: maker })} busy={busy !== null} onClose={onClose}
      onSubmit={() => void run('approve', async () => { await onSend(); onDone() })}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null}>{t(busy ? 'studio.gift.check.busy' : 'studio.gift.check.approve.button')}</PrimaryButton></>}
    >
      <GivenRefused error={error} />
    </SettingsDialog>
  )
}

/** Words that somebody else reads. They outlast a session that ends meanwhile. */
function ReasonDialog({ name, place, max, title, label, hint, button, onClose, onSend, onDone, children }: { name: string; place: string; max: number; title: string; label: string; hint: string; button: string; onClose(): void; onSend(words: string): Promise<unknown>; onDone(): void; children?: ReactNode }) {
  const { t } = useTranslation()
  const [words, setWords] = useUnsentText(`gift.check.${name}.${place}`)
  const [isMissing, setIsMissing] = useState(false)
  const { busy, error, run } = useStep(undefined, givenProblem)
  const close = () => { setWords(''); onClose() }
  const send = () => {
    const said = textOf(words)
    setIsMissing(said === '')
    if (said === '') return document.querySelector<HTMLElement>('[data-release-words="given-check"]')?.focus()
    void run(name, async () => { await onSend(said); setWords(''); onDone() })
  }
  return (
    <SettingsDialog
      name={`given-${name}`} title={title} wide busy={busy !== null} onClose={close} onSubmit={send}
      actions={<><SecondaryButton onClick={close} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null}>{busy ? t('studio.gift.check.busy') : button}</PrimaryButton></>}
    >
      {children}
      <WordsField name="given-check" label={label} hint={hint} value={words} maxLength={max} isMissing={isMissing} disabled={busy !== null} onChange={(text) => { setWords(text); setIsMissing(false) }} />
      <GivenRefused error={error} />
    </SettingsDialog>
  )
}
